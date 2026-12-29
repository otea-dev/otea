// A stand-in for the reports service over HTTP, judging what arrives with the service's own reading,
// and Otea's server between it and the pages. Nothing leaves this computer.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttp, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMITS, parseReport } from '../../services/reports/src/report.ts';
import { pairDevice } from '../app/devices.ts';
import { memoryMachine } from '../app/machine.ts';
import { originOf } from '../app/report-data.ts';
import {
  DRAFT_FILE,
  INVITATION_FILE,
  LOOK_EVERY_MS,
  MINE_FILE,
  reportNews,
  SENT_FILE,
  TOLD_FILE,
  toldNews,
} from '../app/reports.ts';
import { OTEA_VERSION } from '../cli/version.ts';
import { REPORT_LIMITS } from '../core/reports.ts';
import { createServer, type OteaServer } from './server.ts';
import { anonymous, LOCAL_HOST, memoryProject, request, SESSION_COOKIE, TOKEN } from './testing.ts';

const CODE = 'ABCD1234EFGH5678JKMN9PQRSTVW';

type Seen = { path: string; key: string | undefined; authorization: string; body: string };
type Say = { status: number; body?: unknown; headers?: Record<string, string> };

const seen: Seen[] = [];
let listed: unknown[] = [];
let next: Say | 'drop' | undefined;

const read = async (incoming: IncomingMessage) => {
  let text = '';
  for await (const chunk of incoming) text += chunk;
  return text;
};

const service = createHttp(async (incoming, response) => {
  const body = await read(incoming);
  const path = incoming.url ?? '';
  seen.push({
    path,
    key: incoming.headers['idempotency-key'] as string | undefined,
    authorization: incoming.headers.authorization ?? '',
    body,
  });
  if (next === 'drop') {
    next = undefined;
    incoming.socket.destroy();
    return;
  }
  let say = next;
  next = undefined;
  if (!say) {
    if (path === '/v1/invitation') say = { status: 200, body: { active: true, name: 'Ana' } };
    else if (incoming.method === 'GET') {
      const whose = incoming.headers.authorization === `Bearer ${CODE}` ? listed : [];
      say = { status: 200, body: { reports: whose } };
    } else {
      parseReport(body);
      say = { status: 201, body: { number: 12 } };
    }
  }
  response.writeHead(say.status, { 'content-type': 'application/json', ...say.headers });
  response.end(JSON.stringify(say.body ?? {}));
});

const home = mkdtempSync(join(tmpdir(), 'otea-reports-'));
const env: Record<string, string> = { OTEA_HOME: home };
const project = memoryProject();
const machine = memoryMachine();
let server: OteaServer;
let phoneCookie: string;

beforeAll(async () => {
  await new Promise<void>((done) => service.listen(0, '127.0.0.1', done));
  env.OTEA_REPORTS_URL = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  server = createServer(project, {
    token: TOKEN,
    env,
    machine,
    lan: { addresses: ['192.168.1.24'] },
  });
  phoneCookie = `otea_device_4400=${pairDevice(machine, 'Phone').token}`;
});

afterAll(() => {
  server.close();
  project.db.close();
  service.close();
  rmSync(home, { recursive: true, force: true });
});

beforeEach(() => {
  seen.length = 0;
  next = undefined;
  rmSync(join(home, INVITATION_FILE), { force: true });
  rmSync(join(home, DRAFT_FILE), { force: true });
  rmSync(join(home, MINE_FILE), { force: true });
  rmSync(join(home, TOLD_FILE), { force: true });
  rmSync(join(home, SENT_FILE), { force: true });
  listed = [];
});

afterEach(() => {
  vi.useRealTimers();
});

const base = '/api/reports';

async function post(path: string, body: unknown, who: 'desk' | 'phone' | 'nobody' = 'desk') {
  const host = who === 'phone' ? '192.168.1.24:4400' : LOCAL_HOST;
  const response = await server.app.request(
    `${base}${path}`,
    {
      method: 'POST',
      headers: {
        host,
        origin: `http://${host}`,
        'content-type': 'application/json',
        ...(who === 'desk' ? { cookie: SESSION_COOKIE } : {}),
        ...(who === 'phone' ? { cookie: phoneCookie } : {}),
      },
      body: JSON.stringify(body),
    },
    { incoming: { socket: { remoteAddress: who === 'phone' ? '192.168.1.50' : '127.0.0.1' } } },
  );
  return { status: response.status, body: (await response.json()) as Answer };
}

