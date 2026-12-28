import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { processAlive } from './presence.ts';
import { processStartAsync } from './process-start.ts';
import { LOCK_STALE_MS, type LockEnv, takeRepoLock } from './repo-lock.ts';

// The repository lock of the landing, with real processes: one that holds, one that is gone, one whose
// pid another program has now, and several that take over a dead one at the same moment.
const WORKER = fileURLToPath(new URL('../cli/repo-lock-worker.ts', import.meta.url));

describe('the repository lock', () => {
  let dir: string;
  const children: ReturnType<typeof spawn>[] = [];
  const lock = () => join(dir, 'lock');
  const env = (patch: Partial<LockEnv> = {}): LockEnv => ({
    pid: process.pid,
    now: Date.now,
    startOf: processStartAsync,
    alive: processAlive,
    waitMs: 0,
    pollMs: 10,
    ...patch,
  });
  const write = (body: object, ageMs = 0) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(lock(), JSON.stringify(body));
    const at = new Date(Date.now() - ageMs);
    utimesSync(lock(), at, at);
  };
  // A process that runs until the test ends.
  const alive = async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
    });
    children.push(child);
    const pid = child.pid ?? 0;
    const start = await processStartAsync(pid);
    return { pid, start };
  };

  beforeEach(() => {
    dir = join(mkdtempSync(join(tmpdir(), 'otea-lock-')), 'landing');
  });
  afterEach(() => {
    for (const child of children.splice(0)) child.kill();
    rmSync(join(dir, '..'), { recursive: true, force: true, maxRetries: 10 });
  });

  it('is one at a time: busy for another until the holder lets go, and says who holds it', async () => {
    const first = await takeRepoLock(dir, env());
    expect(first.kind).toBe('held');
    // Another process (the taker is written under its pid) asks while the first holds.
    const { pid } = await alive();
    const second = await takeRepoLock(dir, env({ pid }));
    expect(second).toMatchObject({ kind: 'busy', pid: process.pid });
    if (first.kind === 'held') first.release();
    expect(existsSync(lock())).toBe(false);
    expect((await takeRepoLock(dir, env())).kind).toBe('held');
  });

  it('waiting for a busy one ends, and the end says who holds it', async () => {
    const holder = await alive();
    write({ pid: holder.pid, start: holder.start, at: Date.now(), token: 'a' });
    const started = Date.now();
    const taken = await takeRepoLock(dir, env({ waitMs: 400 }));
    expect(taken).toMatchObject({ kind: 'busy', pid: holder.pid });
    expect(Date.now() - started).toBeGreaterThanOrEqual(350);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('takes over the lock of a process that is gone', async () => {
    write({ pid: 2_999_999, start: 1, at: Date.now(), token: 'gone' });
    expect((await takeRepoLock(dir, env())).kind).toBe('held');
  });

  it('takes over the lock of a pid that another program has now, even one that runs', async () => {
    const other = await alive();
    // The lock was written by a process of that pid that started an hour before the one running now.
    write({ pid: other.pid, start: (other.start ?? 0) - 3_600_000, at: Date.now(), token: 'old' });
    expect((await takeRepoLock(dir, env())).kind).toBe('held');
  });

  it('a holder that runs but beats no more is dead after its time', async () => {
    const hung = await alive();
    const long = LOCK_STALE_MS + 60_000;
    write({ pid: hung.pid, start: hung.start, at: Date.now() - long, token: 'hung' }, long);
    expect((await takeRepoLock(dir, env())).kind).toBe('held');
  });

  it('a holder that beats stays held, however old the lock', async () => {
    const holder = await alive();
    write({ pid: holder.pid, start: holder.start, at: Date.now() - 3 * LOCK_STALE_MS, token: 'b' });
    const taken = await takeRepoLock(dir, env());
    // It read «held» once on a busy Windows runner: what the system says of the holder, if it does again.
    const seen =
      taken.kind === 'busy'
        ? ''
        : `noted ${holder.start}, now ${await processStartAsync(holder.pid)}, runs ${processAlive(holder.pid)}`;
    expect(taken.kind, seen).toBe('busy');
  });

  it('several processes taking over one dead lock at once never hold it together', async () => {
    write({ pid: 2_999_999, start: 1, at: Date.now(), token: 'gone' }, LOCK_STALE_MS + 1000);
    const out = join(dir, '..', 'order.log');
    const runs = Array.from({ length: 6 }, () => {
      const child = spawn(
        process.execPath,
        ['--disable-warning=ExperimentalWarning', WORKER, dir, out, '3'],
        { stdio: 'ignore' },
      );
      children.push(child);
      return new Promise<number>((resume) => child.on('close', (code) => resume(code ?? -1)));
    });
    expect(await Promise.all(runs)).toEqual([0, 0, 0, 0, 0, 0]);
    const lines = readFileSync(out, 'utf8').split('\n').filter(Boolean);
    expect(lines.filter((line) => line.endsWith('in'))).toHaveLength(18);
    // In, then out of the same process, over and over: never two in.
    for (let i = 0; i < lines.length; i += 2) {
      const [pidIn, doIn] = (lines[i] ?? '').split(' ');
      const [pidOut, doOut] = (lines[i + 1] ?? '').split(' ');
      expect([doIn, doOut]).toEqual(['in', 'out']);
      expect(pidOut).toBe(pidIn);
    }
  }, 120_000);
});

// A lock moved away by a process that judged an older one dead at the very moment a live one was made
// cannot be told by its holder until it looks: `held()` is that look, asked before each push.
describe('a holder asks whether the lock is still its own', () => {
  it('says no once another process holds the name', async () => {
    const root = mkdtempSync(join(tmpdir(), 'otea-lock-held-'));
    const dir = join(root, 'landing');
    try {
      const taken = await takeRepoLock(dir, {
        pid: process.pid,
        now: Date.now,
        startOf: processStartAsync,
        alive: processAlive,
        waitMs: 0,
      });
      if (taken.kind !== 'held') throw new Error(taken.kind);
      expect(taken.held()).toBe(true);
      // Another process's lock takes the name (the race this look is for).
      rmSync(join(dir, 'lock'));
      writeFileSync(
        join(dir, 'lock'),
        JSON.stringify({ pid: 1, start: null, at: Date.now(), token: 'someone-else' }),
      );
      expect(taken.held()).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 10 });
    }
  });
});
