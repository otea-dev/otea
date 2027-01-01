import { chmodSync, lstatSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cloneStage,
  createClone,
  type Deps,
  inspectClone,
  type Paths,
  removeClone,
  syncClone,
} from './clone.ts';
import { backups, type FakeMcp, fakeMcp, home, json, lockEnv, put, text } from './testing.ts';

// The file system as a process that reads what it must not, dies in the middle, or races a program
// writing the same file would see it.
const { fault, step, reading, changing, OWN_FILE } = vi.hoisted(() => {
  const fault = {
    // Reading a file of an account's own is recorded and fails.
    guard: false,
    read: [] as string[],
    // The write, rename, link or removal at which the process dies; 0: never.
    dieAt: 0,
    steps: 0,
    // Renaming a folder from the clone into the first one fails as across two drives.
    across: false,
    // Called once a file has been written aside, before it is renamed into place.
    meanwhile: undefined as ((half: string) => void) | undefined,
    // The process dies as it renames something to this path.
    killAt: undefined as string | undefined,
    // The process dies as it is about to run this command of the program.
    killRun: undefined as ((folder: string, verb: string) => boolean) | undefined,
    // Files that read as links to other files, where the system lets no test make one.
    links: new Map<string, string>(),
  };
  const step = () => {
    if (fault.dieAt > 0 && ++fault.steps >= fault.dieAt) throw new Error('killed');
  };
  const OWN_FILE =
    /(^|[\\/])(\.credentials|\.claude|managed-settings|remote-settings|policy-limits)\.json$/;
  // biome-ignore lint/suspicious/noExplicitAny: functions of node:fs, each with its own signature
  type Any = (...args: any[]) => any;
  const reading =
    (real: Any): Any =>
    (...args) => {
      if (fault.guard && OWN_FILE.test(String(args[0]))) {
        fault.read.push(String(args[0]));
        throw new Error('an own file was read');
      }
      return real(...args);
    };
  const changing =
    (real: Any): Any =>
    (...args) => {
      step();
      return real(...args);
    };
  return { fault, step, reading, changing, OWN_FILE };
});

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  const writeFileSync = (path: string, data: string | Buffer, options?: object) => {
    try {
      step();
    } catch (error) {
      // Dead half way through the write.
      fs.writeFileSync(path, String(data).slice(0, String(data).length / 2), options);
      throw error;
    }
    fs.writeFileSync(path, data, options);
    if (String(path).endsWith('.otea-tmp')) fault.meanwhile?.(String(path));
  };
  const followed = (path: unknown) => fault.links.get(String(path)) ?? (path as string);
  const rename = changing(
    reading((from: string, to: string) => {
      // The first folder on another drive: a folder cannot be renamed from the clone into it.
      const moved = fault.across && /[\\/]claude[\\/][^\\/]+$/.test(from);
      if (moved && /[\\/]\.claude[\\/][^\\/]+$/.test(to))
        throw Object.assign(new Error('cross-device'), { code: 'EXDEV' });
      fs.renameSync(from, to);
    }),
  );
  const read = reading(fs.readFileSync);
  const mocked = {
    ...fs,
    statSync: (path: string, options?: object) => fs.statSync(followed(path), options),
    lstatSync: (path: string, options?: object) =>
      fault.links.has(String(path))
        ? { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false }
        : fs.lstatSync(path, options),
    realpathSync: Object.assign((path: string) => fs.realpathSync(followed(path)), {
      native: fs.realpathSync.native,
    }),
    readFileSync: (path: string, options?: object) => read(followed(path), options),
    openSync: reading(fs.openSync),
    copyFileSync: changing(reading(fs.copyFileSync)),
    createReadStream: reading(fs.createReadStream),
    writeFileSync,
    renameSync: (from: string, to: string) => {
      if (to === fault.killAt) Object.assign(fault, { killAt: undefined, dieAt: 1, steps: 0 });
      return rename(from, to);
    },
    linkSync: reading(fs.linkSync),
    symlinkSync: changing(fs.symlinkSync),
    unlinkSync: changing(fs.unlinkSync),
    rmdirSync: changing(fs.rmdirSync),
    mkdirSync: changing(fs.mkdirSync),
  };
  return { ...mocked, default: mocked };
});

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  const mocked = {
    ...fs,
    readFile: reading(fs.readFile),
    open: reading(fs.open),
    copyFile: reading(fs.copyFile),
    unlink: changing(fs.unlink),
    rmdir: changing(fs.rmdir),
  };
  return { ...mocked, default: mocked };
});

