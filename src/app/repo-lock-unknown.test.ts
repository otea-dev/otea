// A lock the system would not let us look at for a moment is not a dead lock: only one that does not
// exist is. The failures are injected, they cannot be made to happen on demand.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCK_STALE_MS, type LockEnv, takeRepoLock } from './repo-lock.ts';

const failing: { call?: 'statSync' | 'readFileSync' | undefined; code: string } = { code: '' };

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const unless =
    (name: 'statSync' | 'readFileSync') =>
    (...args: unknown[]) => {
      if (failing.call === name && String(args[0]).endsWith('lock'))
        throw Object.assign(new Error(`${failing.code}: injected`), { code: failing.code });
      return (fs[name] as (...a: unknown[]) => unknown)(...args);
    };
  return { ...fs, statSync: unless('statSync'), readFileSync: unless('readFileSync') };
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'otea-lock-'));
});
afterEach(() => {
  failing.call = undefined;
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
    failing.call = call;
    failing.code = code;
    const taken = await takeRepoLock(dir, env);
    failing.call = undefined;
    expect(taken.kind).not.toBe('held');
    expect(readFileSync(join(dir, 'lock'), 'utf8')).toBe(theirs);
  });
});
