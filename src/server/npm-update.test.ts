import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pairDevice } from '../app/devices.ts';
import { UPDATE_OFF_ENV } from '../cli/update-notice.ts';
import type { Read } from '../core/whats-new.ts';
import { installedVia, NpmUpdate, npmDesk } from './npm-update.ts';
import { createServer, type OteaServer } from './server.ts';
import { anonymous, LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

const REGISTRY = 'https://registry.npmjs.org/@otea%2Fcli/latest';
const RELEASE = (v: string) =>
  `https://github.com/otea-dev/otea/releases/download/v${v}/whats-new.json`;
const DAY = 24 * 60 * 60 * 1000;

const notesText = (version: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    version,
    date: '2026-12-20',
    en: { title: 'T', news: [{ title: 'A', text: 'B.' }], fixes: ['F.'] },
    es: { title: 'T', news: [{ title: 'A', text: 'B.' }], fixes: ['F.'] },
    ...over,
  });

const dirs: string[] = [];
const servers: OteaServer[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});
const temp = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), `otea-npmup-${name}-`));
  dirs.push(dir);
  return dir;
};

// A pretend network: the registry says `latest`, a release holds a text for each version in `texts`.
function network(o: { latest?: () => Response; texts?: Record<string, string> } = {}) {
  const asked: string[] = [];
  const fetchIt = (async (url: string | URL | Request) => {
    const address = String(url);
    asked.push(address);
    if (address === REGISTRY)
      return o.latest?.() ?? new Response(JSON.stringify({ version: '0.12.0' }));
    for (const [version, text] of Object.entries(o.texts ?? {}))
      if (address === RELEASE(version)) return new Response(text);
    return new Response('', { status: 404 });
  }) as typeof fetch;
  return { fetchIt, asked };
}

function desk(
  o: {
    home?: string;
    version?: string;
    net?: ReturnType<typeof network>;
    env?: Record<string, string>;
    now?: () => number;
    words?: string;
    store?: unknown;
  } = {},
) {
  const home = o.home ?? temp('home');
  if (o.store !== undefined) writeFileSync(join(home, 'desk-update.json'), JSON.stringify(o.store));
  const net = o.net ?? network();
  const words = o.words ?? temp('words');
  const update = new NpmUpdate({
    home,
    version: o.version ?? '0.11.0',
    env: o.env ?? {},
    fetch: net.fetchIt,
    words,
    ...(o.now ? { now: o.now } : {}),
  });
  const server = createServer(memoryProject(), {
    token: TOKEN,
    lan: { addresses: ['192.168.1.24'] },
    npmUpdate: update,
  });
  servers.push(server);
  const phone = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  const call = (
    path: string,
    init: { method?: string; body?: unknown; from?: 'desk' | 'phone' } = {},
  ) => {
    const from = init.from ?? 'desk';
    const host = from === 'desk' ? LOCAL_HOST : '192.168.1.24:4400';
    return Promise.resolve(
      server.app.request(
        path,
        {
          method: init.method ?? 'GET',
          headers: {
            host,
            cookie: from === 'desk' ? SESSION_COOKIE : phone,
            ...(init.method === 'POST'
              ? { origin: `http://${host}`, 'content-type': 'application/json' }
              : {}),
          },
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        },
        { incoming: { socket: { remoteAddress: from === 'desk' ? '127.0.0.1' : '192.168.1.50' } } },
      ),
    );
  };
  // The first ask starts the look behind the page; it is waited for here so the next answer has it.
  const view = async () => {
    await call('/api/update');
    await update.settled();
    return (await call('/api/update')).json() as Promise<Record<string, any>>;
  };
  const told = async (version: string) => {
    await view();
    return (
      await call('/api/update/told', { method: 'POST', body: { version } })
    ).json() as Promise<Record<string, any>>;
  };
  return { home, net, update, server, call, view, told, words };
}

