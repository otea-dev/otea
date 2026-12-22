import type { Channel } from '../core/authority.ts';
import { backTarget, isClosed, type Position, positionOf, stateOf } from '../core/board/engine.ts';
import { stepIndex } from '../core/board/model.ts';
import { OteaError } from '../core/errors.ts';
import type { Verdict } from '../core/hand-in.ts';
import type { Actor } from '../core/item.ts';
import { noteLine, parsePlace } from '../core/note-place.ts';
import type { Surface } from '../core/surface.ts';
import { joinTransaction } from '../store/database.ts';
import { findEvidence } from '../store/queries.ts';
import type { Context } from './context.ts';
import { type Files, type NewBox, placeOfNote } from './diagrams.ts';
import { newestRound } from './hand-in-rounds.ts';
import { assertSameHandIn, moveItem, requireItem, workflowOf } from './items.ts';
import { type BoardMoveResult, liveBoardOf, sendBackItem } from './next.ts';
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
  notes: { text: string; anchor?: LeaveNoteInput['anchor']; client?: string }[];
  verdicts: { evidence: number; verdict?: Verdict | null; seen?: boolean }[];
  // Words of the send-back itself; with notes it needs none.
  reason?: string;
  // The way back the person picked, where the page offers several; else the review's own.
  to?: string;
  // The hand-off the review read (the hand-in's): another since refuses it.
  handoff?: string;
  actor: Actor;
  channel: Channel;
  surface?: Surface;
};

export type SentBack = { moved: BoardMoveResult; notes: NoteView[] };

export function sendBackWithNotes(ctx: Files, input: SendBackInput): SentBack {
  const { id, actor, channel } = input;
  return joinTransaction(ctx.db, () => {
    const item = requireItem(ctx.db, id);
    if (input.handoff !== undefined) assertSameHandIn(ctx, item, input.handoff);
    const at = newestRound(ctx, item);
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
    // Where the person is reviewing, the notes wait on the item for the next round. Where they are
    // not (their own step, a step that lands) no round takes them: they are the move's reason, as
    // the page's own box gives it there.
    const position = positionOf(item.state);
    const reviewing = !isClosed(position) && position.phase === 'review';
    let reason = input.reason;
    const boxes = newBoxes(input.notes);
    if (reviewing) {
      for (const note of input.notes) {
        leaveNote(
          ctx,
          {
            id,
            text: note.text,
            ...(note.anchor === undefined ? {} : { anchor: note.anchor }),
            ...(note.client === undefined ? {} : { client: note.client }),
            actor,
            channel,
          },
          undefined,
          boxes,
        );
      }
    } else {
      const lines = input.notes.map((note) => asLine(ctx, id, note, boxes));
      reason = [input.reason, ...lines].filter((line) => line?.trim()).join('\n') || undefined;
    }
    const move = {
      id,
      actor,
      channel,
      ...(reason === undefined ? {} : { reason }),
      ...(input.surface === undefined ? {} : { surface: input.surface }),
    };
    // The review's own way back goes as a send-back does; any other way picked, as the page's move.
    const own =
      input.to === undefined ||
      (reviewing && input.to === reviewBack(ctx, item.collection, position));
    const moved = own ? sendBackItem(ctx, move) : backTo(ctx, move, input.to as string);
    return { moved, notes: notesView(ctx, id).notes };
  });
}

// The boxes the batch itself proposes: an arrow of it may join one, whichever note comes first. Two
// with one id on a file would leave such an arrow to either, so they are refused. A place that is
// none is refused where its note is left.
function newBoxes(notes: SendBackInput['notes']): NewBox[] {
  const boxes: NewBox[] = [];
  for (const { anchor } of notes) {
    const typed = anchor?.place === undefined ? undefined : parsePlace(anchor.place);
    if (!anchor || !typed || 'error' in typed) continue;
    const { place } = typed;
    if (place.kind !== 'proposal' || place.op !== 'add-node' || place.id === undefined) continue;
    const { id, label } = place;
    const { evidence } = anchor;
    if (boxes.some((box) => box.evidence === evidence && box.id === id))
      throw new OteaError(
        'invalid_fields',
        `Not sent back: two notes propose a new box ${id} on one file: give each an id of its own`,
      );
    boxes.push({ evidence, id, label });
  }
  return boxes;
}

// A note as words of a reason: «file · place · text», the person's words as they are.
function asLine(
  ctx: Files,
  id: string,
  note: SendBackInput['notes'][number],
  boxes: readonly NewBox[],
): string {
  if (!note.anchor) return note.text;
  const { evidence, place, round, whole, ...fields } = note.anchor;
  const file = findEvidence(ctx.db, evidence);
  const typed = place === undefined ? undefined : parsePlace(place);
  if (!file || file.itemId !== id || (typed && 'error' in typed))
    throw new OteaError('invalid_fields', `Not sent back: a note of ${id} is on no file of it`);
  const on = typed ? placeOfNote(ctx, file, typed.place, boxes) : undefined;
  if (on && 'error' in on) throw new OteaError('invalid_fields', `Not sent back: ${on.error}`);
  return noteLine({
    text: note.text,
    anchor: {
      ...fields,
      ...(whole ? { whole: true as const } : {}),
      filename: file.filename,
      ...(on ? { place: on.place } : {}),
      ...(round === undefined ? {} : { round }),
    },
  });
}

const reviewBack = (ctx: Context, collection: string, position: Position): string | undefined => {
  const def = liveBoardOf(ctx, collection)?.def;
  return def && !isClosed(position)
    ? stateOf({ step: backTarget(def, position.step), phase: 'doing' })
    : undefined;
};

// The move back to the way picked, and only to a true way back: one the item's state offers that
// asks for a reason, to an earlier step's work (or, from a review, the same step's). A hand-off
// forward may ask for words too: it is not one. Nor is a discard.
function backTo(
  ctx: Context,
  move: { id: string; actor: Actor; channel: Channel; reason?: string; surface?: Surface },
  to: string,
): BoardMoveResult {
  const item = requireItem(ctx.db, move.id);
  const from = positionOf(item.state);
  const target = positionOf(to);
  const def = liveBoardOf(ctx, item.collection)?.def;
  const earlier =
    def && !isClosed(from) && !isClosed(target) && target.phase === 'doing'
      ? stepIndex(def, from.step) - stepIndex(def, target.step)
      : -1;
  const offered = workflowOf(ctx, item).transitions.some(
    (t) => t.from === item.state && t.to === to && t.reasonRequired,
  );
  const reviewing = !isClosed(from) && from.phase === 'review';
  if (!offered || earlier < (reviewing ? 0 : 1))
    throw new OteaError(
      'invalid_transition',
      `Not sent back: ${to} is no way back for ${move.id} now. Read it again.`,
    );
  return { item: moveItem(ctx, { ...move, to }), text: `${move.id} sent back to ${to}.` };
}
