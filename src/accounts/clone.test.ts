import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { takeRepoLock } from '../app/repo-lock.ts';
import {
  createClone,
  type Deps,
  inspectClone,
  type Paths,
  removeClone,
  syncClone,
} from './clone.ts';
import { backups, type FakeMcp, fakeMcp, home, json, lockEnv, put, text } from './testing.ts';

let at: ReturnType<typeof home>;
let paths: Paths;
let clone: string;
let mcp: FakeMcp;
let deps: Deps;
let first: string;

beforeEach(() => {
  at = home();
  ({ paths, clone } = at);
  first = paths.first;
  mcp = fakeMcp();
  deps = { mcp, lock: lockEnv() };
});
afterEach(() => at.remove());

const sync = async () => {
  const synced = await syncClone(paths, deps);
  expect(synced.problems.filter(({ fails }) => fails)).toEqual([]);
  return synced;
};
const isLink = (path: string) => lstatSync(path).isSymbolicLink();
const importing = () =>
  `@${join(first, 'CLAUDE.md').replaceAll('\\', '/').replaceAll(' ', '\\ ')}\n`;

describe('shared folders', () => {
  it('links every folder that is not an account own, and nothing else', async () => {
    for (const name of ['skills', 'agents', 'projects', 'surprise', 'sessions', 'statsig'])
      put(join(first, name, 'x.md'), name);
    put(join(first, 'notes.txt'), 'an unknown file');
    put(join(first, '.credentials.json'), 'secret');
    await createClone(paths, deps);

    expect(readdirSync(clone).sort()).toEqual(['agents', 'projects', 'skills', 'surprise']);
    for (const name of readdirSync(clone)) expect(isLink(join(clone, name))).toBe(true);
  });

  it('writes through a link to the first folder', async () => {
    put(join(first, 'skills', 'a.md'), 'a');
    await createClone(paths, deps);
    put(join(clone, 'skills', 'b.md'), 'b');
    expect(text(join(first, 'skills', 'b.md'))).toBe('b');
  });

  it('follows a folder that appears or disappears later in the first one', async () => {
    put(join(first, 'old', 'x'), 'x');
    await createClone(paths, deps);
    rmSync(join(first, 'old'), { recursive: true });
    put(join(first, 'plugins', 'p'), 'p');
    await sync();
    expect(readdirSync(clone)).toEqual(['plugins']);
  });

  it('moves to the first one a folder made under the account, and links it', async () => {
    await createClone(paths, deps);
    put(join(clone, 'commands', 'go.md'), 'go');
    put(join(clone, 'cache', 'c'), 'mine');
    await sync();
    expect(text(join(first, 'commands', 'go.md'))).toBe('go');
    expect(isLink(join(clone, 'commands'))).toBe(true);
    expect(existsSync(join(first, 'cache'))).toBe(false);
  });

  it('replaces an empty folder the program made, and stops at one with content', async () => {
    await createClone(paths, deps);
    mkdirSync(join(clone, 'todos'));
    mkdirSync(join(clone, 'plugins'));
    put(join(clone, 'projects', 'mine.json'), 'mine');
    for (const name of ['todos', 'plugins', 'projects']) put(join(first, name, 'x'), 'x');
    rmSync(join(first, 'plugins', 'x'));

    const synced = await syncClone(paths, deps);

    expect(synced.ok).toBe(false);
    expect(synced.problems.map(({ item }) => item)).toEqual(['projects']);
    expect(isLink(join(clone, 'todos'))).toBe(true);
    expect(isLink(join(clone, 'plugins'))).toBe(true);
    expect(text(join(clone, 'projects', 'mine.json'))).toBe('mine');
    expect(text(join(first, 'projects', 'x'))).toBe('x');
    expect(inspectClone(paths).folders.projects).toBe('own-content');
  });

  it('says a link that points to another place and leaves it', async () => {
    put(join(first, 'skills', 'x'), 'x');
    put(join(at.root, 'elsewhere', 'y'), 'y');
    await createClone(paths, deps);
    unlinkSync(join(clone, 'skills'));
    symlinkSync(join(at.root, 'elsewhere'), join(clone, 'skills'), 'junction');
    const synced = await syncClone(paths, deps);
    expect(synced.problems).toMatchObject([{ item: 'skills', fails: true }]);
    expect(text(join(clone, 'skills', 'y'))).toBe('y');
  });
});

