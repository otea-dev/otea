import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Tidy } from './context.ts';

// What an item leaves in the repository it was worked in, taken away once it is closed (field study,
// D-80d53b: eleven worktrees with their branches and 415 MB of browser profiles stayed after the work
// was Done). Only what Otea's own texts tell the agents to make for the item is touched, and only
// where it is told to make it: `.otea/tmp/<id>/` (scratch, deleted at handoff and never kept) and
// `.otea/worktrees/<id>/` (the item's own worktree), plus the branch checked out in that worktree once
// it is in the base. Nothing outside `.otea/`, nothing git would refuse to lose: a worktree with
// changes (or one something still holds) stays where it is, a branch the base does not hold stays,
// and nothing is forced.

const GIT_MS = 15_000;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function git(cwd: string, ...args: string[]): string | undefined {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: GIT_MS,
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
  // Without --force: git refuses a worktree with changes, untracked files, or one that is locked.
  if (git(root, 'worktree', 'remove', tree) === undefined) return done;
  done.worktree = true;
  git(root, 'worktree', 'prune');
  if (branch !== null && inBase(root, branch)) {
    if (git(root, 'branch', '-D', branch) !== undefined) done.branch = branch;
  }
  return done;
}

// The tidy a project in a checkout at `root` runs when an item closes.
export function tidyAt(root: string): Tidy {
  return (id) => {
    tidyClosedItem(root, id);
  };
}
