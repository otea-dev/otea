import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClone, type Deps, type Paths, removeClone, syncClone } from './clone.ts';
import { type FakeMcp, fakeMcp, home, lockEnv, put, text } from './testing.ts';

// The servers, when something went wrong half way: what is the only copy of a definition is not
// thrown away, and every removal is said.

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
afterEach(() => at.remove());

const server = (command: string) => ({ command, env: { TOKEN: `token-of-${command}` } });

describe('removing an account that holds the only copy of a server', () => {
  it('is held back, and says which by name', async () => {
    mcp.set(first, { a: server('a'), b: server('b') });
    await createClone(paths, deps);
    // The program's record of the first folder is made anew, empty.
    mcp.set(first, {});

    const removed = await removeClone(paths, deps);

    expect(removed.removed).toBe(false);
    expect(removed.problems.map(({ item }) => item)).toEqual(['mcp:a', 'mcp:b']);
    expect(mcp.of(clone)).toEqual({ a: server('a'), b: server('b') });
    mcp.set(first, { a: server('a'), b: server('b') });
    expect((await removeClone(paths, deps)).removed).toBe(true);
  });
});

// A program that takes a server out of the first folder and then takes none back: the change of the
// account stays half done.
const noAdd = (): Deps => ({
  ...deps,
  mcp: {
    ...mcp,
    run: (folder, args, input) =>
      folder === first && args[1] === 'add-json'
        ? Promise.reject(new Error('no'))
        : mcp.run(folder, args, input),
  },
});

async function halfChanged() {
  mcp.set(first, { keep: server('k'), s: server('old') });
  await createClone(paths, deps);
  mcp.set(clone, { keep: server('k'), s: server('new') });
  await syncClone(paths, noAdd());
  expect(mcp.of(first)).toEqual({ keep: server('k') });
}

describe('a half-done change in the first folder, the clone folder deleted by hand', () => {
  it.each([
    ['removing', (d: Deps) => removeClone(paths, d)],
    ['creating', (d: Deps) => createClone(paths, d)],
  ])('%s the account puts the server back before its record goes', async (_how, act) => {
    await halfChanged();
    rmSync(clone, { recursive: true });

    await act(deps);

    expect(mcp.of(first)).toEqual({ keep: server('k'), s: server('old') });
  });

  it.each([
    ['removing', (d: Deps) => removeClone(paths, d)],
    ['creating', (d: Deps) => createClone(paths, d)],
  ])('keeps the record and says so when %s cannot put it back', async (_how, act) => {
    await halfChanged();
    rmSync(clone, { recursive: true });

    const done = await act(noAdd());

    expect(done.problems).toMatchObject([{ item: 'mcp:s', fails: true }]);
    expect(JSON.stringify(done)).not.toContain('token-of');
    expect(existsSync(join(paths.account, 'sync.json'))).toBe(true);
    await act(deps);
    expect(mcp.of(first)).toEqual({ keep: server('k'), s: server('old') });
  });
});

