import { execFile } from 'node:child_process';
import { lstatSync, readdirSync } from 'node:fs';
import { lstat, readdir, rename, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { forgetWorktree, sweepCheckCopies } from './check-copy.ts';
import type { Tidy } from './context.ts';
import { type CopyMark, copyingOf, gitDirOf, readCopyMark, removeTree, samePlace } from './copy.ts';
import { livedOn, madeByOtea } from './named-branch.ts';

// What an item leaves in the repository it was worked in, taken away once it is closed (field study,
// D-80d53b: eleven worktrees with their branches and 415 MB of browser profiles stayed after the work
// was Done). Only what Otea's own texts tell the agents to make for the item is touched, and only
// where it is told to make it: `.otea/tmp/<id>/` (scratch, deleted at handoff and never kept) and
// `.otea/worktrees/<id>/` (the item's own worktree), plus the branch checked out in that worktree once
// it is in the base (never one borrowed by a copy of Otea's, nor one the repository lives on).
// Nothing outside `.otea/`, nothing git would refuse to lose: a worktree with changes (or one
// something still holds) stays where it is, a branch the base does not hold stays, and nothing is
// forced.
//
// None of it blocks the process that closes the item (the desk's server answers while a copy with its
// dependencies, tens of thousands of files, goes): every git call and every removal is asynchronous,
// and a copy that was half removed when its process ended is finished by the sweep at the server's
// start (`sweepAt`). What is removed is checked just before it is: that the folder is a real folder
// under `.otea/worktrees/`, and one git lists as a worktree of this repository.

const GIT_MS = 15_000;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// A half-made copy of dependencies older than this is no claim at work (the foreground budget is 2 min).
const COPYING_OLD_MS = 30 * 60_000;

export function git(cwd: string, ...args: string[]): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(
      'git',
      args,
      {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        timeout: GIT_MS,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout) => done(error ? undefined : stdout),
    );
  });
}

