import {
  appendFileSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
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
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { quietGitEnv } from './git-env.ts';
import {
  type Folder,
  goneWorktree,
  type Judged,
  judgeNamed,
  type Look,
  type Named,
} from './named-branch.ts';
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

// The dependencies are copied into a folder beside the copy, never inside it (git would show a half
// made one as work to commit), and take their place in it by one rename when whole.
export const copyingOf = (tree: string): string => `${tree}.copying`;

// The same folder by where it really is: git lists a worktree by its long, real path (macOS' /var is
// /private/var), and the folder asked for may be spelled through a link, a junction or a short name.
export function samePlace(a: string, b: string): boolean {
  const real = (folder: string): string => {
    try {
      return realpathSync.native(folder);
    } catch {
      // One that is not there is where the folder above it really is.
      const above = dirname(folder);
      return above === folder ? resolve(folder) : join(real(above), basename(folder));
    }
  };
  const [x, y] = [real(a), real(b)];
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

// What marks a copy Otea made, and what it holds (how the copy began), and what Otea notes of it while
// it works (its set-up was done): files in the copy's own git folder, never in its tree. Nothing of
// Otea's is then seen by `git status`, added by `git add -A`, committed, or left behind when git takes
// the copy away (it removes its whole git folder).
export const COPY_MARK = 'otea-copy.json';
export const SETUP_MARK = 'otea-setup';

// The git folder of a linked worktree (what its `.git` file names), or of a plain checkout.
export function gitDirOf(tree: string): string | undefined {
  try {
    const dot = join(tree, '.git');
    const info = lstatSync(dot);
    if (info.isDirectory()) return dot;
    const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'));
    return named ? resolve(tree, (named[1] as string).trim()) : undefined;
  } catch {
    return undefined;
  }
}

// Where Otea keeps its mark `name` of the copy at `tree`.
export const markOf = (tree: string, name: string): string | undefined => {
  const dir = gitDirOf(tree);
  return dir === undefined ? undefined : join(dir, name);
};

// `borrowed`: the copy was made on a branch Otea did not make here, which is never deleted.
export type CopyMark = {
  id: string;
  branch: string;
  base: string;
  baseCommit: string;
  borrowed?: true;
};

// What Otea noted when it made the copy at `tree`; undefined when it is no copy of Otea's.
export function readCopyMark(tree: string): CopyMark | undefined {
  const file = markOf(tree, COPY_MARK);
  if (file === undefined) return undefined;
  const text = readIfThere(file);
  if (text === '') return undefined;
  try {
    const parsed = JSON.parse(text) as Partial<CopyMark>;
    return {
      id: String(parsed.id ?? ''),
      branch: String(parsed.branch ?? ''),
      base: String(parsed.base ?? ''),
      baseCommit: String(parsed.baseCommit ?? ''),
      ...(parsed.borrowed === true ? { borrowed: true as const } : {}),
    };
  } catch {
    return undefined;
  }
}

// `own`: Otea's own look at the remote in the person's name (the fetch at a claim) never opens a prompt
// of any kind; the rest is local git, run as an agent's command always was.
const git = (cwd: string, args: string[], timeoutMs = GIT_MS, own = false): Promise<Ran> =>
  runTree('git', args, {
    cwd,
    timeoutMs,
    env: own
      ? { ...quietGitEnv(cwd), LC_ALL: 'C' }
      : { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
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

// The lockfile a node project's manager keeps, and the command that installs from it.
const LOCKS = [
  { file: 'package-lock.json', install: 'npm ci' },
  { file: 'pnpm-lock.yaml', install: 'pnpm install --frozen-lockfile' },
  { file: 'yarn.lock', install: 'yarn install --frozen-lockfile' },
  { file: 'bun.lock', install: 'bun install --frozen-lockfile' },
  { file: 'bun.lockb', install: 'bun install --frozen-lockfile' },
] as const;

const lockOf = (folder: string): { file: string; text: string; install: string } | undefined => {
  for (const { file, install } of LOCKS) {
    const path = join(folder, file);
    if (existsSync(path)) return { file, install, text: readFileSync(path, 'latin1') };
  }
  return undefined;
};

// The command that gives a copy its dependencies, said to the agent when Otea did not: the person's
// accepted set-up, else what the project's own files say (never run by Otea unless accepted).
export function installFor(folder: string, accepted?: string): string | undefined {
  if (accepted !== undefined && accepted !== '') return accepted;
  const lock = lockOf(folder);
  if (lock) return lock.install;
  if (existsSync(join(folder, 'uv.lock'))) return 'uv sync';
  if (existsSync(join(folder, 'requirements.txt'))) return 'pip install -r requirements.txt';
  if (existsSync(join(folder, 'poetry.lock'))) return 'poetry install';
  if (existsSync(join(folder, 'Cargo.toml'))) return undefined;
  return undefined;
}

// Whether the `node_modules` of the person's folder is the install of the lockfile it sits beside,
// and not an older one: lockfiles being the same says nothing of an install made before the lockfile
// last changed (a pull, a branch switch). npm leaves its own record of what it installed
// (`node_modules/.package-lock.json`): every package of it is what the lockfile says, and no package
// the lockfile needs is missing. Where a manager leaves none, the install is at least as new as the
// lockfile.
function installIsCurrent(source: string, lock: { file: string }): boolean {
  const modules = join(source, 'node_modules');
  try {
    if (lock.file === 'package-lock.json' && existsSync(join(modules, '.package-lock.json'))) {
      const hidden = JSON.parse(readFileSync(join(modules, '.package-lock.json'), 'utf8')) as {
        packages?: Record<string, { version?: string }>;
      };
      const wanted = JSON.parse(readFileSync(join(source, 'package-lock.json'), 'utf8')) as {
        packages?: Record<
          string,
          { version?: string; link?: boolean; optional?: boolean; peer?: boolean }
        >;
      };
      if (hidden.packages === undefined || wanted.packages === undefined) return false;
      for (const [key, installed] of Object.entries(hidden.packages)) {
        if (wanted.packages[key]?.version !== installed.version) return false;
      }
      for (const [key, need] of Object.entries(wanted.packages)) {
        if (key === '' || need.link === true || need.optional === true) continue;
        if (hidden.packages[key] === undefined) return false;
      }
      return true;
    }
    return statSync(modules).mtimeMs >= statSync(join(source, lock.file)).mtimeMs;
  } catch {
    return false;
  }
}

export type Deps = 'copied' | 'setup' | 'none' | 'present';

// The dependencies of the copy at `tree`, from `source` (the person's folder): the node project's
// `node_modules`, copied when the person's folder has one that is the install of its lockfile and the
// copy's lockfile is the same. What cannot be copied says why, and the agent is told what to run.
export async function copyDependencies(options: {
  source: string;
  tree: string;
  slots: string;
  alive: (pid: number) => boolean;
  budgetMs?: number;
  max?: number;
}): Promise<{ deps: Deps; why?: string }> {
  const { source, tree, slots, alive } = options;
  const modules = join(source, 'node_modules');
  const into = join(tree, 'node_modules');
  if (existsSync(into)) return { deps: 'present' };
  const lock = lockOf(source);
  if (lock === undefined || !existsSync(modules) || lstatSync(modules).isSymbolicLink())
    return { deps: 'none' };
  if (lock.text !== lockOf(tree)?.text)
    return { deps: 'none', why: 'its lockfile is not the same' };
  if (!installIsCurrent(source, lock))
    return { deps: 'none', why: 'it is older than its lockfile' };
  const made = copyingOf(tree);
  await removeTree(made);
  const release = await takeSlot(slots, options.max ?? MAX_DEP_COPIES, alive);
  if (release === undefined) return { deps: 'none', why: 'other copies are running' };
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
    return { deps: 'none', why };
  } finally {
    release();
  }
}

// What stays in the person's folder because git ignores it (a `.env`, a local setting): named to the
// agent and never copied. Generated folders and what holds Otea's own are not worth naming.
const GENERATED =
  /^(node_modules|\.otea|dist|build|out|coverage|\.next|\.astro|\.turbo|\.cache|target|\.venv|venv|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.DS_Store|Thumbs\.db|.*\.log|.*\.tsbuildinfo)$/;

async function ignoredNames(source: string): Promise<string[]> {
  const ran = await git(source, [
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '--no-empty-directory',
  ]);
  if (!ran.started || ran.code !== 0) return [];
  const names = new Set<string>();
  for (const entry of ran.output.split('\n')) {
    const top = entry.replace(/\/$/, '').split('/')[0] ?? '';
    if (top !== '' && !GENERATED.test(top)) names.add(top);
  }
  return [...names].sort();
}

// The one line that says what the agent's copy lacks, whatever the reason: dependencies and the
// command for them, and ignored files named and never copied. Undefined when it lacks nothing.
export async function lacksLine(options: {
  source: string;
  deps: Deps;
  why?: string;
  setup?: string;
}): Promise<string | undefined> {
  const lacks: string[] = [];
  if (options.deps === 'none') {
    const install = installFor(options.source, options.setup);
    const hasLock = lockOf(options.source) !== undefined || install !== undefined;
    if (hasLock || options.setup !== undefined)
      lacks.push(
        `its dependencies${options.why === undefined ? '' : ` (not copied: ${options.why})`}${install === undefined ? '' : `: run \`${install}\` in your copy`}`,
      );
  }
  const ignored = await ignoredNames(options.source);
  if (ignored.length > 0)
    lacks.push(
      `${ignored.slice(0, 8).join(', ')}${ignored.length > 8 ? ' and more' : ''} (ignored by git: named here, never copied)`,
    );
  return lacks.length === 0 ? undefined : `Your copy lacks ${lacks.join('; and ')}.`;
}

// ---- The copy -----------------------------------------------------------------------------------

export type CopyIn = {
  // The person's checkout of the repository the item's board names, and where the copies go.
  checkout: string;
  id: string;
  title: string;
  base: string;
  prefix: string;
  // What the item names already: where that branch is the item's own, the copy is made on it
  // (app/named-branch.ts).
  named?: Named;
  // The accepted set-up command and a way to run it in the copy (undefined: none accepted).
  setup?: (tree: string) => Promise<{ ok: boolean; output: string }>;
  // The accepted set-up command itself (what the agent is told to run when Otea could not).
  setupCommand?: string;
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
      // Made on the branch the item named, not on a new one from the base.
      named?: true;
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
  for (const block of listed.output.split(/\n(?=worktree )/)) {
    const lines = block.split('\n');
    const at = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
    // By where each really is: a checkout reached through a junction or a short name is listed by
    // git under its long path.
    if (at === undefined || !samePlace(at, path)) continue;
    const ref = lines.find((line) => line.startsWith('branch '))?.slice('branch '.length);
    return { branch: ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null };
  }
  return undefined;
}

// git as the judgement of a named branch asks it: every line of a listing, and no prompt on a look
// at the remote.
export const lookIn =
  (checkout: string): Look =>
  (args, options) =>
    runTree('git', args, {
      cwd: checkout,
      timeoutMs: options?.remote ? FETCH_MS : GIT_MS,
      env: options?.remote
        ? { ...quietGitEnv(checkout), LC_ALL: 'C' }
        : { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
      head: 100_000,
      maxChars: 8_000_000,
    });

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
  const kept = exists !== undefined;
  let own = false;
  let folder: Folder | undefined;
  if (exists !== undefined) {
    // A second claim of an item (sent back for another round): its copy is the one it has.
    if (exists.isSymbolicLink() || !exists.isDirectory())
      return refused(
        `${tree} is not a folder Otea made: it was left as it is, and no copy was made.`,
      );
    const known = await worktreeAt(checkout, tree);
    if (known === 'unknown')
      return refused('git did not say which worktrees this repository has: nothing was made.');
    if (known === undefined)
      return refused(
        `${tree} is not a worktree of this repository: it was left as it is, and no copy was made.`,
      );
    if (known.branch === null)
      return refused(
        `Otea made no copy: ${tree} is on no branch (a rebase or a bisect may be under way there): finish it (git rebase --continue or --abort, git bisect reset) or switch it back to its branch, then claim again.`,
      );
    folder = { path: tree, branch: known.branch, mark: readCopyMark(tree) };
  } else {
    const gone = await worktreeAt(checkout, tree);
    if (gone !== undefined && gone !== 'unknown')
      return refused(`Otea made no copy: git still lists a worktree at ${goneWorktree(tree)}.`);
  }
  // The base as the remote has it, when there is a remote; a fetch that fails is said, never hidden.
  const remotes = await git(checkout, ['remote']);
  let start = base;
  if (remotes.started && remotes.output.split('\n').includes('origin')) {
    const got = await git(checkout, ['fetch', '--quiet', 'origin', base], FETCH_MS, true);
    const remote = await git(checkout, [
      'rev-parse',
      '--verify',
      '--quiet',
      `refs/remotes/origin/${base}`,
    ]);
    if (got.code !== 0 || !got.started) {
      if (!kept)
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
  // Work that stands on a branch already stays where it is: a new one would leave it behind.
  const judged: Judged = await judgeNamed(lookIn(checkout), {
    checkout,
    id,
    base,
    baseCommit,
    named: input.named ?? { branch: '', written: false, recorded: [], guarded: [], others: [] },
    ...(folder === undefined ? {} : { folder }),
  });
  if ('why' in judged) return refused(`Otea made no copy: ${judged.why}.`);
  lines.push(...(judged.lines ?? []));
  let from: string | undefined = baseCommit;
  let borrowed = false;
  if ('fresh' in judged) {
    const chosen = await branchFor(checkout, { prefix, id, title, base });
    if ('why' in chosen) return refused(`Otea made no copy: ${chosen.why}.`);
    branch = chosen.branch;
  } else {
    own = folder === undefined;
    borrowed = !judged.made;
    branch = judged.branch;
    from = judged.from;
    // What the diff is measured from: where the branch left the base.
    const fork = await git(checkout, ['merge-base', baseCommit, judged.tip]);
    if (fork.started && fork.code === 0) baseCommit = fork.output.trim();
  }
  if (folder !== undefined) baseCommit = folder.mark?.baseCommit || baseCommit;
  else {
    mkdirSync(join(checkout, '.otea', 'worktrees'), { recursive: true });
    keepOutOfGit(checkout);
    const added = await git(checkout, [
      'worktree',
      'add',
      '-q',
      ...(from === undefined ? [] : ['--no-track', '-b', branch]),
      '--',
      tree,
      from ?? branch,
    ]);
    if (!added.started || added.code !== 0)
      return refused(
        `git could not make the copy: ${first(added.output || added.error || 'no answer', 6)}. Nothing was made.`,
      );
    // Noted in the copy's own git folder, so nothing of Otea's is in its tree.
    const mark = markOf(tree, COPY_MARK);
    if (mark !== undefined)
      await writeFile(
        mark,
        `${JSON.stringify({ id, branch, base, baseCommit, ...(borrowed ? { borrowed: true } : {}) })}\n`,
      );
  }
  // Reviewed work is never left out in silence, in a new copy or in the one that was there.
  const earlier = input.named?.recorded.at(-1);
  if (earlier !== undefined && !('landed' in judged)) {
    const short = earlier.commit.slice(0, 7);
    const told = `The earlier round's commit ${short} on ${earlier.branch}`;
    const there = await git(tree, ['cat-file', '-e', earlier.commit]);
    const held =
      there.code === 0
        ? await git(tree, ['merge-base', '--is-ancestor', earlier.commit, 'HEAD'])
        : there;
    if (there.code === 1) lines.push(`${told} is not in this repository, so not in this copy.`);
    else if (held.code === 1)
      lines.push(
        `${told} is not in this copy: to bring it, run git merge ${short} in the copy (not needed if ${base} has it squashed or rebased).`,
      );
    else if (held.code !== 0) lines.push(`${told}: git did not say whether this copy has it.`);
  }
  // A folder of dependencies a killed claim left half made goes first.
  await removeTree(copyingOf(tree)).catch(() => undefined);
  const copied = await copyDependencies({
    source: checkout,
    tree,
    slots: input.slots,
    alive: input.alive,
    ...(input.budgetMs === undefined ? {} : { budgetMs: input.budgetMs }),
  });
  let deps = copied.deps;
  let why = copied.why;
  if (deps === 'none' && input.setup) {
    const ran = await input.setup(tree);
    if (ran.ok) {
      deps = 'setup';
      const done = markOf(tree, SETUP_MARK);
      if (done !== undefined) await writeFile(done, 'at the claim\n').catch(() => undefined);
    } else {
      why = 'its set-up did not work';
      lines.push(
        `Otea could not set up your copy: ${first(ran.output, 6)}. Fix it in ${tree} if you can; ask with otea ask if you cannot.`,
      );
    }
  }
  // Always one line that says what the copy lacks, and what to run for it.
  const lacks = await lacksLine({
    source: checkout,
    deps,
    ...(why === undefined ? {} : { why }),
    ...(input.setupCommand === undefined ? {} : { setup: input.setupCommand }),
  });
  if (lacks !== undefined) lines.push(lacks);
  return {
    made: true,
    path: tree,
    branch,
    base,
    baseCommit,
    kept,
    ...(own ? { named: true as const } : {}),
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