let at: ReturnType<typeof home>;
let paths: Paths;
let clone: string;
let first: string;
let mcp: FakeMcp;
let deps: Deps;

const arm = () => {
  at = home();
  ({ paths, clone } = at);
  first = paths.first;
  mcp = fakeMcp();
  const dying: FakeMcp = {
    ...mcp,
    run: async (folder, args, input) => {
      if (fault.killRun?.(folder, args[1] ?? ''))
        Object.assign(fault, { killRun: undefined, dieAt: 1, steps: 0 });
      step();
      return mcp.run(folder, args, input);
    },
  };
  deps = { mcp: dying, lock: lockEnv() };
};

beforeEach(() => {
  Object.assign(fault, {
    guard: false,
    read: [],
    dieAt: 0,
    steps: 0,
    across: false,
    meanwhile: undefined,
    killAt: undefined,
    killRun: undefined,
  });
  fault.links.clear();
  arm();
});
afterEach(() => {
  fault.dieAt = 0;
  at.remove();
});

// Every file under a folder that is no account's own, following no link.
function everything(folder: string): string {
  let all = '';
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (OWN_FILE.test(path) || lstatSync(path).isSymbolicLink()) continue;
    all += `${entry.name}\n`;
    all += entry.isDirectory() ? everything(path) : readFileSync(path, 'utf8');
  }
  return all;
}

describe('own files', () => {
  it('are never read, and what they hold appears nowhere', async () => {
    const marker = 'MARKER-7f3a9c';
    put(join(first, '.credentials.json'), { token: marker });
    put(join(first, '.claude.json'), { primaryApiKey: marker });
    put(join(first, 'settings.json'), { a: 1 });
    put(join(first, 'skills', 'x'), 'x');
    // What an organisation imposes on its account.
    for (const name of ['managed-settings.json', 'remote-settings.json', 'policy-limits.json'])
      put(join(first, name), { policy: marker });
    fault.guard = true;
    const said: unknown[] = [];
    said.push(await createClone(paths, deps));
    fault.guard = false;
    put(join(clone, '.credentials.json'), { token: marker });
    put(join(clone, '.claude.json'), { primaryApiKey: marker });
    put(join(clone, 'settings.json'), { a: 2 });
    fault.guard = true;
    said.push(await syncClone(paths, deps), inspectClone(paths));
    put(join(clone, 'settings.json'), '{');
    said.push(await syncClone(paths, deps), inspectClone(paths));
    put(join(clone, 'settings.json'), { a: 2 });
    fault.guard = false;
    const kept = everything(paths.account) + everything(first);
    fault.guard = true;
    said.push(await removeClone(paths, deps));
    fault.guard = false;

    expect(said.at(-1)).toEqual({ removed: true, problems: [] });
    expect(fault.read).toEqual([]);
    expect(kept + JSON.stringify(said) + everything(paths.account)).not.toContain(marker);
    expect(json(join(first, '.credentials.json'))).toEqual({ token: marker });
  });
});

