import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { guardedBranch } from '../core/board/model.ts';
import { QUESTION_ANSWERED } from '../core/board/questions.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { plainLine, quoteAgent } from '../core/quote.ts';
import { timeText } from '../core/time.ts';
import { type EventRecord, selectEvents } from '../store/queries.ts';
import { judgeCopy, notItsOwn, othersNaming, samePlace } from './item-copy.ts';
import { getItem, type Item } from './items.ts';
import { liveBoardOf } from './next.ts';
import { sessionRuns } from './presence.ts';
import type { Env, Project } from './project.ts';
import { projectCheckouts } from './repos.ts';

// What an agent is told of an item another agent held before it (0.33 A2): who had it, from when to
// when and how that ended, as the record says it (and that it is not recorded where it does not),
// and what stands in the item's copy now, as git says it at that moment. Few lines, read at every
// claim. A git that does not answer in time is said so, or its line is left out: it never stops a
// claim.

// The longest all the reads of git may hold a command, together.
export const COPY_READ_MS = 2000;
const NAMED_FILES = 5;
const NAMED_CHARS = 80;

// One stretch an agent held the item. `claims`: the times it took it in it. `ended`: undefined while
// no event says it is over, null when it is over and no event says how.
type Tenure = {
  holder: string;
  from: string;
  claims: number;
  to?: string;
  ended?: string | null;
  // The release event that ended it: the person may undo it.
  closedBy?: number;
};

export type CopyNow = {
  path?: string;
  branch?: string;
  base?: string;
  // Names of files with uncommitted changes (the first few) and how many there are in all;
  // undefined when there is no copy, or git did not say.
  files?: string[];
  changed?: number;
  commits?: number;
  last?: string;
};

export type Handover = {
  holder: string;
  from: string;
  to?: string;
  // Left out when the record does not say how it ended.
  ended?: string;
  copy?: CopyNow;
};

// How a release ended the hold, as its event says it.
function endedBy({ actor, data }: EventRecord, holder: string): string {
  switch (data.cause) {
    case 'release':
      return 'released';
    case 'later':
      return 'set aside for later';
    case 'handoff':
      if (actor.kind === 'human') return 'the person moved it on';
      return actor.name === holder ? 'handed it on' : `${actor.name} moved it on`;
    case 'handed_in':
      return 'handed in its board draft';
    case 'restart':
      return 'the person put it back in the queue';
    case 'reassign':
      return `the person left it for ${String(data.next)}`;
    case 'answer_unread':
      return "Otea gave it back to the queue after the person's answer";
    case 'archive':
      return 'its board was archived';
    case 'undo':
      return 'the person undid a move';
    default:
      return 'its board changed';
  }
}

// A claim by another, or by Otea, of an item whose holder had not released it: what its event says
// of the hold it ended.
function takenOver(open: Tenure, { at, data }: EventRecord): void {
  if (data.previous !== open.holder) {
    open.ended = null;
  } else if (data.cause === 'ended') {
    open.ended = `its session had ended when it was taken over at ${timeText(at)}`;
  } else if (typeof data.ranOut === 'string') {
    open.to = data.ranOut;
    open.ended = 'its lease ran out';
  } else open.ended = `its lease had run out when it was taken over at ${timeText(at)}`;
}

// Who held the item, one stretch after another, oldest first. Otea's own holds (a landing) are no
// agent's.
function tenures(events: readonly EventRecord[]): Tenure[] {
  const held: Tenure[] = [];
  for (const event of events) {
    const { type, data, at } = event;
    const last = held.at(-1);
    const open = last !== undefined && last.ended === undefined ? last : undefined;
    if (type === 'released') {
      if (open === undefined || data.holder !== open.holder) continue;
      open.to = at;
      open.ended = endedBy(event, open.holder);
      open.closedBy = event.id;
    } else if (type === QUESTION_ANSWERED) {
      // The answer that freed the item of an asker that was gone (app/questions.ts).
      if (open === undefined || data.freed !== open.holder) continue;
      if (typeof data.ranOut === 'string') {
        open.to = data.ranOut;
        open.ended = 'its lease ran out';
      } else
        open.ended = `its session had ended when the person answered its question at ${timeText(at)}`;
    } else if (type === 'claimed') {
      // An undone restart or reassignment never ended the hold.
      const undone = held.find(
        ({ closedBy }) => closedBy !== undefined && closedBy === data.undoes,
      );
      if (undone !== undefined && undone === last) {
        delete undone.to;
        delete undone.ended;
        delete undone.closedBy;
        continue;
      }
      const holder = String(data.holder ?? '');
      if (holder === '') continue;
      if (open !== undefined && open.holder === holder) {
        open.claims++;
        continue;
      }
      if (open !== undefined) takenOver(open, event);
      if (holder !== OTEA_ACTOR.name) held.push({ holder, from: at, claims: 1 });
    }
  }
  return held;
}

