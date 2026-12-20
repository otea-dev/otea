import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  branchFor,
  COPY_MARK,
  copyingOf,
  linksOut,
  linksUnder,
  makeCopy,
  markOf,
  prefixOf,
  readCopyMark,
  removeTree,
  slugOf,
  takeSlot,
} from './copy.ts';
import { git, installModules, type World, world } from './paperwork-testing.ts';

// The copy of the project Otea makes for an agent (app/copy.ts), on real git: a worktree on a branch
// of its own with the dependencies copied, never linked, and the person's own folder never touched.

let made: World | undefined;
afterEach(() => {
  made?.remove();
  made = undefined;
});

const alive = (pid: number) => pid === process.pid;
const slots = (w: World) => join(w.dir, 'slots');
const claim = (w: World, extra: Partial<Parameters<typeof makeCopy>[0]> = {}) =>
  makeCopy({
    checkout: w.repo,
    id: 'CHA-1',
    title: 'Make f say two',
    base: 'main',
    prefix: 'change/',
    slots: slots(w),
    alive,
    ...extra,
  });

const treeOf = (folder: string): string[] => {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      out.push(path.slice(folder.length + 1).replace(/\\/g, '/'));
      if (entry.isDirectory() && !entry.isSymbolicLink()) walk(path);
    }
  };
  walk(folder);
  return out.sort();
};

