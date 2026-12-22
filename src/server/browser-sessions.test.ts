import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeSession, listSessions } from '../app/browser-sessions.ts';
import { pairDevice, revokeDevice } from '../app/devices.ts';
import { memoryMachine } from '../app/machine.ts';
import type { Project } from '../app/project.ts';
import { APP_AGENT, COMMAND_AGENT, type SignInUse } from '../core/sign-in-agents.ts';
import { insertProjectIdentity } from '../store/queries.ts';
import type { Notifier } from './notifier.ts';
import { notifyApi } from './notify-api.ts';
import { generateVapidKeys, type PushSender } from './push.ts';
import { createServer, type OteaServer } from './server.ts';
import type { Session } from './session.ts';
import { issueSignInLink, takeSignInLink } from './signin-links.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// Each browser holds a session of its own: it ends after a month unused, the person can close it,
// and the home's key, which every cookie held before, stops being one a month after the upgrade.

const DAY = 24 * 3_600_000;
const START = Date.parse('2026-12-22T10:00:00.000Z');
const API = '/p/memory-aaaaaa/api';
const DESK = '192.168.1.24';
const PHONE = '192.168.1.50';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64) Chrome/130.0 Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0';

type Listed = { id: string; browser: string; os: string; lastSeenAt: string; current: boolean };
type Reader = ReadableStreamDefaultReader<Uint8Array>;

