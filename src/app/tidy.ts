import { execFile } from 'node:child_process';
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { lstat, readdir, rm, rmdir, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { sweepCheckCopies } from './check-copy.ts';
import type { Tidy } from './context.ts';
import { copyingOf, readCopyMark, removeTree } from './copy.ts';

// What an item leaves in the repository it was worked in, taken away once it is closed (field study,
// D-80d53b: eleven worktrees with their branches and 415 MB of browser profiles stayed after the work
// was Done). Only what Otea's own texts tell the agents to make for the item is touched, and only
// where it is told to make it: `.otea/tmp/<id>/` (scratch, deleted at handoff and never kept) and
// `.otea/worktrees/<id>/` (the item's own worktree), plus the branch checked out in that worktree once
// it is in the base. Nothing outside `.otea/`, nothing git would refuse to lose: a worktree with
// changes (or one something still holds) stays where it is, a branch the base does not hold stays,
// and nothing is forced.
//
// None of it blocks the process that closes the item (the desk's server answers while a copy with its
// dependencies, tens of thousands of files, goes): every git call and every removal is asynchronous,
// and a copy that was half removed when its process ended is finished by the sweep at the server's
// start (`sweepAt`). What is removed is checked just before it is: that the folder is a real folder
// under `.otea/worktrees/`, one git lists as a worktree of this repository, and (for dependencies)
// that it is the copy Otea made for that item.

const GIT_MS = 15_000;
// Removing a worktree is the one git call that grows with what is in it: a worktree an agent made
// holds its own dependencies, and a limit made for a status would leave it half removed.
const REMOVE_MS = 180_000;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// A half-made copy of dependencies older than this is no claim at work (the foreground budget is 2 min).
const COPYING_OLD_MS = 30 * 60_000;

function gitFor(timeout: number, cwd: string, ...args: string[]): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(
      'git',
      args,
      {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        timeout,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout) => done(error ? undefined : stdout),
    );
  });
}

const git = (cwd: string, ...args: string[]) => gitFor(GIT_MS, cwd, ...args);

// The same folder by where it really is: git lists a worktree by its real path (macOS' /var is
// /private/var), the folder asked for may be spelled through a link.
const sameFolder = (a: string, b: string): boolean => {
  const real = (path: string) => {
    try {
      return realpathSync.native(path);
    } catch {
      return resolve(path);
    }
  };
  const norm = (path: string) => real(path).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32'
    ? norm(a).toLowerCase() === norm(b).toLowerCase()
    : norm(a) === norm(b);
};

