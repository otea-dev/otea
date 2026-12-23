import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listSessions } from '../../src/app/browser-sessions.ts';
import { withMachine } from '../../src/app/machine.ts';
import { OTEA_VERSION } from '../../src/cli/version.ts';
import { deleteBrowserSession } from '../../src/store/machine.ts';
import { type AppServer, type Cli, type Connection, connect, readUiToken } from './server.ts';

// The app signs in with a session of its own, through a single-use link: the home's key is not sent.
describe('the session of the app', () => {
  const cli: Cli = {
    command: process.execPath,
    args: [
      '--disable-warning=ExperimentalWarning',
      fileURLToPath(new URL('../../test/testing-main.ts', import.meta.url)),
    ],
  };
  let dir: string;
  let first: Connection | undefined;
  const home = () => process.env.OTEA_HOME as string;
  const app = (signedIn?: AppServer['signedIn']): AppServer => ({
    version: OTEA_VERSION,
    instance: 'this-build',
    confirm: async () => false,
    kept: () => 'kept',
    signedIn,
  });
  const sessions = () => withMachine(process.env, (db) => listSessions(db, Date.now()));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'otea-desktop-session-'));
    mkdirSync(home(), { recursive: true });
    execFileSync(process.execPath, [...cli.args, 'init', '--local'], { cwd: dir });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const child = first?.child;
    if (child && child.exitCode === null) {
      const ended = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await ended;
    }
    first = undefined;
    rmSync(join(home(), 'serve.json'), { force: true });
    rmSync(dir, { recursive: true, force: true, maxRetries: 20 });
  });

  it('is one, kept from one open to the next, and new once it has ended', async () => {
    const sent: string[] = [];
    const real = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      sent.push(`${String(input)} ${JSON.stringify(init?.headers ?? {})}`);
      return real(input, init);
    });

    first = await connect(cli, dir, 0, app());
    const held = { home: home(), cookie: first.cookie };
    const again = await connect(cli, dir, 0, app(held));

    expect(first.cookie).toMatch(/^otea_session_\d+=b[0-9a-f]{12}\./);
    expect(again.cookie).toBe(first.cookie);
    expect(sessions()).toMatchObject([{ browser: 'app' }]);

    const [{ id } = { id: '' }] = sessions();
    // Ended as a month unused ends it: nobody closes the app's.
    withMachine(process.env, (db) => deleteBrowserSession(db, id));
    const after = await connect(cli, dir, 0, app(held));

    expect(after.cookie).not.toBe(first.cookie);
    expect(sessions()).toHaveLength(1);
    const key = readUiToken(home()) as string;
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((request) => request.includes(key))).toEqual([]);
  });
});
