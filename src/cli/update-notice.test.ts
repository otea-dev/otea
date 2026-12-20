import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from './run.ts';
import { answeredAtStored, askNow, isNewer, UPDATE_OFF_ENV } from './update-notice.ts';
import { OTEA_VERSION } from './version.ts';

const DAY = 24 * 60 * 60 * 1000;

describe('the notice of a newer otea', () => {
  let home: string;
  let calls: string[];

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-notice-'));
    calls = [];
  });

  afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 10 }));

  const registry =
    (answer: () => Promise<Response>): typeof fetch =>
    async (url) => {
      calls.push(String(url));
      return answer();
    };
  const latest = (version: string) => async () => Response.json({ version });

  // Runs `otea --version` as a person at a terminal would, with a registry stand-in.
  async function runOtea(
    fetcher: typeof fetch | undefined,
    { env = {}, terminal = true, argv = ['projects', 'list'] } = {},
  ) {
    let out = '';
    let err = '';
    const code = await run(argv, {
      cwd: home,
      env: { OTEA_HOME: home, ...env },
      signal: new AbortController().signal,
      openUrl: async () => {},
      stdout: { write: (chunk: string) => (out += chunk), isTTY: terminal },
      stderr: { write: (chunk: string) => (err += chunk) },
      ...(fetcher ? { fetch: fetcher } : {}),
    });
    return { code, out, err };
  }

  const cached = () => JSON.parse(readFileSync(join(home, 'update-check.json'), 'utf8'));

  it('prints one line when the registry has a newer version, and keeps the answer in the Otea home', async () => {
    const result = await runOtea(registry(latest('99.0.0')));

    expect(result.code).toBe(0);
    expect(result.err).toBe(
      `otea: otea 99.0.0 is available (you have ${OTEA_VERSION}): npm i -g @otea/cli, or update the desktop app. Set ${UPDATE_OFF_ENV}=1 to stop this check.\n`,
    );
    expect(calls).toEqual(['https://registry.npmjs.org/@otea%2Fcli/latest']);
    expect(cached().latest).toBe('99.0.0');
  });

  it('says nothing when this is the latest, or newer', async () => {
    expect((await runOtea(registry(latest(OTEA_VERSION)))).err).toBe('');
    rmSync(join(home, 'update-check.json'));
    expect((await runOtea(registry(latest('0.0.1')))).err).toBe('');
  });

  it('asks the registry once a day, whatever the commands in between', async () => {
    await runOtea(registry(latest('99.0.0')));
    const again = await runOtea(registry(latest('99.0.0')));

    expect(calls).toHaveLength(1);
    expect(again.err).toBe('');

    writeFileSync(
      join(home, 'update-check.json'),
      JSON.stringify({ checkedAt: Date.now() - DAY - 1000, latest: '1.0.0' }),
    );
    const next = await runOtea(registry(latest('99.0.0')));
    expect(calls).toHaveLength(2);
    expect(next.err).toContain('99.0.0 is available');
  });

  it('is silent offline, and the command is unaffected', async () => {
    const offline = registry(async () => {
      throw new TypeError('fetch failed');
    });

    const result = await runOtea(offline);

    expect(result.code).toBe(0);
    expect(result.err).toBe('');
    // A failed try is tried again in an hour, not at every command.
    const retry = Date.now() - DAY + 60 * 60 * 1000;
    expect(Math.abs(cached().checkedAt - retry)).toBeLessThan(10_000);
  });

  it('does not wait for a registry that never answers', async () => {
    const hung = registry(
      () =>
        new Promise<Response>(() => {
          // Never settles: only the timeout the command waits for ends the wait.
        }),
    );
    const started = Date.now();

    const result = await runOtea(hung);

    expect(result.code).toBe(0);
    expect(result.err).toBe('');
    // The registry never answers: only the command's own limit ends the wait.
    expect(Date.now() - started).toBeLessThan(20_000);
  }, 30_000);

  it('ignores an answer that is not a version', async () => {
    expect((await runOtea(registry(async () => Response.json({ version: 'latest' })))).err).toBe(
      '',
    );
    rmSync(join(home, 'update-check.json'));
    expect((await runOtea(registry(async () => new Response('no', { status: 500 })))).err).toBe('');
  });

  it.each([
    ['turned off', { env: { [UPDATE_OFF_ENV]: '1' } }],
    ['in CI', { env: { CI: 'true' } }],
    ['under --json', { argv: ['projects', 'list', '--json'] }],
    ['with no terminal (a pipe, an agent, a hook)', { terminal: false }],
    ['for the MCP server', { argv: ['mcp', '--help'] }],
    ['for uninstall', { argv: ['uninstall', '--dry-run'] }],
    ['for an agent that gave --as', { argv: ['projects', 'list', '--as', 'bob'] }],
    ['for an agent named in OTEA_AGENT', { env: { OTEA_AGENT: 'bob' } }],
    ['for an agent named in OTEA_AS', { env: { OTEA_AS: 'bob' } }],
  ])('never asks the registry %s', async (_, options) => {
    const result = await runOtea(registry(latest('99.0.0')), options);

    expect(result.err).not.toContain('is available');
    expect(calls).toEqual([]);
    expect(existsSync(join(home, 'update-check.json'))).toBe(false);
  });

  it('never makes an Otea home that is not there', async () => {
    const missing = join(home, 'not-made');

    const result = await runOtea(registry(latest('99.0.0')), { env: { OTEA_HOME: missing } });

    expect(result.err).toContain('99.0.0 is available');
    expect(existsSync(missing)).toBe(false);
  });

  it('never asks where no fetch is given, as in every other test', async () => {
    expect((await runOtea(undefined)).err).toBe('');
    expect(existsSync(join(home, 'update-check.json'))).toBe(false);
  });

  it('compares plain versions only', () => {
    expect(isNewer('0.2.0', '0.1.9')).toBe(true);
    expect(isNewer('1.0.0', '0.99.99')).toBe(true);
    expect(isNewer('0.1.1', '0.1.1')).toBe(false);
    expect(isNewer('0.1.0', '0.1.1')).toBe(false);
    expect(isNewer('1.0.0-rc.1', '0.1.1')).toBe(false);
  });

  // A build ahead of its release says so (0.8.0-dev): it is older than that release and than any
  // later one, and newer than the one before.
  it('reads a pre-release build as older than its release', () => {
    expect(isNewer('0.8.0', '0.8.0-dev')).toBe(true);
    expect(isNewer('0.9.0', '0.8.0-dev')).toBe(true);
    expect(isNewer('0.7.0', '0.8.0-dev')).toBe(false);
    expect(isNewer('0.8.0-dev', '0.8.0')).toBe(false);
  });
});

