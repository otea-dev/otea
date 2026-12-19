import { THERE_FOR_MS } from '../core/agent-status.ts';
import { isClosed, positionOf } from '../core/board/engine.ts';
import { type ItemQuestion, QUESTION_ANSWERED } from '../core/board/questions.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { activeLease, type Lease } from '../core/lease.ts';
import {
  type AnswerWatch,
  dropWatch,
  findWatch,
  saveWatch,
  selectWatches,
} from '../store/answer-watch.ts';
import { selectRoles } from '../store/assistant.ts';
import { joinTransaction } from '../store/database.ts';
import type { ItemRecord } from '../store/queries.ts';
import {
  appendEvent,
  clearLeaseSeen,
  findAgent,
  selectEvents,
  selectEventsOfTypes,
  selectLeases,
  selectListening,
  selectWaiting,
} from '../store/queries.ts';
import { askingItem } from './asking.ts';
import type { Context } from './context.ts';
import { type Clock, requireItem, systemClock } from './items.ts';
import { type ItemOnBoard, itemOnBoard, liveBoardOf } from './next.ts';
import { processAlive, waitRuns } from './presence.ts';

// An answer always reaches someone. While a question is open the turn is the person's, so its
// asker has nothing to do on that item but wait for the answer; when the person answers, the item
// goes back to it, and a worker that ended its turn after `otea ask` (or whose wait ran out) never
// reads it: the item stayed on a live lease of an agent that was not there, for as long as its
// parent session lived (field reproduction on 0.15.1: 34 min).
//
// The rule that decides is: freeing the item of an agent that is alive is worse than freeing a dead
// one's late. So Otea waits, and counts only what it saw:
//
// - The asker has a minute to run any command of its own (a wait of its own running is that), and
//   the minute is counted over looks that followed one another. A gap between looks (a computer that
//   slept, a clock that jumped, nobody looking) adds nothing and starts the count again.
// - An answer a wait of the asker returned to it (`deliveredAt`) was read by someone who ran it: it
//   is freed only after 35 min (the time Otea already holds the item of a session it knows nothing
//   of, THERE_FOR_MS) with no command of the asker, so a long step (a build, a test run, twelve
//   quiet minutes) is never taken from it.
// - An answer given before Otea watched it (the upgrade; or one nobody looked at for minutes) did
//   not have every act of its asker noted: it is freed only when nothing at all came from the asker
//   for those 35 min.
//
// Past it the answer is unread: the item is any agent's, the assistant is told, and whoever takes it
// reads the question and the answer.
export const ANSWER_GRACE_MS = 60_000;
export const ANSWER_QUIET_MS = THERE_FOR_MS;
// Two looks further apart than this are no continuous watch (the desk looks every 2 s, a wait every
// 5 s): the time between them is not counted.
export const LOOK_GAP_MS = 30_000;
// An answer first seen within this time of being given was watched from the start.
const FRESH_ANSWER_MS = 2 * 60_000;
// How often a look writes what it saw: a watch is no write on every look.
const LOOK_WRITE_MS = 5_000;

export type AnsweredTo = {
  item: string;
  // The agent the answer is for: the one that asked, or the holder the assistant asked for.
  asker: string;
  at: string;
  question: number;
};

// The agent the answer to this question is for: the holder an assistant asked for, else the agent
// that asked, never the assistant itself (it works no item).
function answerFor(roles: ReadonlyMap<string, string>, question: ItemQuestion): string | undefined {
  if (question.for !== undefined) return question.for;
  return roles.get(question.by) === 'assistant' ? undefined : question.by;
}

// The agent whose question the person answered in the round of the step being done, while it has
// done nothing on the item since: its answer is the one waiting to be read. Never one nobody works
// for (an assistant's question on an item no one holds), never one the asker noted itself from its
// chat (it knows it), and never after it acted on the item or the person freed it for any agent
// (Retomar, Reasignar). `agent`: only the answers for that agent. One judgement for what the queue,
// the claim, the asker's wait and the look that frees the item read.
export function answeredTo(
  ctx: Context,
  item: ItemRecord,
  on: Pick<ItemOnBoard, 'roundQuestions'>,
  agent?: string,
): AnsweredTo | undefined {
  const roles = selectRoles(ctx.db);
  const answered = on.roundQuestions.findLast(
    (q) => q.answer && (agent === undefined || answerFor(roles, q) === agent),
  );
  const at = answered?.answer?.at;
  if (!answered || at === undefined) return undefined;
  const asker = answerFor(roles, answered);
  if (asker === undefined || answered.answer?.via === asker) return undefined;
  const done = selectEvents(ctx.db, item.id).some(
    (event) =>
      event.at > at &&
      ((event.actor.kind === 'agent' && event.actor.name === asker) ||
        (event.actor.kind === 'human' && event.type === 'released')),
  );
  return done ? undefined : { item: item.id, asker, at, question: answered.question };
}