describe('where it tells and where it does not', () => {
  it('tells only the published package, running as itself, at a plain version', () => {
    expect(npmDesk({ version: '0.11.0', electron: undefined, checkout: false })).toBe(true);
    // Inside the desktop app (it has its own bridge: never two).
    expect(npmDesk({ version: '0.11.0', electron: '45.0.0', checkout: false })).toBe(false);
    // A checkout or a development run.
    expect(npmDesk({ version: '0.11.0', electron: undefined, checkout: true })).toBe(false);
    expect(npmDesk({ version: '0.12.0-dev', electron: undefined, checkout: false })).toBe(false);
  });

  it("tells the signed-in desk of this computer, in the one shape the app's bridge feeds", async () => {
    const d = desk();
    expect(await d.view()).toMatchObject({
      phase: 'link',
      current: '0.11.0',
      next: '0.12.0',
      npm: true,
      told: false,
      terminal: { state: 'idle' },
    });
  });

  it('answers no paired device and no one who is not signed in, and asks the registry for neither', async () => {
    const d = desk();
    const phone = await d.call('/api/update', { from: 'phone' });
    expect(phone.status).toBe(403);
    for (const path of ['/api/update/told', '/api/update/confirmed', '/api/update/words'])
      expect(
        (await d.call(path, { method: 'POST', body: { version: '0.12.0' }, from: 'phone' })).status,
      ).toBe(403);
    expect((await anonymous(d.server, '/api/update')).status).not.toBe(200);
    expect(d.net.asked).toEqual([]);
  });

  it('says `none` when this server does not tell (the desktop app, a checkout)', async () => {
    const server = createServer(memoryProject(), { token: TOKEN });
    servers.push(server);
    const response = await server.app.request('/api/update', {
      headers: { host: LOCAL_HOST, cookie: SESSION_COOKIE },
    });
    expect(await response.json()).toEqual({ none: true });
  });
});

describe('how it knows', () => {
  it('asks the registry once a day however many tabs ask, and keeps the answer where the command does', async () => {
    let clock = 1_000_000_000_000;
    const d = desk({ now: () => clock });
    await Promise.all([d.view(), d.view(), d.view()]);
    await d.view();
    expect(d.net.asked.filter((a) => a === REGISTRY)).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(d.home, 'update-check.json'), 'utf8'))).toMatchObject({
      latest: '0.12.0',
    });
    // A day later it looks again, once.
    clock += DAY + 1000;
    await d.update.view();
    await d.update.settled();
    await d.update.view();
    await d.update.settled();
    expect(d.net.asked.filter((a) => a === REGISTRY)).toHaveLength(2);
  });

  it("uses the command's stored answer of the day and makes no request at all", async () => {
    const home = temp('home');
    const now = 1_000_000_000_000;
    writeFileSync(
      join(home, 'update-check.json'),
      JSON.stringify({ checkedAt: now - 1000, latest: '0.13.0' }),
    );
    const d = desk({ home, now: () => now });
    expect(await d.view()).toMatchObject({ phase: 'link', next: '0.13.0' });
    expect(d.net.asked).toEqual([]);
  });

  it('is turned off by the same switch as the command, whatever is stored', async () => {
    const home = temp('home');
    writeFileSync(
      join(home, 'update-check.json'),
      JSON.stringify({ checkedAt: 1, latest: '0.13.0' }),
    );
    const d = desk({ home, env: { [UPDATE_OFF_ENV]: '1' } });
    expect(await d.view()).toMatchObject({ phase: 'none' });
    expect((await d.view()).next).toBeUndefined();
    expect(d.net.asked).toEqual([]);
  });

  it.each([
    ['not a version', JSON.stringify({ version: '0.12.0-beta.1' })],
    ['markup', JSON.stringify({ version: '<img src=x onerror=alert(1)>' })],
    ['a number', JSON.stringify({ version: 12 })],
    ['a path', JSON.stringify({ version: '../../0.12.0' })],
    ['empty', JSON.stringify({ version: '' })],
    ['no version', JSON.stringify({})],
    ['html', '<html>captive portal</html>'],
    ['older', JSON.stringify({ version: '0.10.0' })],
    ['equal', JSON.stringify({ version: '0.11.0' })],
  ])('reads a strange answer (%s) as nothing and says nothing', async (_name, body) => {
    const d = desk({ net: network({ latest: () => new Response(body) }) });
    const v = await d.view();
    expect(v.phase).toBe('none');
    expect(v.next).toBeUndefined();
  });

  it('says nothing when the registry fails, and keeps what it knew', async () => {
    for (const latest of [
      () => new Response('', { status: 500 }),
      () => {
        throw new Error('offline');
      },
    ]) {
      const d = desk({ net: network({ latest }) });
      expect((await d.view()).phase).toBe('none');
    }
  });
});