describe('a kill at each step', () => {
  // Runs `work` with the process dying at its n-th step, for every n, over a fresh pair each time.
  async function killedAtEvery(
    setUp: () => Promise<void>,
    work: () => Promise<unknown>,
    then: (n: number) => Promise<void>,
  ): Promise<number> {
    for (let n = 1; ; n++) {
      at.remove();
      arm();
      await setUp();
      Object.assign(fault, { dieAt: n, steps: 0 });
      await work().catch(() => undefined);
      const reached = fault.steps >= n;
      fault.dieAt = 0;
      // A killed process's lock is taken over once it is known dead (app/repo-lock.test.ts).
      rmSync(join(`${first}.otea-lock`, 'lock'), { force: true });
      rmSync(join(dirname(paths.account), '.lock', 'lock'), { force: true });
      await then(n);
      if (!reached) return n;
    }
  }

  const whole = (path: string) => {
    const found = text(path);
    if (found !== undefined && basename(path).endsWith('.json')) JSON.parse(found);
  };

  const setUp = async () => {
    put(join(first, 'settings.json'), { keep: 'first', both: 1, drop: 1 });
    put(join(first, 'keybindings.json'), { k: 1 });
    put(join(first, 'old', 'x'), 'x');
    put(join(first, 'skills', 's'), 's');
    mcp.set(first, { s: { command: 'base' }, gone: { command: 'gone' } });
    await createClone(paths, deps);
    put(join(first, 'settings.json'), { keep: 'first', both: 2, drop: 1, more: 1 }, 100);
    put(join(clone, 'settings.json'), { keep: 'first', both: 3, added: 1 });
    put(join(first, 'CLAUDE.md'), '# mine');
    put(join(clone, 'commands', 'go.md'), 'go');
    rmSync(join(first, 'old'), { recursive: true });
    mcp.set(clone, { s: { command: 'new' } });
  };

  const settled = () => {
    for (const folder of [first, clone]) {
      expect(json(join(folder, 'settings.json'))).toEqual({
        keep: 'first',
        both: 3,
        more: 1,
        added: 1,
      });
      expect(json(join(folder, 'keybindings.json'))).toEqual({ k: 1 });
      expect(mcp.of(folder)).toEqual({ s: { command: 'new' } });
    }
    expect(text(join(first, 'skills', 's'))).toBe('s');
    expect(text(join(first, 'commands', 'go.md'))).toBe('go');
    expect(readdirSync(clone).sort()).toEqual(
      ['CLAUDE.md', 'commands', 'keybindings.json', 'settings.json', 'skills'].sort(),
    );
    expect(readdirSync(first).sort()).toEqual(
      ['CLAUDE.md', 'commands', 'keybindings.json', 'settings.json', 'skills'].sort(),
    );
  };

  it('of a sync leaves no half file, and the next one ends it the same', async () => {
    // Killed after the program removed a server and before that was noted: it is not added back.
    let unknown = 0;
    const steps = await killedAtEvery(
      setUp,
      () => syncClone(paths, deps),
      async (n) => {
        for (const folder of [first, clone]) {
          for (const name of ['settings.json', 'keybindings.json']) whole(join(folder, name));
        }
        expect(json(join(first, 'settings.json')), `step ${n}`).toMatchObject({ keep: 'first' });
        let synced = await syncClone(paths, deps);
        if (!synced.ok) {
          unknown++;
          expect(synced.problems, `step ${n}`).toMatchObject([{ item: 'mcp:s', fails: true }]);
          expect(mcp.of(first), `step ${n}`).not.toHaveProperty('s');
          expect(backups(paths).some((each) => each.includes('base'))).toBe(true);
          // The person puts it in again, and all ends as at every other step.
          mcp.set(first, { s: { command: 'new' } });
          synced = await syncClone(paths, deps);
        }
        // The one removal this sync makes, when the killed one had not ended it, is said.
        expect(
          synced.problems.filter(({ item }) => item !== 'mcp:gone'),
          `step ${n}`,
        ).toEqual([]);
        expect(synced.ok, `step ${n}`).toBe(true);
        settled();
      },
    );
    expect(steps).toBeGreaterThan(15);
    expect(unknown).toBe(2);
  }, 60_000);

  // What the person does between the kill and the next sync, in a file as it stands then.
  type Rules = { permissions: { allow: string[]; deny: string[] } };
  const edit = (path: string, change: (rules: Rules['permissions']) => void) => {
    const settings = json(path) as Rules;
    change(settings.permissions);
    put(path, settings);
  };
  const without = (list: string[], rule: string) => {
    const at = list.indexOf(rule);
    if (at >= 0) list.splice(at, 1);
  };

  it('keeps what the person edited between the kill and the next sync', async () => {
    await killedAtEvery(
      async () => {
        put(join(first, 'settings.json'), { permissions: { allow: ['a', 'b'], deny: ['x'] } });
        await createClone(paths, deps);
        edit(join(first, 'settings.json'), ({ deny }) => void deny.push('y'));
        edit(join(clone, 'settings.json'), ({ allow }) => without(allow, 'b'));
      },
      () => syncClone(paths, deps),
      async (n) => {
        // Each removal is made on one side only: the sync must carry it to the other.
        edit(join(first, 'settings.json'), ({ deny }) => without(deny, 'y'));
        edit(join(clone, 'settings.json'), ({ allow, deny }) => {
          without(allow, 'a');
          deny.push('z');
        });
        expect(await syncClone(paths, deps), `step ${n}`).toMatchObject({ ok: true });
        for (const folder of [first, clone]) {
          const { permissions } = json(join(folder, 'settings.json')) as Rules;
          expect(permissions.allow, `step ${n}`).toEqual([]);
          expect(permissions.deny.sort(), `step ${n}`).toEqual(['x', 'z']);
        }
      },
    );
  }, 60_000);

  it('never brings back a server the person removed before the next sync', async () => {
    const server = (command: string) => ({ command });
    await killedAtEvery(
      async () => {
        mcp.set(first, { keep: server('k'), s: server('old') });
        await createClone(paths, deps);
        mcp.set(first, { keep: server('k'), s: server('old'), added: server('a') }, 1);
        mcp.set(clone, { keep: server('k'), s: server('new') });
      },
      () => syncClone(paths, deps),
      async (n) => {
        const drop = (folder: string, name: string) => {
          const { [name]: _, ...rest } = mcp.of(folder) ?? {};
          mcp.set(folder, rest);
        };
        drop(first, 'added');
        drop(clone, 's');
        expect((await syncClone(paths, deps)).ok, `step ${n}`).toBe(true);
        await syncClone(paths, deps);
        for (const folder of [first, clone])
          expect(mcp.of(folder), `step ${n}`).toEqual({ keep: server('k') });
      },
    );
  }, 60_000);

  it('keeps a line of an earlier path known as its own', async () => {
    await killedAtEvery(
      async () => {
        put(join(first, 'CLAUDE.md'), '# mine');
        await createClone(paths, deps);
        const state = json(join(paths.account, 'sync.json')) as object;
        put(join(paths.account, 'sync.json'), { ...state, line: '@old\n', lines: ['@old\n'] });
        put(join(clone, 'CLAUDE.md'), '@old\n');
      },
      () => syncClone(paths, deps),
      async (n) => {
        expect((await syncClone(paths, deps)).problems, `step ${n}`).toEqual([]);
        expect(text(join(clone, 'CLAUDE.md'))).toContain('CLAUDE.md');
      },
    );
  }, 60_000);

  it('of a folder moved across drives loses nothing', async () => {
    await killedAtEvery(
      async () => {
        await createClone(paths, deps);
        put(join(clone, 'commands', 'go.md'), 'go');
        put(join(clone, 'commands', 'deep', 'er.md'), 'er');
        fault.across = true;
      },
      () => syncClone(paths, deps),
      async (n) => {
        expect(await syncClone(paths, deps), `step ${n}`).toMatchObject({ ok: true, problems: [] });
        for (const folder of [first, clone]) {
          expect(text(join(folder, 'commands', 'go.md')), `step ${n}`).toBe('go');
          expect(text(join(folder, 'commands', 'deep', 'er.md')), `step ${n}`).toBe('er');
        }
        expect(readdirSync(first)).toEqual(['commands']);
        expect(readdirSync(clone)).toEqual(['commands']);
      },
    );
    fault.across = false;
  }, 60_000);

  it('of a creation is ended by creating again', async () => {
    await killedAtEvery(
      async () => {
        put(join(first, 'settings.json'), { a: 1 });
        put(join(first, 'skills', 's'), 's');
        put(join(first, 'CLAUDE.md'), '# mine');
        mcp.set(first, { s: { command: 'c' } });
      },
      () => createClone(paths, deps),
      async (n) => {
        // Cut short before its first sync ended, it is not taken for a whole account, so adding it
        // again finishes it.
        const stage = cloneStage(paths);
        if (stage === 'ready') expect(mcp.of(clone), `step ${n}`).toEqual({ s: { command: 'c' } });
        expect(await createClone(paths, deps), `step ${n}`).toMatchObject({ ok: true });
        expect(cloneStage(paths), `step ${n}`).toBe('ready');
        expect(json(join(first, 'settings.json'))).toEqual({ a: 1 });
        expect(json(join(clone, 'settings.json'))).toEqual({ a: 1 });
        expect(text(join(clone, 'skills', 's'))).toBe('s');
        expect(mcp.of(first)).toEqual({ s: { command: 'c' } });
        expect(mcp.of(clone)).toEqual({ s: { command: 'c' } });
      },
    );
  }, 60_000);

  it('of a removal never costs the first folder, and removing again ends it', async () => {
    const untouched = () => {
      expect(json(join(first, 'settings.json'))).toEqual({ a: 1 });
      expect(text(join(first, 'skills', 's'))).toBe('s');
      expect(mcp.of(first)).toEqual({ s: { command: 'c' } });
    };
    await killedAtEvery(
      async () => {
        put(join(first, 'settings.json'), { a: 1 });
        put(join(first, 'skills', 's'), 's');
        mcp.set(first, { s: { command: 'c' } });
        await createClone(paths, deps);
      },
      () => removeClone(paths, deps),
      async (n) => {
        untouched();
        // A removal half done may have emptied the program's record: a sync must not read that as
        // the person removing every server.
        const state = text(join(paths.account, 'sync.json'));
        if (state?.includes('"removing"')) mcp.set(clone, {});
        await syncClone(paths, deps);
        untouched();
        expect((await removeClone(paths, deps)).removed, `step ${n}`).toBe(true);
        untouched();
      },
    );
  }, 60_000);
});

