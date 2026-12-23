import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { processAlive } from '../../src/app/presence.ts';
import { OTEA_VERSION } from '../../src/cli/version.ts';
import { type OlderServer, startOlderServer } from '../../test/older-server.ts';
import { type AppServer, type Cli, type Connection, connect } from './server.ts';
import { realSyncPort } from './terminal-real.ts';

// The app opening a folder while a server of another version of its home is still running. It never
// attaches to it: the new files under an old server draw blank pages.
describe('the app with a server of another version running', () => {
  // The CLI as the app runs it, its person given: the test is not about who runs it.
  const cli: Cli = {
    command: process.execPath,
    args: [
      '--disable-warning=ExperimentalWarning',
      fileURLToPath(new URL('../../test/testing-main.ts', import.meta.url)),
    ],
  };
  let dir: string;
  let older: OlderServer | undefined;
  let connection: Connection | undefined;
  let asked: (string | undefined)[];
  const home = () => process.env.OTEA_HOME as string;
  const app = (answer: boolean): AppServer => ({
    version: OTEA_VERSION,
    instance: 'this-build',
    confirm: async (version) => {
      asked.push(version);
      return answer;
    },
    kept: (version) => `the ${version} server was kept: otea serve stop ends it`,
  });

  beforeEach(() => {
    asked = [];
    dir = mkdtempSync(join(tmpdir(), 'otea-desktop-older-'));
    mkdirSync(home(), { recursive: true });
    execFileSync(process.execPath, [...cli.args, 'init', '--local'], { cwd: dir });
  });

  afterEach(async () => {
    const child = connection?.child;
    if (child && child.exitCode === null) {
      const ended = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await ended;
    }
    connection = undefined;
    older?.stop();
    older = undefined;
    rmSync(join(home(), 'serve.json'), { force: true });
    rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
  });

  // Its own server, started after the other ended, is this version's and proves itself.
  const servesItself = async (replaced: OlderServer) => {
    await expect.poll(replaced.running, { timeout: 10_000 }).toBe(false);
    expect(connection?.child?.pid).toBeDefined();
    const origin = new URL(connection?.url ?? '').origin;
    expect((await fetch(`${origin}/auth/proof?nonce=x`)).status).toBe(401);
  };

  it.each([
    ['its own', 'desktop', 'desktop', undefined],
    ['a background one', 'npm', 'daemon', undefined],
    ['a background one that proves itself', 'npm', 'daemon', '0.9.2'],
  ] as const)(
    'replaces %s by itself',
    async (_what, install, owner, version) => {
      older = await startOlderServer(install, owner, false, version);

      connection = await connect(cli, dir, 0, app(false));

      expect(asked).toEqual([]);
      await servesItself(older);
    },
    60_000,
  );

  it.each([
    ['of an older Otea', undefined, '0.9.2'],
    ['that proves itself', '0.9.2', '0.9.2'],
    ['newer than the app', '99.0.0', '99.0.0'],
  ] as const)(
    'asks before ending a terminal’s %s',
    async (_what, proves, said) => {
      older = await startOlderServer('npm', 'foreground', false, proves);

      connection = await connect(cli, dir, 0, app(true));

      expect(asked).toEqual([said]);
      await servesItself(older);
    },
    60_000,
  );

  it.each([undefined, '0.9.2'])(
    'keeps a terminal’s one the person keeps, and never attaches to it (proves %s)',
    async (proves) => {
      older = await startOlderServer('npm', 'foreground', false, proves);

      await expect(connect(cli, dir, 0, app(false))).rejects.toThrow('otea serve stop');

      expect(processAlive(older.pid)).toBe(true);
    },
    60_000,
  );

  // What paired phones and bookmarks point at.
  it('takes the port of the one it replaces', async () => {
    older = await startOlderServer('npm', 'daemon');
    const { port } = older;

    connection = await connect(cli, dir, undefined, app(false));

    await servesItself(older);
    expect(new URL(connection.url).port).toBe(String(port));
  }, 60_000);

  // While the person is being asked, the server asked about may give way to another.
  it('ends only the server it asked about', async () => {
    older = await startOlderServer('npm', 'foreground', false, '0.9.2');
    const asked = older;
    let next: OlderServer | undefined;

    await expect(
      connect(cli, dir, 0, {
        ...app(true),
        confirm: async () => {
          asked.stop();
          next = older = await startOlderServer('npm', 'foreground', false, '0.9.2');
          return true;
        },
      }),
    ).rejects.toThrow('otea serve stop');

    expect(processAlive(next?.pid ?? 0)).toBe(true);
  }, 60_000);

  const syncPort = () =>
    realSyncPort({
      app: OTEA_VERSION,
      appBin: [],
      workDir: dir,
      enabled: () => true,
      setEnabled: () => {},
    });

  // What keeps the terminal's npm update from replacing the files under it (terminal-sync.ts).
  it('knows that a server of another version runs, for the terminal’s update', async () => {
    const port = syncPort();
    expect(await port.serverOfOther(OTEA_VERSION)).toBe(false);

    older = await startOlderServer('npm', 'foreground');

    expect(await port.serverOfOther(OTEA_VERSION)).toBe(true);
    expect(await port.serverOfOther('0.9.2')).toBe(false);
  }, 60_000);

  // The boot time kept on Linux was read while the clock was an hour fast.
  it.runIf(process.platform === 'linux')(
    'knows that server on Linux, however the clock stood when the boot time was kept',
    async () => {
      older = await startOlderServer('npm', 'foreground');
      const boot = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
      const btime = Number(/^btime (\d+)/m.exec(readFileSync('/proc/stat', 'utf8'))?.[1]);
      writeFileSync(join(home(), 'boot.json'), JSON.stringify({ boot, at: (btime + 3600) * 1000 }));

      expect(await syncPort().serverOfOther(OTEA_VERSION)).toBe(true);
    },
    60_000,
  );

  // Not on Linux, where a running recorded id is taken for the server (terminal-real.ts).
  it.skipIf(process.platform === 'linux')(
    'is not misled by a record whose process id another program has now',
    async () => {
      older = await startOlderServer('npm', 'foreground');
      // The record is from long before the process under its id started.
      const before = new Date(Date.now() - 3_600_000);
      utimesSync(join(home(), 'serve.json'), before, before);

      expect(await syncPort().serverOfOther(OTEA_VERSION)).toBe(false);
    },
    60_000,
  );

  it('attaches to a server of its own version', async () => {
    older = await startOlderServer('npm', 'foreground', false, OTEA_VERSION, true);

    connection = await connect(cli, dir, 0, app(false));

    expect(asked).toEqual([]);
    expect(connection.child).toBeUndefined();
    expect(processAlive(older.pid)).toBe(true);
  }, 60_000);
});
