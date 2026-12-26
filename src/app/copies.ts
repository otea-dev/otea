import { createHash } from 'node:crypto';
import { readdirSync, realpathSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import {
  COPY_FILES_SHOWN,
  type Copy,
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
import type { Env, Project } from './project.ts';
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
  // Every file not committed; the page is shown the first few.
  files: readonly string[];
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
};

// What the folder holds now.
async function stateOf(folder: Folder, listed: readonly Worktree[] | undefined): Promise<State> {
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
  };
  if (empty === true) {
    state.loss.empty = true;
    state.branch = at?.here?.branch ?? null;
    return state;
  }
  const dir = gitDirOf(path);
  if (at?.here === undefined || dir === undefined || state.removing) {
    state.loss.unknown = true;
    state.loss.inside = isThere(join(path, '.git')) && dir === join(path, '.git');
    return state;
  }
  state.branch = at.here.branch;
  state.head = at.here.head;
  state.loss.locked = isThere(join(dir, 'locked'));
  const tree = ['--no-optional-locks', '-c', 'core.quotePath=false'];
  const [status, lost, date, modules] = await Promise.all([
    git(
      path,
      ...tree,
      'status',
      '--porcelain',
      '-z',
      '--untracked-files=all',
      '--no-renames',
      '--ignore-submodules=none',
    ),
    git(path, ...tree, 'rev-list', '--count', 'HEAD', '--not', '--branches', '--tags', '--remotes'),
    git(path, ...tree, 'log', '-1', '--format=%cI', 'HEAD'),
    submodulesInUse(path),
  ]);
  if (status === undefined || lost === undefined || modules === undefined)
    state.loss.unknown = true;
  const entries = (status ?? '').split('\0').filter((line) => line !== '');
  // A folder git names as a whole is a repository of its own in it.
  const nested = entries.filter((line) => line.startsWith('?? ') && line.endsWith('/'));
  const files = entries.filter((line) => !nested.includes(line)).map((line) => line.slice(3));
  state.files = files;
  state.loss.files = files.length;
  state.loss.names = files.slice(0, COPY_FILES_SHOWN);
  state.loss.commits = Number(lost?.trim() || 0);
  state.loss.inside = nested.length > 0 || modules === true || isThere(join(dir, 'modules'));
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
  if (loss.inside) return 'inside';
  return loss.files > 0 ? 'files' : 'left';
}

// Which task a copy is of, and the page's view of it.
function copyOf(state: State, owners: Owners): Copy {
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
    stamp: stampOf(state, `${group} ${item?.id ?? ''}`),
  };
  if (open !== undefined)
    return {
      ...base,
      group: 'open',
      item: { id: open.id, title: open.title },
      situation: owners.situationOf(open),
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
  return states.map((state) => copyOf(state, owners));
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

export type CopyRefusal = 'open' | 'changed' | 'in_use' | 'holds_copies' | 'left';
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
    const state = await stateOf(folder, await worktreesOf(folder.checkout));
    const copy = copyOf(state, ownersOf(project));
    if (copy.group === 'open') return { deleted: false, why: 'open' };
    if (state.holdsCopies) return { deleted: false, why: 'holds_copies' };
    if (copy.stamp !== stamp) return { deleted: false, why: 'changed' };
    const { checkout, path } = folder;
    if (!isFolder(path) || samePlace(checkout, path)) return { deleted: false, why: 'changed' };
    if (state.removing) {
      const tree = path.slice(0, -LEAVING.length);
      await takeAway(checkout, tree).catch(() => undefined);
    } else {
      // What an earlier removal left under this name is listed apart, and goes first.
      if (isThere(leavingOf(path))) return { deleted: false, why: 'left' };
      if (!(await moveAside(path))) return { deleted: false, why: 'in_use' };
      // What cannot go stays under the leaving name, listed as a removal not finished.
      await takeAway(checkout, path).catch(() => undefined);
    }
    return { deleted: true };
  });
}
