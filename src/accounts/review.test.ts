import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClone, type Deps, type Paths, removeClone, syncClone } from './clone.ts';
import { claudeServers } from './mcp.ts';
import { merge } from './merge.ts';
import { type FakeMcp, fakeMcp, home, json, lockEnv, put, text } from './testing.ts';

let at: ReturnType<typeof home>;
let paths: Paths;
let clone: string;
let first: string;
let mcp: FakeMcp;
let deps: Deps;

beforeEach(() => {
  at = home();
  ({ paths, clone } = at);
  first = paths.first;
  mcp = fakeMcp();
  deps = { mcp, lock: lockEnv() };
});
afterEach(() => {
  vi.restoreAllMocks();
  at.remove();
});

const hook = (command: string) => ({ type: 'command', command });
const group = (matcher: string, ...commands: string[]) => ({
  matcher,
  hooks: commands.map(hook),
});
const merged = (base: unknown, a: unknown, b: unknown, wins: 'first' | 'clone' = 'first') =>
  merge(base, a, b, wins, []);

describe('merge: never a partial object', () => {
  it('a hook group removed on one side and changed on the other keeps its matcher', () => {
    const base = { hooks: { PreToolUse: [group('Bash', 'a'), group('Edit', 'e')] } };
    const removed = { hooks: { PreToolUse: [group('Edit', 'e')] } };
    const changed = { hooks: { PreToolUse: [group('Bash', 'a', 'b'), group('Edit', 'e')] } };
    for (const [a, b] of [
      [removed, changed],
      [changed, removed],
    ])
      expect(merged(base, a, b)).toEqual({
        hooks: { PreToolUse: expect.arrayContaining([group('Bash', 'b'), group('Edit', 'e')]) },
      });
  });

  it('a keybinding block removed on one side and changed on the other keeps its context', () => {
    const block = (bindings: Record<string, string>) => ({ context: 'Chat', bindings });
    const base = { bindings: [block({ a: '1' })] };
    expect(merged(base, { bindings: [] }, { bindings: [block({ a: '1', b: '2' })] })).toEqual({
      bindings: [block({ b: '2' })],
    });
  });

  it('any other object removed against a change goes to the side written last, whole', () => {
    const line = (padding: number) => ({ type: 'command', command: 'c', padding });
    const base = { statusLine: line(0), k: 1 };
    expect(merged(base, { k: 1 }, { statusLine: line(2), k: 1 }, 'clone')).toEqual({
      statusLine: line(2),
      k: 1,
    });
    expect(merged(base, { k: 1 }, { statusLine: line(2), k: 1 }, 'first')).toEqual({ k: 1 });
  });

  it('pairs groups of one matcher in order: no old hook comes back, none doubles', () => {
    const base = [group('Bash', 'a', 'old'), group('Bash', 'b')];
    const removed = [group('Bash', 'a'), group('Bash', 'b', 'd')];
    const added = [group('Bash', 'a', 'old', 'c'), group('Bash', 'b', 'e')];
    expect(merged(base, removed, added)).toEqual([
      group('Bash', 'a', 'c'),
      group('Bash', 'b', 'd', 'e'),
    ]);
    // The first of two taken out: the one that stays is still the second.
    expect(
      merged(base, [group('Bash', 'b')], [...base.slice(0, 1), group('Bash', 'b', 'c')]),
    ).toEqual([group('Bash', 'b', 'c')]);
  });
});

