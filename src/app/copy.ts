import {
  appendFileSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
} from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readlink,
  rename,
  rmdir,
  stat,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { type Ran, runTree } from './run-tree.ts';

// The copy of the project an agent works in, made by Otea before the agent starts: a git worktree on
// a branch of its own, with the project's dependencies in it. The rules, each one for something that
// went wrong or could:
//  - A copy is a copy, never a link: a junction or a symlink to the person's `node_modules` lets the
//    removal of the copy (git on Windows follows it) empty the person's own folder. The dependencies
//    are copied file by file, and a link inside them is copied only as a link that stays inside the
//    copy; one that leaves it refuses the copy, and the copy that was made is checked again when it
//    is done.
//  - Nothing is half made: the dependencies go to `node_modules.copying` and take their name only
//    when whole; a kill leaves a folder the next claim removes (as links, never what they point at).
//  - The person's folder is never changed: git adds a worktree to the repository's own records and
//    leaves the checkout, its branch, its changes and its ignored files as they are.
//  - Every word that becomes a path or a branch is Otea's: the folder is built from the item's id
//    (a plain id, no separator), the branch from a prefix, the id and a slug, and git's own rules for
//    a branch name decide whether it is one.

export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// How long the dependencies may take in the agent's foreground, and how many copies run at once on
// this computer (each reads and writes as much as a project's `node_modules`).
export const DEPS_BUDGET_MS = 120_000;
export const MAX_DEP_COPIES = 3;
const SLOT_WAIT_MS = 30_000;
const GIT_MS = 60_000;
const FETCH_MS = 20_000;

export const COPYING = 'node_modules.copying';
// What marks a copy Otea made, and what it holds: how the copy began.
export const COPY_MARK = '.otea-copy.json';

const git = (cwd: string, args: string[], timeoutMs = GIT_MS): Promise<Ran> =>
  runTree('git', args, {
    cwd,
    timeoutMs,
    env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
    head: 40,
    tail: 40,
  });

const first = (text: string, lines = 3): string =>
  text.trim().split(/\r?\n/).slice(0, lines).join(' ').slice(0, 300);

// ---- The branch ---------------------------------------------------------------------------------

// A word of a title as part of a branch name: lowercase letters and digits joined by single dashes.
export function slugOf(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/, '');
  return slug === '' ? 'work' : slug;
}

// The prefix a board's branch part says its branches start with (`change/<id>-<slug>`), else `otea/`.
// A prefix is one plain word and a slash: nothing else a hint says is taken.
export function prefixOf(hint: string | undefined): string {
  const found =
    hint === undefined
      ? undefined
      : /(?<![\w./-])([a-z][a-z0-9-]{0,19})\/(?:<[^>]*>|\{[^}]*\}|[A-Z][A-Z0-9]*-\d+)/.exec(hint);
  return `${found?.[1] ?? 'otea'}/`;
}

// The branch name for an item, or why none can be made. It must be one git accepts as a branch, never
// start with a dash, never be the base, and not be taken (a leftover gets a number after it).
export async function branchFor(
  checkout: string,
  { prefix, id, title, base }: { prefix: string; id: string; title: string; base: string },
): Promise<{ branch: string } | { why: string }> {
  const stem = `${prefix}${id}-${slugOf(title)}`;
  for (let n = 0; n < 6; n++) {
    const branch = n === 0 ? stem : `${stem}-${n + 1}`;
    if (branch.startsWith('-') || branch === base) continue;
    const valid = await git(checkout, ['check-ref-format', '--branch', branch]);
    if (!valid.started || valid.code !== 0) continue;
    const taken = await git(checkout, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
    if (!taken.started) return { why: `git did not answer (${taken.error ?? 'it did not start'})` };
    if (taken.code === 1) return { branch };
  }
  return { why: `no free branch name starts with ${stem}` };
}

// ---- Links --------------------------------------------------------------------------------------

// Every link under `tree`, as links (nothing is followed): where each is and what it names.
export function linksUnder(tree: string): { path: string; target: string }[] {
  const out: { path: string; target: string }[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        let target = '';
        try {
          target = readlinkSync(path);
        } catch {}
        out.push({ path, target });
      } else if (entry.isDirectory()) walk(path);
    }
  };
  walk(tree);
  return out;
}

