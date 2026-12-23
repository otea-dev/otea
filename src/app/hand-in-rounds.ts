import { isClosed, positionOf } from '../core/board/engine.ts';
import type { ItemType } from '../core/preset.ts';
import { type Round, roundsOf } from '../core/rounds.ts';
import {
  type EventRecord,
  type EvidenceRecord,
  type ItemRecord,
  selectEvents,
  selectEvidence,
} from '../store/queries.ts';
import { typeOfItem } from './collections.ts';
import type { Context } from './context.ts';
import { isChanged, replacedIds } from './evidence.ts';
import { type LiveBoard, liveBoardOf } from './next.ts';

// The rounds of an item as the desk reads them (core/rounds.ts), over what the store holds: the one
// reading the hand-in and the marks of a review share. On a board they are the rounds of the step
// the item is on, or of the last one handed off once it is closed.
export function roundsOfItem(
  ctx: Context,
  item: ItemRecord,
  // `last`: the rounds of the last step handed off, also when the item has moved past it.
  of: 'current' | 'last' = 'current',
): Round<EvidenceRecord>[] {
  return roundsOf(
    selectEvents(ctx.db, item.id),
    selectEvidence(ctx.db, item.id),
    typeOfItem(ctx, item).workflow.states,
    boardRounds(item, liveBoardOf(ctx, item.collection), of),
  );
}

const boardRounds = (
  item: ItemRecord,
  live: LiveBoard | undefined,
  of: 'current' | 'last' = 'current',
) => {
  if (!live) return undefined;
  const at = positionOf(item.state);
  return { def: live.def, ...(isClosed(at) || of === 'last' ? {} : { step: at.step }) };
};

// What tells one hand-off from another: its step and the event that made it; before any, on a
// board, the open step alone, so «none yet» read on one step is not that of the next. A round's
// number does not tell: it starts again on each step.
export const handInId = (round: Round<EvidenceRecord> | undefined, open?: string): string =>
  round ? `${round.step ?? ''}:${round.handoff}` : open ? `${open}:` : '';

export function handInIdOf(ctx: Context, item: ItemRecord): string {
  const open = boardRounds(item, liveBoardOf(ctx, item.collection))?.step;
  return handInId(roundsOfItem(ctx, item).at(-1), open);
}

// The files of the round under review that are no longer the ones handed in (app/evidence.ts). The
// round is the one the page draws: the newest one handed in once there are several, else every file
// of the item.
export function changedUnderReview(
  ctx: Context,
  item: ItemRecord,
): { id: number; filename: string }[] {
  const { dataDir } = ctx;
  if (dataDir === undefined) return [];
  const rounds = roundsOfItem(ctx, item);
  const all = selectEvidence(ctx.db, item.id);
  const files = rounds.length < 2 ? all : (rounds.at(-1)?.evidence ?? []);
  // One another whole file took the place of was sent again: nothing to ask for.
  const replaced = replacedIds(dataDir, all);
  return files
    .filter((file) => !replaced.has(file.id) && isChanged(dataDir, file))
    .map(({ id, filename }) => ({ id, filename }));
}

// The same for a whole list, from what it has read already: its boards and each item's events, and
// each type once. The files of a round change neither its step nor its handoff, so none is read.
export function handInIds(
  ctx: Context,
  boards: readonly LiveBoard[],
): (item: ItemRecord, events: readonly EventRecord[]) => string {
  const types = new Map<string, ItemType['workflow']['states']>();
  return (item, events) => {
    const key = JSON.stringify([item.collection, item.type]);
    const states = types.get(key) ?? typeOfItem(ctx, item).workflow.states;
    types.set(key, states);
    const live =
      boards.find((board) => board.collection === item.collection) ??
      liveBoardOf(ctx, item.collection);
    const board = boardRounds(item, live);
    return handInId(roundsOf(events, [], states, board).at(-1), board?.step);
  };
}

// The round a review is on: the newest one handed in (1 before any).
export function newestRound(ctx: Context, item: ItemRecord): number {
  return roundsOfItem(ctx, item).at(-1)?.n ?? 1;
}