// A real folder, never a link to somewhere else.
function isFolder(path: string): boolean {
  try {
    const stat = lstatSync(path);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

// The branch checked out in the worktree at `folder`, when the repository lists it.
async function branchOfWorktree(root: string, folder: string): Promise<string | undefined | null> {
  const listed = await git(root, 'worktree', 'list', '--porcelain');
  if (listed === undefined) return undefined;
  for (const block of listed.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const path = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
    if (path === undefined || !sameFolder(path, folder)) continue;
    const ref = lines.find((line) => line.startsWith('branch '))?.slice('branch '.length);
    return ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null;
  }
  return undefined;
}

// Whether the base the person's checkout is on (or the remote's copy of it) already holds every commit
// of `branch`: a squash merge leaves none of it as an ancestor, and that branch is kept.
async function inBase(root: string, branch: string): Promise<boolean> {
  const head = (await git(root, 'symbolic-ref', '--short', 'HEAD'))?.trim();
  if (!head) return false;
  if ((await git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)) === undefined)
    return false;
  for (const base of [head, `origin/${head}`])
    if (
      (await git(root, 'merge-base', '--is-ancestor', `refs/heads/${branch}`, base)) !== undefined
    )
      return true;
  return false;
}

// The branches a repository lives on, which no item's close takes away though everything in them is in
// the base: the usual names, the ones a board protects (`bases`), the one git gives a new repository
// here, and the one each remote gives by default. A git that does not say the remotes' keeps it.
const LIVED_ON = new Set(['main', 'master', 'develop', 'development', 'dev', 'trunk']);
async function livedOn(root: string, branch: string, bases: readonly string[]): Promise<boolean> {
  if (LIVED_ON.has(branch.toLowerCase()) || bases.includes(branch)) return true;
  if ((await git(root, 'config', '--get', 'init.defaultBranch'))?.trim() === branch) return true;
  const heads = await git(
    root,
    'for-each-ref',
    '--format=%(symref:lstrip=3)',
    'refs/remotes/*/HEAD',
  );
  return heads === undefined || heads.split(/\r?\n/).includes(branch);
}

// Takes the links out of a worktree that is about to go, and never what they point at. An agent links
// the project's node_modules into its worktree rather than install it again; on Windows that is a
// junction, and `git worktree remove` goes through it and empties the person's own folder. Every
// folder is read, a node_modules installed there too (`npm link` leaves such a link inside one).
// False when one could not be read or taken out: then the worktree stays.
async function dropLinks(root: string, tree: string): Promise<boolean> {
  const tracked = new Set(
    ((await git(tree, 'ls-files', '-s', '-z')) ?? '')
      .split('\0')
      .flatMap((line) => (line.startsWith('120000 ') ? [line.slice(line.indexOf('\t') + 1)] : [])),
  );
  const walk = async (dir: string, under: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const name = under === '' ? entry.name : `${under}/${entry.name}`;
      // (one git keeps is a file of the branch: git takes it out itself, as the link it is)
      if (entry.isSymbolicLink()) {
        if (!tracked.has(name)) await dropLink(path);
      } else if (entry.isDirectory()) await walk(path, name);
    }
  };
  try {
    await walk(tree, '');
    return !sameFolder(root, tree);
  } catch {
    return false;
  }
}

async function dropLink(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch {
    // a link to a folder goes with rmdir, which takes the link and never what is behind it
    await rmdir(path);
  }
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
  // A folder git does not list as a worktree of this repository is not Otea's to remove.
  if (branch === undefined) return done;
  // One git would refuse (changes, files nobody committed) keeps everything it has, links and
  // dependencies too: it stays to be worked in.
  if ((await git(tree, 'status', '--porcelain'))?.trim() !== '') return done;
  // The dependencies of a copy Otea made go first, as files and never as what a link in them names,
  // a few at a time so whoever runs this keeps answering. It is checked again just before: the folder
  // is still a real folder under `.otea/worktrees/`, still Otea's copy of this very item.
  const modules = join(tree, 'node_modules');
  if (isFolder(tree) && readCopyMark(tree)?.id === id) {
    await removeTree(modules).catch(() => undefined);
  }
  if (!(await dropLinks(root, tree))) return done;
  // Without --force: git refuses a worktree with changes, untracked files, or one that is locked.
  if (!isFolder(tree) || (await gitFor(REMOVE_MS, root, 'worktree', 'remove', tree)) === undefined)
    return done;
  // `git worktree remove` took this worktree's own entry with it. No `git worktree prune`: it takes
  // every worktree of the repository whose folder is not there now, the person's own included (a
  // folder on a drive that is off, a network share that is not mounted).
  done.worktree = true;
  if (branch !== null && !(await livedOn(root, branch, bases)) && (await inBase(root, branch))) {
    if ((await git(root, 'branch', '-D', branch)) !== undefined) done.branch = branch;
  }
  return done;
}

// One tidy of an item at a time: a second close (or the sweep) of the same item waits for the first.
const running = new Map<string, Promise<unknown>>();

function once(root: string, id: string, bases: readonly string[]): Promise<Tidied> {
  const key = `${root}\0${id}`;
  const earlier = running.get(key);
  const next = (earlier ?? Promise.resolve())
    .catch(() => undefined)
    .then(() => tidyClosedItem(root, id, bases));
  running.set(key, next);
  const forget = () => {
    if (running.get(key) === next) running.delete(key);
  };
  next.then(forget, forget);
  return next;
}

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
      if (name.endsWith('.copying')) return isFolder(path);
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
    if (SAFE_ID.test(name) && closed(name)) await once(root, name, bases()).catch(() => undefined);
  }
}
