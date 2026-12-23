import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type OlderServer, startOlderServer } from '../../test/older-server.ts';
import { processAlive } from '../app/presence.ts';
import { ensureUiToken } from '../server/token.ts';
import {
  type Cli,
  cliAt,
  removeOnceReleased,
  type TempRepo,
  tempGitRepo,
  until,
} from './testing.ts';

// An upgrade finds the server of the version before still running. It cannot prove whose it is, so
// it is never given the key; it is still this home's, and the person is told what ends it.
describe('a server of an older Otea still running', () => {
  let repo: TempRepo;
  let interrupt: AbortController;
  let person: Cli;
  let older: OlderServer | undefined;
  const home = () => process.env.OTEA_HOME as string;
  const record = () => readFileSync(join(home(), 'serve.json'), 'utf8');

  beforeEach(async () => {
    repo = tempGitRepo();
    interrupt = new AbortController();
    person = cliAt(repo.dir, {}, interrupt.signal);
    mkdirSync(home(), { recursive: true });
    ensureUiToken(home());
    await person('init', '--local');
  });

  afterEach(async () => {
    interrupt.abort();
    older?.stop();
    older = undefined;
    rmSync(join(home(), 'serve.json'), { force: true });
    await removeOnceReleased(repo.dir);
  });

  it.each([
    ['npm', 'foreground', 'otea serve stop'],
    ['pnpm', 'daemon', 'otea serve stop'],
    ['desktop', 'desktop', 'otea serve stop --force'],
    ['npm', undefined, 'otea serve stop'],
  ] as const)('is not joined by a second one: %s, %s', async (install, owner, command) => {
    older = await startOlderServer(install, owner);
    const before = record();

    const served = await person('serve', '--port', '0', '--no-open');
    const started = await person('serve', 'start', '--port', '0', '--no-open');

    for (const ran of [served, started]) {
      expect(ran.code).not.toBe(0);
      expect(ran.err).toContain(command);
      expect(ran.err).toContain(`pid ${older.pid}`);
    }
    expect(record()).toBe(before);
    expect(processAlive(older.pid)).toBe(true);
  });

  it.each([
    ['npm', 'foreground'],
    ['pnpm', 'daemon'],
    ['pnpm', undefined],
    ['checkout', 'foreground'],
  ] as const)('is ended by serve stop: %s, %s', async (install, owner) => {
    older = await startOlderServer(install, owner);
    const { pid } = older;

    const stopped = await person('serve', 'stop');

    expect(stopped.code, stopped.err).toBe(0);
    expect(stopped.out).toContain(`Stopped otea serve (pid ${pid}`);
    const stoppedOne = older;
    await until(() => !stoppedOne.running(), 10_000);
  });

  it('that ends just as it is stopped counts as stopped', async () => {
    older = await startOlderServer('npm', 'daemon');
    const { pid } = older;
    const kill = process.kill.bind(process);
    const spy = vi.spyOn(process, 'kill').mockImplementation((id, signal) => {
      if (id !== pid || signal === 0) return kill(id, signal);
      kill(pid);
      throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
    });
    try {
      const stopped = await person('serve', 'stop');

      expect(stopped.code, stopped.err).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('is ended when the files it ran from are gone', async () => {
    older = await startOlderServer('pnpm', 'daemon');
    const { pid } = older;
    older.uninstall();

    const stopped = await person('serve', 'stop');

    expect(stopped.out, stopped.err).toContain(`Stopped otea serve (pid ${pid}`);
  });

  it('of the desktop app is ended only with --force', async () => {
    older = await startOlderServer('desktop', 'desktop');
    const { pid } = older;

    const refused = await person('serve', 'stop');
    expect(refused.code).toBe(7);
    expect(processAlive(pid)).toBe(true);

    const forced = await person('serve', 'stop', '--force');
    expect(forced.out, forced.err).toContain(`Stopped otea serve (pid ${pid}`);
  });

  // Where its command does not say which install it is, nothing is ended and nothing is hidden.
  it('that cannot be proven is kept and named, never said not to run', async () => {
    older = await startOlderServer('checkout', 'foreground', true);
    const before = record();

    const stopped = await person('serve', 'stop');

    expect(stopped.code).not.toBe(0);
    expect(stopped.out).not.toContain('No otea serve is running');
    expect(stopped.err).toContain(String(older.pid));
    expect(record()).toBe(before);
    expect(processAlive(older.pid)).toBe(true);
  });

  it('is named with the command that ends it by open', async () => {
    older = await startOlderServer('npm', 'foreground');
    const { port } = JSON.parse(record()) as { port: number };

    const opened = await person('open', '--port', String(port));

    expect(opened.code).not.toBe(0);
    expect(opened.err).toContain('otea serve stop');
  });
});
