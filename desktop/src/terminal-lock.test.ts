import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LOCK_MAX_AGE_MS, type LockEnv, lockDir, takeLock } from './terminal-lock.ts';

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) {
    try {
      chmodSync(dir, 0o700);
    } catch {
      // Already gone.
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});

const NOW = 1_800_000_000_000;
function env(over: Partial<LockEnv> = {}): LockEnv & { dir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'otea-lock-'));
  roots.push(dir);
  return {
    dir,
    pid: 4242,
    now: () => NOW,
    // This process started at 1000; the one under pid 777 at 5000; nobody else is known.
    startOf: async (pid) => (pid === 4242 ? 1000 : pid === 777 ? 5000 : undefined),
    alive: (pid) => pid === 4242 || pid === 777,
    ...over,
  };
}
const files = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.lock'));
const holder = async (dir: string, content: unknown) => {
  writeFileSync(join(dir, await lockName(dir)), JSON.stringify(content));
};
// The lock file the module made for '/p': found by taking and releasing once.
async function lockName(dir: string): Promise<string> {
  const e = env({ dir });
  const got = await takeLock('/p', e);
  const name = files(dir)[0] ?? '';
  if (got.kind === 'held') got.release();
  return name;
}

describe('where the lock lives', () => {
  it('is `locks/` inside an existing Otea home, and never makes the home where there is none', async () => {
    const root = mkdtempSync(join(tmpdir(), 'otea-lockhome-'));
    roots.push(root);
    const fallback = join(root, 'userData');
    mkdirSync(fallback);
    // No home: the app's own data folder is used, and no home is made.
    const none = join(root, 'no-home');
    expect(lockDir({ OTEA_HOME: none }, fallback)).toBe(join(fallback, 'locks'));
    const got = await takeLock('/p', { ...env(), dir: lockDir({ OTEA_HOME: none }, fallback) });
    expect(got.kind).toBe('held');
    expect(existsSync(none)).toBe(false);
    // A home that is there: its `locks/`.
    const home = join(root, 'home');
    mkdirSync(home);
    expect(lockDir({ OTEA_HOME: home }, fallback)).toBe(join(home, 'locks'));
  });

  it('does not make parents: with no folder to hold `locks/` it is `failed`', async () => {
    const root = mkdtempSync(join(tmpdir(), 'otea-lockparent-'));
    roots.push(root);
    const got = await takeLock('/p', { ...env(), dir: join(root, 'missing', 'locks') });
    expect(got.kind).toBe('failed');
    expect(existsSync(join(root, 'missing'))).toBe(false);
  });
});

describe('the lock of one install per prefix', () => {
  it('is taken, says who holds it, and is gone when released', async () => {
    const e = env();
    const got = await takeLock('/p', e);
    expect(got.kind).toBe('held');
    const [name] = files(e.dir);
    expect(JSON.parse(readFileSync(join(e.dir, name ?? ''), 'utf8'))).toMatchObject({
      pid: 4242,
      start: 1000,
      at: NOW,
    });
    if (got.kind === 'held') got.release();
    expect(files(e.dir)).toEqual([]);
    // Never a half-written file left beside it.
    expect(readdirSync(e.dir)).toEqual([]);
  });

  it('is refused while a live holder, known by pid and start time, has it', async () => {
    const e = env();
    await holder(e.dir, { pid: 777, start: 5000, at: NOW - 1000 });
    expect((await takeLock('/p', e)).kind).toBe('busy');
  });

  it('is taken over from a holder that is gone', async () => {
    const e = env();
    await holder(e.dir, { pid: 999, start: 5000, at: NOW - 1000 });
    expect((await takeLock('/p', e)).kind).toBe('held');
  });

  it('is taken over when the pid is used again by another program (another start time)', async () => {
    const e = env();
    await holder(e.dir, { pid: 777, start: 1234, at: NOW - 1000 });
    expect((await takeLock('/p', e)).kind).toBe('held');
  });

  it('is taken over from a planted file: not JSON, the wrong shape, or a holder that is not running', async () => {
    for (const planted of [
      'not json',
      '{}',
      '[]',
      '{"pid":"x","start":1,"at":1}',
      '{"pid":-1,"start":1,"at":' + NOW + '}',
    ]) {
      const e = env();
      const name = await lockName(e.dir);
      writeFileSync(join(e.dir, name), planted);
      expect((await takeLock('/p', e)).kind, planted).toBe('held');
    }
  });

  it('is taken over when it is older than the longest install could last, even if the holder lives', async () => {
    const e = env();
    await holder(e.dir, { pid: 777, start: 5000, at: NOW - LOCK_MAX_AGE_MS - 1 });
    expect((await takeLock('/p', e)).kind).toBe('held');
    // A date in the future is no date at all.
    const f = env();
    await holder(f.dir, { pid: 777, start: 5000, at: NOW + LOCK_MAX_AGE_MS * 3 });
    expect((await takeLock('/p', f)).kind).toBe('held');
  });

  it('with the holder alive and its start unreadable, holds until it is old', async () => {
    const e = env({ startOf: async (pid) => (pid === 4242 ? 1000 : undefined) });
    await holder(e.dir, { pid: 777, start: 5000, at: NOW - 1000 });
    expect((await takeLock('/p', e)).kind).toBe('busy');
  });

  it('never stands without its holder: a kill between the two writes leaves only a temp file, which is no lock', async () => {
    const e = env();
    mkdirSync(e.dir, { recursive: true });
    // What a kill right after the temp file was written leaves.
    writeFileSync(
      join(e.dir, 'abc.4242.deadbeef.tmp'),
      JSON.stringify({ pid: 4242, start: 1000, at: NOW }),
    );
    expect((await takeLock('/p', e)).kind).toBe('held');
  });

  it('never throws: a folder that cannot be made is `failed`', async () => {
    const blocked = env();
    writeFileSync(join(blocked.dir, 'file'), 'x');
    expect(
      (await takeLock('/p', { ...blocked, dir: join(blocked.dir, 'file', 'inside') })).kind,
    ).toBe('failed');
  });

  it('takes over a stale lock that is a folder with something in it: moved away, never deleted, never a throw', async () => {
    const stuck = env();
    const name = await lockName(stuck.dir);
    mkdirSync(join(stuck.dir, name));
    writeFileSync(join(stuck.dir, name, 'x'), 'x');
    expect((await takeLock('/p', stuck)).kind).toBe('held');
  });

  it('releases only its own: a lock that someone else took meanwhile stays', async () => {
    const e = env();
    const got = await takeLock('/p', e);
    const [name] = files(e.dir);
    writeFileSync(join(e.dir, name ?? ''), JSON.stringify({ pid: 777, start: 5000, at: NOW }));
    if (got.kind === 'held') got.release();
    expect(files(e.dir)).toHaveLength(1);
  });

  it('is one lock per prefix', async () => {
    const e = env();
    const a = await takeLock('/one', e);
    const b = await takeLock('/two', e);
    expect([a.kind, b.kind]).toEqual(['held', 'held']);
    const other = await takeLock('/one', {
      ...e,
      pid: 777,
      startOf: async (p) => (p === 777 ? 5000 : 1000),
    });
    expect(other.kind).toBe('busy');
  });
});