// A killed process's lock is taken over once it is known dead.
const revive = () => {
  fault.dieAt = 0;
  rmSync(join(`${first}.otea-lock`, 'lock'), { force: true });
};

describe('two accounts of one first folder', () => {
  const second = () => ({ first, account: join(at.root, 'otea', 'accounts', 'other') });
  const rules = (...deny: string[]) => ({ permissions: { deny } });
  const changes = [
    ['a removal', rules('x')],
    ['an addition', rules('x', 'y', 'z')],
  ] as const;
  const others = ['syncs', 'is created', 'is removed'] as const;
  const cases = changes.flatMap(([what, changed]) =>
    others.map((other) => [what, other, changed] as const),
  );

  // The first account is killed as it renames into place what carries its clone's change to
  // `target`; then the second does `other`; then the first syncs again.
  async function between(target: string, other: (typeof others)[number], changed: unknown) {
    await createClone(paths, deps);
    if (other !== 'is created') await createClone(second(), deps);
    put(join(clone, 'settings.json'), changed);
    fault.killAt = target;
    await syncClone(paths, deps).catch(() => undefined);
    revive();
    if (other === 'syncs') await syncClone(second(), deps);
    else if (other === 'is created') await createClone(second(), deps);
    else expect((await removeClone(second(), deps)).removed).toBe(true);
    expect((await syncClone(paths, deps)).ok).toBe(true);
  }

  it.each(cases)('keeps %s of one when the other %s', async (_what, other, changed) => {
    put(join(first, 'settings.json'), rules('x', 'y'));
    await between(join(first, 'settings.json'), other, changed);
    for (const folder of [first, clone])
      expect(json(join(folder, 'settings.json'))).toEqual(changed);
  });

  it.each(cases)('the same through a linked file: %s, %s', async (_what, other, changed) => {
    const target = join(at.root, 'dotfiles', 'mine.json');
    put(target, rules('x', 'y'));
    fault.links.set(join(first, 'settings.json'), target);
    await between(target, other, changed);
    expect(json(target)).toEqual(changed);
    expect(json(join(clone, 'settings.json'))).toEqual(changed);
  });

  it('a removed account takes what it left in the first folder', async () => {
    put(join(first, 'settings.json'), rules('x'));
    await createClone(paths, deps);
    put(join(clone, 'settings.json'), rules('x', 'y'));
    fault.killAt = join(first, 'settings.json');
    await syncClone(paths, deps).catch(() => undefined);
    revive();
    rmSync(clone, { recursive: true });
    expect((await removeClone(paths, deps)).removed).toBe(true);
    expect(readdirSync(first)).toEqual(['settings.json']);
  });

  it('does not take a server one of them is changing for one the person removed', async () => {
    const server = (command: string) => ({ command });
    mcp.set(first, { keep: server('k'), s: server('old') });
    await createClone(paths, deps);
    await createClone(second(), deps);
    const theirs = join(second().account, 'claude');
    mcp.set(clone, { keep: server('k'), s: server('new') });
    fault.killRun = (folder, verb) => folder === first && verb === 'add-json';
    await syncClone(paths, deps).catch(() => undefined);
    revive();
    expect(mcp.of(first)).toEqual({ keep: server('k') });

    await syncClone(second(), deps);
    expect(mcp.of(theirs)).toEqual({ keep: server('k'), s: server('old') });

    await syncClone(paths, deps);
    await syncClone(second(), deps);
    for (const folder of [first, clone, theirs])
      expect(mcp.of(folder)).toEqual({ keep: server('k'), s: server('new') });
  });
});