// A real folder, never a link to somewhere else.
export function isFolder(path: string): boolean {
  try {
    const stat = lstatSync(path);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

export type Worktree = { path: string; branch: string | null; head: string | null };

// The worktrees the repository lists; undefined when git does not answer.
export async function worktreesOf(root: string): Promise<Worktree[] | undefined> {
  const listed = await git(root, '--no-optional-locks', 'worktree', 'list', '--porcelain');
  if (listed === undefined) return undefined;
  return listed.split(/\r?\n\r?\n/).flatMap((block) => {
    const lines = block.split(/\r?\n/);
    const after = (word: string) =>
      lines.find((line) => line.startsWith(`${word} `))?.slice(word.length + 1);
    const path = after('worktree');
    if (path === undefined) return [];
    const ref = after('branch');
    const branch = ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null;
    return [{ path, branch, head: after('HEAD') ?? null }];
  });
}

// The branch checked out in the worktree at `folder`, when the repository lists it.
async function branchOfWorktree(root: string, folder: string): Promise<string | undefined | null> {
  const listed = await worktreesOf(root);
  return listed?.find(({ path }) => samePlace(path, folder))?.branch;
}

// Whether the base (or the remote's copy of it) already holds every commit of `branch`: the one the
// copy was made from, or with no mark of Otea's the branch the person's checkout is on. A squash merge
// leaves none of it as an ancestor, and that branch is kept, as is one whose base cannot be read.
async function inBase(root: string, branch: string, mark: CopyMark | undefined): Promise<boolean> {
  const base =
    mark === undefined ? (await git(root, 'symbolic-ref', '--short', 'HEAD'))?.trim() : mark.base;
  if (!base) return false;
  for (const ref of [`refs/heads/${base}`, `refs/remotes/origin/${base}`])
    if ((await git(root, 'merge-base', '--is-ancestor', `refs/heads/${branch}`, ref)) !== undefined)
      return true;
  return false;
}

// The branches a repository lives on, which no item's close takes away though everything in them is in
// the base: the usual names, the ones a board protects (`bases`), the one git gives a new repository
// here, and the one each remote gives by default. A git that does not say the remotes' keeps it.
async function stays(root: string, branch: string, bases: readonly string[]): Promise<boolean> {
  if (livedOn(branch, '') || bases.includes(branch)) return true;
  if ((await git(root, 'config', '--get', 'init.defaultBranch'))?.trim() === branch) return true;
  const heads = await git(
    root,
    'for-each-ref',
    '--format=%(symref:lstrip=3)',
    'refs/remotes/*/HEAD',
  );
  return heads === undefined || heads.split(/\r?\n/).includes(branch);
}

export function isThere(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    // One that cannot be read may be there.
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

// Whether git lists a worktree at `folder`; a git that does not answer may have one there.
async function mayBeListed(root: string, folder: string): Promise<boolean> {
  if ((await git(root, 'worktree', 'list')) === undefined) return true;
  return (await branchOfWorktree(root, folder)) !== undefined;
}

// Whether git would lose nothing with the worktree: no change, no file nobody committed, no lock, and
// no repository inside it (a submodule, or a clone somebody added), whose own commits may be nowhere else.
async function losesNothing(tree: string): Promise<boolean> {
  if ((await git(tree, 'status', '--porcelain', '--ignore-submodules=none'))?.trim() !== '')
    return false;
  if (keptByGit(tree)) return false;
  return (await submodulesInUse(tree)) === false;
}

// Whether a submodule of the worktree holds anything; undefined when git does not say.
export async function submodulesInUse(tree: string): Promise<boolean | undefined> {
  const files = await git(tree, '--no-optional-locks', 'ls-files', '-s', '-z');
  if (files === undefined) return undefined;
  return !files
    .split('\0')
    .filter((line) => line.startsWith('160000 '))
    .every((line) => {
      try {
        return readdirSync(join(tree, line.slice(line.indexOf('\t') + 1))).length === 0;
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT';
      }
    });
}

// Where the worktree of a closed item goes while it is taken away: beside it, by one rename.
export const LEAVING = '.leaving';
export const leavingOf = (tree: string): string => `${tree}${LEAVING}`;

// What git refuses to remove besides changes: a worktree somebody locked, and one with a submodule
// checked out in it (the submodule's own commits live in the worktree's git folder).
function keptByGit(tree: string): boolean {
  const dir = gitDirOf(tree);
  if (dir === undefined) return true;
  return ['locked', 'modules'].some((name) => isThere(join(dir, name)));
}

// The branch is named for the item as Otea names them (copy.ts): `<prefix>/<id>-<slug>`, or the id
// alone, in the id's own case, and never followed by what reads as a version (`V-2-1.3`, `V-2.0`).
const namesItem = (branch: string, id: string): boolean =>
  new RegExp(`(^|/)${id.replaceAll('.', '\\.')}($|-(?!\\d+($|\\.)))`).test(branch);

// How long git may take between making a new branch and the worktree it makes it for.
const MADE_TOGETHER_MS = 10_000;

// Whether the branch was made with this worktree (`git worktree add -b`, as the worker's text says):
// its history starts with its creation, at the moment the worktree's git folder was written (git
// never writes `commondir` again). A branch that was there before, or whose start git no longer
// keeps, is not known to be.
async function madeWithTree(root: string, tree: string, branch: string): Promise<boolean> {
  const dir = gitDirOf(tree);
  const log = await git(
    root,
    'log',
    '-g',
    '--date=unix',
    '--format=%gd%x09%gs',
    `refs/heads/${branch}`,
    '--',
  );
  const first = log?.trim().split(/\r?\n/).at(-1);
  const born = /@\{(\d+)\}\tbranch: Created from /.exec(first ?? '')?.[1];
  if (dir === undefined || born === undefined) return false;
  try {
    const after = lstatSync(join(dir, 'commondir')).mtimeMs - Number(born) * 1000;
    return after > -MADE_TOGETHER_MS && after < MADE_TOGETHER_MS;
  } catch {
    return false;
  }
}

// Whether Otea can prove the branch of the item's worktree is the item's own: with its mark, that
// Otea made it for the item; with none (a worktree made by hand), that it is named for the item or
// was made with the worktree. In doubt it is not.
async function itemsOwn(root: string, tree: string, id: string, branch: string): Promise<boolean> {
  const mark = readCopyMark(tree);
  if (mark !== undefined) return madeByOtea(mark, id, branch);
  return namesItem(branch, id) || (await madeWithTree(root, tree, branch));
}

// Moves the worktree aside. On Windows this fails, with nothing touched, while a program works in the
// folder or holds a file of it (macOS and Linux move and remove it all the same, as git does). A virus scanner lets go in a moment, so it is tried a few times.
export async function moveAside(tree: string): Promise<boolean> {
  for (const wait of [0, 200, 600]) {
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    try {
      await rename(tree, leavingOf(tree));
      return true;
    } catch {
      // The next try; after the last one, the next close or start.
    }
  }
  return false;
}

// Ends taking away a worktree that was moved aside: git's own entry of it (only that one), then its
// files. Never `git worktree remove`: on Windows it goes through a junction (an agent links the
// project's node_modules rather than install it again) and empties the person's own folder; and it
// stops at a path longer than 260 characters, or at a file in use, after it has dropped its entry,
// which left the whole folder there with nobody to know it. `removeTree` takes a link as a link. What
// cannot be removed now stays under this name, and the next start goes on with it.
export async function takeAway(root: string, tree: string): Promise<void> {
  // A copy made again at its place (the item was reopened) has the entry now: it is that copy's.
  if (!isThere(tree)) await forgetWorktree(root, tree);
  await removeTree(leavingOf(tree));
}

// The branches the project's boards protect (`protectedBases`), read when they are needed.
export type Bases = () => readonly string[];

export type Tidied = { tmp: boolean; worktree: boolean; branch: string | undefined };

// Takes away what the closed item `id` left under `root`'s `.otea/`, and says what went. `bases`: the
// branches the project's boards protect, which stay.
export async function tidyClosedItem(
  root: string,
  id: string,
  bases: readonly string[] = [],
): Promise<Tidied> {
  const done: Tidied = { tmp: false, worktree: false, branch: undefined };
  if (!SAFE_ID.test(id)) return done;
  const tmp = join(root, '.otea', 'tmp', id);
  if (isFolder(tmp)) {
    try {
      await rm(tmp, { recursive: true, force: true });
      done.tmp = !isFolder(tmp);
    } catch {
      // Something holds a file (a browser still running): the next close or sync tries again.
    }
  }
  const tree = join(root, '.otea', 'worktrees', id);
  if (!isFolder(tree)) return done;
  const branch = await branchOfWorktree(root, tree);
  // A folder git does not list as a worktree of this repository is not Otea's to remove, but an empty
  // one holds nothing (a worktree removed while a program was in it): `rmdir` takes no other.
  if (branch === undefined) {
    if ((await git(root, 'worktree', 'list')) !== undefined)
      await rmdir(tree).catch(() => undefined);
    return done;
  }
  // One git would refuse (changes, files nobody committed, a lock) keeps everything it has, links and
  // dependencies too: it stays to be worked in.
  if (!(await losesNothing(tree))) return done;
  // A folder an earlier tidy could not end is in the way of the name: while it is, this one waits. It
  // may take minutes, so the worktree is looked at again after it, just before it is moved.
  if (isThere(leavingOf(tree))) {
    if (await mayBeListed(root, leavingOf(tree))) return done;
    await removeTree(leavingOf(tree)).catch(() => undefined);
    if (!(await losesNothing(tree))) return done;
  }
  const mark = readCopyMark(tree);
  // Asked while the worktree is at its place: its git folder says when it was made.
  const own = branch !== null && (await itemsOwn(root, tree, id, branch));
  if (!isFolder(tree) || samePlace(root, tree) || !(await moveAside(tree))) return done;
  await takeAway(root, tree).catch(() => undefined);
  // No `git worktree prune`: it takes every worktree of the repository whose folder is not there now,
  // the person's own included (a folder on a drive that is off, a network share that is not mounted).
  done.worktree = true;
  // A merged branch goes only when it is proved the item's own (`itemsOwn`), and never one the
  // repository lives on (`stays`).
  if (
    own &&
    branch !== null &&
    !(await stays(root, branch, bases)) &&
    (await inBase(root, branch, mark))
  ) {
    if ((await git(root, 'branch', '-D', branch)) !== undefined) done.branch = branch;
  }
  return done;
}

// One tidy of an item at a time: a second close (or the sweep) of the same item waits for the first.
const running = new Map<string, Promise<unknown>>();

// `work` on the copy named `id`, after any other work on it in this process has ended.
export function alone<T>(root: string, id: string, work: () => Promise<T>): Promise<T> {
  const key = `${root}\0${id}`;
  const earlier = running.get(key);
  const next = (earlier ?? Promise.resolve()).catch(() => undefined).then(work);
  running.set(key, next);
  const forget = () => {
    if (running.get(key) === next) running.delete(key);
  };
  next.then(forget, forget);
  return next;
}

const once = (root: string, id: string, bases: readonly string[]): Promise<Tidied> =>
  alone(root, id, () => tidyClosedItem(root, id, bases));

// Resolves when no tidy is running (for a test that looks at what a close left).
export async function tidyIdle(): Promise<void> {
  while (running.size > 0) await Promise.allSettled([...running.values()]);
}

// The tidy a project in a checkout at `root` runs when an item closes: in the background, never in the
// move that closes it and never holding the process that runs it.
// `bases` is read as the item closes, while the project is open.
export function tidyAt(root: string, bases: Bases = () => []): Tidy {
  return (id) => {
    try {
      void once(root, id, bases()).catch(() => undefined);
    } catch {
      // Bases that cannot be read: nothing is taken away, and the move that closed the item stands.
    }
  };
}

// Whether a copy Otea made is in `root`'s `.otea/worktrees/` (its mark is in the copy's git folder), or
// a half-made folder of dependencies of one is: Otea was there, so what it left is its to finish.
export function hasMarkedCopy(root: string): boolean {
  const base = join(root, '.otea', 'worktrees');
  try {
    return readdirSync(base).some((name) => {
      const path = join(base, name);
      if (name.endsWith('.copying') || name.endsWith(LEAVING)) return isFolder(path);
      return isFolder(path) && readCopyMark(path) !== undefined;
    });
  } catch {
    return false;
  }
}

// The sweep at the server's start, where Otea was asked to be: the project says yes (`on`: it does the
// paperwork), or a copy it made is there. Nothing at all runs for a project that did not say yes, and
// has none: its agents' own worktrees and branches are theirs.
export async function sweepWhereAsked(
  root: string,
  closed: (id: string) => boolean,
  on: boolean,
  bases: Bases = () => [],
): Promise<void> {
  if (!on && !hasMarkedCopy(root)) return;
  await sweepAt(root, closed, bases);
  await sweepCheckCopies(root, COPYING_OLD_MS);
}

// What a process that ended half way left: at the server's start, the copies of items that are closed
// (their dependencies, their worktree) go on being taken away, and a half-made folder of dependencies
// no claim is making any more is removed. Only inside `.otea/worktrees/`, only what `tidyClosedItem`
// would remove, only after looking at each folder again. `closed` says whether an item is closed.
export async function sweepAt(
  root: string,
  closed: (id: string) => boolean,
  bases: Bases = () => [],
): Promise<void> {
  const base = join(root, '.otea', 'worktrees');
  if (!isFolder(base)) return;
  let names: string[];
  try {
    names = await readdir(base);
  } catch {
    return;
  }
  for (const name of names) {
    if (name.endsWith('.copying')) {
      const id = name.slice(0, -'.copying'.length);
      const folder = join(base, name);
      if (!SAFE_ID.test(id) || !isFolder(folder)) continue;
      try {
        if (Date.now() - (await lstat(folder)).mtimeMs < COPYING_OLD_MS) continue;
        if (copyingOf(join(base, id)) === folder) await removeTree(folder);
      } catch {
        // The next start tries again.
      }
      continue;
    }
    if (name.endsWith(LEAVING)) {
      const id = name.slice(0, -LEAVING.length);
      const tree = join(base, id);
      // Only what a tidy moved aside: of a closed item, and no worktree git lists under this name.
      if (!SAFE_ID.test(id) || !closed(id) || !isFolder(leavingOf(tree))) continue;
      if (await mayBeListed(root, leavingOf(tree))) continue;
      await takeAway(root, tree).catch(() => undefined);
      continue;
    }
    if (SAFE_ID.test(name) && closed(name)) await once(root, name, bases()).catch(() => undefined);
  }
}