describe('the copy of a project', () => {
  it('is a worktree on a branch of its own, with the dependencies copied and no link in it', async () => {
    made = world();
    installModules(made.repo);
    const out = await claim(made);
    expect(out).toMatchObject({
      made: true,
      branch: 'change/CHA-1-make-f-say-two',
      deps: 'copied',
      kept: false,
    });
    if (!out.made) return;
    expect(out.path).toBe(join(made.repo, '.otea', 'worktrees', 'CHA-1'));
    expect(git(out.path, 'branch', '--show-current')).toBe('change/CHA-1-make-f-say-two');
    expect(git(out.path, 'rev-parse', 'HEAD')).toBe(git(made.repo, 'rev-parse', 'main'));
    expect(readFileSync(join(out.path, 'node_modules', 'a', 'index.js'), 'utf8')).toContain("'a'");
    expect(linksUnder(out.path)).toEqual([]);
    expect(existsSync(copyingOf(out.path))).toBe(false);
    // The files are the copy's own: writing in one never reaches the person's.
    writeFileSync(join(out.path, 'node_modules', 'a', 'index.js'), 'changed');
    expect(readFileSync(join(made.repo, 'node_modules', 'a', 'index.js'), 'utf8')).toContain("'a'");
    // What Otea keeps in the copy is out of git: the agent's commit never holds it.
    expect(git(out.path, 'status', '--porcelain')).toBe('');
  });

  it('copies a link that stays inside the dependencies as a link that stays inside the copy', async () => {
    made = world();
    installModules(made.repo);
    mkdirSync(join(made.repo, 'node_modules', '.bin'));
    writeFileSync(join(made.repo, 'node_modules', 'a', 'cli.js'), 'x');
    try {
      symlinkSync(join('..', 'a', 'cli.js'), join(made.repo, 'node_modules', '.bin', 'a'));
    } catch {
      return; // a Windows account that may not make symbolic links: nothing to prove here
    }
    const out = await claim(made);
    expect(out).toMatchObject({ made: true, deps: 'copied' });
    if (!out.made) return;
    const copied = join(out.path, 'node_modules', '.bin', 'a');
    expect(readlinkSync(copied)).toBe(join('..', 'a', 'cli.js'));
    expect(linksOut(out.path)).toEqual([]);
  });

  it('refuses to copy dependencies that hold a link out of themselves, and leaves no copy of them', async () => {
    made = world();
    installModules(made.repo);
    const outside = join(made.dir, 'elsewhere');
    mkdirSync(outside);
    writeFileSync(join(outside, 'precious.txt'), "the person's");
    // A junction on Windows, a symbolic link elsewhere: the same thing to a copy.
    symlinkSync(outside, join(made.repo, 'node_modules', 'linked'), 'junction');
    const out = await claim(made);
    expect(out).toMatchObject({ made: true, deps: 'none' });
    if (!out.made) return;
    expect(out.lines.join('\n')).toContain('Your copy lacks its dependencies');
    expect(out.lines.join('\n')).toContain('link that leaves the folder');
    expect(existsSync(join(out.path, 'node_modules'))).toBe(false);
    expect(existsSync(copyingOf(out.path))).toBe(false);
    expect(readFileSync(join(outside, 'precious.txt'), 'utf8')).toBe("the person's");
  });

  it('takes a junction away as a junction: what it points at keeps every file (the 0.14 incident)', async () => {
    made = world();
    const target = join(made.dir, 'people-own-node_modules');
    mkdirSync(join(target, 'pkg'), { recursive: true });
    writeFileSync(join(target, 'pkg', 'index.js'), 'precious');
    const tree = join(made.dir, 'a-copy');
    mkdirSync(join(tree, 'deep'), { recursive: true });
    writeFileSync(join(tree, 'deep', 'mine.txt'), 'x');
    symlinkSync(target, join(tree, 'deep', 'node_modules'), 'junction');
    expect(linksOut(tree)).toHaveLength(1);
    await removeTree(tree);
    expect(existsSync(tree)).toBe(false);
    expect(readFileSync(join(target, 'pkg', 'index.js'), 'utf8')).toBe('precious');
  });

  it('leaves what a killed claim made half to the next claim, which removes it and finishes', async () => {
    made = world();
    installModules(made.repo);
    const first = await claim(made);
    if (!first.made) throw new Error('no copy');
    // The kill: the dependencies were being copied and never got their name.
    await removeTree(join(first.path, 'node_modules'));
    mkdirSync(join(copyingOf(first.path), 'a'), { recursive: true });
    writeFileSync(join(copyingOf(first.path), 'a', 'index.js'), 'half');
    // What it made is beside the copy, never in it: git shows nothing of it as work to commit.
    expect(git(first.path, 'status', '--porcelain', '--untracked-files=all')).toBe('');
    const again = await claim(made);
    expect(again).toMatchObject({ made: true, kept: true, deps: 'copied', path: first.path });
    expect(existsSync(copyingOf(first.path))).toBe(false);
    expect(readFileSync(join(first.path, 'node_modules', 'a', 'index.js'), 'utf8')).toContain(
      "'a'",
    );
    expect(treeOf(join(first.path, 'node_modules')).some((path) => path.includes('half'))).toBe(
      false,
    );
  });

  it('gives up on dependencies that take too long, removes what it copied and says what to run', async () => {
    made = world();
    installModules(made.repo);
    const out = await claim(made, { budgetMs: -1 });
    expect(out).toMatchObject({ made: true, deps: 'none' });
    if (!out.made) return;
    expect(out.lines.join('\n')).toContain('too slow');
    expect(out.lines.join('\n')).toContain('run `npm ci` in your copy');
    expect(existsSync(join(out.path, 'node_modules'))).toBe(false);
    expect(existsSync(copyingOf(out.path))).toBe(false);
  });

  it('copies nothing when the lockfiles differ, and runs the accepted set-up instead', async () => {
    made = world();
    installModules(made.repo);
    // The person's folder has a lockfile of its own, not committed: the copy's differs.
    writeFileSync(join(made.repo, 'package-lock.json'), '{"lockfileVersion":3,"changed":true}\n');
    const ran: string[] = [];
    const out = await claim(made, {
      setup: async (tree) => {
        ran.push(tree);
        return { ok: true, output: '' };
      },
    });
    expect(out).toMatchObject({ made: true, deps: 'setup' });
    expect(ran).toHaveLength(1);
  });

  it('says what the set-up printed when it fails, as a line for the agent', async () => {
    made = world();
    const out = await claim(made, {
      setup: async () => ({ ok: false, output: 'network is down\nsecond line' }),
    });
    expect(out).toMatchObject({ made: true, deps: 'none' });
    if (out.made)
      expect(out.lines.join('\n')).toMatch(
        /Otea could not set up your copy: network is down second line\. Fix it in .+ if you can; ask with otea ask if you cannot\./,
      );
  });

  it("never touches the person's folder: changes, another branch, ignored files, a rebase half done", async () => {
    made = world();
    installModules(made.repo);
    writeFileSync(join(made.repo, 'debug.log'), 'ignored');
    // A rebase stopped on a conflict, with the person's change in the middle of it.
    git(made.repo, 'checkout', '-q', '-b', 'theirs');
    made.commit('theirs', { 'src/f.txt': 'theirs\n' });
    git(made.repo, 'checkout', '-q', 'main');
    made.commit('ours', { 'src/f.txt': 'ours\n' });
    git(made.repo, 'checkout', '-q', 'theirs');
    expect(() => git(made?.repo ?? '', 'rebase', 'main')).toThrow();
    writeFileSync(join(made.repo, 'src', 'f.txt'), 'resolved halfway\n');
    const before = {
      status: git(made.repo, 'status', '--porcelain=v1', '--ignored'),
      head: git(made.repo, 'rev-parse', 'HEAD'),
      file: readFileSync(join(made.repo, 'src', 'f.txt'), 'utf8'),
      log: readFileSync(join(made.repo, 'debug.log'), 'utf8'),
    };
    const out = await claim(made);
    expect(out).toMatchObject({ made: true });
    expect(
      git(made.repo, 'status', '--porcelain=v1', '--ignored').replace(/^.*\.otea.*\n?/gm, ''),
    ).toBe(before.status.replace(/^.*\.otea.*\n?/gm, ''));
    expect(git(made.repo, 'rev-parse', 'HEAD')).toBe(before.head);
    expect(readFileSync(join(made.repo, 'src', 'f.txt'), 'utf8')).toBe(before.file);
    expect(readFileSync(join(made.repo, 'debug.log'), 'utf8')).toBe(before.log);
    expect(existsSync(join(made.repo, '.git', 'rebase-merge'))).toBe(true);
  });

  it('starts from the base as the remote has it, and says when it could not fetch', async () => {
    made = world({ remote: true });
    // Another clone moves the remote's main while the person's folder is behind.
    const other = join(made.dir, 'other');
    git(made.dir, 'clone', '-q', made.remote ?? '', other);
    writeFileSync(join(other, 'src', 'f.txt'), 'two\n');
    git(other, 'add', '-A');
    git(other, 'commit', '-q', '-m', 'moved');
    git(other, 'push', '-q', 'origin', 'main');
    const moved = git(other, 'rev-parse', 'HEAD');
    const out = await claim(made);
    expect(out).toMatchObject({ made: true, baseCommit: moved });
    if (out.made) expect(git(out.path, 'rev-parse', 'HEAD')).toBe(moved);
    // The person's own main did not move: Otea made a copy, nothing else.
    expect(git(made.repo, 'rev-parse', 'main')).not.toBe(moved);

    const lost = world({ remote: true });
    try {
      git(lost.repo, 'remote', 'set-url', 'origin', join(lost.dir, 'gone.git'));
      const offline = await claim(lost);
      expect(offline).toMatchObject({ made: true });
      if (offline.made) expect(offline.lines.join('\n')).toContain('could not fetch origin');
    } finally {
      lost.remove();
    }
  });

  it('refuses, and changes nothing, where it must not make a copy', async () => {
    made = world();
    const w = made;
    // Not a git repository.
    const plain = join(w.dir, 'plain');
    mkdirSync(plain);
    expect(await claim(w, { checkout: plain })).toMatchObject({ made: false });
    // An id that is not an id: it would become a path.
    for (const id of ['..', 'a/b', '..\\x', '-x', '']) {
      expect(await claim(w, { id })).toMatchObject({ made: false });
    }
    // A base that is no branch.
    expect(await claim(w, { base: 'nope' })).toMatchObject({ made: false });
    // A folder at the copy's place that no worktree owns: left as it is.
    mkdirSync(join(w.repo, '.otea', 'worktrees', 'CHA-1'), { recursive: true });
    writeFileSync(join(w.repo, '.otea', 'worktrees', 'CHA-1', 'mine.txt'), 'x');
    const out = await claim(w);
    expect(out).toMatchObject({ made: false });
    expect(readFileSync(join(w.repo, '.otea', 'worktrees', 'CHA-1', 'mine.txt'), 'utf8')).toBe('x');
    expect(git(w.repo, 'branch', '--format=%(refname:short)')).toBe('main');
  });

  it('refuses a place that is a link, never following it', async () => {
    made = world();
    const elsewhere = join(made.dir, 'elsewhere');
    mkdirSync(elsewhere);
    mkdirSync(join(made.repo, '.otea', 'worktrees'), { recursive: true });
    symlinkSync(elsewhere, join(made.repo, '.otea', 'worktrees', 'CHA-1'), 'junction');
    const out = await claim(made);
    expect(out).toMatchObject({ made: false });
    expect(readdirSync(elsewhere)).toEqual([]);
    expect(lstatSync(join(made.repo, '.otea', 'worktrees', 'CHA-1')).isSymbolicLink()).toBe(true);
  });

  it('appends to .git/info/exclude and never overwrites it', async () => {
    made = world();
    writeFileSync(join(made.repo, '.git', 'info', 'exclude'), "# the person's own\nscratch/\n");
    await claim(made);
    const text = readFileSync(join(made.repo, '.git', 'info', 'exclude'), 'utf8');
    expect(text).toContain("# the person's own");
    expect(text).toContain('scratch/');
    expect(text).toContain('.otea/');
  });

  // Nothing of Otea's is in the copy's tree: git never shows it, `git add -A` never takes it, and it
  // is gone with the copy.
  it('keeps what it notes of a copy outside its tree, so a commit of everything never holds it', async () => {
    made = world();
    installModules(made.repo);
    const out = await claim(made);
    if (!out.made) throw new Error(out.why);
    expect(existsSync(join(out.path, '.otea-copy.json'))).toBe(false);
    expect(readCopyMark(out.path)).toMatchObject({
      id: 'CHA-1',
      branch: out.branch,
      baseCommit: out.baseCommit,
    });
    // The person's repository is not told of the marker either.
    expect(readFileSync(join(made.repo, '.git', 'info', 'exclude'), 'utf8')).not.toContain(
      'otea-copy',
    );
    git(out.path, 'add', '-A');
    expect(git(out.path, 'diff', '--cached', '--name-only')).toBe('');
    expect(git(out.path, 'status', '--porcelain', '--untracked-files=all')).toBe('');
    // A second claim finds the copy by the marker, with the base it began from.
    expect(await claim(made)).toMatchObject({ made: true, kept: true, baseCommit: out.baseCommit });
    // Taking the copy away takes the marker with it.
    const mark = markOf(out.path, COPY_MARK) ?? '';
    expect(existsSync(mark)).toBe(true);
    await removeTree(join(out.path, 'node_modules'));
    git(made.repo, 'worktree', 'remove', out.path);
    expect(existsSync(mark)).toBe(false);
  });
});

