import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  rmSync,
  unlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import type { Tidy } from './context.ts';
import { COPY_MARK, removeTree } from './copy.ts';

// What an item leaves in the repository it was worked in, taken away once it is closed (field study,
// D-80d53b: eleven worktrees with their branches and 415 MB of browser profiles stayed after the work
// was Done). Only what Otea's own texts tell the agents to make for the item is touched, and only
// where it is told to make it: `.otea/tmp/<id>/` (scratch, deleted at handoff and never kept) and
// `.otea/worktrees/<id>/` (the item's own worktree), plus the branch checked out in that worktree once
// it is in the base. Nothing outside `.otea/`, nothing git would refuse to lose: a worktree with
// changes (or one something still holds) stays where it is, a branch the base does not hold stays,
// and nothing is forced.

const GIT_MS = 15_000;
// Removing a worktree is the one git call that grows with what is in it: a copy Otea made holds its
// dependencies, tens of thousands of files, and a limit made for a status would leave it half removed.
const REMOVE_MS = 180_000;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function git(cwd: string, ...args: string[]): string | undefined {
  return gitFor(GIT_MS, cwd, ...args);
}

function gitFor(timeout: number, cwd: string, ...args: string[]): string | undefined {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout,
      env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
    });
  } catch {
    return undefined;
  }
}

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
function branchOfWorktree(root: string, folder: string): string | undefined | null {
  const listed = git(root, 'worktree', 'list', '--porcelain');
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
function inBase(root: string, branch: string): boolean {
  const head = git(root, 'symbolic-ref', '--short', 'HEAD')?.trim();
  if (!head) return false;
  const bases = [head, `origin/${head}`];
  return bases.some(
    (base) =>
      git(root, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`) !== undefined &&
      git(root, 'merge-base', '--is-ancestor', `refs/heads/${branch}`, base) !== undefined,
  );
}

// Takes the links out of a worktree that is about to go, and never what they point at. An agent links
// the project's node_modules into its worktree rather than install it again; on Windows that is a
// junction, and `git worktree remove` goes through it and empties the person's own folder. Every
// folder is read, a node_modules installed there too (`npm link` leaves such a link inside one).
// False when one could not be read or taken out: then the worktree stays.
function dropLinks(root: string, tree: string): boolean {
  const tracked = new Set(
    (git(tree, 'ls-files', '-s', '-z') ?? '')
      .split('\0')
      .flatMap((line) => (line.startsWith('120000 ') ? [line.slice(line.indexOf('\t') + 1)] : [])),
  );
  const walk = (dir: string, under: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const name = under === '' ? entry.name : `${under}/${entry.name}`;
      // (one git keeps is a file of the branch: git takes it out itself, as the link it is)
      if (entry.isSymbolicLink()) {
        if (!tracked.has(name)) dropLink(path);
      } else if (entry.isDirectory()) walk(path, name);
    }
  };
  try {
    walk(tree, '');
    return !sameFolder(root, tree);
  } catch {
    return false;
  }
}

function dropLink(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // a link to a folder goes with rmdir, which takes the link and never what is behind it
    rmdirSync(path);
  }
}

export type Tidied = { tmp: boolean; worktree: boolean; branch: string | undefined };

// Takes away what the closed item `id` left under `root`'s `.otea/`, and says what went.
export function tidyClosedItem(root: string, id: string): Tidied {
  const done: Tidied = { tmp: false, worktree: false, branch: undefined };
  if (!SAFE_ID.test(id)) return done;
  const tmp = join(root, '.otea', 'tmp', id);
  if (isFolder(tmp)) {
    try {
      rmSync(tmp, { recursive: true, force: true });
      done.tmp = !existsSync(tmp);
    } catch {
      // Something holds a file (a browser still running): the next close or sync tries again.
    }
  }
  const tree = join(root, '.otea', 'worktrees', id);
  if (!isFolder(tree)) return done;
  const branch = branchOfWorktree(root, tree);
  // A folder git does not list as a worktree of this repository is not Otea's to remove.
  if (branch === undefined) return done;
  // One git would refuse (changes, files nobody committed) keeps its links: it stays to be worked in.
  if (git(tree, 'status', '--porcelain')?.trim() !== '') return done;
  if (!dropLinks(root, tree)) return done;
  // Without --force: git refuses a worktree with changes, untracked files, or one that is locked.
  if (gitFor(REMOVE_MS, root, 'worktree', 'remove', tree) === undefined) return done;
  done.worktree = true;
  git(root, 'worktree', 'prune');
  if (branch !== null && inBase(root, branch)) {
    if (git(root, 'branch', '-D', branch) !== undefined) done.branch = branch;
  }
  return done;
}

// The tidy a project in a checkout at `root` runs when an item closes. A copy Otea made holds its
// own dependencies: they go first, as files and never as what a link in them names, a few at a time
// so the server that runs this keeps answering, and the rest goes as for any worktree.
export function tidyAt(root: string): Tidy {
  return (id) => {
    const modules = join(root, '.otea', 'worktrees', id, 'node_modules');
    if (SAFE_ID.test(id) && existsSync(join(root, '.otea', 'worktrees', id, COPY_MARK))) {
      void removeTree(modules)
        .catch(() => undefined)
        .then(() => tidyClosedItem(root, id))
        .catch(() => undefined);
      return;
    }
    tidyClosedItem(root, id);
  };
}
