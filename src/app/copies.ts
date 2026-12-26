import { createHash } from 'node:crypto';
import { type Dirent, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import {
  COPY_FILES_SHOWN,
  type Copy,
  type CopyHalf,
  type CopyLoss,
  type CopyReason,
  type CopySituation,
} from '../core/copies.ts';
import { OteaError } from '../core/errors.ts';
import { isStuck, landingWaitsForPerson } from '../core/waiting.ts';
import { gitDirOf, readCopyMark, samePlace } from './copy.ts';
import { type Size, sizeOfTree } from './disk-size.ts';
import { otherBranches } from './item-copy.ts';
import { type Item, listItems, systemClock } from './items.ts';
import { listAgents } from './presence.ts';
import { type Env, ofAnotherProject, type Project } from './project.ts';
import { projectCheckouts } from './repos.ts';
import { kindOfTurn } from './standing.ts';
import {
  alone,
  git,
  isFolder,
  isThere,
  LEAVING,
  leavingOf,
  moveAside,
  submodulesInUse,
  takeAway,
  type Worktree,
  worktreesOf,
} from './tidy.ts';

// The working copies of the agents that are still there, what each holds, and the person's delete of
// one. One judgement for the desk: which copy belongs to an open task (never deleted), to a closed
// one, or to none, and what deleting it would lose. A git that does not answer is «cannot tell»,
// never «nothing to lose». Deleting goes by tidy.ts's way (moved aside, git's one entry, the files as
// files): never `git worktree remove` or `prune`, never a branch, never through a link, never outside
// `.otea/worktrees/`.

type Folder = { checkout: string; repo: string | undefined; name: string; path: string };

const keyOf = (checkout: string, name: string): string => {
  let real = checkout;
  try {
    real = realpathSync.native(checkout);
  } catch {
    // as it is spelled
  }
  return `${createHash('sha1').update(resolve(real)).digest('hex').slice(0, 8)}:${name}`;
};

// Every folder directly in a `.otea/worktrees/` of the project's repositories: real folders only,
// with no link on the way, and never a half made copy of dependencies.
function foldersOf(project: Project, env: Env): Folder[] {
  const checkouts: string[] = [];
  for (const each of projectCheckouts(project, env)) {
    // A repository below this project's folder may be another project's: its copies are its own.
    if (ofAnotherProject(project, each, env)) continue;
    if (!checkouts.some((seen) => samePlace(seen, each))) checkouts.push(each);
  }
  return checkouts.flatMap((checkout) => {
    const otea = join(checkout, '.otea');
    const base = join(otea, 'worktrees');
    if (!isFolder(otea) || !isFolder(base)) return [];
    let names: string[];
    try {
      names = readdirSync(base);
    } catch {
      return [];
    }
    const repo = checkouts.length > 1 ? basename(checkout) : undefined;
    return names.sort().flatMap((name) => {
      const path = join(base, name);
      if (name.endsWith('.copying') || !isFolder(path)) return [];
      return [{ checkout, repo, name, path }];
    });
  });
}

// How many there are: the folders only, with no git and nothing measured.
export function countCopies(project: Project, env: Env = process.env): number {
  return foldersOf(project, env).length;
}

// The items a copy can belong to: by its folder's name, by the mark Otea left in it, or by the branch
// it has, when an open item names that one.
type Owners = {
  items: Map<string, Item>;
  branches: ReadonlyMap<string, string>;
  situationOf: (item: Item) => CopySituation;
};

function ownersOf(project: Project): Owners {
  const items = new Map(listItems(project).map((item) => [item.id.toLowerCase(), item]));
  const branches = new Map(
    otherBranches(project, '').map(({ id, branch }) => [branch, id.toLowerCase()]),
  );
  const agents = new Map(listAgents(project.db).map((agent) => [agent.name, agent.status]));
  const now = Date.parse(systemClock());
  const situationOf = (item: Item): CopySituation => {
    if (isStuck(item, now)) return { is: 'stuck' };
    if (landingWaitsForPerson(item)) return { is: 'yours', kind: 'step' };
    if (item.waitingOn) return { is: 'waiting', who: item.waitingOn.who };
    if (item.turn === 'human')
      return { is: 'yours', kind: item.asks ? 'question' : kindOfTurn(project, item) };
    if (item.lease) {
      const { holder } = item.lease;
      return { is: 'held', holder, status: agents.get(holder) ?? 'away' };
    }
    return { is: 'queued' };
  };
  return { items, branches, situationOf };
}

// Whether anything is in the folder; undefined when it cannot be read.
function isEmpty(path: string): boolean | undefined {
  try {
    return readdirSync(path).length === 0;
  } catch {
    return undefined;
  }
}

const inside = (base: string, path: string): boolean => {
  const way = relative(base, path);
  return way !== '' && way !== '..' && !way.startsWith(`..${sep}`) && resolve(base, way) === path;
};

// Where git lists this folder, and whether it lists a worktree deeper in it.
async function listedAt(folder: string, listed: readonly Worktree[]) {
  const here = listed.find(({ path }) => samePlace(path, folder));
  let real = folder;
  try {
    real = realpathSync.native(folder);
  } catch {
    // as it is spelled
  }
  const deeper = listed.some(({ path }) => inside(real, resolve(path)));
  return { here, deeper };
}

type State = {
  folder: Folder;
  loss: CopyLoss;
  branch: string | null;
  head: string | null;
  committedAt: string | null;
  // Every file not committed or not watched, with its size and time: part of the stamp.
  files: readonly string[];
  // Git did not list the repository's worktrees.
  cannotTell: boolean;
  // A removal left half way (`<name>.leaving`).
  removing: boolean;
  // Git lists another worktree inside it: never deleted from here.
  holdsCopies: boolean;
};

const NOTHING: CopyLoss = {
  files: 0,
  names: [],
  commits: 0,
  inside: false,
  locked: false,
  unknown: false,
  empty: false,
  half: null,
  hidden: 0,
  unseen: false,
};

// What git is half way through, by what it left in the worktree's git folder.
const HALF: readonly (readonly [string, CopyHalf])[] = [
  ['rebase-merge', 'rebase'],
  ['rebase-apply', 'rebase'],
  ['MERGE_HEAD', 'merge'],
  ['CHERRY_PICK_HEAD', 'cherry-pick'],
  ['REVERT_HEAD', 'revert'],
  ['BISECT_LOG', 'bisect'],
];

const textOf = (file: string): string => {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
};

// The branch a rebase or a bisect left the worktree off: git lists it as detached meanwhile.
function branchLeft(dir: string): string | null {
  for (const how of ['rebase-merge', 'rebase-apply']) {
    const ref = textOf(join(dir, how, 'head-name'));
    if (ref.startsWith('refs/heads/')) return ref.slice('refs/heads/'.length);
  }
  const bisected = textOf(join(dir, 'BISECT_START'));
  return bisected === '' || /^[0-9a-f]{40,64}$/.test(bisected) ? null : bisected;
}

// Commits of `head` that no branch, tag or remote holds; undefined when git does not say.
async function onNoBranch(cwd: string, head: string): Promise<number | undefined> {
  const count = await git(
    cwd,
    ...TREE,
    'rev-list',
    '--count',
    head,
    '--not',
    '--branches',
    '--tags',
    '--remotes',
  );
  return count === undefined ? undefined : Number(count.trim());
}

// The files git was told not to watch. A sparse checkout's own are no surprise.
async function unwatched(tree: string): Promise<string[] | undefined> {
  const listed = await git(tree, ...TREE, 'ls-files', '-v', '-z');
  if (listed === undefined) return undefined;
  const marked = listed.split('\0').filter((line) => /^[a-zS] /.test(line));
  if (marked.length === 0) return [];
  const sparse =
    (await git(tree, ...TREE, 'config', '--bool', 'core.sparseCheckout'))?.trim() === 'true';
  return marked.filter((line) => !(sparse && line.startsWith('S '))).map((line) => line.slice(2));
}

// How many names are looked at in one copy's ignored folders.
const LOOK_LIMIT = 100_000;

// Whether a repository sits in a folder git ignores, where its `status` never looks. No link is
// followed. `unseen`: there is more than Otea looks through.
async function ignoredRepository(tree: string): Promise<{ inside: boolean; unseen: boolean }> {
  const listed = await git(
    tree,
    ...TREE,
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '-z',
  );
  if (listed === undefined) return { inside: false, unseen: true };
  const waiting = listed
    .split('\0')
    .filter((line) => line.endsWith('/'))
    .map((line) => join(tree, line));
  let seen = 0;
  let unseen = false;
  for (let folder = waiting.pop(); folder !== undefined; folder = waiting.pop()) {
    if (seen > LOOK_LIMIT) return { inside: false, unseen: true };
    let entries: Dirent[];
    try {
      if ((await lstat(folder)).isSymbolicLink()) continue;
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      unseen = true;
      continue;
    }
    seen += entries.length;
    if (entries.some((entry) => entry.name === '.git')) return { inside: true, unseen };
    for (const entry of entries) if (entry.isDirectory()) waiting.push(join(folder, entry.name));
  }
  return { inside: false, unseen };
}

// A file as it is now: an edit of one already listed changes it.
async function seenAs(tree: string, file: string): Promise<string> {
  try {
    const info = await lstat(join(tree, file));
    return `${file} ${info.size} ${info.mtimeMs}`;
  } catch {
    return `${file} gone`;
  }
}

const TREE = ['--no-optional-locks', '-c', 'core.quotePath=false'];

// What the folder holds now. `deep`: ignored folders are looked through too.
async function stateOf(
  folder: Folder,
  listed: readonly Worktree[] | undefined,
  deep = false,
): Promise<State> {
  const { path, name } = folder;
  const empty = isEmpty(path);
  const at = listed === undefined ? undefined : await listedAt(path, listed);
  const state: State = {
    folder,
    loss: { ...NOTHING },
    branch: null,
    head: null,
    committedAt: null,
    files: [],
    removing: name.endsWith(LEAVING) && at?.here === undefined,
    holdsCopies: at?.deeper ?? false,
    cannotTell: listed === undefined,
  };
  if (empty === true) {
    state.loss.empty = true;
    state.branch = at?.here?.branch ?? null;
    state.head = at?.here?.head ?? null;
    // Git still knows it: a commit made there with no branch is held by nothing else.
    if (at?.here !== undefined && state.branch === null && state.head !== null) {
      const lost = await onNoBranch(folder.checkout, state.head);
      if (lost === undefined) state.loss.unknown = true;
      else state.loss.commits = lost;
    }
    return state;
  }
  const dir = gitDirOf(path);
  if (at?.here === undefined || dir === undefined || state.removing) {
    state.loss.unknown = true;
    state.loss.inside = isThere(join(path, '.git')) && dir === join(path, '.git');
    return state;
  }
  state.branch = at.here.branch ?? branchLeft(dir);
  state.head = at.here.head;
  state.loss.locked = isThere(join(dir, 'locked'));
  state.loss.half = HALF.find(([file]) => isThere(join(dir, file)))?.[1] ?? null;
  const [status, lost, date, modules, hidden, ignored] = await Promise.all([
    git(
      path,
      ...TREE,
      'status',
      '--porcelain',
      '-z',
      '--untracked-files=all',
      '--no-renames',
      '--ignore-submodules=none',
    ),
    onNoBranch(path, 'HEAD'),
    git(path, ...TREE, 'log', '-1', '--format=%cI', 'HEAD'),
    submodulesInUse(path),
    unwatched(path),
    deep ? ignoredRepository(path) : { inside: false, unseen: false },
  ]);
  if (status === undefined || lost === undefined || modules === undefined || hidden === undefined)
    state.loss.unknown = true;
  const entries = (status ?? '').split('\0').filter((line) => line !== '');
  // A folder git names as a whole is a repository of its own in it.
  const nested = entries.filter((line) => line.startsWith('?? ') && line.endsWith('/'));
  const files = entries.filter((line) => !nested.includes(line)).map((line) => line.slice(3));
  state.files = await Promise.all([...files, ...(hidden ?? [])].map((file) => seenAs(path, file)));
  state.loss.files = files.length;
  state.loss.names = files.slice(0, COPY_FILES_SHOWN);
  state.loss.commits = lost ?? 0;
  state.loss.hidden = hidden?.length ?? 0;
  state.loss.unseen = ignored.unseen;
  state.loss.inside =
    ignored.inside || nested.length > 0 || modules === true || isThere(join(dir, 'modules'));
  state.committedAt = date?.trim() || null;
  return state;
}

// The stamp of what the person is shown of a copy: a delete is refused when it differs.
const stampOf = (state: State, group: string): string =>
  createHash('sha256')
    .update(
      JSON.stringify([group, state.head, state.branch, state.removing, state.loss, state.files]),
    )
    .digest('hex')
    .slice(0, 16);

function reasonOf({ loss, removing }: State): CopyReason {
  if (removing) return 'removing';
  if (loss.empty) return 'empty';
  if (loss.unknown) return 'unknown';
  if (loss.locked) return 'locked';
  if (loss.half !== null) return 'half';
  if (loss.inside) return 'inside';
  return loss.files > 0 ? 'files' : 'left';
}

// Which task a copy is of, and the page's view of it.
function copyOf(project: Project, state: State, owners: Owners): Copy {
  const { folder, removing } = state;
  const name = removing ? folder.name.slice(0, -LEAVING.length) : folder.name;
  const mark = removing ? undefined : readCopyMark(folder.path);
  const named = [
    name.toLowerCase(),
    mark?.id.toLowerCase() ?? '',
    (state.branch === null ? undefined : owners.branches.get(state.branch)) ?? '',
  ].flatMap((id) => owners.items.get(id) ?? []);
  // An open task wins over a closed one. What is left of a removal is no task's copy.
  const open = removing ? undefined : named.find((item) => item.closes === undefined);
  const item = open ?? named.find((each) => each.closes !== undefined);
  const group = open !== undefined ? 'open' : item?.closes === undefined ? 'none' : 'closed';
  const base = {
    key: keyOf(folder.checkout, folder.name),
    name,
    ...(folder.repo === undefined ? {} : { repo: folder.repo }),
    branch: state.branch,
    committedAt: state.committedAt,
    removing,
    loss: state.loss,
    cannotTell: state.cannotTell,
    useUnseen: process.platform !== 'win32',
    stamp: stampOf(state, `${group} ${item?.id ?? ''}`),
  };
  if (open !== undefined)
    return {
      ...base,
      group: 'open',
      item: { id: open.id, title: open.title },
      situation: owners.situationOf(open),
      // The tidy at a close looks only here (app/tidy.ts).
      goes: folder.name === open.id && samePlace(folder.checkout, project.root),
    };
  if (group === 'closed' && item !== undefined)
    return {
      ...base,
      group,
      item: { id: item.id, title: item.title },
      reason: reasonOf(state),
    };
  return { ...base, group: 'none' };
}

const AT_ONCE = 4;

async function inTurns<T, R>(all: readonly T[], work: (each: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(all.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, all.length) }, async () => {
      for (let i = next++; i < all.length; i = next++) out[i] = await work(all[i] as T);
    }),
  );
  return out;
}