describe('a server removed by the person after a kill', () => {
  const server = (command: string) => ({ command, env: { TOKEN: `token-of-${command}` } });

  it('before the program removed it: it is not added back, and is said', async () => {
    mcp.set(first, { keep: server('k'), s: server('old') });
    await createClone(paths, deps);
    mcp.set(clone, { keep: server('k'), s: server('new') });
    fault.killRun = (folder, verb) => folder === first && verb === 'remove';
    await syncClone(paths, deps).catch(() => undefined);
    revive();
    mcp.set(first, { keep: server('k') });

    const synced = await syncClone(paths, deps);

    expect(mcp.of(first)).toEqual({ keep: server('k') });
    expect(synced.problems).toMatchObject([{ item: 'mcp:s', fails: true }]);
    expect(JSON.stringify(synced)).not.toContain('token-of');
    expect(backups(paths).some((each) => each.includes('token-of-old'))).toBe(true);
    expect((await syncClone(paths, deps)).problems).toEqual([]);
    expect(mcp.of(first)).toEqual({ keep: server('k') });
    expect(mcp.of(clone)).toEqual({ keep: server('k'), s: server('new') });
  });
});

describe('a change cut short before the program removed the server, the clone folder gone', () => {
  const server = (command: string) => ({ command, env: { TOKEN: `token-of-${command}` } });

  it.each([
    ['removing', () => removeClone(paths, deps)],
    ['creating', () => createClone(paths, deps)],
  ])(
    '%s the account does not add back one the person removed, and says it once',
    async (_how, act) => {
      mcp.set(first, { keep: server('k'), s: server('old') });
      await createClone(paths, deps);
      mcp.set(clone, { keep: server('k'), s: server('new') });
      fault.killRun = (folder, verb) => folder === first && verb === 'remove';
      await syncClone(paths, deps).catch(() => undefined);
      revive();
      mcp.set(first, { keep: server('k') });
      rmSync(clone, { recursive: true });
      // The program's record of the clone goes with its folder.
      mcp.set(clone, {});

      const done = await act();

      expect(done.problems).toMatchObject([{ item: 'mcp:s', fails: true }]);
      expect(JSON.stringify(done)).not.toContain('token-of');
      expect(mcp.of(first)).toEqual({ keep: server('k') });
      await act();
      expect(mcp.of(first)).toEqual({ keep: server('k') });
      expect(text(join(paths.account, 'sync.json')) !== undefined).toBe(_how === 'creating');
    },
  );
});