// What the registry was last heard to say is kept where the command and the desk both read it. Two
// of them at once, or a file that holds nonsense, must never make the desk say what is not so.
describe('the stored answer of the registry', () => {
  let home: string;
  const NOW = Date.UTC(2026, 11, 20, 14, 5);
  const file = () => join(home, 'update-check.json');
  const stored = () => JSON.parse(readFileSync(file(), 'utf8')) as Record<string, unknown>;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-stored-'));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true, maxRetries: 10 }));

  it('never rolls a newer answer back with an older one that was in flight', async () => {
    // While this look is on its way, another process stores a newer answer: whatever this one then
    // brings (a failure, or an older answer), the newer one stays.
    for (const answer of [
      () => new Response('', { status: 500 }),
      () => Response.json({ version: '0.12.0' }),
    ]) {
      const fetcher: typeof fetch = async () => answer();
      writeFileSync(
        file(),
        JSON.stringify({ checkedAt: NOW - 2 * DAY, latest: '0.11.0', answeredAt: NOW - 2 * DAY }),
      );
      const racing: typeof fetch = async (...args) => {
        writeFileSync(
          file(),
          JSON.stringify({ checkedAt: NOW, latest: '0.13.0', answeredAt: NOW + 10_000 }),
        );
        return fetcher(...args);
      };

      await askNow({ home, env: {}, fetch: racing, now: () => NOW });

      expect(stored()).toMatchObject({ latest: '0.13.0', answeredAt: NOW + 10_000 });
    }
  });

  it('writes the file whole: a temporary file renamed, none left over', async () => {
    await askNow({
      home,
      env: {},
      fetch: async () => Response.json({ version: '0.12.0' }),
      now: () => NOW,
    });

    expect(stored()).toMatchObject({ latest: '0.12.0', answeredAt: NOW });
    expect(readdirSync(home)).toEqual(['update-check.json']);
  });

  // A time out of any sane range is no time: it is read as none, so nothing is said of it.
  it.each([
    ['in the far future', Date.UTC(3000, 0, 1)],
    ['a minute and more ahead', Date.UTC(2026, 11, 20, 14, 10)],
    ['before the file existed', 5],
    ['negative', -1],
    ['the largest number there is', Number.MAX_VALUE],
  ])('reads a time %s as no time', (_name, answeredAt) => {
    writeFileSync(file(), JSON.stringify({ checkedAt: NOW, latest: '0.12.0', answeredAt }));
    expect(answeredAtStored(home, NOW)).toBeUndefined();
  });

  it('reads a sane time as it is', () => {
    writeFileSync(
      file(),
      JSON.stringify({ checkedAt: NOW, latest: '0.12.0', answeredAt: NOW - 5000 }),
    );
    expect(answeredAtStored(home, NOW)).toBe(NOW - 5000);
  });
});