// The world has an npm lockfile; a project of another manager has its own instead.
const dropNpmLock = (w: World) => {
  git(w.repo, 'rm', '-q', 'package-lock.json');
  git(w.repo, 'commit', '-q', '-m', 'another manager');
};

// What the copy lacks is always said, in one line, with the command for it.
describe('what the agent is told its copy lacks', () => {
  it('says the dependencies and the command for them whatever the manager, and never leaves it silent', async () => {
    for (const [lock, command] of [
      ['package-lock.json', 'npm ci'],
      ['pnpm-lock.yaml', 'pnpm install --frozen-lockfile'],
      ['yarn.lock', 'yarn install --frozen-lockfile'],
      ['bun.lock', 'bun install --frozen-lockfile'],
    ] as const) {
      const w = world({ files: lock === 'package-lock.json' ? {} : { [lock]: 'lock\n' } });
      if (lock !== 'package-lock.json') dropNpmLock(w);
      try {
        const out = await claim(w);
        if (!out.made) throw new Error(out.why);
        const said = out.lines.filter((line) => line.startsWith('Your copy lacks'));
        expect(said, lock).toHaveLength(1);
        expect(said[0]).toContain(`run \`${command}\` in your copy`);
      } finally {
        w.remove();
      }
    }
  });

  it("copies dependencies of pnpm, yarn and bun as it does npm's, from an install that is current", async () => {
    made = world({ files: { 'yarn.lock': 'lock\n' } });
    dropNpmLock(made);
    installModules(made.repo);
    const out = await claim(made);
    expect(out).toMatchObject({ made: true, deps: 'copied' });
  });

  it('does not take an install older than its lockfile as good only because the lockfiles match', async () => {
    made = world();
    installModules(made.repo);
    // What npm noted it installed: an older version of a package than the lockfile now says.
    writeFileSync(
      join(made.repo, 'node_modules', '.package-lock.json'),
      JSON.stringify({ packages: { 'node_modules/a': { version: '1.0.0' } } }),
    );
    writeFileSync(
      join(made.repo, 'package-lock.json'),
      JSON.stringify({
        lockfileVersion: 3,
        packages: { '': {}, 'node_modules/a': { version: '2.0.0' } },
      }),
    );
    git(made.repo, 'add', '-A');
    git(made.repo, 'commit', '-q', '-m', 'the lockfile moved');
    const out = await claim(made);
    expect(out).toMatchObject({ made: true, deps: 'none' });
    if (!out.made) return;
    expect(existsSync(join(out.path, 'node_modules'))).toBe(false);
    expect(out.lines.join('\n')).toContain('it is older than its lockfile');
    expect(out.lines.join('\n')).toContain('run `npm ci` in your copy');
  });

  it('names the ignored files of the person it never copies, once, and copies none', async () => {
    made = world({ files: { '.gitignore': 'node_modules\n.env\n.env.local\n*.log\n' } });
    installModules(made.repo);
    writeFileSync(join(made.repo, '.env'), 'KEY=value\n');
    writeFileSync(join(made.repo, '.env.local'), 'KEY=value\n');
    writeFileSync(join(made.repo, 'debug.log'), 'noise\n');
    const out = await claim(made);
    if (!out.made) throw new Error(out.why);
    const said = out.lines.filter((line) => line.startsWith('Your copy lacks'));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('.env, .env.local');
    expect(said[0]).toContain('never copied');
    expect(said[0]).not.toContain('debug.log');
    expect(said[0]).not.toContain('node_modules');
    expect(existsSync(join(out.path, '.env'))).toBe(false);
  });
});

