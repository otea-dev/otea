import type { Channel } from '../core/authority.ts';
import { isClosed, positionOf } from '../core/board/engine.ts';
import { OteaError } from '../core/errors.ts';
import type { Verdict } from '../core/hand-in.ts';
import type { Actor } from '../core/item.ts';
import type { Surface } from '../core/surface.ts';
import { joinTransaction } from '../store/database.ts';
import type { Context } from './context.ts';
import { newestRound } from './hand-in-rounds.ts';
import { moveItem, requireItem, workflowOf } from './items.ts';
import { type BoardMoveResult, sendBackItem } from './next.ts';
import { type LeaveNoteInput, leaveNote, type NoteView, notesView } from './notes.ts';
import { setReviewMark } from './review-marks.ts';

// The person's send-back of a review as one act: every note they wrote, the verdicts they gave to the
// files, and the move back, all or none. Today's page leaves its notes one by one and then moves the
// item, so a failure in between leaves some of them sent; this takes them all in one transaction, and a
// note refused (a place that is none, a file that is not the item's) refuses the whole, with the item
// still in review and nothing written. A review of a round the item has left (another tab, an offline
// retry under a new key) is refused the same way. Sent again under the same key, the route answers what
// the first send did, the record being kept in the same transaction (server/replays.ts).

export type SendBackInput = {
  id: string;
  // The round the review was of (the hand-in's): the item must still be at it.
  round: number;
  notes: { text: string; anchor?: LeaveNoteInput['anchor'] }[];
  verdicts: { evidence: number; verdict?: Verdict | null; seen?: boolean }[];
  // Words of the send-back itself; with notes it needs none.
  reason?: string;
  // The way back the person picked, where the page offers several; else the review's own.
  to?: string;
  actor: Actor;
  channel: Channel;
  surface?: Surface;
};

export type SentBack = { moved: BoardMoveResult; notes: NoteView[] };

export function sendBackWithNotes(ctx: Context, input: SendBackInput): SentBack {
  const { id, actor, channel } = input;
  return joinTransaction(ctx.db, () => {
    const at = newestRound(ctx, requireItem(ctx.db, id));
    if (input.round !== at)
      throw new OteaError(
        'invalid_transition',
        `Not sent back: this review was of round ${input.round} of ${id}, which is at round ${at} now. Read it again.`,
      );
    for (const { evidence, verdict, seen } of input.verdicts) {
      setReviewMark(ctx, {
        id,
        evidence,
        ...(verdict === undefined ? {} : { verdict }),
        ...(seen === undefined ? {} : { seen }),
        actor,
        ...(input.surface === undefined ? {} : { surface: input.surface }),
      });
    }
    for (const note of input.notes) {
      leaveNote(ctx, {
        id,
        text: note.text,
        ...(note.anchor === undefined ? {} : { anchor: note.anchor }),
        actor,
        channel,
      });
    }
    const move = {
      id,
      actor,
      channel,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      ...(input.surface === undefined ? {} : { surface: input.surface }),
    };
    const moved = input.to === undefined ? sendBackItem(ctx, move) : backTo(ctx, move, input.to);
    return { moved, notes: notesView(ctx, id).notes };
  });
}

// The move back to the way picked, and only to a way back: one the item's state offers that asks
// for a reason and leaves the item to be worked on again (never an approval or a discard).
function backTo(
  ctx: Context,
  move: { id: string; actor: Actor; channel: Channel; reason?: string; surface?: Surface },
  to: string,
): BoardMoveResult {
  const item = requireItem(ctx.db, move.id);
  const target = positionOf(to);
  const back = workflowOf(ctx, item).transitions.some(
    (t) => t.from === item.state && t.to === to && t.reasonRequired,
  );
  if (!back || isClosed(target) || target.phase !== 'doing')
    throw new OteaError(
      'invalid_transition',
      `Not sent back: ${to} is no way back for ${move.id} now. Read it again.`,
    );
  return { item: moveItem(ctx, { ...move, to }), text: `${move.id} sent back to ${to}.` };
}