describe('a session per browser', () => {
  let project: Project;
  let server: OteaServer;
  let time: number;
  // The machine store, which outlives a restart of the server.
  let machine: DatabaseSync;
  // Where sign-in links wait, as the Otea home.
  let home: string;

  const start = (token = TOKEN, livenessEveryMs = 20) =>
    createServer(project, {
      machine,
      token,
      lan: { addresses: [DESK] },
      now: () => time,
      livenessEveryMs,
      redeemSignInLink: (given) => takeSignInLink(home, given, time),
    });
  const ask = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
    Promise.resolve(
      server.app.request(path, {
        method,
        headers: {
          host: LOCAL_HOST,
          origin: `http://${LOCAL_HOST}`,
          'content-type': 'application/json',
          ...headers,
        },
      }),
    );
  // The cookie a response sets, as the browser would send it back.
  const cookieOf = (response: Response) =>
    (response.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  const signIn = async (agent: string) =>
    cookieOf(await ask(`/auth?token=${TOKEN}`, { 'user-agent': agent }));
  const signedIn = async (cookie: string) =>
    ((await (await ask(`${API}/session`, { cookie })).json()) as { canConfigure: boolean })
      .canConfigure;
  const list = async (cookie: string) =>
    (await (await ask(`${API}/browsers`, { cookie })).json()) as Listed[];
  const idOf = (cookie: string) => cookie.slice(cookie.indexOf('=') + 1, cookie.indexOf('.'));
  const restart = () => {
    server.close();
    server = start();
  };
  // Signed in through a link a command printed, or the app or a command made for itself.
  const linked = async (agent = CHROME, use?: SignInUse) =>
    cookieOf(await ask(`/auth?token=${issueSignInLink(home, time, use)}`, { 'user-agent': agent }));
  const appIn = (instance: string) => linked(`${APP_AGENT}/1.0.0 (win32)`, { as: 'app', instance });
  const closeOthers = (cookie: string) => ask(`${API}/browsers/close-others`, { cookie }, 'POST');
  const close = (of: string, cookie: string) =>
    ask(`${API}/browsers/${idOf(of)}/close`, { cookie }, 'POST');
  // A live stream the browser holds open, once the server said it is there.
  const open = async (path: string, cookie: string) => {
    const response = await ask(`${API}/${path}`, { cookie });
    const reader = response.body?.getReader() as Reader;
    await reader.read();
    return reader;
  };
  const both = async (cookie: string) => [
    await open('stream', cookie),
    await open('notify/stream', cookie),
  ];
  // A JSON write whose body is still on its way while `meanwhile` happens.
  const dripped = async (
    path: string,
    headers: Record<string, string>,
    json: string,
    meanwhile: () => unknown,
    env?: object,
  ): Promise<Response> => {
    const body = new TransformStream<Uint8Array, Uint8Array>();
    const writer = body.writable.getWriter();
    const text = new TextEncoder();
    const answer = Promise.resolve(
      server.app.request(
        path,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: body.readable,
          duplex: 'half',
        } as RequestInit,
        env,
      ),
    );
    const first = writer.write(text.encode(json.slice(0, 1)));
    await new Promise((resolve) => setTimeout(resolve, 20));
    meanwhile();
    const rest = writer.write(text.encode(json.slice(1))).then(() => writer.close());
    const response = await answer;
    // A server that answers without reading leaves the writes waiting: nothing to await then.
    void Promise.allSettled([first, rest]);
    return response;
  };
  // Whether the server ends the stream within two seconds.
  const ends = async (reader: Reader) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), 2_000);
    });
    const end = (async () => {
      for (;;) if ((await reader.read()).done) return true;
    })();
    try {
      return await Promise.race([end, late]);
    } finally {
      clearTimeout(timer);
    }
  };
  const allEnd = (readers: Reader[]) => Promise.all(readers.map(ends));
  const fromNetwork = (path: string, cookie: string) =>
    Promise.resolve(
      server.app.request(
        path,
        { headers: { host: `${DESK}:4400`, cookie } },
        { incoming: { socket: { remoteAddress: PHONE } } },
      ),
    );

  beforeEach(() => {
    time = START;
    project = memoryProject();
    insertProjectIdentity(project.db, project.identity);
    machine = memoryMachine();
    home = mkdtempSync(join(tmpdir(), 'otea-sessions-'));
    server = start();
  });
  afterEach(() => {
    server.close();
    machine.close();
    project.db.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });

  describe('a browser signed in before the upgrade', () => {
    it('gets a session of its own in place of the key, and keeps it', async () => {
      const response = await ask(`${API}/session`, {
        cookie: SESSION_COOKIE,
        'user-agent': CHROME,
      });
      const own = cookieOf(response);

      expect(own).toMatch(/^otea_session_4400=b[0-9a-f]{12}\./);
      expect(own).not.toContain(TOKEN);
      expect(await signedIn(own)).toBe(true);
      expect(await list(own)).toMatchObject([{ browser: 'chrome', os: 'windows', current: true }]);
    });

    // Nothing tells two browsers of one kind apart: each request that holds the key gets its own.
    it('shares no session with another browser that looks the same', async () => {
      const headers = { cookie: SESSION_COOKIE, 'user-agent': CHROME };
      const first = cookieOf(await ask(`${API}/session`, headers));
      const second = cookieOf(await ask(`${API}/session`, headers));

      expect(second).not.toBe(first);
    });

    it('cannot sign in with the key at /auth after the month, and a link still signs in', async () => {
      time = START + 31 * DAY;
      restart();

      const response = await ask(`/auth?token=${TOKEN}`, { 'user-agent': CHROME });

      expect(response.status).toBe(401);
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(await response.text()).toContain('otea open');
      expect(await signedIn(await linked())).toBe(true);
    });

    it('is taken no longer once the others are closed, and its open streams end', async () => {
      const mine = await linked();
      const streams = await both(SESSION_COOKIE);

      await closeOthers(mine);

      expect(await allEnd(streams)).toEqual([true, true]);
      expect(await signedIn(SESSION_COOKIE)).toBe(false);
      expect((await ask(`/auth?token=${TOKEN}`)).status).toBe(401);
      restart();
      expect(await signedIn(SESSION_COOKIE)).toBe(false);
      expect(await signedIn(mine)).toBe(true);
    });

    it('keeps the browser that closes the others, when it still held the key', async () => {
      const own = cookieOf(await closeOthers(SESSION_COOKIE));

      expect(own).toMatch(/^otea_session_4400=b/);
      expect(await signedIn(own)).toBe(true);
      expect(await signedIn(SESSION_COOKIE)).toBe(false);
    });

    it('ends the streams opened with the key once the cookie is swapped', async () => {
      const streams = await both(SESSION_COOKIE);

      await ask(`${API}/session`, { cookie: SESSION_COOKIE, 'user-agent': CHROME });

      expect(await allEnd(streams)).toEqual([true, true]);
    });

    it('is not taken for longer because the first run had the clock ahead', async () => {
      server.close();
      machine.close();
      machine = memoryMachine();
      time = START + 365 * DAY;
      server = start();
      time = START;
      expect(await signedIn(SESSION_COOKIE)).toBe(true);

      time = START + 31 * DAY;
      expect(await signedIn(SESSION_COOKIE)).toBe(false);
    });

    it('is taken for a month from the first run, however often Otea starts, and then not', async () => {
      time = START + 29 * DAY;
      restart();
      expect(await signedIn(SESSION_COOKIE)).toBe(true);

      time = START + 31 * DAY;
      restart();
      const response = await ask(`${API}/session`, { cookie: SESSION_COOKIE });
      expect(await response.json()).toMatchObject({ canConfigure: false, canWrite: false });
      // The key is taken out of the browser.
      expect(response.headers.get('set-cookie')).toMatch(/^otea_session_4400=; Max-Age=0/);
      expect((await ask(`${API}/items`, { cookie: SESSION_COOKIE })).status).toBe(401);
    });
  });

  describe('the month, once over', () => {
    it('does not begin again because the clock went back', async () => {
      expect(await signedIn(SESSION_COOKIE)).toBe(true);
      time = START + 31 * DAY;
      expect(await signedIn(SESSION_COOKIE)).toBe(false);

      time = START + DAY;

      expect(await signedIn(SESSION_COOKIE)).toBe(false);
      expect((await ask(`/auth?token=${TOKEN}`)).status).toBe(401);
      restart();
      expect(await signedIn(SESSION_COOKIE)).toBe(false);
      expect(await signedIn(await linked())).toBe(true);
    });
  });

  describe('a session', () => {
    it('ends after a month unused, and not while it is used', async () => {
      const used = await signIn(CHROME);
      const unused = await signIn(FIREFOX);
      time = START + 29 * DAY;
      expect(await signedIn(used)).toBe(true);

      time = START + 31 * DAY;
      expect(await signedIn(unused)).toBe(false);
      expect((await ask(`${API}/items`, { cookie: unused })).status).toBe(401);
      expect(await signedIn(used)).toBe(true);
      expect((await list(used)).map((one) => one.browser)).toEqual(['chrome']);
    });

    it('outlives a restart, and ends when the home gets another key', async () => {
      const own = await signIn(CHROME);
      restart();
      expect(await signedIn(own)).toBe(true);

      server.close();
      server = start(`${TOKEN.slice(0, -1)}x`);
      expect(await signedIn(own)).toBe(false);
      expect(listSessions(machine, time)).toEqual([]);
    });

    it('outlives a clock that goes back, and notes its use once an hour at most', async () => {
      const own = await signIn(CHROME);
      const seen = async () => (await list(own))[0]?.lastSeenAt;

      time = START + 10 * 60_000;
      expect(await seen()).toBe(new Date(START).toISOString());
      time = START + 2 * 3_600_000;
      expect(await seen()).toBe(new Date(time).toISOString());

      time = START - 400 * DAY;
      expect(await signedIn(own)).toBe(true);
      expect(await seen()).toBe(new Date(START + 2 * 3_600_000).toISOString());
      time = START + DAY;
      expect(await signedIn(own)).toBe(true);
    });

    it('lasts no longer because it was last used with the clock ahead', async () => {
      time = START + 365 * DAY;
      const own = await linked();
      time = START + 3_600_000;
      expect(await signedIn(own)).toBe(true);

      time = START + 31 * DAY + 3_600_000;
      expect(await signedIn(own)).toBe(false);
    });

    it('renews its cookie for a month as the page asks who it is', async () => {
      const own = await linked();

      const response = await ask(`${API}/session`, { cookie: own });

      expect(response.headers.get('set-cookie')).toContain(`${own}; Max-Age=2592000`);
    });

    it('is refused from the local network, and a phone token is no session', async () => {
      const own = await linked();
      const device = pairDevice(server.machine, 'Pixel · Chrome').token;

      expect((await fromNetwork(`${API}/items`, own)).status).toBe(401);
      expect((await ask(`${API}/items`, { cookie: `otea_session_4400=${device}` })).status).toBe(
        401,
      );
      expect(await signedIn(`otea_session_4400=${device}`)).toBe(false);
      expect(await signedIn(own)).toBe(true);
    });
  });

  describe("a command's session", () => {
    it('is listed, and ends after ten minutes however much it is used', async () => {
      const mine = await linked();
      const command = await linked(COMMAND_AGENT, { as: 'command' });
      expect(await list(mine)).toContainEqual(
        expect.objectContaining({ id: idOf(command), browser: 'command' }),
      );

      time = START + 9 * 60_000;
      expect(await signedIn(command)).toBe(true);

      time = START + 11 * 60_000;
      expect(await signedIn(command)).toBe(false);
      expect((await list(mine)).map((one) => one.id)).toEqual([idOf(mine)]);
    });

    // What a browser says of itself hides nothing and keeps nothing: the kind comes from the link.
    it('is one only by its link, as the app is', async () => {
      const app = await appIn('installed');
      await linked(COMMAND_AGENT);
      await linked(`${APP_AGENT}/1.0.0 (win32)`);
      await linked(`${CHROME} Electron/33.0.0`);
      const mine = await linked();

      expect(await signedIn(app)).toBe(true);
      expect((await list(mine)).map((one) => one.browser).sort()).toEqual([
        'app',
        'chrome',
        'chrome',
        'other',
        'other',
      ]);
    });
  });

  describe("the desktop app's session", () => {
    it('is one for each build, and neither build takes the other out', async () => {
      const installed = await appIn('installed');
      const built = await appIn('built');
      expect(await signedIn(installed)).toBe(true);
      expect(await signedIn(built)).toBe(true);

      const again = await appIn('installed');

      expect(await signedIn(installed)).toBe(false);
      expect(await signedIn(built)).toBe(true);
      expect(await signedIn(again)).toBe(true);
    });

    it('is closed neither alone nor with the others, and a new key ends it', async () => {
      const app = await appIn('installed');
      const mine = await linked();

      expect((await close(app, mine)).status).toBe(409);
      expect(await (await closeOthers(mine)).json()).toMatchObject({ closed: 0 });
      expect(await signedIn(app)).toBe(true);

      server.close();
      server = start(`${TOKEN.slice(0, -1)}x`);
      expect(await signedIn(app)).toBe(false);
    });
  });

  describe('a session that ends with something open', () => {
    it('lets go of the streams when it is closed from the terminal', async () => {
      const other = await linked(FIREFOX);
      const streams = await both(other);

      closeSession(machine, idOf(other));

      expect(await allEnd(streams)).toEqual([true, true]);
    });

    it('lets go of the streams when it runs out', async () => {
      const other = await linked(FIREFOX);
      const streams = await both(other);

      time = START + 31 * DAY;

      expect(await allEnd(streams)).toEqual([true, true]);
    });

    it('lets go of the streams at once when the desk closes it', async () => {
      server.close();
      server = start(TOKEN, 60_000);
      const mine = await linked();
      const other = await linked(FIREFOX);
      const streams = await both(other);

      await close(other, mine);

      expect(await allEnd(streams)).toEqual([true, true]);
    });

    it('does not apply a write that was still arriving when it was closed', async () => {
      const mine = await linked();
      const other = await linked(FIREFOX);

      const response = await dripped(
        `${API}/browsers/close-others`,
        { host: LOCAL_HOST, origin: `http://${LOCAL_HOST}`, cookie: mine },
        '{}',
        () => closeSession(machine, idOf(mine)),
      );

      expect(response.status).toBe(401);
      expect(await signedIn(other)).toBe(true);
    });

    it('does not apply a write that was still arriving when its phone was revoked', async () => {
      const mine = await linked();
      const { device, token } = pairDevice(server.machine, 'Pixel · Chrome');
      const headers = {
        host: `${DESK}:4400`,
        origin: `http://${DESK}:4400`,
        cookie: `otea_device_4400=${token}`,
      };
      const from = { incoming: { socket: { remoteAddress: PHONE } } };
      const capture = (text: string, meanwhile: () => void) =>
        dripped(`${API}/bandeja`, headers, JSON.stringify({ text }), meanwhile, from);
      const captured = async () => (await ask(`${API}/bandeja`, { cookie: mine })).text();

      expect((await capture('sent while paired', () => {})).status).toBe(201);
      const response = await capture('sent while revoked', () =>
        revokeDevice(server.machine, device.id),
      );

      expect(response.status).toBe(401);
      expect(await captured()).toContain('sent while paired');
      expect(await captured()).not.toContain('sent while revoked');
    });
  });

  describe('the list of browsers signed in', () => {
    it('closes one, or all the others, and a new link still signs in', async () => {
      const mine = await signIn(CHROME);
      const other = await signIn(FIREFOX);
      const third = await signIn(FIREFOX);

      expect(
        (await ask(`${API}/browsers/${idOf(other)}/close`, { cookie: mine }, 'POST')).status,
      ).toBe(200);
      expect(await signedIn(other)).toBe(false);
      expect(await signedIn(third)).toBe(true);
      expect(
        await (await ask(`${API}/browsers/close-others`, { cookie: mine }, 'POST')).json(),
      ).toEqual({ closed: 1, earlier: true });
      expect(await signedIn(third)).toBe(false);
      expect(await list(mine)).toMatchObject([{ id: idOf(mine), current: true }]);
      expect(await signedIn(await linked(FIREFOX))).toBe(true);
    });

    it('says how many it closed of those still signed in, and whether the earlier sign-in ends', async () => {
      const said = async (cookie: string) => (await closeOthers(cookie)).json();
      const mine = await linked();
      await linked(FIREFOX);
      await linked(COMMAND_AGENT, { as: 'command' });
      // The command's session has run out: it was no longer signed in.
      time = START + 11 * 60_000;

      expect(await said(mine)).toEqual({ closed: 1, earlier: true });
      expect(await said(mine)).toEqual({ closed: 0, earlier: false });
    });

    it('signs out the browser that closes its own', async () => {
      const mine = await signIn(CHROME);

      const response = await ask(`${API}/browsers/${idOf(mine)}/close`, { cookie: mine }, 'POST');

      expect(response.headers.get('set-cookie')).toMatch(/^otea_session_4400=; Max-Age=0/);
      expect(await signedIn(mine)).toBe(false);
    });

    it('says nothing that signs anyone in', async () => {
      const mine = await signIn(CHROME);
      const said = await (await ask(`${API}/browsers`, { cookie: mine })).text();

      expect(said).not.toContain(mine.slice(mine.indexOf('.') + 1));
      expect(said).not.toContain('hash');
    });

    it('is for the signed-in desk alone', async () => {
      const mine = await signIn(CHROME);
      const phone = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
      const fromPhone = (path: string, method: string) =>
        Promise.resolve(
          server.app.request(
            path,
            {
              method,
              headers: {
                host: `${DESK}:4400`,
                origin: `http://${DESK}:4400`,
                cookie: phone,
                'content-type': 'application/json',
              },
            },
            { incoming: { socket: { remoteAddress: PHONE } } },
          ),
        );

      for (const [path, method] of [
        [`${API}/browsers`, 'GET'],
        [`${API}/browsers/close-others`, 'POST'],
        [`${API}/browsers/${idOf(mine)}/close`, 'POST'],
      ] as const) {
        expect((await fromPhone(path, method)).status).toBe(403);
        expect((await ask(path, {}, method)).status).toBe(401);
      }
      expect(await signedIn(mine)).toBe(true);
    });
  });

  it('leaves a paired phone as it was, before and after the month', async () => {
    const phone = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
    const items = () =>
      server.app.request(
        `${API}/items`,
        { headers: { host: `${DESK}:4400`, cookie: phone } },
        { incoming: { socket: { remoteAddress: PHONE } } },
      );
    time = START + 90 * DAY;
    restart();

    expect((await items()).status).toBe(200);
  });
});

// The notifier ends a stream itself when its project is let go.
describe('a notice stream the server ends', () => {
  it('is taken off what the cuts look at', async () => {
    const machine = memoryMachine();
    let endIt = () => {};
    const notifier = {
      listenDesktop: (_listener: unknown, _lang: unknown, done: () => void) => {
        endIt = done;
        return () => {};
      },
    } as unknown as Notifier;
    const held = new Set<() => void>();
    const cuts = {
      add: (_keeps: () => boolean, cut: () => void) => {
        held.add(cut);
        return () => void held.delete(cut);
      },
      run: () => {},
    };
    const auth = { keeps: () => () => true } as unknown as Session;
    const app = notifyApi(machine, notifier, generateVapidKeys(), auth, {
      sender: {} as PushSender,
      log: () => {},
      changed: () => {},
      cuts,
    });
    const response = await app.request('/notify/stream');
    const reader = response.body?.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    await reader.read();
    expect(held.size).toBe(1);

    endIt();
    while (!(await reader.read()).done);

    expect(held.size).toBe(0);
    machine.close();
  });
});