const graceOf = (watch: Pick<AnswerWatch, 'deliveredAt' | 'old'>): number =>
  watch.deliveredAt !== null || watch.old ? ANSWER_QUIET_MS : ANSWER_GRACE_MS;

// Whether the asker ran a command of its own since the answer (`actedAt` is exact for this: a call
// after an answer is always noted).
function acted(ctx: Context, answered: AnsweredTo): boolean {
  const at = findAgent(ctx.db, answered.asker)?.actedAt;
  return at !== undefined && at !== null && at >= answered.at;
}

// The last sign of the asker that restarts the count: its commands and the delivery of the answer
// to it; for an answer Otea did not watch also anything else it gave (a sighting, a beat).
function lastSign(ctx: Context, asker: string, watch: AnswerWatch): string | null {
  const known = findAgent(ctx.db, asker);
  const signs = [known?.actedAt, watch.deliveredAt];
  if (watch.old)
    signs.push(
      known?.lastSeen,
      selectListening(ctx.db).get(asker),
      selectWaiting(ctx.db).get(asker),
    );
  return (
    signs
      .filter((sign): sign is string => typeof sign === 'string' && sign !== '')
      .sort()
      .at(-1) ?? null
  );
}

// The watch of an answer after a look at `at`: what was seen added to what was seen before.
function seen(
  ctx: Context,
  answered: AnsweredTo,
  at: string,
  processes: (pid: number) => boolean,
  previous: AnswerWatch | undefined,
): AnswerWatch {
  const same = previous?.answeredAt === answered.at && previous.asker === answered.asker;
  const base: AnswerWatch = same
    ? previous
    : {
        item: answered.item,
        question: answered.question,
        asker: answered.asker,
        answeredAt: answered.at,
        observedMs: 0,
        lookedAt: at,
        signAt: null,
        deliveredAt: null,
        old: Date.parse(at) - Date.parse(answered.at) > FRESH_ANSWER_MS,
        toldAt: previous?.toldAt ?? null,
      };
  const delta = Date.parse(at) - Date.parse(base.lookedAt);
  // A look not after the last one (the clock went back) or long after it (nobody looked) is no
  // continuous watch: what was counted is not carried over it.
  let observedMs = delta >= 0 && delta <= LOOK_GAP_MS ? base.observedMs + delta : 0;
  let signAt = base.signAt;
  const sign = lastSign(ctx, answered.asker, base);
  // Only a sign after the answer (or after the last sign counted) starts the count again.
  if (sign !== null && sign > (signAt ?? answered.at)) {
    observedMs = 0;
    signAt = sign;
  }
  // A wait of its own running reads the answer the moment it ends.
  if (waitRuns(ctx.db, answered.asker, () => at, processes)) observedMs = 0;
  return { ...base, observedMs, lookedAt: at, signAt };
}

// Whether nobody read the answer: the item was freed for it already (a record of Otea's own), or
// its asker ran no command of its own and has no wait running, for the time its watch needs. One
// judgement, read by the claim, by next, by the look that frees the item and by the assistant's wake.
export function answerUnread(
  ctx: Context,
  answered: AnsweredTo,
  at: string,
  processes: (pid: number) => boolean = processAlive,
): boolean {
  if (freedUnread(ctx, answered.item, answered.question) !== undefined) return true;
  if (acted(ctx, answered)) return false;
  const watch = findWatch(ctx.db, answered.item, answered.question);
  if (!watch || watch.answeredAt !== answered.at) return false;
  if (waitRuns(ctx.db, answered.asker, () => at, processes)) return false;
  return watch.observedMs >= graceOf(watch);
}

