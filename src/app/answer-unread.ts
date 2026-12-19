import { isClosed, positionOf } from '../core/board/engine.ts';
import { QUESTION_ANSWERED } from '../core/board/questions.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { selectRoles } from '../store/assistant.ts';
import type { ItemRecord } from '../store/queries.ts';
import {
  appendEvent,
  clearLease,
  findAgent,
  selectEvents,
  selectLeases,
} from '../store/queries.ts';
import type { Context } from './context.ts';
import { type Clock, requireItem, systemClock } from './items.ts';
import { type ItemOnBoard, itemOnBoard, liveBoardOf } from './next.ts';
import { listAgents, processAlive } from './presence.ts';

// An answer always reaches someone. While a question is open the turn is the person's, so its
// asker has nothing to do on that item but wait for the answer; when the person answers, the item
// goes back to it, and a worker that ended its turn after `otea ask` (or whose wait ran out) never
// reads it: the item stayed on a live lease of an agent that was not there, for as long as its
// parent session lived (field reproduction on 0.15.1: 34 min). The asker has this long, from the
// answer, to run any command of its own (a wait of its own running is that); past it the answer is
// unread: the item is any agent's, the assistant is told at once, and whoever takes it reads the
// question and the answer.
//
// A minute: an agent woken by its wait reads the answer and runs its next command in seconds, and a
// slow model turn is well within it; much longer only delays the one case this exists for. Too
// short a grace frees an item of an agent that was about to read, which it is told when it comes
// back, and may take again if it is still free.
export const ANSWER_GRACE_MS = 60_000;

export type AnsweredTo = { asker: string; at: string; question: number };

// The agent whose question the person answered in the round of the step being done, while it has
// done nothing on the item since: its answer is the one waiting to be read. Never the assistant's
// (it works no item), never one the asker noted itself from its chat (it knows it), and never after
// it acted on the item or the person freed it for any agent (Retomar, Reasignar).
export function answeredTo(
  ctx: Context,
  item: ItemRecord,
  on: Pick<ItemOnBoard, 'roundQuestions'>,
): AnsweredTo | undefined {
  const answered = on.roundQuestions.findLast((q) => q.answer);
  const at = answered?.answer?.at;
  if (!answered || at === undefined) return undefined;
  if (selectRoles(ctx.db).get(answered.by) === 'assistant') return undefined;
  const done = selectEvents(ctx.db, item.id).some(
    (event) =>
      event.at > at &&
      ((event.actor.kind === 'agent' && event.actor.name === answered.by) ||
        (event.actor.kind === 'human' && event.type === 'released')),
  );
  return done ? undefined : { asker: answered.by, at, question: answered.question };
}

// Whether nobody read the answer in the minute it was given: its asker ran no command of its own
// since (`actedAt` is exact for this: a call after an answer is always noted) and has no wait of its
// own running. One judgement, read by the claim, by next, by the look that frees the item and by the
// assistant's wake.
export function answerUnread(
  ctx: Context,
  answered: AnsweredTo,
  at: string,
  processes: (pid: number) => boolean = processAlive,
): boolean {
  if (Date.parse(at) - Date.parse(answered.at) < ANSWER_GRACE_MS) return false;
  const acted = findAgent(ctx.db, answered.asker)?.actedAt;
  if (acted !== undefined && acted !== null && acted >= answered.at) return false;
  const asker = listAgents(ctx.db, () => at, processes).find(({ name }) => name === answered.asker);
  return asker?.attending !== true;
}

// The unread answer on an item, with the board it is on read by the caller; none when it was read
// or is within the minute. Cheap: only an item that had a question answered reads its board.
export function unreadAnswerOf(
  ctx: Context,
  id: string,
  at: string,
  processes?: (pid: number) => boolean,
): AnsweredTo | undefined {
  const item = requireItem(ctx.db, id);
  const position = positionOf(item.state);
  if (isClosed(position) || position.phase !== 'doing') return undefined;
  if (!selectEvents(ctx.db, id).some(({ type }) => type === QUESTION_ANSWERED)) return undefined;
  const board = liveBoardOf(ctx, item.collection);
  if (!board) return undefined;
  const answered = answeredTo(ctx, item, itemOnBoard(ctx, item, board.def));
  return answered && answerUnread(ctx, answered, at, processes) ? answered : undefined;
}

// Frees what an unread answer holds: the stored lease of its asker, live or run out, so the item is
// in the queue of its step, with a line in its history signed by Otea. A read is no reason to fail:
// a handle that cannot write (read-only, busy) leaves it for the next look.
export function freeUnreadAnswers(
  ctx: Context,
  now: Clock = systemClock,
  processes: (pid: number) => boolean = processAlive,
): void {
  try {
    const at = now();
    for (const { id, lease } of selectLeases(ctx.db)) {
      const unread = unreadAnswerOf(ctx, id, at, processes);
      if (unread?.asker !== lease.holder) continue;
      clearLease(ctx.db, id);
      appendEvent(ctx.db, {
        itemId: id,
        type: 'released',
        actor: OTEA_ACTOR,
        at,
        data: { holder: lease.holder, cause: 'answer_unread', question: unread.question },
      });
    }
  } catch {
    // Nothing to free now; the next look tries again.
  }
}