describe('a merged file deleted whole', () => {
  it('in the first folder: reaches the clone, is said, and is backed up', async () => {
    put(join(first, 'settings.json'), { a: 1 });
    await createClone(paths, deps);
    rmSync(join(first, 'settings.json'));

    const synced = await syncClone(paths, deps);

    expect(synced).toMatchObject({ ok: true, problems: [{ item: 'settings.json', fails: false }] });
    expect(existsSync(join(clone, 'settings.json'))).toBe(false);
    expect(readdirSync(join(paths.account, 'backups'))).toHaveLength(1);
  });

  it.each([
    ['unchanged', { a: 1, b: 1 }],
    ['changed', { a: 2 }],
  ])('in the clone only, the first one %s: it is brought back and said', async (_how, now) => {
    put(join(first, 'settings.json'), { a: 1, b: 1 });
    await createClone(paths, deps);
    put(join(first, 'settings.json'), now);
    rmSync(join(clone, 'settings.json'));

    const synced = await syncClone(paths, deps);

    expect(synced).toMatchObject({ ok: true, problems: [{ item: 'settings.json', fails: false }] });
    for (const folder of [first, clone]) expect(json(join(folder, 'settings.json'))).toEqual(now);
  });

  it('is not believed when the file is back a moment later', async () => {
    put(join(first, 'settings.json'), { a: 1 });
    await createClone(paths, deps);
    rmSync(join(clone, 'settings.json'));
    vi.spyOn(Atomics, 'wait').mockImplementation(() => {
      put(join(clone, 'settings.json'), { a: 2 });
      return 'timed-out';
    });
    await syncClone(paths, deps);
    expect(json(join(first, 'settings.json'))).toEqual({ a: 2 });
  });

  it('a clone folder made again deletes nothing in the first one', async () => {
    put(join(first, 'settings.json'), { a: 1 });
    mcp.set(first, { s: { command: 's' } });
    await createClone(paths, deps);
    rmSync(clone, { recursive: true });
    expect((await createClone(paths, { ...deps, mcp })).ok).toBe(true);
    expect(json(join(first, 'settings.json'))).toEqual({ a: 1 });
    expect(mcp.of(first)).toEqual({ s: { command: 's' } });
  });
});

describe('the lock', () => {
  it('belongs to the first folder, whatever Otea home the account is in', async () => {
    const other = { first, account: join(at.root, 'other home', 'accounts', 'two') };
    await createClone(paths, deps);
    await createClone(other, deps);
    let inside = 0;
    let most = 0;
    const slow = {
      ...mcp,
      list: async (folder: string) => {
        most = Math.max(most, ++inside);
        await new Promise((done) => setTimeout(done, 5));
        inside--;
        return mcp.list(folder);
      },
    };
    await Promise.all([
      syncClone(paths, { ...deps, mcp: slow }),
      syncClone(other, { ...deps, mcp: slow }),
    ]);
    expect(most).toBe(1);
  });

  it('once lost, nothing more is written', async () => {
    mcp.set(first, {});
    await createClone(paths, deps);
    put(join(first, 'settings.json'), { a: 1 });
    mcp.set(first, { s: { command: 's' } });
    let lost = false;
    const taken = {
      ...mcp,
      list: async (folder: string) => {
        if (!lost) {
          lost = true;
          // Another process took it over.
          for (const dir of [`${first}.otea-lock`, join(dirname(paths.account), '.lock')])
            rmSync(join(dir, 'lock'), { force: true });
        }
        return mcp.list(folder);
      },
    };
    expect((await syncClone(paths, { ...deps, mcp: taken })).ok).toBe(false);
    expect(mcp.of(clone) ?? {}).toEqual({});
  });
});

describe('places', () => {
  it('refuses an account that a link leads into the first folder', async () => {
    mkdirSync(join(first, 'inner'));
    symlinkSync(join(first, 'inner'), join(at.root, 'way'), 'junction');
    const synced = await createClone({ first, account: join(at.root, 'way', 'work') }, deps);
    expect(synced.ok).toBe(false);
    expect(readdirSync(join(first, 'inner'))).toEqual([]);
  });
});

describe('a half-done removal', () => {
  async function halfRemoved() {
    put(join(first, 'settings.json'), { a: 1 });
    put(join(first, 'skills', 's'), 's');
    mcp.set(first, { s: { command: 's' } });
    await createClone(paths, deps);
    const state = json(join(paths.account, 'sync.json')) as object;
    put(join(paths.account, 'sync.json'), { ...state, removing: true });
  }

  it.each([
    ['a folder', () => put(join(clone, 'todos', 'mine'), 'mine')],
    ['a changed setting', () => put(join(clone, 'settings.json'), { a: 2 })],
    ['CLAUDE.md', () => put(join(clone, 'CLAUDE.md'), 'mine')],
    ['a server', () => mcp.set(clone, { s: { command: 's' }, new: { command: 'n' } })],
  ])('is refused while %s was made in the clone meanwhile', async (_what, make) => {
    await halfRemoved();
    make();
    expect((await removeClone(paths, deps)).removed).toBe(false);
    expect(existsSync(clone)).toBe(true);
  });

  it('ends when nothing of its own is there', async () => {
    await halfRemoved();
    rmSync(join(clone, 'skills'), { recursive: true });
    expect(await removeClone(paths, deps)).toEqual({ removed: true, problems: [] });
  });
});