// The record Otea left when it freed an item for an answer nobody read, while nobody has taken the
// item since and the person has not moved it: what the assistant's wake and the queue read, so
// nothing the asker does after (a `show` is no claim) changes it.
export function freedUnread(
  ctx: Context,
  id: string,
  question?: number,
): { asker: string; question: number; at: string } | undefined {
  const events = selectEvents(ctx.db, id);
  const freed = events.findLast(
    ({ type, actor, data }) =>
      type === 'released' &&
      actor.kind === 'otea' &&
      data.cause === 'answer_unread' &&
      (question === undefined || data.question === question),
  );
  if (!freed || typeof freed.data.holder !== 'string' || typeof freed.data.question !== 'number')
    return undefined;
  const since = events.filter(({ id: at }) => (at ?? 0) > (freed.id ?? 0));
  const moved = since.some(
    ({ type, actor }) =>
      type === 'claimed' ||
      type === 'transitioned' ||
      (type === 'released' && actor.kind === 'human'),
  );
  return moved
    ? undefined
    : { asker: freed.data.holder, question: freed.data.question, at: freed.at };
}

// The watch of an answer the person has just given: it counts from this moment, so the minute is
// counted from the answer and never from a look that came long after it.
export function startAnswerWatch(
  ctx: Context,
  item: string,
  answered: ItemQuestion,
  at: string,
): void {
  const asker = answerFor(selectRoles(ctx.db), answered);
  if (asker === undefined || answered.answer?.via === asker) return;
  const previous = findWatch(ctx.db, item, answered.question);
  saveWatch(ctx.db, {
    item,
    question: answered.question,
    asker,
    answeredAt: answered.answer?.at ?? at,
    observedMs: 0,
    lookedAt: at,
    signAt: null,
    deliveredAt: null,
    old: false,
    toldAt: previous?.toldAt ?? null,
  });
}

// A wait of the asker returned the answer to it: it was read by whoever ran that wait, so the item
// is its own for the long time (ANSWER_QUIET_MS) and not for the minute. Recorded when the wait
// returns it, on the command line and over MCP alike.
export function noteDelivered(
  ctx: Context,
  agent: string,
  id: string,
  now: Clock = systemClock,
): void {
  joinTransaction(ctx.db, () => {
    const item = requireItem(ctx.db, id);
    const board = liveBoardOf(ctx, item.collection);
    if (!board || isClosed(positionOf(item.state))) return;
    const answered = answeredTo(ctx, item, itemOnBoard(ctx, item, board.def), agent);
    if (answered?.asker !== agent || item.lease?.holder !== agent) return;
    const at = now();
    const previous = findWatch(ctx.db, id, answered.question);
    const base = previous?.answeredAt === answered.at ? previous : undefined;
    saveWatch(ctx.db, {
      item: id,
      question: answered.question,
      asker: agent,
      answeredAt: answered.at,
      observedMs: 0,
      lookedAt: at,
      signAt: null,
      deliveredAt: at,
      old: base?.old ?? false,
      toldAt: base?.toldAt ?? previous?.toldAt ?? null,
    });
  });
}

type Plan = {
  drops: number[];
  save?: AnswerWatch;
  free?: { lease: Lease; answered: AnsweredTo; watch: AnswerWatch };
};

const idle = (plan: Plan) =>
  plan.drops.length === 0 && plan.save === undefined && plan.free === undefined;

// What a look at one item finds to do, with nothing written: the watch to keep, the watches that no
// longer stand for anything, and whether the item is to be freed now.
function planFor(
  ctx: Context,
  id: string,
  rows: readonly AnswerWatch[],
  at: string,
  processes: (pid: number) => boolean,
): Plan {
  const mine = rows.filter(({ item }) => item === id);
  const dropAll: Plan = { drops: mine.map(({ question }) => question) };
  const item = requireItem(ctx.db, id);
  const position = positionOf(item.state);
  const board =
    isClosed(position) || position.phase !== 'doing'
      ? undefined
      : liveBoardOf(ctx, item.collection);
  if (!board || !item.lease) return dropAll;
  const on = itemOnBoard(ctx, item, board.def);
  const answered = answeredTo(ctx, item, on);
  const keep = new Set<number>(on.asking === undefined ? [] : [on.asking.question]);
  if (answered) keep.add(answered.question);
  const drops = mine.filter(({ question }) => !keep.has(question)).map(({ question }) => question);
  if (!answered || answered.asker !== item.lease.holder) return { drops };
  const row = mine.find(({ question }) => question === answered.question);
  // Read: it ran a command since the answer, which is the last word on it.
  if (acted(ctx, answered) || freedUnread(ctx, id, answered.question) !== undefined)
    return { drops: row === undefined ? drops : [...drops, answered.question] };
  const watch = seen(ctx, answered, at, processes, row);
  const stale = !row || Date.parse(at) - Date.parse(row.lookedAt) >= LOOK_WRITE_MS;
  const changed =
    !row ||
    row.answeredAt !== watch.answeredAt ||
    watch.observedMs < row.observedMs ||
    watch.signAt !== row.signAt;
  const free =
    watch.observedMs >= graceOf(watch) ? { lease: item.lease, answered, watch } : undefined;
  return {
    drops,
    ...(free ? { free } : stale || changed ? { save: watch } : {}),
  };
}