describe('the branch', () => {
  it('is the prefix, the id and a slug, and never what a title could make dangerous', async () => {
    made = world();
    const w = made;
    for (const title of [
      '--force',
      '../../etc',
      'a b:c~d^e',
      '   ',
      'Ünïcode  ¡Hola!',
      'x'.repeat(200),
    ]) {
      const named = await branchFor(w.repo, {
        prefix: 'change/',
        id: 'CHA-1',
        title,
        base: 'main',
      });
      expect('branch' in named).toBe(true);
      if (!('branch' in named)) continue;
      expect(named.branch).toMatch(/^change\/CHA-1-[a-z0-9-]{1,30}$/);
      expect(git(w.repo, 'check-ref-format', '--branch', named.branch)).toBeDefined();
    }
    expect(slugOf('Ünïcode  ¡Hola!')).toBe('unicode-hola');
  });

  it('takes the next free name when a leftover has the first, and is never the base', async () => {
    made = world();
    git(made.repo, 'branch', 'change/CHA-1-work');
    expect(
      await branchFor(made.repo, { prefix: 'change/', id: 'CHA-1', title: '', base: 'main' }),
    ).toEqual({
      branch: 'change/CHA-1-work-2',
    });
    // A prefix that would make the base's own name is skipped.
    const named = await branchFor(made.repo, {
      prefix: '',
      id: 'main',
      title: '',
      base: 'main-work',
    });
    expect('why' in named || named.branch !== 'main-work').toBe(true);
  });

  it('reads the prefix a board says its branches start with, else otea/', () => {
    expect(prefixOf('The branch, like change/CHA-12-short-name')).toBe('change/');
    expect(prefixOf('where the work is, like fix/<id>-slug')).toBe('fix/');
    expect(prefixOf('the branch')).toBe('otea/');
    expect(prefixOf(undefined)).toBe('otea/');
    expect(prefixOf('-rf/<id> and ../../x/<id>')).toBe('otea/');
  });
});

describe('the dependency copies running at once', () => {
  it('are at most the number given; a slot a dead process held is taken over', async () => {
    made = world();
    const dir = slots(made);
    const dead = 999_999;
    const one = await takeSlot(dir, 2, (pid) => pid === process.pid, 50);
    const two = await takeSlot(dir, 2, (pid) => pid === process.pid, 50);
    expect(one).toBeDefined();
    expect(two).toBeDefined();
    // Both are held by this live process: a third waits its time and gets none.
    expect(await takeSlot(dir, 2, (pid) => pid === process.pid, 60)).toBeUndefined();
    one?.();
    await new Promise((done) => setTimeout(done, 50));
    expect(await takeSlot(dir, 2, (pid) => pid === process.pid, 50)).toBeDefined();
    // A process that was killed holding one: the slot is free.
    writeFileSync(join(dir, 'slot-0', 'pid'), String(dead));
    expect(await takeSlot(dir, 1, (pid) => pid === process.pid, 50)).toBeDefined();
    two?.();
  });
});
