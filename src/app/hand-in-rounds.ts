import { isClosed, positionOf } from '../core/board/engine.ts';
import { type Round, roundsOf } from '../core/rounds.ts';
import {
  type EvidenceRecord,
  type ItemRecord,
  selectEvents,
  selectEvidence,
} from '../store/queries.ts';
import { typeOfItem } from './collections.ts';
import type { Context } from './context.ts';
import { isChanged, replacedIds } from './evidence.ts';
import { liveBoardOf } from './next.ts';

// The rounds of an item as the desk reads them (core/rounds.ts), over what the store holds: the one
// reading the hand-in and the marks of a review share. On a board they are the rounds of the step
// the item is on, or of the last one handed off once it is closed.
export function roundsOfItem(ctx: Context, item: ItemRecord): Round<EvidenceRecord>[] {
  const live = liveBoardOf(ctx, item.collection);
  const at = positionOf(item.state);
  const board = live ? { def: live.def, ...(isClosed(at) ? {} : { step: at.step }) } : undefined;
  return roundsOf(
    selectEvents(ctx.db, item.id),
    selectEvidence(ctx.db, item.id),
    typeOfItem(ctx, item).workflow.states,
    board,
  );
}

// What tells one hand-off from another: its step and the event that made it ('' before any). A
// round's number does not: it starts again on each step.
export const handInId = (round: Round<EvidenceRecord> | undefined): string =>
  round ? `${round.step ?? ''}:${round.handoff}` : '';

export function handInIdOf(ctx: Context, item: ItemRecord): string {
  return handInId(roundsOfItem(ctx, item).at(-1));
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

// The round a review is on: the newest one handed in (1 before any).
export function newestRound(ctx: Context, item: ItemRecord): number {
  return roundsOfItem(ctx, item).at(-1)?.n ?? 1;
}