describe('a page never waits for the registry', () => {
  it('answers at once what is known while the look goes on behind it', async () => {
    const hang = network({ latest: () => new Promise<Response>(() => {}) as unknown as Response });
    const d = desk({ net: hang });
    const answer = await Promise.race([
      d.call('/api/update').then((r) => r.json() as Promise<{ phase: string }>),
      new Promise<'waited'>((done) => setTimeout(() => done('waited'), 700)),
    ]);
    expect(answer).toMatchObject({ phase: 'none' });
    expect(hang.asked).toEqual([REGISTRY]);
  });

  it('with no Otea home, where nothing can be kept, looks once a day and not every ten minutes', async () => {
    let clock = 1_000_000_000_000;
    const d = desk({ home: join(tmpdir(), 'otea-no-such-home-xyz'), now: () => clock });
    await d.update.view();
    await d.update.settled();
    clock += 11 * 60_000;
    await d.update.view();
    await d.update.settled();
    expect(d.net.asked.filter((a) => a === REGISTRY)).toHaveLength(1);
    clock += DAY;
    await d.update.view();
    await d.update.settled();
    expect(d.net.asked.filter((a) => a === REGISTRY)).toHaveLength(2);
  });

  it('is not asked in CI, as the command is not', async () => {
    const d = desk({ env: { CI: 'true' } });
    expect(await d.view()).toMatchObject({ phase: 'none' });
    expect(d.net.asked).toEqual([]);
  });
});

describe('a server that has just started', () => {
  it('answers what the stored check knows at once, not «none» while it looks, and the registry may hang', async () => {
    const home = temp('home');
    const now = 1_000_000_000_000;
    writeFileSync(
      join(home, 'update-check.json'),
      JSON.stringify({ checkedAt: now - DAY - 1000, latest: '0.13.0' }),
    );
    const hang = network({ latest: () => new Promise<Response>(() => {}) as unknown as Response });
    const d = desk({ home, net: hang, now: () => now });
    // The very first answer, before any look has ended: still the newer version, told or not.
    expect(await (await d.call('/api/update')).json()).toMatchObject({
      phase: 'link',
      next: '0.13.0',
    });
  });

  it('keeps the newer version when the registry cannot be reached, and says none only if the stored check is off', async () => {
    const home = temp('home');
    writeFileSync(
      join(home, 'update-check.json'),
      JSON.stringify({ checkedAt: 1, latest: '0.13.0' }),
    );
    const down = desk({ home, net: network({ latest: () => new Response('', { status: 500 }) }) });
    expect(await down.view()).toMatchObject({ phase: 'link', next: '0.13.0' });
    const off = desk({ home, env: { [UPDATE_OFF_ENV]: '1' } });
    expect((await (await off.call('/api/update')).json()) as { phase: string }).toMatchObject({
      phase: 'none',
    });
  });
});

describe('how it was installed', () => {
  it('is read from where it runs: volta, pnpm, yarn, else npm', () => {
    expect(
      installedVia('C:\\Users\\a\\AppData\\Local\\Volta\\tools\\image\\packages\\@otea\\cli\\lib'),
    ).toBe('volta');
    expect(installedVia('/home/a/.volta/tools/image/packages/@otea/cli/lib/x.js')).toBe('volta');
    expect(
      installedVia('/home/a/.local/share/pnpm/global/5/node_modules/@otea/cli/dist/x.js'),
    ).toBe('pnpm');
    expect(
      installedVia('C:\\Users\\a\\AppData\\Local\\pnpm\\global\\5\\node_modules\\@otea\\cli'),
    ).toBe('pnpm');
    expect(installedVia('/home/a/.config/yarn/global/node_modules/@otea/cli/dist/x.js')).toBe(
      'yarn',
    );
    expect(installedVia('/usr/local/lib/node_modules/@otea/cli/dist/cli/x.js')).toBe('npm');
    expect(installedVia('')).toBe('npm');
    // A folder that only has the name is not the tool's layout.
    expect(installedVia('/home/me/pnpm-notes/node_modules/@otea/cli/x.js')).toBe('npm');
    expect(installedVia('/home/me/pnpm/projects/node_modules/@otea/cli/x.js')).toBe('npm');
    expect(installedVia('/srv/yarn/apps/x/node_modules/@otea/cli/x.js')).toBe('npm');
    expect(installedVia('/data/volta/stuff/node_modules/@otea/cli/x.js')).toBe('npm');
    expect(installedVia('/opt/.volta/other/node_modules/@otea/cli/x.js')).toBe('npm');
  });

  it("is in the view, for the window to give that tool's command", async () => {
    const home = temp('home');
    const update = new NpmUpdate({
      home,
      version: '0.11.0',
      env: {},
      fetch: network().fetchIt,
      words: temp('w'),
      via: 'pnpm',
    });
    await update.view();
    await update.settled();
    expect(await update.view()).toMatchObject({ npm: true, via: 'pnpm' });
  });
});