// The hold of another agent before the reader's (or the current holder's) own, or nothing: none for
// an agent that was told of it when it took the item and takes it or reads it again, and none while
// that agent's lapsed lease still keeps the item its own (its session runs, so a claim is refused).
function before(
  project: Project,
  events: readonly EventRecord[],
  item: Item,
  viewer: string | undefined,
  since: number | undefined,
): Tenure | undefined {
  const held = tenures(events);
  const current = item.lease?.holder;
  let claims = 0;
  for (let last = held.at(-1); last !== undefined; last = held.at(-1)) {
    if (last.holder !== current && last.holder !== viewer) break;
    if (last.holder === viewer) claims += last.claims;
    held.pop();
  }
  if (viewer !== undefined && (claims > 1 || (claims === 1 && current !== viewer)))
    return undefined;
  const takes = ({ id, type, data }: EventRecord) =>
    id > (since ?? 0) && type === 'claimed' && data.holder === viewer;
  if (since !== undefined && !events.some(takes)) return undefined;
  const found = held.at(-1);
  if (found === undefined || found.ended !== undefined) return found;
  const lapsed = item.expiredLease;
  if (lapsed?.holder !== found.holder) return { ...found, ended: null };
  if (lapsed.gone) return { ...found, to: lapsed.expiresAt, ended: 'its session ended' };
  if (sessionRuns(project.db, found.holder)) return undefined;
  return { ...found, to: lapsed.expiresAt, ended: 'its lease ran out' };
}

// ---- What stands in the copy --------------------------------------------------------------------