describe('a folder moved across drives', () => {
  // Windows keeps no such modes.
  it.skipIf(process.platform === 'win32')('keeps its mode, and its folders theirs', async () => {
    await createClone(paths, deps);
    put(join(clone, 'commands', 'deep', 'go.md'), 'go');
    chmodSync(join(clone, 'commands'), 0o750);
    chmodSync(join(clone, 'commands', 'deep'), 0o700);
    fault.across = true;
    await syncClone(paths, deps);
    expect(statSync(join(first, 'commands')).mode & 0o777).toBe(0o750);
    expect(statSync(join(first, 'commands', 'deep')).mode & 0o777).toBe(0o700);
  });
});

describe('a program writing while it syncs', () => {
  const destination = (half: string) => half.replace(/\.[0-9a-f]{12}\.otea-tmp$/, '');

  beforeEach(async () => {
    put(join(first, 'settings.json'), { a: 1 });
    await createClone(paths, deps);
    put(join(clone, 'settings.json'), { a: 1, clone: 1 });
  });

  it('a change made between the read and the write is read again and kept', async () => {
    let once = true;
    fault.meanwhile = (half) => {
      if (!once || basename(destination(half)) !== 'settings.json') return;
      once = false;
      put(destination(half), { a: 1, program: 1 });
    };
    expect(await syncClone(paths, deps)).toMatchObject({ ok: true });
    for (const folder of [first, clone])
      expect(json(join(folder, 'settings.json'))).toEqual({ a: 1, clone: 1, program: 1 });
  });

  it('one that keeps changing, or is half written, is said and not written over', async () => {
    let n = 0;
    fault.meanwhile = (half) => {
      if (basename(destination(half)) === 'settings.json') put(destination(half), { n: ++n });
    };
    expect(await syncClone(paths, deps)).toMatchObject({ ok: false });
    expect(json(join(first, 'settings.json'))).toEqual({ n });

    fault.meanwhile = (half) => {
      if (basename(destination(half)) === 'settings.json') put(destination(half), '{"half":');
    };
    put(join(clone, 'settings.json'), { n, more: 1 });
    expect(await syncClone(paths, deps)).toMatchObject({ ok: false });
    expect(text(join(first, 'settings.json'))).toBe('{"half":');
    expect(readdirSync(first)).toEqual(['settings.json']);
  });
});
