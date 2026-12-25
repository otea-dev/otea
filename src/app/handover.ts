import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { guardedBranch } from '../core/board/model.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { plainLine, quoteAgent } from '../core/quote.ts';
import { timeText } from '../core/time.ts';
import { type EventRecord, selectEvents } from '../store/queries.ts';
import { repoOfItem } from './gates.ts';
import { getItem, type Item } from './items.ts';
import { liveBoardOf } from './next.ts';
import type { Env, Project } from './project.ts';
import { checkoutsOf, projectCheckouts } from './repos.ts';

// What an agent is told of an item another agent held before it (0.33 A2): who had it, from when to
// when and how that ended, as the events record it, and what stands in the item's copy now, as git
// says it at that moment. Few lines, read at every claim. A git that does not answer in time is said
// so, or its line is left out: it never stops a claim.

// The longest all the reads of git may hold a command, together.
export const COPY_READ_MS = 2000;
const NAMED_FILES = 5;

type Tenure = { holder: string; from: string; to?: string; ended?: string };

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
  ended: string;
  copy?: CopyNow;
};

const holderOf = (event: EventRecord): string => String(event.data.holder ?? '');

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

// Who held the item, one stretch after another, oldest first. Otea's own holds (a landing) are no
// agent's.
function tenures(events: readonly EventRecord[]): Tenure[] {
  const held: Tenure[] = [];
  for (const event of events) {
    if (event.type !== 'claimed' && event.type !== 'released') continue;
    const holder = holderOf(event);
    if (holder === '' || holder === OTEA_ACTOR.name) continue;
    const open = held.at(-1);
    if (event.type === 'released') {
      if (open?.holder !== holder || open.ended !== undefined) continue;
      open.to = event.at;
      open.ended = endedBy(event, holder);
      continue;
    }
    if (open !== undefined && open.ended === undefined) {
      if (open.holder === holder) continue;
      // Taken over with no release: its session ended, or its lease ran out.
      const ranOut = event.data.ranOut;
      if (event.data.cause === 'ended')
        open.ended = `its session had ended when it was taken over at ${timeText(event.at)}`;
      else if (typeof ranOut === 'string') {
        open.to = ranOut;
        open.ended = 'its lease ran out';
      } else open.ended = `its lease had run out when it was taken over at ${timeText(event.at)}`;
    }
    held.push({ holder, from: event.at });
  }
  return held;
}