describe('servers that all go at once', () => {
  it('are not believed: nothing is removed on the other, and it is said', async () => {
    mcp.set(first, { a: { command: 'a' }, b: { command: 'b' } });
    await createClone(paths, deps);
    mcp.set(clone, {});
    const synced = await syncClone(paths, deps);
    expect(synced).toMatchObject({ ok: true, problems: [{ item: 'mcp', fails: false }] });
    expect(Object.keys(mcp.of(first) ?? {})).toEqual(['a', 'b']);
    // The person removes them on the other side too: then it is agreed.
    mcp.set(first, {});
    expect((await syncClone(paths, deps)).problems).toEqual([]);
    mcp.set(first, { c: { command: 'c' } });
    await syncClone(paths, deps);
    expect(mcp.of(clone)).toEqual({ c: { command: 'c' } });
  });
});

describe('a linked file', () => {
  // Windows asks for a privilege to link a file.
  it.skipIf(process.platform === 'win32')(
    'has the half-written file of its account swept beside it, never another account’s',
    async () => {
      const target = join(at.root, 'dotfiles', 'mine.json');
      put(target, { a: 1 });
      put(join(at.root, 'dotfiles', 'mine.json.bak'), 'kept');
      symlinkSync(target, join(first, 'settings.json'));
      await createClone(paths, deps);
      // Several accounts write beside that file: the name says whose it is (`tagOf`, clone.ts).
      const tag = createHash('sha256')
        .update(realpathSync(paths.account))
        .digest('hex')
        .slice(0, 6);
      const other = tag === '000000' ? '111111' : '000000';
      for (const whose of [tag, other]) put(`${target}.${whose}456789.otea-tmp`, '{"a":');
      await syncClone(paths, deps);
      expect(readdirSync(join(at.root, 'dotfiles')).sort()).toEqual([
        'mine.json',
        `mine.json.${other}456789.otea-tmp`,
        'mine.json.bak',
      ]);
    },
  );
});

describe('a record of servers made again', () => {
  it('with one new server, removes none of the others and says it', async () => {
    mcp.set(first, { a: { command: 'a' }, b: { command: 'b' } });
    await createClone(paths, deps);
    // One removed among several is the person's.
    mcp.set(clone, { a: { command: 'a' } });
    await syncClone(paths, deps);
    expect(mcp.of(first)).toEqual({ a: { command: 'a' } });

    mcp.set(clone, { c: { command: 'c' } });
    const synced = await syncClone(paths, deps);

    expect(synced.problems).toMatchObject([{ item: 'mcp', fails: false }]);
    expect(mcp.of(first)).toEqual({ a: { command: 'a' } });
    expect(mcp.of(clone)).toEqual({ c: { command: 'c' } });
  });
});

describe('what is kept', () => {
  const kept = () => readdirSync(join(paths.account, 'backups'));

  it('is the last 20 of each file, and goes with the clone', async () => {
    await createClone(paths, deps);
    for (let n = 0; n < 25; n++) {
      put(join(first, 'settings.json'), { n });
      await syncClone(paths, deps);
    }
    expect(kept()).toHaveLength(20);
    await removeClone(paths, deps);
    expect(existsSync(join(paths.account, 'backups'))).toBe(false);
  });

  it('a server name writes nowhere but where it is meant, and the rest is synced', async () => {
    const name = '/../../escaped';
    await createClone(paths, deps);
    mcp.set(first, { [name]: { command: 'x' }, ok: { command: 'o' } });
    mcp.set(clone, { [name]: { command: 'y' } }, 1);
    const synced = await syncClone(paths, deps);
    expect(synced.problems).toMatchObject([{ item: `mcp:${name}`, fails: true }]);
    expect(mcp.of(clone)).toEqual({ [name]: { command: 'y' }, ok: { command: 'o' } });
    expect(readdirSync(paths.account).sort()).toEqual(['claude', 'sync.json']);
  });
});

describe('the servers as the program keeps them', () => {
  it('are the one key read of its record, and nothing else of it is returned', () => {
    const file = join(at.root, '.claude.json');
    expect(claudeServers(file)).toBeUndefined();
    put(file, { primaryApiKey: 'MARKER', mcpServers: { s: { command: 's' } } });
    const found = claudeServers(file);
    expect(found?.servers).toEqual({ s: { command: 's' } });
    expect(JSON.stringify(found)).not.toContain('MARKER');
    put(file, { primaryApiKey: 'MARKER' });
    expect(claudeServers(file)?.servers).toEqual({});
    put(file, '{"primaryApiKey":"MARKER",');
    expect(() => claudeServers(file)).toThrow(/^(?!.*MARKER)/);
    expect(text(file)).toContain('MARKER');
  });
});