describe('CLAUDE.md', () => {
  it('is one line that imports the first one, and goes when the first one goes', async () => {
    put(join(first, 'CLAUDE.md'), '# mine');
    await createClone(paths, deps);
    expect(text(join(clone, 'CLAUDE.md'))).toBe(importing());
    rmSync(join(first, 'CLAUDE.md'));
    await sync();
    expect(existsSync(join(clone, 'CLAUDE.md'))).toBe(false);
  });

  it('edited in the clone is left, said, and no reason not to start', async () => {
    put(join(first, 'CLAUDE.md'), '# mine');
    await createClone(paths, deps);
    put(join(clone, 'CLAUDE.md'), 'edited here');
    const synced = await syncClone(paths, deps);
    expect(synced).toMatchObject({ ok: true, problems: [{ item: 'CLAUDE.md', fails: false }] });
    expect(text(join(clone, 'CLAUDE.md'))).toBe('edited here');
    expect(text(join(first, 'CLAUDE.md'))).toBe('# mine');
    expect(inspectClone(paths).text).toBe('edited');
  });
});

describe('merged files', () => {
  for (const name of ['settings.json', 'settings.local.json', 'keybindings.json']) {
    it(`carries ${name} both ways`, async () => {
      put(join(first, name), { a: 1, b: 1, c: 1 });
      await createClone(paths, deps);
      expect(json(join(clone, name))).toEqual({ a: 1, b: 1, c: 1 });

      put(join(first, name), { a: 2, b: 1, c: 1 });
      put(join(clone, name), { a: 1, c: 1, d: 1 });
      await sync();
      for (const folder of [first, clone])
        expect(json(join(folder, name))).toEqual({ a: 2, c: 1, d: 1 });
    });
  }

  it('gives a key both changed to the file written last and keeps the other value', async () => {
    for (const newer of ['first', 'clone'] as const) {
      put(join(first, 'settings.json'), { model: 'base' });
      await createClone(paths, deps);
      await sync();
      put(join(first, 'settings.json'), { model: 'from-first' }, newer === 'first' ? 1 : 100);
      put(join(clone, 'settings.json'), { model: 'from-clone' }, newer === 'clone' ? 1 : 100);
      const synced = await sync();

      expect(synced.conflicts).toEqual(['settings.json: model']);
      for (const folder of [first, clone])
        expect(json(join(folder, 'settings.json'))).toEqual({ model: `from-${newer}` });
      const lost = newer === 'first' ? 'from-clone' : 'from-first';
      expect(backups(paths).some((each) => each.includes(lost))).toBe(true);
      await removeClone(paths, deps);
    }
  });

  it('the first folder wins when there is no common copy', async () => {
    await createClone(paths, deps);
    // Both new since the last sync; a program's defaults in the clone are written later.
    put(join(first, 'settings.json'), { model: 'mine' }, 100);
    put(join(clone, 'settings.json'), { model: 'default', theme: 'x' });
    await sync();
    for (const folder of [first, clone])
      expect(json(join(folder, 'settings.json'))).toEqual({ model: 'mine', theme: 'x' });
  });

  it('keeps what was changed in a file the other side deleted', async () => {
    put(join(first, 'settings.json'), { a: 1, b: 1 });
    await createClone(paths, deps);
    rmSync(join(first, 'settings.json'));
    put(join(clone, 'settings.json'), { a: 2, b: 1 });
    await sync();
    for (const folder of [first, clone])
      expect(json(join(folder, 'settings.json'))).toEqual({ a: 2 });
  });

  it.each(['{"a":', '', '[1]', 'null'])('writes neither side over %j', async (broken) => {
    put(join(first, 'settings.json'), { a: 1 });
    put(join(first, 'keybindings.json'), { k: 1 });
    await createClone(paths, deps);
    for (const side of [first, clone]) {
      put(join(side, 'settings.json'), broken);
      const synced = await syncClone(paths, deps);
      expect(synced.ok).toBe(false);
      expect(text(join(side, 'settings.json'))).toBe(broken);
      expect(json(join(side === first ? clone : first, 'settings.json'))).toEqual({ a: 1 });
      // The rest is synced all the same.
      expect(json(join(clone, 'keybindings.json'))).toEqual({ k: 1 });
      put(join(side, 'settings.json'), { a: 1 });
    }
  });

  it('keeps a byte order mark out of the way', async () => {
    put(join(first, 'settings.json'), '\uFEFF{"a":1}');
    await createClone(paths, deps);
    expect(json(join(clone, 'settings.json'))).toEqual({ a: 1 });
  });

  it.skipIf(process.platform === 'win32')('writes through a linked settings file', async () => {
    put(join(at.root, 'dotfiles', 's.json'), { a: 1 });
    symlinkSync(join(at.root, 'dotfiles', 's.json'), join(first, 'settings.json'));
    await createClone(paths, deps);
    put(join(clone, 'settings.json'), { a: 2 });
    await sync();
    expect(isLink(join(first, 'settings.json'))).toBe(true);
    expect(json(join(at.root, 'dotfiles', 's.json'))).toEqual({ a: 2 });
  });
});