// The hold of another agent before the reader's (or the current holder's) own, or nothing. An agent
// that takes its own item again is not told of itself.
function before(events: readonly EventRecord[], item: Item, viewer: string | undefined) {
  const held = tenures(events);
  const lapsed = item.expiredLease;
  const last = held.at(-1);
  if (lapsed && last && last.ended === undefined && last.holder === lapsed.holder) {
    last.to = lapsed.expiresAt;
    last.ended = lapsed.gone ? 'its session ended' : 'its lease ran out';
  }
  const mine = [item.lease?.holder, viewer];
  while (held.length > 0 && mine.includes(held.at(-1)?.holder)) held.pop();
  const found = held.at(-1);
  return found?.ended === undefined ? undefined : { ...found, ended: found.ended };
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

type Worktree = { path: string; branch: string | undefined };

// The worktrees of the repository at `checkout`, the main one first.
function worktreesOf(checkout: string, deadline: number): Worktree[] | undefined {
  const listed = read(checkout, deadline, ['worktree', 'list', '--porcelain', '-z']);
  return listed?.split('\0\0').flatMap((block) => {
    const lines = block.split('\0');
    const path = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
    if (path === undefined) return [];
    const head = lines.find((line) => line.startsWith('branch refs/heads/'));
    return [{ path, branch: head?.slice('branch refs/heads/'.length) }];
  });
}

// The files with changes nobody committed, each once (a rename is one).
function changedFiles(tree: string, deadline: number): string[] | undefined {
  const out = read(tree, deadline, ['status', '--porcelain', '-z', '--untracked-files=normal']);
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
    .map((subject) => subject.trim());
  const [last] = subjects;
  return {
    commits: subjects.length,
    ...(last === undefined ? {} : { last: plainLine(last, 80) }),
  };
}

// What stands now in the copy of the item: the worktree Otea's texts give it
// (.otea/worktrees/<id>), else one that has its branch checked out; never the main checkout, whose
// changes are the person's. With no copy, what its branch holds over the base. `unread` when git did
// not say enough to know whether there is one.
function copyNow(
  project: Project,
  item: Item,
  env: Env,
  budgetMs: number,
): CopyNow | 'unread' | undefined {
  const board = liveBoardOf(project, item.collection);
  const guard = board && guardedBranch(board.def);
  const base = guard?.guard.base;
  const named = guard ? String(item.fields[guard.id] ?? '').trim() : '';
  const branch = named === '' || named === base ? undefined : named;
  let checkouts = projectCheckouts(project, env);
  const repo = checkouts.length > 1 ? repoOfItem(project, item) : undefined;
  if (typeof repo === 'string' && repo.trim() !== '')
    checkouts = checkoutsOf(project, repo.trim(), env);
  const deadline = Date.now() + budgetMs;
  let silent = false;
  let onBranch: CopyNow | undefined;
  for (const checkout of checkouts.filter((path) => existsSync(join(path, '.git')))) {
    const [main, ...linked] = worktreesOf(checkout, deadline) ?? [];
    if (main === undefined) {
      silent = true;
      continue;
    }
    const here = linked.filter(({ path }) => existsSync(path));
    const copy =
      here.find(({ path }) => path.replaceAll('\\', '/').endsWith(`/.otea/worktrees/${item.id}`)) ??
      here.find((each) => branch !== undefined && each.branch === branch);
    if (copy) {
      const files = changedFiles(copy.path, deadline);
      const over = base === undefined ? undefined : commitsOver(copy.path, 'HEAD', base, deadline);
      return {
        path: resolve(copy.path),
        ...(copy.branch === undefined ? {} : { branch: copy.branch }),
        ...(base === undefined ? {} : { base }),
        ...(files === undefined
          ? {}
          : {
              changed: files.length,
              files: files.slice(0, NAMED_FILES).map((file) => plainLine(file, 80)),
            }),
        ...over,
      };
    }
    if (branch !== undefined && base !== undefined && onBranch === undefined) {
      const over = commitsOver(checkout, `refs/heads/${branch}`, base, deadline);
      if (over && over.commits > 0) onBranch = { branch, base, ...over };
    }
  }
  return onBranch ?? (silent ? 'unread' : undefined);
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function commitsText({ commits, base, last }: CopyNow): string | undefined {
  if (base === undefined) return undefined;
  if (commits === undefined) return `its commits over ${base} could not be read`;
  if (commits === 0) return `no commit over ${base}`;
  return `${count(commits, 'commit')} over ${base}${last === undefined ? '' : `, the last ${quoteAgent(last)}`}`;
}

function copyLine(copy: CopyNow): string {
  if (copy.path === undefined)
    return `Its branch ${String(copy.branch)} holds ${commitsText(copy)}.`;
  const { files = [], changed } = copy;
  const more = changed === undefined ? 0 : changed - files.length;
  const uncommitted =
    changed === undefined
      ? 'uncommitted changes could not be read'
      : changed === 0
        ? 'no uncommitted changes'
        : `${count(changed, 'file')} with uncommitted changes (${files.join(', ')}${more > 0 ? ` and ${more} more` : ''})`;
  return `Its copy (${copy.path}) now: ${[uncommitted, commitsText(copy)].filter(Boolean).join('; ')}.`;
}

export function handoverOf(
  project: Project,
  id: string,
  viewer: string | undefined,
  { env = process.env, budgetMs = COPY_READ_MS }: { env?: Env; budgetMs?: number } = {},
): { handover: Handover; line: string } | undefined {
  const item = getItem(project, id);
  if (item.turn !== 'agent') return undefined;
  const held = before(selectEvents(project.db, item.id), item, viewer);
  if (!held) return undefined;
  const { holder, from, to, ended } = held;
  const when = to === undefined ? `from ${timeText(from)}` : `${timeText(from)} to ${timeText(to)}`;
  let copy: CopyNow | 'unread' | undefined;
  try {
    copy = copyNow(project, item, env, budgetMs);
  } catch {
    copy = 'unread';
  }
  const lines = [
    `Held before by ${holder}, ${when}; ended: ${ended}.`,
    ...(copy === undefined
      ? []
      : [copy === 'unread' ? 'Its copy could not be read.' : copyLine(copy)]),
  ];
  return {
    handover: {
      holder,
      from,
      ...(to === undefined ? {} : { to }),
      ended,
      ...(copy === undefined || copy === 'unread' ? {} : { copy }),
    },
    line: lines.join('\n'),
  };
}