describe('once per version', () => {
  it('is told once over two tabs and a restart: one claims it, the others and the next start do not', async () => {
    const home = temp('home');
    const first = desk({ home });
    const [a, b] = await Promise.all([first.told('0.12.0'), first.told('0.12.0')]);
    expect([a.claimed, b.claimed].sort()).toEqual([false, true]);
    expect(await first.view()).toMatchObject({ told: true });
    // The server starts again over the same home: the same stored memory.
    const second = desk({ home });
    expect(await second.view()).toMatchObject({ told: true });
    expect((await second.told('0.12.0')).claimed).toBe(false);
  });

  it('is not told for a version the server has not found', async () => {
    const d = desk();
    expect((await d.told('0.99.0')).claimed).toBe(false);
    expect((await d.view()).told).toBe(false);
  });

  it('a newer version after the first was dismissed is a new thing to tell', async () => {
    let clock = 1_000_000_000_000;
    let latest = '0.12.0';
    const home = temp('home');
    const net = network({ latest: () => new Response(JSON.stringify({ version: latest })) });
    const d = desk({ home, net, now: () => clock });
    expect((await d.told('0.12.0')).claimed).toBe(true);
    latest = '0.13.0';
    clock += DAY + 1000;
    await d.update.view();
    await d.update.settled();
    const v = await d.update.view();
    expect(v).toMatchObject({ next: '0.13.0', told: false });
    expect((await d.told('0.13.0')).claimed).toBe(true);
  });
});

describe('after they update', () => {
  it('says «updated» when an older version served before, from what is stored, and once', async () => {
    const d = desk({
      store: { ran: '0.10.0' },
      net: network({ latest: () => new Response(JSON.stringify({ version: '0.11.0' })) }),
    });
    expect(await d.view()).toMatchObject({ phase: 'none', updated: { from: '0.10.0' } });
    await d.call('/api/update/confirmed', { method: 'POST', body: {} });
    expect((await d.view()).updated).toBeUndefined();
    // And after a restart, still not again.
    const next = desk({ home: d.home });
    expect((await next.view()).updated).toBeUndefined();
  });

  it('never guesses: a store with nothing about what ran, or none at all, says nothing', async () => {
    for (const store of [
      undefined,
      {},
      { told: '0.9.0' },
      { ran: 'latest' },
      'junk',
      { ran: '0.12.0' },
    ]) {
      const d = desk({ ...(store === undefined ? {} : { store }) });
      expect((await d.view()).updated, JSON.stringify(store)).toBeUndefined();
    }
  });

  it('shows the words packed with the package for the version that runs', async () => {
    const words = temp('words');
    writeFileSync(join(words, '0.11.0.json'), notesText('0.11.0'));
    const d = desk({ words });
    expect((await d.view()).now).toMatchObject({ state: 'ok', notes: { version: '0.11.0' } });
  });
});