describe('MCP servers', () => {
  const stdio = (command: string) => ({ command, env: { TOKEN: `token-of-${command}` } });

  it('adds, changes and removes them in both directions with the program commands', async () => {
    mcp.set(first, { one: stdio('one') });
    await createClone(paths, deps);
    expect(mcp.of(clone)).toEqual({ one: stdio('one') });

    mcp.set(clone, { one: stdio('one'), two: stdio('two') });
    await sync();
    expect(mcp.of(first)).toEqual({ one: stdio('one'), two: stdio('two') });

    mcp.set(clone, { one: stdio('uno'), two: stdio('two') });
    await sync();
    expect(mcp.of(first)?.one).toEqual(stdio('uno'));

    mcp.set(first, { one: stdio('uno') });
    await sync();
    expect(mcp.of(clone)).toEqual({ one: stdio('uno') });

    mcp.set(clone, {});
    await sync();
    // All of a side's servers gone at once is not believed.
    expect(mcp.of(first)).toEqual({ one: stdio('uno') });
    expect(backups(paths).some((each) => each.includes('token-of-one'))).toBe(true);
    // A definition goes by stdin, never as an argument.
    expect(JSON.stringify(mcp.calls.map(({ args }) => args))).not.toContain('token-of');
  });

  it('gives a server both changed to the one written last', async () => {
    mcp.set(first, { s: stdio('base') });
    await createClone(paths, deps);
    mcp.set(clone, { s: stdio('old') }, 1);
    mcp.set(first, { s: stdio('new') }, 2);
    expect((await sync()).conflicts).toEqual(['mcp:s']);
    expect(mcp.of(clone)).toEqual({ s: stdio('new') });
    expect(backups(paths).some((each) => each.includes('token-of-old'))).toBe(true);
  });

  it('a folder with no record of servers removes none', async () => {
    mcp.set(first, { s: stdio('s') });
    await createClone(paths, deps);
    // The program's record of the account is lost: not the person removing a server.
    const fresh = fakeMcp();
    fresh.set(first, { s: stdio('s') });
    await syncClone(paths, { ...deps, mcp: fresh });
    expect(fresh.of(first)).toEqual({ s: stdio('s') });
    expect(fresh.of(clone)).toEqual({ s: stdio('s') });
  });

  it('does not push back what the program rewrote of a definition', async () => {
    const rewriting: FakeMcp = {
      ...mcp,
      run: (folder, args, input) =>
        mcp.run(folder, args, input && JSON.stringify({ command: JSON.parse(input).command })),
    };
    mcp.set(first, { s: { command: 'c', extra: true } });
    await createClone(paths, { ...deps, mcp: rewriting });
    await syncClone(paths, { ...deps, mcp: rewriting });
    expect(mcp.of(first)).toEqual({ s: { command: 'c', extra: true } });
    expect(mcp.calls).toHaveLength(1);
  });

  it('puts the old one back when the program refuses the new one, and says it', async () => {
    mcp.set(first, { s: stdio('base') });
    await createClone(paths, deps);
    mcp.set(clone, { s: stdio('refused') });
    const refusing: FakeMcp = {
      ...mcp,
      run: (folder, args, input) =>
        input?.includes('refused') && folder === first
          ? Promise.reject(new Error(input))
          : mcp.run(folder, args, input),
    };
    const synced = await syncClone(paths, { ...deps, mcp: refusing });
    expect(synced.ok).toBe(false);
    expect(JSON.stringify(synced)).not.toContain('token-of');
    expect(mcp.of(first)).toEqual({ s: stdio('base') });
    await sync();
    expect(mcp.of(first)).toEqual({ s: stdio('refused') });
  });

  it('touches no other server while one cannot be put back, and puts it back later', async () => {
    mcp.set(first, { a: stdio('a'), b: stdio('b') });
    await createClone(paths, deps);
    mcp.set(clone, { a: stdio('a2'), b: stdio('b2') });
    const refusing: FakeMcp = {
      ...mcp,
      run: (folder, args, input) =>
        folder === first && args[1] === 'add-json'
          ? Promise.reject(new Error('no'))
          : mcp.run(folder, args, input),
    };
    expect((await syncClone(paths, { ...deps, mcp: refusing })).ok).toBe(false);
    expect(mcp.of(first)).toEqual({ b: stdio('b') });
    await sync();
    for (const folder of [first, clone])
      expect(mcp.of(folder)).toEqual({ a: stdio('a2'), b: stdio('b2') });
  });

  it('starts nothing when the servers cannot be read', async () => {
    mcp.set(first, { s: stdio('s') });
    await createClone(paths, deps);
    const broken = { ...mcp, list: () => Promise.reject(new Error('half a file')) };
    expect(await syncClone(paths, { ...deps, mcp: broken })).toMatchObject({ ok: false });
    expect(mcp.of(first)).toEqual({ s: stdio('s') });
  });
});

