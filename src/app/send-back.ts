import type { Channel } from '../core/authority.ts';
import type { Verdict } from '../core/hand-in.ts';
import type { Actor } from '../core/item.ts';
import type { Surface } from '../core/surface.ts';
import { transaction } from '../store/database.ts';
import type { Context } from './context.ts';
import { type BoardMoveResult, sendBackItem } from './next.ts';
import { type LeaveNoteInput, leaveNote, type NoteView, notesView } from './notes.ts';
import { setReviewMark } from './review-marks.ts';

// The person's send-back of a review as one act: every note they wrote, the verdicts they gave to the
// files, and the move back, all or none. Today's page leaves its notes one by one and then moves the
// item, so a failure in between leaves some of them sent; this takes them all in one transaction, and a
// note refused (a place that is none, a file that is not the item's) refuses the whole, with the item
// still in review and nothing written. Sent again under the same key, the route answers what the first
// send did (server/replays.ts).

export type SendBackInput = {
  id: string;
  notes: { text: string; anchor?: LeaveNoteInput['anchor'] }[];
  verdicts: { evidence: number; verdict?: Verdict | null; seen?: boolean }[];
  // Words of the send-back itself; with notes it needs none.
  reason?: string;
  actor: Actor;
  channel: Channel;
  surface?: Surface;
};

export type SentBack = { moved: BoardMoveResult; notes: NoteView[] };

export function sendBackWithNotes(ctx: Context, input: SendBackInput): SentBack {
  const { id, actor, channel } = input;
  return transaction(ctx.db, () => {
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
    const moved = sendBackItem(ctx, {
      id,
      actor,
      channel,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      ...(input.surface === undefined ? {} : { surface: input.surface }),
    });
    return { moved, notes: notesView(ctx, id).notes };
  });
}