type Answer = { outcome?: string; retryAfter?: number; draft: { key: string } };

const state = async () => (await request(server, base)).json();
const draft = async () =>
  ((await (await request(server, `${base}/draft`)).json()) as { draft: unknown }).draft;
const invite = () => post('/invitation', { code: CODE });

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString(
  'base64',
);
const BUG = {
  kind: 'bug',
  text: 'It broke',
  pictures: [{ data: PNG, marks: [{ number: 1, text: 'This button' }] }],
  data: { version: '0.36.0', system: 'Windows 11', window: 'desktop', errors: ['TypeError: x'] },
};

describe('the invitation', () => {
  it('is kept once the service takes it and is never given back', async () => {
    next = { status: 401, body: { error: 'code_refused' } };
    expect((await invite()).body).toEqual({ outcome: 'refused' });
    expect(await state()).toEqual({ available: true, invited: false });

    expect((await invite()).body).toEqual({ outcome: 'saved', name: 'Ana' });
    expect(seen.at(-1)?.authorization).toBe(`Bearer ${CODE}`);
    const answers = JSON.stringify([await state(), await draft()]);
    expect(await state()).toEqual({
      available: true,
      invited: true,
      name: 'Ana',
      from: 'browser',
      platform: { win32: 'windows', darwin: 'mac', linux: 'linux' }[process.platform as string],
    });
    expect(await get('', 'phone')).toMatchObject({ from: 'phone' });
    // Of a paired device only what its browser says truly: an iPad passes for a Mac, and an Android
    // that asked for the computer's page for a Linux.
    const said = (userAgent: string) => originOf(true, userAgent).platform;
    expect(said('Mozilla/5.0 (Linux; Android 16; K) Chrome/158 Mobile')).toBe('android');
    expect(said('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Safari')).toBe('ios');
    expect(said('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari')).toBeUndefined();
    expect(said('Mozilla/5.0 (X11; Linux x86_64) Chrome/158')).toBeUndefined();
    expect(answers).not.toContain(CODE);
    // The only file that holds it is its own.
    const holding = readdirSync(home, { recursive: true, withFileTypes: true })
      .filter((each) => each.isFile())
      .filter((each) => readFileSync(join(each.parentPath, each.name), 'utf8').includes(CODE))
      .map((each) => each.name);
    expect(holding).toEqual([INVITATION_FILE]);

    await post('/invitation/remove', {});
    expect(await state()).toEqual({ available: true, invited: false });
  });

  it('is saved and removed on the signed-in desk only, and nobody unsigned sends', async () => {
    expect((await post('/invitation', { code: CODE }, 'phone')).status).toBe(403);
    await invite();
    expect((await post('/invitation/remove', {}, 'phone')).status).toBe(403);
    expect((await anonymous(server, base)).status).toBe(401);
    expect((await post('/send', { key: 'x' }, 'nobody')).status).toBe(401);

    const saved = await post('/draft', BUG, 'phone');
    expect(saved.status).toBe(200);
    expect((await post('/send', { key: saved.body.draft.key }, 'phone')).body).toEqual({
      outcome: 'sent',
      number: 12,
    });
  });

  it('goes, with its button, when the service says it was revoked', async () => {
    await invite();
    const { key } = (await post('/draft', BUG)).body.draft;
    next = { status: 401, body: { error: 'code_revoked' } };

    expect((await post('/send', { key })).body).toEqual({ outcome: 'revoked' });
    expect(await state()).toEqual({ available: true, invited: false, revoked: true });
    expect(await draft()).toMatchObject({ key, text: 'It broke' });
    expect((await post('/send', { key })).body).toEqual({ outcome: 'not_invited' });
  });

  // A code saved for another deployment of the service is one this one never heard of.
  it('lets another code be saved once the service refuses the one kept', async () => {
    await invite();
    const { key } = (await post('/draft', BUG)).body.draft;
    next = { status: 401, body: { error: 'code_refused' } };

    expect((await post('/send', { key })).body).toEqual({ outcome: 'revoked' });
    expect(await state()).toEqual({ available: true, invited: false, revoked: true });
    await invite();
    expect(await state()).toMatchObject({ invited: true });
    expect(await draft()).toMatchObject({ key, text: 'It broke' });
  });

  // Invitation names are what tell two people apart on one computer.
  const inviteAs = (name: string) => {
    next = { status: 200, body: { active: true, name } };
    return post('/invitation', { code: CODE });
  };

  it("never offers one person's draft or notice to another", async () => {
    await invite();
    const { key } = (await post('/draft', BUG)).body.draft;
    listed = [report(2, 'done', '0.1.0')];
    toldNews(env, OTEA_VERSION, [1]);

    await inviteAs('Bruno');
    expect(await draft()).toBeNull();
    seen.length = 0;
    expect((await post('/send', { key })).body).toEqual({ outcome: 'changed' });
    expect(seen).toEqual([]);
    // Ana was told something in this version: that silences nothing of Bruno's.
    expect((await get('/news')).news).not.toBeNull();
  });

  it('keeps the draft through a revoke for the same person, and drops it with a removal by hand', async () => {
    await invite();
    const { key } = (await post('/draft', BUG)).body.draft;
    next = { status: 401, body: { error: 'code_revoked' } };
    await post('/send', { key });
    await invite();
    expect(await draft()).toMatchObject({ key });

    await post('/invitation/remove', {});
    await invite();
    expect(await draft()).toBeNull();
  });

  it('is not there at all with no service to send to', async () => {
    const url = env.OTEA_REPORTS_URL as string;
    // Anything but a stand-in on this computer is not taken.
    env.OTEA_REPORTS_URL = 'https://example.com';
    expect(await state()).toEqual({ available: false });
    expect((await invite()).body).toEqual({ outcome: 'unavailable' });
    env.OTEA_REPORTS_URL = url;
    expect(seen).toEqual([]);
  });
});