export async function listCopies(project: Project, env: Env = process.env): Promise<Copy[]> {
  const folders = foldersOf(project, env);
  const lists = new Map<string, Promise<Worktree[] | undefined>>();
  const listOf = (checkout: string) => {
    let list = lists.get(checkout);
    if (list === undefined) {
      list = worktreesOf(checkout);
      lists.set(checkout, list);
    }
    return list;
  };
  const states = await inTurns(folders, async (folder) =>
    stateOf(folder, await listOf(folder.checkout)),
  );
  const owners = ownersOf(project);
  return states.map((state) => copyOf(project, state, owners));
}

const folderAt = (project: Project, env: Env, key: string): Folder => {
  const found = foldersOf(project, env).find(({ checkout, name }) => keyOf(checkout, name) === key);
  if (found === undefined) throw new OteaError('not_found', 'That working copy is not there');
  return found;
};

// What the copy takes on the disk. Links are not followed.
export async function sizeOfCopy(
  project: Project,
  key: string,
  env: Env = process.env,
  signal?: AbortSignal,
): Promise<Size> {
  return sizeOfTree(folderAt(project, env, key).path, signal);
}

// One copy read whole, ignored folders looked through too: what the person is shown before a delete,
// with the stamp the delete takes.
export async function readCopy(
  project: Project,
  key: string,
  env: Env = process.env,
): Promise<Copy> {
  const folder = folderAt(project, env, key);
  const state = await stateOf(folder, await worktreesOf(folder.checkout), true);
  return copyOf(project, state, ownersOf(project));
}

