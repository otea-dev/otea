import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { processAlive } from '../../src/app/presence.ts';
import { type OlderServer, startOlderServer } from '../../test/older-server.ts';
import { type Cli, type Connection, connect } from './server.ts';

// The app opening a folder after an update, with the server of the version before still running.
describe('the app with an older server of its home still running', () => {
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
  const home = () => process.env.OTEA_HOME as string;

  beforeEach(() => {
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

  it('ends the older one the app itself started, and serves', async () => {
    older = await startOlderServer('desktop', 'desktop');
    const { pid } = older;

    connection = await connect(cli, dir, 0);

    expect(processAlive(pid)).toBe(false);
    expect(connection.child?.pid).toBeDefined();
    expect((await fetch(`${new URL(connection.url).origin}/auth/proof?nonce=x`)).status).toBe(401);
  }, 60_000);

  it.each(['daemon', 'foreground'] as const)(
    'leaves a %s one alone and says what to do',
    async (owner) => {
      older = await startOlderServer('npm', owner);

      await expect(connect(cli, dir, 0)).rejects.toThrow('otea serve stop');

      expect(processAlive(older.pid)).toBe(true);
    },
    60_000,
  );
});