describe('sending', () => {
  it('retries the same bytes under the same key until it arrives, then drops the draft', async () => {
    await invite();
    const { key } = (await post('/draft', BUG)).body.draft;
    seen.length = 0;

    next = 'drop';
    expect((await post('/send', { key })).body).toEqual({ outcome: 'service' });
    next = { status: 503, body: { error: 'unavailable' } };
    expect((await post('/send', { key })).body).toEqual({ outcome: 'service' });
    // Saved again with nothing changed: the same report.
    expect((await post('/draft', BUG)).body.draft.key).toBe(key);
    expect((await post('/send', { key })).body).toEqual({ outcome: 'sent', number: 12 });

    expect(new Set(seen.map((each) => `${each.key}\n${each.body}`)).size).toBe(1);
    expect(seen).toHaveLength(3);
    expect(JSON.parse(seen[0]?.body ?? '')).toEqual(BUG);
    expect(await draft()).toBeNull();
  });

  it('sends nothing but what is kept now, and follows no redirect', async () => {
    await invite();
    const first = (await post('/draft', BUG)).body.draft.key;
    const second = (await post('/draft', { ...BUG, text: 'It broke twice' })).body.draft.key;
    expect(second).not.toBe(first);
    seen.length = 0;

    expect((await post('/send', { key: first })).body).toEqual({ outcome: 'changed' });
    next = { status: 307, headers: { location: '/elsewhere' } };
    expect((await post('/send', { key: second })).body).toEqual({ outcome: 'service' });
    expect(seen.map((each) => each.path)).toEqual(['/v1/reports']);
  });

  it('answers sent again for the key another device already sent, without sending twice', async () => {
    await invite();
    const { key } = (await post('/draft', BUG, 'phone')).body.draft;
    await post('/send', { key }, 'phone');
    seen.length = 0;

    expect((await post('/send', { key })).body).toEqual({ outcome: 'sent', number: 12 });
    expect(seen).toEqual([]);
  });

  it('discards the draft it names, never a newer one', async () => {
    await invite();
    const first = (await post('/draft', BUG)).body.draft.key;
    const second = (await post('/draft', { ...BUG, text: 'Newer' })).body.draft.key;

    await post('/draft/discard', { key: first });
    expect(await draft()).toMatchObject({ key: second });
    await post('/draft/discard', { key: second });
    expect(await draft()).toBeNull();
  });

  it('waits as long as it was told before asking again', async () => {
    await invite();
    const { key } = (await post('/draft', BUG)).body.draft;
    next = { status: 429, body: { error: 'daily_limit' }, headers: { 'retry-after': '3600' } };
    expect((await post('/send', { key })).body).toEqual({
      outcome: 'too_many',
      retryAfter: 3600,
    });
    seen.length = 0;

    const again = (await post('/send', { key })).body;
    expect(again.outcome).toBe('too_many');
    expect(again.retryAfter).toBeGreaterThan(3500);
    expect(seen).toEqual([]);
  });

  it('says offline only when the request never left, and refused what the service will not take', async () => {
    await invite();
    const { key } = (await post('/draft', BUG)).body.draft;
    next = { status: 413, body: { error: 'too_large' } };
    expect((await post('/send', { key })).body).toEqual({ outcome: 'refused' });

    const url = env.OTEA_REPORTS_URL as string;
    // A port that was free a moment ago: nothing answers there.
    const closed = createHttp();
    await new Promise<void>((done) => closed.listen(0, '127.0.0.1', done));
    env.OTEA_REPORTS_URL = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
    await new Promise((done) => closed.close(done));
    expect((await post('/send', { key })).body).toEqual({ outcome: 'offline' });
    env.OTEA_REPORTS_URL = url;
    expect(await draft()).toMatchObject({ key });
  });

  it('keeps only what the service would take', async () => {
    expect(REPORT_LIMITS).toEqual(LIMITS);
    const big = Buffer.alloc(200 * 1024);
    Buffer.from(PNG, 'base64').copy(big);
    const refused = [
      { ...BUG, kind: 'comment' },
      { ...BUG, text: '   ' },
      { ...BUG, extra: 1 },
      { ...BUG, from: 'somewhere' },
      { ...BUG, pictures: [{ data: Buffer.from('<svg/>').toString('base64') }] },
      { ...BUG, pictures: Array(3).fill({ data: big.toString('base64') }) },
      { ...BUG, data: { user: 'me' } },
    ];
    for (const body of refused) expect((await post('/draft', body)).status).toBe(400);
    expect(await draft()).toBeNull();
  });
});