export type CopyRefusal =
  'open' | 'cannot_tell' | 'changed' | 'in_use' | 'holds_copies' | 'left' | 'unfinished';
export type Deleted = { deleted: true } | { deleted: false; why: CopyRefusal };

// The person's delete of one copy, as they were shown it (`stamp`). Judged again just before the
// folder is moved; anything that differs, and a folder in use, is refused with nothing touched.
export async function deleteCopy(
  project: Project,
  { key, stamp }: { key: string; stamp: string },
  env: Env = process.env,
): Promise<Deleted> {
  const found = folderAt(project, env, key);
  const id = found.name.endsWith(LEAVING) ? found.name.slice(0, -LEAVING.length) : found.name;
  return alone(found.checkout, id, async (): Promise<Deleted> => {
    const folder = folderAt(project, env, key);
    const state = await stateOf(folder, await worktreesOf(folder.checkout), true);
    const copy = copyOf(project, state, ownersOf(project));
    if (copy.group === 'open') return { deleted: false, why: 'open' };
    if (copy.cannotTell) return { deleted: false, why: 'cannot_tell' };
    if (state.holdsCopies) return { deleted: false, why: 'holds_copies' };
    if (copy.stamp !== stamp) return { deleted: false, why: 'changed' };
    const { checkout, path } = folder;
    if (!isFolder(path) || samePlace(checkout, path)) return { deleted: false, why: 'changed' };
    const tree = state.removing ? path.slice(0, -LEAVING.length) : path;
    if (!state.removing) {
      // What an earlier removal left under this name is listed apart, and goes first.
      if (isThere(leavingOf(path))) return { deleted: false, why: 'left' };
      if (!(await moveAside(path))) return { deleted: false, why: 'in_use' };
    }
    // What cannot go stays under the leaving name, listed as a removal not finished.
    await takeAway(checkout, tree).catch(() => undefined);
    return isThere(leavingOf(tree)) ? { deleted: false, why: 'unfinished' } : { deleted: true };
  });
}
