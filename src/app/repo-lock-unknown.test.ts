// A lock the system would not let us look at for a moment is not a dead lock: only one that does not
// exist is. The failures are injected, they cannot be made to happen on demand.
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCK_STALE_MS, type LockEnv, takeRepoLock } from './repo-lock.ts';

type Call = 'statSync' | 'lstatSync' | 'readFileSync';
const failing: { calls: Call[]; code: string } = { calls: [], code: '' };

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  // The lock under its own name, or moved away as dead: the same file, as unreadable.
  const unless =
    (name: Call) =>
    (...args: unknown[]) => {
      if (failing.calls.includes(name) && /(lock|\.dead)$/.test(String(args[0])))
        throw Object.assign(new Error(`${failing.code}: injected`), { code: failing.code });
      return (fs[name] as (...a: unknown[]) => unknown)(...args);
    };
  return {
    ...fs,
    statSync: unless('statSync'),
    lstatSync: unless('lstatSync'),
    readFileSync: unless('readFileSync'),
  };
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'otea-lock-'));
});
afterEach(() => {
  failing.calls = [];
  rmSync(dir, { recursive: true, force: true });
});

const env: LockEnv = {
  pid: 4242,
  now: () => Date.now(),
  startOf: async () => 1000,
  alive: () => true,
};
// Another process's, noted long ago: only its file's own time says it still beats.
const theirs = JSON.stringify({
  pid: 99,
  start: 1000,
  at: Date.now() - 2 * LOCK_STALE_MS,
  token: 'theirs',
});

describe.each(['statSync', 'readFileSync'] as const)('a lock %s cannot look at', (call) => {
  it.each(['EPERM', 'EACCES', 'EBUSY', 'EIO', 'EMFILE'])('is not taken over (%s)', async (code) => {
    writeFileSync(join(dir, 'lock'), theirs);
    failing.calls = [call];
    failing.code = code;
    const taken = await takeRepoLock(dir, env);
    failing.calls = [];
    expect(taken.kind).not.toBe('held');
    expect(readFileSync(join(dir, 'lock'), 'utf8')).toBe(theirs);
  });
});

const old = (file: string) => {
  const then = new Date(Date.now() - 2 * LOCK_STALE_MS);
  utimesSync(file, then, then);
};

describe('a lock that stays unreadable', () => {
  it.each(['EACCES', 'EPERM', 'EIO', 'ELOOP'])(
    'is taken as dead once nobody touched it for long (%s)',
    async (code) => {
      writeFileSync(join(dir, 'lock'), theirs);
      old(join(dir, 'lock'));
      failing.calls = ['readFileSync', 'statSync'];
      failing.code = code;
      const taken = await takeRepoLock(dir, env);
      failing.calls = [];
      expect(taken.kind).toBe('held');
      expect(JSON.parse(readFileSync(join(dir, 'lock'), 'utf8')).pid).toBe(env.pid);
    },
  );

  it.each([
    ['was touched lately', ['readFileSync'], false],
    ['cannot even be looked up', ['readFileSync', 'statSync', 'lstatSync'], true],
  ] as const)('is refused while it %s, naming the file and what to do', async (_, calls, aged) => {
    writeFileSync(join(dir, 'lock'), theirs);
    if (aged) old(join(dir, 'lock'));
    failing.calls = [...calls];
    failing.code = 'EACCES';
    const taken = await takeRepoLock(dir, env);
    failing.calls = [];
    expect(taken).toMatchObject({ kind: 'failed' });
    const why = taken.kind === 'failed' ? taken.why : '';
    expect(why).toContain(join(dir, 'lock'));
    expect(why).toContain('delete that file');
    expect(readFileSync(join(dir, 'lock'), 'utf8')).toBe(theirs);
  });

  it('is still renewed by its own holder, who cannot read it either', async () => {
    const taken = await takeRepoLock(dir, env);
    if (taken.kind !== 'held') throw new Error('not taken');
    old(join(dir, 'lock'));
    failing.calls = ['readFileSync'];
    failing.code = 'EIO';
    taken.touch();
    // It cannot tell the lock is its own well enough to push by it.
    expect(taken.held()).toBe(false);
    failing.calls = [];
    expect(Date.now() - statSync(join(dir, 'lock')).mtimeMs).toBeLessThan(LOCK_STALE_MS);
  });
});
