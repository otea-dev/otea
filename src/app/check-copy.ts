import { mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { COPY_MARK, copyDependencies, copyingOf, markOf, removeTree, SAFE_ID } from './copy.ts';
import { firstLines, gitRun, succeeded } from './git-run.ts';

// The path with every link on the way to it followed, also when the last folders are already gone: the
// nearest ancestor that exists is resolved and the rest is put back. git writes the real path of a
// worktree in its entry, and the temporary folder of macOS (/var) is a link to /private/var.
const realOf = (path: string): string => {
  let rest = '';
  let here = resolve(path);
  for (;;) {
    try {
      return join(realpathSync.native(here), rest);
    } catch {
      const up = dirname(here);
      if (up === here) return resolve(path);
      rest = rest === '' ? basename(here) : join(basename(here), rest);
      here = up;
    }
  }
};

// The same folder, spelled the way git spelled it or the way we did, through links or not. Windows and
// macOS keep a folder's name whatever the case it is written in.
const sameFolder = (a: string, b: string): boolean => {
  const norm = (path: string) => realOf(path).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' || process.platform === 'darwin'
    ? norm(a).toLowerCase() === norm(b).toLowerCase()
    : norm(a) === norm(b);
};

// The copy the checks run in when the commit to check is in a folder that is not Otea's own copy of the
// item: an agent that works in a worktree of its harness (`.claude/worktrees/x`), or a folder it made
// itself. The checks never run there, and never in the person's own folder: they run in a copy of Otea's
// made at that very commit (a detached worktree under `.otea/checks/`, the dependencies copied from the
// person's folder, never linked), and it goes when they have run. Nothing of the agent's folder or the
// person's is written, whatever a check does.

export type CheckCopy = {
  path: string;
  // What Otea says of it to whoever hands in.
  line: string;
  // Takes it away: its dependencies as files (never what a link names), then the worktree, and only its
  // own entry in the repository's list of worktrees.
  dispose: () => Promise<void>;
};

export const checkCopyBase = (checkout: string): string => join(checkout, '.otea', 'checks');

// The name of the copy: the item, the commit and the process that runs the checks, so two handoffs of
// one commit never take away the copy the other is running in.
export const checkCopyName = (id: string, tip: string, pid = process.pid): string =>
  `${id}-${tip.slice(0, 12)}-${pid}`;

// Takes away the entry git keeps of the worktree at `tree` when its folder is already gone, and only
// that entry: never `git worktree prune`, which would take every worktree of the repository whose
// folder is not there now (the person's own on a drive that is off).
export async function forgetWorktree(checkout: string, tree: string): Promise<void> {
  const common = await gitRun(checkout, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]);
  if (!succeeded(common)) return;
  const area = join(common.output.trim(), 'worktrees');
  let names: string[];
  try {
    names = readdirSync(area);
  } catch {
    return;
  }
  for (const name of names) {
    let named = '';
    try {
      named = readFileSync(join(area, name, 'gitdir'), 'utf8').trim();
    } catch {
      continue;
    }
    // The entry names the worktree's `.git` file, from the entry's own folder when git was told to
    // keep relative paths (`worktree.useRelativePaths`).
    if (sameFolder(resolve(area, name, named, '..'), tree)) await removeTree(join(area, name));
  }
}

// Removes a check copy: whatever it holds goes as files, a link as a link, and git's entry goes with it.
// Never `git worktree remove` first: it goes through the links of a package inside the copy (a junction
// on Windows, `packages/*/node_modules`) and empties what they name, the person's own folders. The
// whole tree goes through `removeTree`, which takes a link as a link, and then the entry git keeps of
// this one worktree, never another's.
export async function removeCheckCopy(checkout: string, tree: string): Promise<void> {
  await removeTree(copyingOf(tree)).catch(() => undefined);
  await removeTree(tree).catch(() => undefined);
  await forgetWorktree(checkout, tree);
}

export type CheckCopyIn = {
  // The person's checkout (where git lists the worktrees, and the dependencies are copied from).
  checkout: string;
  id: string;
  tip: string;
  slots: string;
  alive: (pid: number) => boolean;
  budgetMs?: number;
};

// Makes the copy the checks of `tip` run in. It says why when it cannot: the handoff is then refused,
// never let through unchecked.
export async function makeCheckCopy(input: CheckCopyIn): Promise<CheckCopy | { why: string }> {
  const { checkout, id, tip } = input;
  if (!SAFE_ID.test(id)) return { why: `${id} is not an item id Otea makes a folder for` };
  if (!/^[0-9a-f]{40}$/.test(tip)) return { why: `${tip} is not a commit` };
  const base = checkCopyBase(checkout);
  const path = join(base, checkCopyName(id, tip));
  // A copy a killed handoff left (the same commit) goes first: a check copy is made new every time.
  try {
    await lstat(path);
    await removeCheckCopy(checkout, path);
  } catch {
    // none there
  }
  mkdirSync(base, { recursive: true });
  const added = await gitRun(checkout, ['worktree', 'add', '-q', '--detach', '--', path, tip]);
  if (!succeeded(added))
    return {
      why: `git could not make it (${firstLines(added.output || added.error || 'no answer', 6)})`,
    };
  const mark = markOf(path, COPY_MARK);
  if (mark !== undefined)
    await writeFile(
      mark,
      `${JSON.stringify({ id, branch: '', base: '', baseCommit: tip, checks: true })}\n`,
    );
  const deps = await copyDependencies({
    source: checkout,
    tree: path,
    slots: input.slots,
    alive: input.alive,
    ...(input.budgetMs === undefined ? {} : { budgetMs: input.budgetMs }),
  });
  return {
    path,
    line: `Otea runs the checks in a copy of its own made at ${tip.slice(0, 7)}${deps.deps === 'copied' ? ', with the dependencies copied from your folder' : ''}: your folder and the agent's are not touched.`,
    dispose: () => removeCheckCopy(checkout, path),
  };
}

// The check copies older than `olderMs` under `checkout`'s `.otea/checks/`: what a process killed
// before its handoff ended left. Only what the base names, only real folders.
export async function sweepCheckCopies(checkout: string, olderMs: number): Promise<void> {
  const base = checkCopyBase(checkout);
  let names: string[];
  try {
    names = await readdir(base);
  } catch {
    return;
  }
  for (const name of names) {
    const path = join(base, name);
    try {
      const info = await lstat(path);
      if (info.isSymbolicLink() || !info.isDirectory()) continue;
      if (Date.now() - info.mtimeMs < olderMs) continue;
      await removeCheckCopy(checkout, path);
    } catch {
      // The next start tries again.
    }
  }
}