describe('two syncs at once', () => {
  it('run one after the other, over one account or two of the same first folder', async () => {
    put(join(first, 'settings.json'), { a: 1 });
    const second = { first, account: join(paths.account, '..', 'home') };
    await createClone(paths, deps);
    await createClone(second, deps);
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
    put(join(clone, 'settings.json'), { a: 1, b: 2 });
    put(join(second.account, 'claude', 'settings.json'), { a: 1, c: 3 });
    const both = { ...deps, mcp: slow };
    const done = await Promise.all([
      syncClone(paths, both),
      syncClone(second, both),
      syncClone(paths, both),
    ]);
    expect(done.map(({ ok }) => ok)).toEqual([true, true, true]);
    expect(most).toBe(1);
    expect(json(join(first, 'settings.json'))).toEqual({ a: 1, b: 2, c: 3 });
  });
});

describe('create, inspect, remove', () => {
  const fill = () => {
    put(join(first, 'skills', 'a', 'SKILL.md'), 'a');
    put(join(first, 'projects', 'p', 'memory.md'), 'm');
    put(join(first, 'CLAUDE.md'), '# mine');
    put(join(first, 'settings.json'), { a: 1 });
  };
  const whole = () => {
    expect(text(join(first, 'skills', 'a', 'SKILL.md'))).toBe('a');
    expect(text(join(first, 'projects', 'p', 'memory.md'))).toBe('m');
    expect(text(join(first, 'CLAUDE.md'))).toBe('# mine');
    expect(json(join(first, 'settings.json'))).toEqual({ a: 1 });
  };

  it('says what is linked, merged, own and unknown', async () => {
    fill();
    await createClone(paths, deps);
    put(join(clone, '.claude.json'), '{}');
    put(join(clone, 'history.jsonl'), '');
    expect(inspectClone(paths)).toEqual({
      folders: { projects: 'linked', skills: 'linked' },
      files: {
        'settings.json': 'same',
        'settings.local.json': 'absent',
        'keybindings.json': 'absent',
      },
      text: 'imports',
      own: ['.claude.json'],
      unknown: ['history.jsonl'],
      problems: [],
    });
  });

  it('removes the clone and leaves every folder of the first one whole', async () => {
    fill();
    await createClone(paths, deps);
    put(join(clone, 'sessions', 's'), 's');
    put(join(clone, '.claude.json'), '{}');
    // A link inside a folder of the account's own.
    symlinkSync(join(first, 'skills'), join(clone, 'sessions', 'link'), 'junction');
    expect(await removeClone(paths, deps)).toEqual({ removed: true, problems: [] });
    expect(existsSync(clone)).toBe(false);
    whole();
    // It can be added again.
    expect((await createClone(paths, deps)).ok).toBe(true);
  });

  it('takes to the first folder what was changed under the account before removing it', async () => {
    fill();
    await createClone(paths, deps);
    put(join(clone, 'settings.json'), { a: 1, late: true });
    await removeClone(paths, deps);
    expect(json(join(first, 'settings.json'))).toEqual({ a: 1, late: true });
  });

  it('stops while a folder with content stands where a link was', async () => {
    fill();
    await createClone(paths, deps);
    unlinkSync(join(clone, 'skills'));
    put(join(clone, 'skills', 'only-here.md'), 'kept');
    const removed = await removeClone(paths, deps);
    expect(removed).toMatchObject({ removed: false, problems: [{ item: 'skills' }] });
    expect(text(join(clone, 'skills', 'only-here.md'))).toBe('kept');
    expect(existsSync(join(clone, 'projects'))).toBe(true);
    whole();
  });

  it('stops while CLAUDE.md was edited in the clone', async () => {
    fill();
    await createClone(paths, deps);
    put(join(clone, 'CLAUDE.md'), 'written here');
    expect((await removeClone(paths, deps)).removed).toBe(false);
    expect(text(join(clone, 'CLAUDE.md'))).toBe('written here');
  });

  it('names both folders when asked about a clone of another first one', async () => {
    fill();
    await createClone(paths, deps);
    const elsewhere = { ...paths, first: join(at.root, 'elsewhere') };
    mkdirSync(elsewhere.first);

    for (const { problems } of [
      await syncClone(elsewhere, deps),
      await createClone(elsewhere, deps),
      await removeClone(elsewhere, deps),
    ]) {
      expect(problems[0]?.message).toContain(paths.first);
      expect(problems[0]?.message).toContain(elsewhere.first);
    }
  });

  it('says a sync held back by another one is to be tried again', async () => {
    await createClone(paths, deps);
    const lock = await takeRepoLock(`${realpathSync(first)}.otea-lock`, lockEnv());
    expect(lock.kind).toBe('held');

    const synced = await syncClone(paths, { mcp, lock: { ...lockEnv(), waitMs: 0 } });

    expect(synced).toMatchObject({ ok: false, again: true });
    if (lock.kind === 'held') lock.release();
    // What the person must solve is not that.
    const wrong = await syncClone({ ...paths, first: join(at.root, 'nowhere') }, deps);
    expect(wrong.ok).toBe(false);
    expect(wrong.again).toBeUndefined();
  });

  it('removes nothing that is not a clone of this folder', async () => {
    fill();
    put(join(clone, 'x'), 'x');
    expect((await createClone(paths, deps)).ok).toBe(false);
    expect((await removeClone(paths, deps)).removed).toBe(false);
    expect(text(join(clone, 'x'))).toBe('x');
  });

  it('refuses a first folder that is the clone or holds the account', async () => {
    for (const wrong of [clone, at.root, join(at.root, 'nowhere')]) {
      const synced = await createClone({ ...paths, first: wrong }, deps);
      expect(synced.ok).toBe(false);
    }
  });
});