describe('the words of the new version', () => {
  it('are read from its release only when the window is opened, once, by the one reader', async () => {
    const net = network({ texts: { '0.12.0': notesText('0.12.0') } });
    const d = desk({ net });
    expect((await d.view()).notes).toEqual({ state: 'loading' });
    expect(net.asked).toEqual([REGISTRY]);
    const opened = (await (
      await d.call('/api/update/words', { method: 'POST', body: {} })
    ).json()) as { notes: unknown };
    expect(opened.notes).toMatchObject({ state: 'ok', notes: { version: '0.12.0' } });
    await d.call('/api/update/words', { method: 'POST', body: {} });
    expect(net.asked.filter((a) => a === RELEASE('0.12.0'))).toHaveLength(1);
  });

  it('say «missing» when the release has none, or one that is not the fixed shape or another version', async () => {
    const bad = [
      undefined,
      notesText('0.12.0', {
        en: { title: '<b>x</b>', news: [{ title: 'a', text: 'b' }], fixes: [] },
      }),
      notesText('0.13.0'),
      '{"not":"it"}',
      'x'.repeat(13_000),
    ];
    for (const text of bad) {
      const d = desk({ net: network({ texts: text === undefined ? {} : { '0.12.0': text } }) });
      const opened = (await (
        await d.call('/api/update/words', { method: 'POST', body: {} })
      ).json()) as { notes: unknown };
      expect(opened.notes).toEqual({ state: 'missing' });
    }
  });
});

// The command installs the latest there is, which may be newer than the one heard of this morning:
// opening the window, or copying the command, looks again, so the version named is the one installed.
describe('the window looks again', () => {
  const words = async (d: ReturnType<typeof desk>) =>
    (await d.call('/api/update/words', { method: 'POST', body: {} })).json() as Promise<
      Record<string, any>
    >;
  const released = (latest: () => string) =>
    network({
      latest: () => new Response(JSON.stringify({ version: latest() })),
      texts: Object.fromEntries(
        ['0.12.0', '0.13.0', '0.14.0'].map((v) => [v, notesText(v)] as const),
      ),
    });

  it('names the version there is now, with a small wait between two looks', async () => {
    let clock = 1_700_000_000_000;
    let latest = '0.12.0';
    const net = released(() => latest);
    const d = desk({ net, now: () => clock });
    await d.view();
    latest = '0.14.0';
    // Just asked: the answer in hand is fresh enough.
    expect(await words(d)).toMatchObject({ next: '0.12.0' });
    clock += 61_000;
    const opened = await words(d);
    expect(opened).toMatchObject({ next: '0.14.0', notes: { notes: { version: '0.14.0' } } });
    expect(net.asked.filter((a) => a === REGISTRY)).toHaveLength(2);
  });

  it('says it could not look, so no number is promised', async () => {
    let clock = 1_700_000_000_000;
    let down = false;
    const d = desk({
      now: () => clock,
      net: network({
        latest: () => {
          if (down) throw new Error('offline');
          return new Response(JSON.stringify({ version: '0.12.0' }));
        },
      }),
    });
    await d.view();
    down = true;
    clock += 61_000;
    expect(await words(d)).toMatchObject({ next: '0.12.0', lookFailed: true });
  });

  // The stored answer is from before the failure: reading it again is no answer.
  it('keeps saying it could not look, and a failed ask counts for the wait too', async () => {
    let clock = 1_700_000_000_000;
    let down = false;
    const net = network({
      latest: () => {
        if (down) throw new Error('offline');
        return new Response(JSON.stringify({ version: '0.12.0' }));
      },
    });
    const d = desk({ now: () => clock, net });
    await d.view();
    down = true;
    clock += 61_000;
    await words(d);
    // Ten minutes on the desk looks at the stored answer again.
    clock += 11 * 60_000;
    expect(await d.view()).toMatchObject({ lookFailed: true });
    await words(d);
    const asked = net.asked.filter((a) => a === REGISTRY).length;
    clock += 30_000;
    await words(d);
    expect(net.asked.filter((a) => a === REGISTRY)).toHaveLength(asked);
    expect(await d.view()).toMatchObject({ lookFailed: true });
  });

  it('asks no one with the check turned off', async () => {
    const d = desk({ env: { [UPDATE_OFF_ENV]: '1' } });
    await words(d);
    expect(d.net.asked).toEqual([]);
  });

  it('tells every version in between, from the releases and, after, from the package', async () => {
    const net = released(() => '0.14.0');
    const feed = ['0.14.0', '0.13.0', '0.12.0', '0.11.0']
      .map((v) => `<link href="https://github.com/otea-dev/otea/releases/tag/v${v}"/>`)
      .join('');
    const fetchIt = (async (url: string | URL | Request, init?: RequestInit) =>
      String(url).endsWith('releases.atom')
        ? new Response(feed)
        : net.fetchIt(url, init)) as typeof fetch;
    const d = desk({ net: { fetchIt, asked: net.asked } });
    await d.view();
    expect((await words(d)).notesEarlier.list.map((e: { version: string }) => e.version)).toEqual([
      '0.13.0',
      '0.12.0',
    ]);

    const packed = temp('words');
    for (const v of ['0.11.0', '0.12.0', '0.13.0', '0.14.0'])
      writeFileSync(join(packed, `${v}.json`), notesText(v));
    const after = desk({ words: packed, version: '0.14.0', store: { ran: '0.11.0' } });
    expect((await after.view()).nowEarlier.list.map((e: { version: string }) => e.version)).toEqual(
      ['0.13.0', '0.12.0'],
    );
  });
});