const report = (number: number, state: string, version?: string) => ({
  number,
  title: `Report ${number}`,
  state,
  ...(version ? { version } : {}),
});

const get = async (path: string, who: 'desk' | 'phone' = 'desk') => {
  const host = who === 'phone' ? '192.168.1.24:4400' : LOCAL_HOST;
  const response = await server.app.request(
    `${base}${path}`,
    { headers: { host, cookie: who === 'phone' ? phoneCookie : SESSION_COOKIE } },
    { incoming: { socket: { remoteAddress: who === 'phone' ? '192.168.1.50' : '127.0.0.1' } } },
  );
  return (await response.json()) as Record<string, unknown>;
};

const asked = () => seen.filter((each) => each.path === '/v1/reports').length;

// A second service that is not there: a port that was free a moment ago.
async function unreachable(): Promise<() => void> {
  const url = env.OTEA_REPORTS_URL as string;
  const closed = createHttp();
  await new Promise<void>((done) => closed.listen(0, '127.0.0.1', done));
  env.OTEA_REPORTS_URL = `http://127.0.0.1:${(closed.address() as AddressInfo).port}`;
  await new Promise((done) => closed.close(done));
  return () => {
    env.OTEA_REPORTS_URL = url;
  };
}

describe('the way back', () => {
  it("lists the caller's own reports, and offline says what was last known and when", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_800_000_000_000);
    listed = [report(3, 'received'), report(2, 'done', '0.30.0'), { number: 1, title: 'x' }];
    expect(await get('/mine')).toEqual({ outcome: 'off' });
    await invite();
    seen.length = 0;
    const mine = {
      outcome: 'ok',
      at: 1_800_000_000_000,
      reports: [report(3, 'received'), report(2, 'done', '0.30.0')],
    };
    expect(await get('/mine', 'phone')).toEqual(mine);
    expect(await get('/mine')).toEqual(mine);
    expect(asked()).toBe(1);

    const back = await unreachable();
    vi.setSystemTime(1_800_000_000_000 + 60 * 60_000);
    expect(await get('/mine')).toEqual({ ...mine, outcome: 'offline' });
    back();

    // Another invitation on this computer has another list, never this one.
    await post('/invitation', { code: 'ZZZZ1234EFGH5678JKMN9PQRSTVW' });
    expect(await get('/mine')).toMatchObject({ outcome: 'ok', reports: [] });
  });

  it('reads no more of an answer than a list of fifty can need', async () => {
    await invite();
    const reports = Array.from({ length: 50 }, (_, i) => ({
      ...report(i + 1, 'done', '0.30.0'),
      title: '𝕏'.repeat(72),
    }));
    next = { status: 200, body: { reports } };
    expect(await get('/mine')).toMatchObject({ outcome: 'ok' });

    rmSync(join(home, MINE_FILE), { force: true });
    next = { status: 200, body: { reports: [], more: 'x'.repeat(70_000) } };
    expect(await get('/mine')).toEqual({ outcome: 'service', reports: [], at: null });
  });

  it('hides everything once the service says the invitation was revoked', async () => {
    await invite();
    listed = [report(2, 'done', '0.30.0')];
    expect((await get('/news')).news).not.toBeNull();
    next = { status: 401, body: { error: 'code_revoked' } };
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 60 * 60_000);

    expect(await get('/mine')).toEqual({ outcome: 'off' });
    expect(await state()).toEqual({ available: true, invited: false, revoked: true });
    expect(await get('/news')).toEqual({ news: null });
  });

  it('tells what the running version brings once, to desk and phone alike, after a restart too', async () => {
    await invite();
    listed = [
      report(5, 'done', '99.0.0'),
      report(4, 'done', OTEA_VERSION),
      report(3, 'done'),
      report(2, 'done', '0.1.0'),
      report(1, 'in_progress'),
    ];
    const news = {
      version: OTEA_VERSION,
      reports: [
        { number: 4, title: 'Report 4' },
        { number: 2, title: 'Report 2' },
      ],
    };
    expect(await get('/news')).toEqual({ news });
    expect(await get('/news', 'phone')).toEqual({ news });
    expect((await post('/news/told', { numbers: [4, 2] }, 'phone')).status).toBe(200);
    expect(await get('/news')).toEqual({ news: null });

    // A new server over the same home, as after a restart.
    const again = createServer(project, { token: TOKEN, env, machine });
    expect(await (await request(again, `${base}/news`)).json()).toEqual({ news: null });
    again.close();
  });

  it('says a version only once the running one reaches it, and once for each version', async () => {
    await invite();
    listed = [report(7, 'done', '0.40.0'), report(6, 'done', '0.41.0')];
    const found = vi.fn();
    expect(await reportNews(env, '0.39.0', found)).toBeNull();
    expect(await reportNews(env, '0.40.0', found)).toEqual({
      version: '0.40.0',
      reports: [{ number: 7, title: 'Report 7' }],
    });
    toldNews(env, '0.40.0', [7]);
    // Closed later, with a version already running: it waits for the next one.
    listed = [report(8, 'done', '0.40.0'), ...listed];
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + LOOK_EVERY_MS);
    expect(await reportNews(env, '0.40.0', found)).toBeNull();
    expect(await reportNews(env, '0.41.0', found)).toEqual({
      version: '0.41.0',
      reports: [
        { number: 8, title: 'Report 8' },
        { number: 6, title: 'Report 6' },
      ],
    });
  });

  it('looks rarely, never with no invitation or in CI, and a failure says nothing', async () => {
    const found = vi.fn();
    listed = [report(2, 'done', '0.1.0')];
    expect(await reportNews(env, '1.0.0', found)).toBeNull();
    await invite();
    seen.length = 0;
    expect(await reportNews({ ...env, CI: 'true' }, '1.0.0', found)).toBeNull();
    expect(asked()).toBe(0);

    const back = await unreachable();
    expect(await reportNews(env, '1.0.0', found)).toBeNull();
    back();
    // It failed a moment ago: not asked again yet.
    expect(await reportNews(env, '1.0.0', found)).toBeNull();
    expect(asked()).toBe(0);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + LOOK_EVERY_MS);
    // The daily look is behind the answer, and says so when it found something.
    expect(await reportNews(env, '1.0.0', found)).toBeNull();
    await vi.waitFor(() => expect(found).toHaveBeenCalledTimes(1));
    for (let i = 0; i < 3; i++) await reportNews(env, '1.0.0', found);
    expect(asked()).toBe(1);
  });
});

// What an agent runs is a command or a tool in its own process: none of them can load this.
it('is nowhere in what an agent can run', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const touches = ['../cli', '../mcp'].flatMap((folder) =>
    readdirSync(join(here, folder))
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .filter((name) =>
        /app\/reports|reports-service|core\/reports/.test(
          readFileSync(join(here, folder, name), 'utf8'),
        ),
      ),
  );
  expect(touches).toEqual([]);
});