// The ids a look reads: leased items that had a question answered, and every item that holds a
// watch (to drop it once it stands for nothing).
function lookedAt(ctx: Context, rows: readonly AnswerWatch[]): string[] {
  const leased = new Set(selectLeases(ctx.db).map(({ id }) => id));
  const answered = new Set(
    selectEventsOfTypes(ctx.db, [QUESTION_ANSWERED]).map(({ itemId }) => itemId),
  );
  return [
    ...new Set([...[...answered].filter((id) => leased.has(id)), ...rows.map(({ item }) => item)]),
  ];
}

// Frees what an unread answer holds: the stored lease of its asker, live or run out, so the item is
// in the queue of its step, with a line in its history signed by Otea. Each item is judged and
// changed in one transaction that reads it again first, and clears only the lease that was judged,
// so two processes looking at once leave one event. A read is no reason to fail: a handle that
// cannot write (read-only, busy) leaves it for the next look.
export function freeUnreadAnswers(
  ctx: Context,
  now: Clock = systemClock,
  processes: (pid: number) => boolean = processAlive,
): void {
  try {
    const at = now();
    const rows = selectWatches(ctx.db);
    for (const id of lookedAt(ctx, rows)) {
      // One item that cannot be read or written now (gone, busy) leaves the others to be looked at.
      try {
        if (idle(planFor(ctx, id, rows, at, processes))) continue;
        joinTransaction(ctx.db, () => {
          const plan = planFor(ctx, id, selectWatches(ctx.db), at, processes);
          for (const question of plan.drops) dropWatch(ctx.db, id, question);
          if (plan.save) saveWatch(ctx.db, plan.save);
          if (!plan.free) return;
          const { lease, answered, watch } = plan.free;
          if (!clearLeaseSeen(ctx.db, id, lease)) return;
          dropWatch(ctx.db, id, answered.question);
          appendEvent(ctx.db, {
            itemId: id,
            type: 'released',
            actor: OTEA_ACTOR,
            at,
            data: {
              holder: lease.holder,
              cause: 'answer_unread',
              question: answered.question,
              ...(watch.deliveredAt === null ? {} : { delivered: true }),
              ...(watch.old ? { old: true } : {}),
            },
          });
        });
      } catch {
        // Looked at again by the next look.
      }
    }
  } catch {
    // Nothing to free now; the next look tries again.
  }
}

// What the holder of an item is told at its next command when the project's assistant asked the
// person a question for it, once for each question: the item stays its own until they answer.
export function openQuestionsFor(ctx: Context, agent: string, now: Clock = systemClock): string[] {
  const at = now();
  const lines: string[] = [];
  for (const { id, lease } of selectLeases(ctx.db)) {
    if (lease.holder !== agent || !activeLease(lease, at)) continue;
    const open = askingItem(ctx.db, id);
    if (open?.for !== agent) continue;
    const known = findWatch(ctx.db, id, open.question);
    if (known?.toldAt != null && known.asker === agent) continue;
    saveWatch(ctx.db, {
      item: id,
      question: open.question,
      asker: agent,
      answeredAt: null,
      observedMs: 0,
      lookedAt: at,
      signAt: null,
      deliveredAt: null,
      old: false,
      toldAt: at,
    });
    lines.push(
      `${id}: the assistant asked the person a question for you and it is open (${JSON.stringify(open.text.split('\n')[0])}). The item stays yours and its turn is theirs: do not hand it off until they answer; otea wait --turn agent wakes you with the answer, otea show ${id} reads it.`,
    );
  }
  return lines;
}