// Whether `target`, read from the link at `from`, stays inside `root`. A target that starts with the
// extended-length prefix Windows puts on a junction's is read without it.
export function staysInside(root: string, from: string, target: string): boolean {
  const plain = target.replace(/^\\\\\?\\/, '');
  const real = resolve(join(from, '..'), plain);
  const inside = relative(resolve(root), real);
  return (
    inside !== '' && !inside.startsWith('..') && !isAbsolute(inside) && !inside.includes(`..${sep}`)
  );
}

// The links under `tree` that leave it.
export function linksOut(tree: string): string[] {
  return linksUnder(tree)
    .filter(({ path, target }) => target === '' || !staysInside(tree, path, target))
    .map(({ path }) => path);
}

// Takes `path` away: files and folders are removed, a link is removed as a link and never entered.
// On Windows a junction is a link to a folder: `unlink` takes a link to a file, `rmdir` takes one to
// a folder, and neither touches what is behind it.
export async function removeTree(path: string): Promise<void> {
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(path);
  } catch {
    return;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) {
    try {
      await unlink(path);
    } catch {
      await rmdir(path);
    }
    return;
  }
  for (const entry of await readdir(path)) await removeTree(join(path, entry));
  await rmdir(path);
}

// ---- Copying dependencies -----------------------------------------------------------------------

class TooSlow extends Error {}
class Refused extends Error {}

// Copies `from` to `to` (which does not exist yet), file by file, ending with `TooSlow` at the
// deadline. A file is cloned where the filesystem can (copy-on-write) and copied where not, never
// hard-linked. A link is made again only when it names a place inside the tree it was read in.
async function copyTree(from: string, to: string, root: string, deadline: number): Promise<void> {
  await mkdir(to);
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (Date.now() > deadline) throw new TooSlow();
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isSymbolicLink()) {
      const named = await readlink(source);
      if (!staysInside(root, source, named))
        throw new Refused(`${relative(root, source) || source} is a link that leaves the folder`);
      const kind = await stat(source).then(
        (info) =>
          info.isDirectory() ? (process.platform === 'win32' ? 'junction' : 'dir') : 'file',
        () => 'file' as const,
      );
      await symlink(named, target, kind);
    } else if (entry.isDirectory()) await copyTree(source, target, root, deadline);
    else if (entry.isFile()) await copyFile(source, target, constants.COPYFILE_FICLONE);
    else throw new Refused(`${relative(root, source) || source} is not a file or a folder`);
  }
}

// A slot to copy in: at most `max` copies run at once on this computer, counted by the folders
// `slot-<n>` in `dir`, each holding the pid that took it; one whose process is gone is taken over.
export async function takeSlot(
  dir: string,
  max: number,
  alive: (pid: number) => boolean,
  waitMs = SLOT_WAIT_MS,
): Promise<(() => void) | undefined> {
  mkdirSync(dir, { recursive: true });
  const until = Date.now() + waitMs;
  for (;;) {
    for (let n = 0; n < max; n++) {
      const slot = join(dir, `slot-${n}`);
      try {
        mkdirSync(slot);
      } catch {
        const holder = Number(readIfThere(join(slot, 'pid')));
        if (Number.isInteger(holder) && holder > 0 && alive(holder)) continue;
        // Its holder is gone: the slot is taken over, once, by whoever removes the stale pid first.
        try {
          await unlink(join(slot, 'pid'));
        } catch {
          continue;
        }
      }
      try {
        await writeFile(join(slot, 'pid'), String(process.pid), { flag: 'wx' });
      } catch {
        continue;
      }
      return () => {
        void unlink(join(slot, 'pid'))
          .then(() => rmdir(slot))
          .catch(() => undefined);
      };
    }
    if (Date.now() > until) return undefined;
    await new Promise((done) => setTimeout(done, 250));
  }
}

function readIfThere(path: string): string {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return '';
  }
}

const lockOf = (folder: string): string | undefined => {
  const file = join(folder, 'package-lock.json');
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
};

export type Deps = 'copied' | 'setup' | 'none' | 'present';

