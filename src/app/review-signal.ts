import { isClosed, positionOf } from '../core/board/engine.ts';
import {
  insertSignal,
  selectLastReviewSignal,
  selectOpenSignals,
  selectRoles,
  settleAdviceAbout,
} from '../store/assistant.ts';
import type { Context } from './context.ts';

// An item that just reached the person's review (a handoff, a second round after a send-back)
// wakes the project's assistant, so it tells them at once instead of at its next wait for another
// reason. A nudge, never the record: what waits for the person is pendingOf. Nothing is kept for a
// project with no assistant (one that comes later would be woken for a review long gone). Kept
// apart from app/assistant.ts, which reads items: moving an item needs this, so it must not need
// that.
export function signalReview(
  ctx: Context,
  item: { id: string; title: string },
  move: { to: string; turn: string; board: boolean },
  at: string,
): void {
  if (move.turn !== 'human') return;
  // On a board the person's own step is theirs to do, not a review (pendingOf: kind `step`).
  if (move.board) {
    const position = positionOf(move.to);
    if (isClosed(position) || position.phase === 'doing') return;
  }
  if (![...selectRoles(ctx.db).values()].includes('assistant')) return;
  settleAdviceAbout(ctx.db, item.id, at);
  insertSignal(ctx.db, { kind: 'ready_for_review', ref: item.id, text: item.title }, at);
}

// Advice recorded on a delivery the assistant was already told of wakes it, to say it once: the
// notice carries the advice there was then and asks for no other look. While the notice has not been
// taken, it carries this one too, and an agent with a wake of its own waiting adds none.
export function signalAdvice(ctx: Context, item: string, by: string, at: string): void {
  const notice = selectLastReviewSignal(ctx.db, item);
  if (notice === undefined || (notice.takenAt === null && notice.ackedAt === null)) return;
  const waiting = selectOpenSignals(ctx.db).some(
    (signal) =>
      signal.kind === 'advised' &&
      signal.ref === item &&
      signal.text === by &&
      signal.takenAt === null,
  );
  if (waiting) return;
  insertSignal(ctx.db, { kind: 'advised', ref: item, text: by }, at);
}

// An item an agent closed as Done (landed, for work with code) is news the person may have missed:
// they were away, or never looked at the board. It wakes the assistant, whose wait returns every
// landing since it last spoke as one (app/assistant.ts), so it says in one line what landed since
// the person's last message. A nudge, never the record; nothing is kept for a project with no
// assistant. Only for an agent's move: the person knows what they did themselves.
export function signalLanded(
  ctx: Context,
  item: { id: string; title: string },
  closes: 'done' | 'discarded' | undefined,
  at: string,
): void {
  if (closes !== 'done') return;
  if (![...selectRoles(ctx.db).values()].includes('assistant')) return;
  insertSignal(ctx.db, { kind: 'landed', ref: item.id, text: item.title }, at);
}