describe('another account with a half-done change and no record to read', () => {
  const second = () => ({ first, account: join(at.root, 'otea', 'accounts', 'other') });
  const notes = () =>
    readdirSync(`${first}.otea-lock`)
      .filter((name) => name.startsWith('pending-'))
      .map((name) => text(join(`${first}.otea-lock`, name)) ?? '');

  it.each([
    ['unreadable', () => put(join(paths.account, 'sync.json'), '{')],
    ['missing', () => rmSync(join(paths.account, 'sync.json'))],
  ])('is waited on by name while it is %s, until it is removed', async (_how, damage) => {
    mcp.set(first, { keep: server('k'), s: server('old') });
    await createClone(paths, deps);
    await createClone(second(), deps);
    const theirs = join(second().account, 'claude');
    mcp.set(clone, { keep: server('k'), s: server('new') });
    await syncClone(paths, noAdd());
    damage();

    for (let n = 0; n < 2; n++) {
      const synced = await syncClone(second(), deps);
      expect(synced.problems).toMatchObject([{ item: 'mcp:s', fails: false }]);
      expect(mcp.of(theirs)).toEqual({ keep: server('k'), s: server('old') });
    }
    expect(notes()).toHaveLength(1);
    expect(notes()[0]).toContain('"s"');
    expect(notes()[0]).not.toContain('token-of');

    // Its clone holds the only copy of the new one: it goes to the first folder, then the account.
    expect((await removeClone(paths, deps)).problems).toMatchObject([{ item: 'mcp:s' }]);
    mcp.set(first, { keep: server('k'), s: server('new') });
    expect((await removeClone(paths, deps)).removed).toBe(true);
    expect(notes()).toEqual([]);
  });

  it('is waited on no longer once the first folder has that name again', async () => {
    mcp.set(first, { keep: server('k'), s: server('old') });
    await createClone(paths, deps);
    await createClone(second(), deps);
    const theirs = join(second().account, 'claude');
    mcp.set(clone, { keep: server('k'), s: server('new') });
    await syncClone(paths, noAdd());
    put(join(paths.account, 'sync.json'), '{');
    mcp.set(first, { keep: server('k'), s: server('old') });
    await syncClone(second(), deps);
    expect(notes()).toEqual([]);

    mcp.set(first, { keep: server('k') });
    await syncClone(second(), deps);

    expect(mcp.of(theirs)).toEqual({ keep: server('k') });
    expect(mcp.of(first)).toEqual({ keep: server('k') });
  });

  it('is waited on no longer once the account is removed, its clone folder gone', async () => {
    await halfChanged();
    rmSync(clone, { recursive: true });
    put(join(paths.account, 'sync.json'), '{');

    const removed = await removeClone(paths, deps);

    expect(removed).toMatchObject({ removed: true, problems: [{ item: 'mcp:s', fails: false }] });
    expect(notes()).toEqual([]);
  });
});

describe('a removal the program did and then reported as failed', () => {
  it('is added back', async () => {
    mcp.set(first, { keep: server('k'), s: server('old') });
    await createClone(paths, deps);
    mcp.set(clone, { keep: server('k'), s: server('new') });
    const lying: FakeMcp = {
      ...mcp,
      run: async (folder, args, input) => {
        await mcp.run(folder, args, input);
        if (args[1] === 'remove') throw new Error('timed out');
      },
    };

    const synced = await syncClone(paths, { ...deps, mcp: lying });

    expect(synced.ok).toBe(false);
    expect(mcp.of(first)).toEqual({ keep: server('k'), s: server('new') });
    expect(await syncClone(paths, deps)).toMatchObject({ ok: true, problems: [] });
  });
});

describe('a server the program refuses in both its definitions', () => {
  it('is said with its name, its folder and what to do, and nothing starts until it is settled', async () => {
    mcp.set(first, { s: server('old'), t: server('t') });
    await createClone(paths, deps);
    mcp.set(clone, { s: server('new'), t: server('t2') });

    for (let n = 0; n < 2; n++) {
      const synced = await syncClone(paths, noAdd());
      expect(synced.ok).toBe(false);
      const said = synced.problems.filter(({ item }) => item === 'mcp:s').at(-1)?.message;
      expect(said).toContain(first);
      expect(said).toContain(clone);
      expect(said).toContain('add');
      expect(JSON.stringify(synced)).not.toContain('token-of');
      // Only one half-done change is noted at a time: no other server is touched.
      expect(mcp.of(first)).toEqual({ t: server('t') });
    }

    mcp.set(first, { s: server('mine'), t: server('t') });
    expect((await syncClone(paths, deps)).ok).toBe(true);
    expect(mcp.of(first)).toEqual(mcp.of(clone));
  });
});

describe('every server removal', () => {
  it('is said by name, from a sync and from the sync of a removal', async () => {
    mcp.set(first, { keep: server('k'), s: server('s'), t: server('t') });
    await createClone(paths, deps);
    mcp.set(clone, { keep: server('k'), t: server('t') });

    const synced = await syncClone(paths, deps);

    expect(synced).toMatchObject({ ok: true, problems: [{ item: 'mcp:s', fails: false }] });
    mcp.set(clone, { keep: server('k') });
    expect(await removeClone(paths, deps)).toMatchObject({
      removed: true,
      problems: [{ item: 'mcp:t', fails: false }],
    });
  });
});