// The dependencies of the copy at `tree`, from `source` (the person's folder): the node project's
// `node_modules`, copied when the person's folder has one and the lockfiles are the same. What cannot
// be copied says why, and the agent is told what to run.
export async function copyDependencies(options: {
  source: string;
  tree: string;
  slots: string;
  alive: (pid: number) => boolean;
  budgetMs?: number;
  max?: number;
}): Promise<{ deps: Deps; line?: string }> {
  const { source, tree, slots, alive } = options;
  const modules = join(source, 'node_modules');
  const into = join(tree, 'node_modules');
  if (existsSync(into)) return { deps: 'present' };
  const lock = lockOf(source);
  if (
    lock === undefined ||
    !existsSync(modules) ||
    lstatSync(modules).isSymbolicLink() ||
    lock !== lockOf(tree)
  )
    return { deps: 'none' };
  const made = join(tree, COPYING);
  await removeTree(made);
  const release = await takeSlot(slots, options.max ?? MAX_DEP_COPIES, alive);
  if (release === undefined)
    return {
      deps: 'none',
      line: "Dependencies were not copied (other copies are running): run the project's set-up in your copy.",
    };
  try {
    await copyTree(modules, made, modules, Date.now() + (options.budgetMs ?? DEPS_BUDGET_MS));
    const out = linksOut(made);
    if (out.length > 0)
      throw new Refused(`${relative(made, out[0] as string)} is a link that leaves the folder`);
    await rename(made, into);
    return { deps: 'copied' };
  } catch (error) {
    await removeTree(made).catch(() => undefined);
    const why =
      error instanceof TooSlow
        ? 'too slow'
        : error instanceof Refused
          ? error.message
          : first(String((error as Error).message ?? error), 1);
    return {
      deps: 'none',
      line: `Dependencies were not copied (${why}): run the project's set-up in your copy.`,
    };
  } finally {
    release();
  }
}

// ---- The copy -----------------------------------------------------------------------------------

export type CopyIn = {
  // The person's checkout of the repository the item's board names, and where the copies go.
  checkout: string;
  id: string;
  title: string;
  base: string;
  prefix: string;
  // The accepted set-up command and a way to run it in the copy (undefined: none accepted).
  setup?: (tree: string) => Promise<{ ok: boolean; output: string }>;
  slots: string;
  alive: (pid: number) => boolean;
  budgetMs?: number;
};

export type CopyOut =
  | {
      made: true;
      path: string;
      branch: string;
      base: string;
      baseCommit: string;
      // The copy was there already (a second round): nothing was made again.
      kept: boolean;
      deps: Deps;
      lines: string[];
    }
  | { made: false; why: string; lines: string[] };

const refused = (why: string): CopyOut => ({ made: false, why, lines: [why] });

// Whether `path` is a folder git lists as a worktree of `checkout`, and its branch.
async function worktreeAt(
  checkout: string,
  path: string,
): Promise<{ branch: string | null } | undefined | 'unknown'> {
  const listed = await git(checkout, ['worktree', 'list', '--porcelain']);
  if (!listed.started || listed.code !== 0) return 'unknown';
  const same = (a: string, b: string) => {
    const norm = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '');
    return process.platform === 'win32'
      ? norm(a).toLowerCase() === norm(b).toLowerCase()
      : norm(a) === norm(b);
  };
  for (const block of listed.output.split(/\n(?=worktree )/)) {
    const lines = block.split('\n');
    const at = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
    if (at === undefined || !same(at, path)) continue;
    const ref = lines.find((line) => line.startsWith('branch '))?.slice('branch '.length);
    return { branch: ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null };
  }
  return undefined;
}