describe('what the page may send', () => {
  it('takes only a short version string for told', async () => {
    const d = desk();
    for (const body of [{}, { version: 12 }, { version: 'x'.repeat(40) }, 'junk']) {
      const r = await d.call('/api/update/told', { method: 'POST', body });
      expect(r.status).toBe(400);
    }
  });
});

// «Buscar actualizaciones»: the person asks, and the look skips the answer of the day (a person asked),
// keeps what it heard where the command keeps it, and is one request however many clicks.
describe('a look the person asks for', () => {
  const look = (d: ReturnType<typeof desk>, from: 'desk' | 'phone' = 'desk') =>
    d.call('/api/update/look', { method: 'POST', from });
  const NOW = 1_700_000_000_000;

  it('is offered where the check is allowed, and nowhere else', async () => {
    expect(await desk().view()).toMatchObject({ look: true });
    // OTEA_NO_UPDATE_CHECK stops every request to the registry, a person's too: no button.
    expect(await desk({ env: { [UPDATE_OFF_ENV]: '1' } }).view()).not.toHaveProperty('look');
    expect(await desk({ env: { CI: 'true' } }).view()).not.toHaveProperty('look');
  });

  it('asks the registry even when the answer of the day is stored, and stores what it heard', async () => {
    const home = temp('home');
    writeFileSync(
      join(home, 'update-check.json'),
      JSON.stringify({ checkedAt: NOW - 1000, latest: '0.11.0', answeredAt: NOW - 1000 }),
    );
    let clock = NOW;
    const d = desk({ home, now: () => clock, net: network() });
    await d.view();
    expect(d.net.asked).toEqual([]);

    clock = NOW + 60_000;
    const answered = (await (await look(d)).json()) as Record<string, any>;

    expect(d.net.asked).toEqual([REGISTRY]);
    expect(answered).toMatchObject({ phase: 'link', next: '0.12.0', checkedAt: clock });
    expect(answered).not.toHaveProperty('looking');
    expect(JSON.parse(readFileSync(join(home, 'update-check.json'), 'utf8'))).toMatchObject({
      latest: '0.12.0',
      answeredAt: clock,
    });
  });

  it('several quick clicks make one request', async () => {
    const d = desk({ now: () => NOW });
    await Promise.all([look(d), look(d), look(d), look(d)]);
    expect(d.net.asked.filter((a) => a === REGISTRY)).toHaveLength(1);
  });

  it('says it is looking while the registry has not answered', async () => {
    let release: (r: Response) => void = () => {};
    const slow = network({
      latest: () => new Promise<Response>((done) => (release = done)) as unknown as Response,
    });
    const d = desk({ net: slow, now: () => NOW });
    const asked = look(d);
    await new Promise((done) => setTimeout(done, 30));
    const during = (await (await d.call('/api/update')).json()) as Record<string, any>;
    expect(during).toMatchObject({ looking: true });
    release(new Response(JSON.stringify({ version: '0.11.0' })));
    await asked;
    const after = (await (await d.call('/api/update')).json()) as Record<string, any>;
    expect(after).not.toHaveProperty('looking');
    expect(after).toMatchObject({ phase: 'none', checkedAt: NOW });
  });

  // The latest version is never said after a look that did not answer.
  // The desk's own look in the background and a press are one look at a time: the press joins it, so
  // there is one request, one answer, and «looking» ends once, when that answer is in.
  it('a press during the look the desk makes by itself joins it', async () => {
    let release: (r: Response) => void = () => {};
    const slow = network({
      latest: () => new Promise<Response>((done) => (release = done)) as unknown as Response,
    });
    const d = desk({ net: slow, now: () => NOW });

    void d.call('/api/update');
    await new Promise((done) => setTimeout(done, 30));
    const pressed = look(d);
    await new Promise((done) => setTimeout(done, 30));
    expect(slow.asked.filter((a) => a === REGISTRY)).toHaveLength(1);
    expect(await (await d.call('/api/update')).json()).toMatchObject({ looking: true });

    release(new Response(JSON.stringify({ version: '0.12.0' })));
    const answered = (await (await pressed).json()) as Record<string, any>;

    expect(slow.asked.filter((a) => a === REGISTRY)).toHaveLength(1);
    expect(answered).toMatchObject({ phase: 'link', next: '0.12.0', checkedAt: NOW });
    expect(answered).not.toHaveProperty('looking');
    expect(answered).not.toHaveProperty('lookFailed');
  });

  it('a look by itself that fails does not clear the «looking» of a press that follows it', async () => {
    let down = true;
    const d = desk({
      now: () => NOW,
      net: network({
        latest: () => {
          if (down) throw new Error('offline');
          return new Response(JSON.stringify({ version: '0.12.0' }));
        },
      }),
    });
    await d.view();
    expect(await (await d.call('/api/update')).json()).toMatchObject({ lookFailed: true });
    down = false;

    const answered = (await (await look(d)).json()) as Record<string, any>;

    expect(answered).toMatchObject({ phase: 'link', checkedAt: NOW });
    expect(answered).not.toHaveProperty('lookFailed');
  });

  it('says the look failed when the registry does not answer, and keeps the last that did', async () => {
    const home = temp('home');
    writeFileSync(
      join(home, 'update-check.json'),
      JSON.stringify({ checkedAt: NOW - 1000, latest: '0.11.0', answeredAt: NOW - 1000 }),
    );
    let down = false;
    const d = desk({
      home,
      now: () => NOW,
      net: network({
        latest: () => {
          if (down) throw new Error('offline');
          return new Response(JSON.stringify({ version: '0.11.0' }));
        },
      }),
    });
    await d.view();
    down = true;
    const failed = (await (await look(d)).json()) as Record<string, any>;
    expect(failed).toMatchObject({ lookFailed: true, checkedAt: NOW - 1000 });
    expect(failed).not.toHaveProperty('looking');
    down = false;
    const again = (await (await look(d)).json()) as Record<string, any>;
    expect(again).not.toHaveProperty('lookFailed');
    expect(again).toMatchObject({ checkedAt: NOW });
  });

  it('tells the time of the answer the command or the daily look stored', async () => {
    const home = temp('home');
    writeFileSync(
      join(home, 'update-check.json'),
      JSON.stringify({ checkedAt: NOW - 5000, latest: '0.11.0', answeredAt: NOW - 5000 }),
    );
    expect(await desk({ home, now: () => NOW }).view()).toMatchObject({ checkedAt: NOW - 5000 });
  });

  it('is the signed-in desk of this computer alone, and does nothing with the check turned off', async () => {
    const phone = desk();
    expect((await look(phone, 'phone')).status).toBe(403);
    expect(phone.net.asked).toEqual([]);

    const off = desk({ env: { [UPDATE_OFF_ENV]: '1' } });
    expect(await (await look(off)).json()).toMatchObject({ phase: 'none' });
    expect(off.net.asked).toEqual([]);
  });

  it('says `none` when this server does not tell (the desktop app, a checkout)', async () => {
    const server = createServer(memoryProject(), { token: TOKEN });
    servers.push(server);
    const response = await server.app.request('/api/update/look', {
      method: 'POST',
      headers: {
        host: LOCAL_HOST,
        cookie: SESSION_COOKIE,
        origin: `http://${LOCAL_HOST}`,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    expect(await response.json()).toEqual({ none: true });
  });
});