// git, asked about another agent's copy: it writes nothing there, takes no lock, and answers before
// the deadline or not at all.
function read(cwd: string, deadline: number, args: readonly string[]): string | undefined {
  const timeout = deadline - Date.now();
  if (timeout <= 0) return undefined;
  const {
    GIT_DIR: _dir,
    GIT_WORK_TREE: _tree,
    GIT_INDEX_FILE: _index,
    GIT_COMMON_DIR: _common,
    ...env
  } = process.env;
  try {
    return execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
      cwd,
      env,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout,
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch {
    return undefined;
  }
}

type Worktree = { path: string; branch: string | undefined; bare: boolean };

// The worktrees of the repository at `checkout` that are there, the main one first.
function worktreesOf(checkout: string, deadline: number): Worktree[] | undefined {
  const listed = read(checkout, deadline, ['worktree', 'list', '--porcelain', '-z']);
  return listed?.split('\0\0').flatMap((block, at) => {
    const lines = block.split('\0');
    const path = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
    if (path === undefined || (at > 0 && !existsSync(path))) return [];
    const head = lines.find((line) => line.startsWith('branch refs/heads/'));
    const branch = head?.slice('branch refs/heads/'.length);
    return [{ path, branch, bare: lines.includes('bare') }];
  });
}

// The files with changes nobody committed, each one (a new folder is its files, a rename is one).
function changedFiles(tree: string, deadline: number): string[] | undefined {
  const out = read(tree, deadline, ['status', '--porcelain', '-z', '--untracked-files=all']);
  if (out === undefined) return undefined;
  const entries = out.split('\0').filter((entry) => entry !== '');
  const files: string[] = [];
  for (let at = 0; at < entries.length; at++) {
    const entry = entries[at] as string;
    files.push(entry.slice(3));
    // A rename or a copy is followed by the name it had.
    if (/^(.[RC]|[RC].)/.test(entry)) at++;
  }
  return files;
}

// How many commits `tip` holds that the base lacks, here and on origin, and the last one's subject.
function commitsOver(
  cwd: string,
  tip: string,
  base: string,
  deadline: number,
): { commits: number; last?: string } | undefined {
  const refs = read(cwd, deadline, [
    'for-each-ref',
    '--format=%(refname)',
    `refs/heads/${base}`,
    `refs/remotes/origin/${base}`,
  ])
    ?.split('\n')
    .filter((ref) => ref !== '');
  if (refs === undefined || refs.length === 0) return undefined;
  const log = read(cwd, deadline, ['log', '--format=%x00%s', tip, '--not', ...refs, '--']);
  if (log === undefined) return undefined;
  const subjects = log
    .split('\0')
    .slice(1)
    .map((subject) => subject.replace(/\n+$/, ''));
  const [last] = subjects;
  return { commits: subjects.length, ...(last === undefined ? {} : { last }) };
}

// What stands now in the item's own copy: the folder the hand-in would commit in (judgeCopy), or,
// while the item names no branch, `.otea/worktrees/<id>` with no link on the way. No other folder's
// files or path are told: of a branch checked out elsewhere, only what it holds over the base.
// `unread` when git did not say enough to know.
function copyNow(
  project: Project,
  item: Item,
  env: Env,
  budgetMs: number,
): CopyNow | 'unread' | undefined {
  const deadline = Date.now() + budgetMs;
  const board = liveBoardOf(project, item.collection);
  const guard = board && guardedBranch(board.def);
  const base = guard?.guard.base;
  const named = guard ? String(item.fields[guard.id] ?? '').trim() : '';
  const branch = named === '' || named === base ? undefined : named;
  const copies: CopyNow[] = [];
  const branches: CopyNow[] = [];
  let silent = false;
  // Two checkouts of one repository list the same worktrees: each repository is looked at once.
  const seen = new Set<string>();
  for (const checkout of projectCheckouts(project, env)) {
    if (!existsSync(join(checkout, '.git'))) continue;
    const trees = worktreesOf(checkout, deadline);
    const main = trees?.[0];
    if (trees === undefined || main === undefined) {
      silent = true;
      continue;
    }
    if (seen.has(main.path)) continue;
    seen.add(main.path);
    let own: Worktree | undefined;
    if (branch === undefined) {
      own = trees.slice(1).find(({ path }) => notItsOwn(path, main.path, item.id) === undefined);
    } else {
      const found = trees.filter((tree) => tree.branch === branch).map(({ path }) => path);
      const judged = judgeCopy(
        item.id,
        { main: main.bare ? undefined : main.path, found },
        othersNaming(project, item.id, branch),
      );
      if ('copy' in judged) own = trees.find(({ path }) => samePlace(path, judged.copy));
    }
    if (own) {
      const files = changedFiles(own.path, deadline);
      const over = base === undefined ? undefined : commitsOver(own.path, 'HEAD', base, deadline);
      copies.push({
        path: resolve(own.path),
        ...(own.branch === undefined ? {} : { branch: own.branch }),
        ...(base === undefined ? {} : { base }),
        ...(files === undefined
          ? {}
          : { changed: files.length, files: files.slice(0, NAMED_FILES) }),
        ...over,
      });
    } else if (branch !== undefined && base !== undefined) {
      const over = commitsOver(checkout, `refs/heads/${branch}`, base, deadline);
      if (over && over.commits > 0) branches.push({ branch, base, ...over });
    }
  }
  // Two repositories with one each: which is the item's is not known.
  const [only, more] = copies.length > 0 ? copies : branches;
  if (only !== undefined && more === undefined) return only;
  return silent ? 'unread' : undefined;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function commitsText({ commits, base, last }: CopyNow): string | undefined {
  if (base === undefined) return undefined;
  if (commits === undefined) return `its commits over ${base} could not be read`;
  if (commits === 0) return `no commit over ${base}`;
  const subject = last === undefined ? '' : `, the last ${quoteAgent(last, NAMED_CHARS)}`;
  return `${count(commits, 'commit')} over ${base}${subject}`;
}

function copyLine(copy: CopyNow): string {
  if (copy.path === undefined)
    return `Its branch ${plainLine(String(copy.branch))} holds ${commitsText(copy)}.`;
  const { files = [], changed } = copy;
  const more = changed === undefined ? 0 : changed - files.length;
  const names = files.map((file) => quoteAgent(file, NAMED_CHARS)).join(', ');
  const uncommitted =
    changed === undefined
      ? 'uncommitted changes could not be read'
      : changed === 0
        ? 'no uncommitted changes'
        : `${count(changed, 'file')} with uncommitted changes (${names}${more > 0 ? ` and ${more} more` : ''})`;
  return `Its copy (${copy.path}) now: ${[uncommitted, commitsText(copy)].filter(Boolean).join('; ')}.`;
}

// `since`: for a command that takes the item, the newest event before it: it tells of the previous
// holder only when this call took the item. `printed`: what the line holds that is not Otea's.
export function handoverOf(
  project: Project,
  id: string,
  viewer: string | undefined,
  {
    since,
    env = process.env,
    budgetMs = COPY_READ_MS,
  }: { since?: number; env?: Env; budgetMs?: number } = {},
): { handover: Handover; line: string; printed: string[] } | undefined {
  const item = getItem(project, id);
  if (item.turn !== 'agent') return undefined;
  const held = before(project, selectEvents(project.db, item.id), item, viewer, since);
  if (!held) return undefined;
  const { holder, from, to, ended } = held;
  const when = to === undefined ? `from ${timeText(from)}` : `${timeText(from)} to ${timeText(to)}`;
  let copy: CopyNow | 'unread' | undefined;
  try {
    copy = copyNow(project, item, env, budgetMs);
  } catch {
    copy = 'unread';
  }
  const how = typeof ended === 'string' ? `ended: ${ended}` : 'how it ended is not recorded';
  const lines = [
    `Held before by ${holder}, ${when}; ${how}.`,
    ...(copy === undefined
      ? []
      : [copy === 'unread' ? 'Its copy could not be read.' : copyLine(copy)]),
  ];
  const read = copy === 'unread' ? undefined : copy;
  return {
    handover: {
      holder,
      from,
      ...(to === undefined ? {} : { to }),
      ...(typeof ended === 'string' ? { ended } : {}),
      ...(read === undefined ? {} : { copy: read }),
    },
    line: lines.join('\n'),
    printed: [...(read?.files ?? []), ...(read?.last === undefined ? [] : [read.last])].map(
      (each) => plainLine(each, NAMED_CHARS),
    ),
  };
}