// Makes the copy of `id`: the worktree, its branch from the base as it is on the remote when there is
// one, and its dependencies. It stops, saying why, on anything it did not expect.
export async function makeCopy(input: CopyIn): Promise<CopyOut> {
  const { checkout, id, title, base, prefix } = input;
  if (!SAFE_ID.test(id)) return refused(`${id} is not an item id Otea makes a folder for.`);
  const probe = await git(checkout, ['rev-parse', '--show-toplevel']);
  if (!probe.started || probe.code !== 0)
    return refused(`${checkout} is not a git repository, so Otea makes no copy there.`);
  const tree = join(checkout, '.otea', 'worktrees', id);
  const lines: string[] = [];
  const exists = (() => {
    try {
      return lstatSync(tree);
    } catch {
      return undefined;
    }
  })();
  let branch: string;
  let baseCommit: string;
  let kept = false;
  if (exists !== undefined) {
    // A second claim of an item (sent back for another round): its copy is the one it has.
    if (exists.isSymbolicLink() || !exists.isDirectory())
      return refused(
        `${tree} is not a folder Otea made: it was left as it is, and no copy was made.`,
      );
    const known = await worktreeAt(checkout, tree);
    if (known === 'unknown')
      return refused('git did not say which worktrees this repository has: nothing was made.');
    if (known === undefined || known.branch === null)
      return refused(
        `${tree} is not a worktree of this repository: it was left as it is, and no copy was made.`,
      );
    branch = known.branch;
    kept = true;
    const marked = readIfThere(join(tree, COPY_MARK));
    baseCommit = marked
      ? String((JSON.parse(marked) as { baseCommit?: string }).baseCommit ?? '')
      : '';
  } else {
    // The base as the remote has it, when there is a remote; a fetch that fails is said, never hidden.
    const remotes = await git(checkout, ['remote']);
    let start = base;
    if (remotes.started && remotes.output.split('\n').includes('origin')) {
      const got = await git(checkout, ['fetch', '--quiet', 'origin', base], FETCH_MS);
      const remote = await git(checkout, [
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/remotes/origin/${base}`,
      ]);
      if (got.code !== 0 || !got.started) {
        lines.push(
          `Otea could not fetch origin (${first(got.output || got.error || 'no answer')}): the copy starts from your ${base}, which may be behind it.`,
        );
      } else if (remote.code === 0) start = `refs/remotes/origin/${base}`;
    }
    const resolved = await git(checkout, ['rev-parse', '--verify', '--quiet', `${start}^{commit}`]);
    if (!resolved.started || resolved.code !== 0)
      return refused(
        `The base ${base} is not a branch of this repository (git: ${first(resolved.output || resolved.error || 'no answer')}), so Otea made no copy.`,
      );
    baseCommit = resolved.output.trim();
    const named = await branchFor(checkout, { prefix, id, title, base });
    if ('why' in named) return refused(`Otea made no copy: ${named.why}.`);
    branch = named.branch;
    mkdirSync(join(checkout, '.otea', 'worktrees'), { recursive: true });
    keepOutOfGit(checkout);
    const added = await git(checkout, [
      'worktree',
      'add',
      '-q',
      '--no-track',
      '-b',
      branch,
      '--',
      tree,
      baseCommit,
    ]);
    if (!added.started || added.code !== 0)
      return refused(
        `git could not make the copy: ${first(added.output || added.error || 'no answer', 6)}. Nothing was made.`,
      );
    await writeFile(join(tree, COPY_MARK), `${JSON.stringify({ id, branch, base, baseCommit })}\n`);
    appendExclude(tree, COPY_MARK);
  }
  // A folder of dependencies a killed claim left half made goes first.
  await removeTree(join(tree, COPYING)).catch(() => undefined);
  const copied = await copyDependencies({
    source: checkout,
    tree,
    slots: input.slots,
    alive: input.alive,
    ...(input.budgetMs === undefined ? {} : { budgetMs: input.budgetMs }),
  });
  let deps = copied.deps;
  if (copied.line) lines.push(copied.line);
  if (deps === 'none' && input.setup) {
    const ran = await input.setup(tree);
    if (ran.ok) deps = 'setup';
    else
      lines.push(
        `Otea could not set up your copy: ${first(ran.output, 6)}. Fix it in ${tree} if you can; ask with otea ask if you cannot.`,
      );
  }
  return {
    made: true,
    path: tree,
    branch,
    base,
    baseCommit,
    kept,
    deps,
    lines,
  };
}

// `.otea/` stays out of git in this repository (its common dir's `info/exclude`), appended to and
// never overwritten.
function keepOutOfGit(checkout: string): void {
  appendExclude(checkout, '.otea/');
}

function appendExclude(folder: string, entry: string): void {
  try {
    const found = readIfThere(join(folder, '.git'));
    // A linked worktree's `.git` is a file that names its git dir; the exclude file is the common one.
    const dir = found.startsWith('gitdir:')
      ? resolve(folder, found.slice(7).trim(), '..', '..')
      : join(folder, '.git');
    const file = join(dir, 'info', 'exclude');
    const current = readIfThere(file);
    if (current.split(/\r?\n/).some((line) => line.trim() === entry)) return;
    mkdirSync(join(dir, 'info'), { recursive: true });
    appendFileSync(file, `${current === '' || current.endsWith('\n') ? '' : '\n'}${entry}\n`);
  } catch {
    // The repository's own files are not ours to insist on: git then shows .otea/ as untracked.
  }
}
