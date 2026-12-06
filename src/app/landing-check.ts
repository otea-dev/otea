import { isClosed, isLandStep, positionOf } from '../core/board/engine.ts';
import {
  LANDING_VERIFIED,
  MERGE_CHECK_WANTED,
  MERGE_CHECKED,
  type MergeCheck,
} from '../core/board/merge-check.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { transaction } from '../store/database.ts';
import { appendEvent, type EventRecord, type ItemRecord, selectEvents } from '../store/queries.ts';
import type { Context } from './context.ts';
import { landMove, requireItem, systemClock, workflowOf } from './items.ts';
import { mergeCheckSetting } from './merge-check.ts';
import { liveBoardOf } from './next.ts';
import { lastHandoff, recordedWith } from './tips.ts';

// What an approved item that is on its land step may land: only the combination Otea checked
// (docs/specs/2026-12-06-approval-carries-over-merge.md). The push gate reads this, so landing is held
// to the checked tree and never to «any clean merge onto main as it is now» (judge finding 2).
//
//  - An approval Otea carried over a merge of main is held to the tree it checked: when main moved
//    past what it checked, that tree is not what would land, and Otea checks the pair again.
//  - An approval of an item that never came back to merge (the person approved it as it was, main
//    moved on meanwhile) is held the same way, when the project has a check command: the check runs
//    with what the other items brought in incorporated, and warns if the pair breaks. Without a
//    command nothing is added to the gate; neither when the person approved it after Otea warned them
//    about this very tip (they were told).
export type LandingPin = {
  // The approved tip the check is of.
  tip: string;
  // The tree and the main the last passing check covered; none while no check passed.
  tree?: string;
  onto?: string;
};

const isLandState = (ctx: Context, item: Pick<ItemRecord, 'collection' | 'state'>): boolean => {
  const board = liveBoardOf(ctx, item.collection);
  const at = positionOf(item.state);
  return (
    board !== undefined && !isClosed(at) && at.phase === 'doing' && isLandStep(board.def, at.step)
  );
};

// The arrival of the item on its land step: the move that approved it.
const arrivalOf = (events: readonly EventRecord[], state: string): EventRecord | undefined =>
  events.findLast(({ type, data }) => type === 'transitioned' && data.to === state);

export function landingPinOf(ctx: Context, item: ItemRecord): LandingPin | undefined {
  if (!isLandState(ctx, item)) return undefined;
  const tip = recordedWith(ctx, item.id)?.tip;
  const handed = lastHandoff(ctx, item.id);
  if (!tip || tip.unchanged || !handed) return undefined;
  const events = selectEvents(ctx.db, item.id);
  const arrival = arrivalOf(events, item.state);
  if (!arrival) return undefined;
  const carried =
    arrival.actor.kind === 'otea' ? (arrival.data.carried as Record<string, unknown>) : undefined;
  if (carried === undefined) {
    if (arrival.actor.kind !== 'human' || !mergeCheckSetting(ctx.db)) return undefined;
    // The person approved it after Otea warned them of this round: they were told.
    const told = events.some(
      ({ type, id, data }) =>
        type === MERGE_CHECKED && id > handed.id && id < arrival.id && data.tip === tip.commit,
    );
    if (told) return undefined;
  }
  const verified = events.findLast(
    ({ type, id, data }) => type === LANDING_VERIFIED && id > arrival.id && data.tip === tip.commit,
  );
  const from = verified?.data ?? carried ?? {};
  return {
    tip: tip.commit,
    ...(typeof from.tree === 'string' ? { tree: from.tree } : {}),
    ...(typeof from.onto === 'string' ? { onto: from.onto } : {}),
  };
}

// Asks for a check of the item's landing, once: the push gate does it when the combined result it
// would write is not the one that was checked. The desk's server takes it from there.
export function requestLandingCheck(ctx: Context, id: string): void {
  transaction(ctx.db, () => {
    const item = requireItem(ctx.db, id);
    if (!isLandState(ctx, item)) return;
    const events = selectEvents(ctx.db, id);
    const arrival = arrivalOf(events, item.state);
    if (!arrival) return;
    const wanted = events.findLast(
      ({ type, id: at }) => type === MERGE_CHECK_WANTED && at > arrival.id,
    );
    const answered =
      wanted !== undefined &&
      events.some(
        ({ type, id: at }) =>
          at > wanted.id && (type === LANDING_VERIFIED || type === MERGE_CHECKED),
      );
    if (wanted !== undefined && !answered) return;
    const tip = recordedWith(ctx, id)?.tip.commit;
    if (tip === undefined) return;
    appendEvent(ctx.db, {
      itemId: id,
      type: MERGE_CHECK_WANTED,
      actor: OTEA_ACTOR,
      at: systemClock(),
      data: { tip },
    });
  });
}

// A landing check that is asked for and has no answer yet, with how many times Otea began it.
export type PendingLanding = { id: string; tip: string; wanted: number; started: number };

export function pendingLanding(
  ctx: Context,
  item: ItemRecord,
  events: readonly EventRecord[] = selectEvents(ctx.db, item.id),
): PendingLanding | undefined {
  if (!isLandState(ctx, item)) return undefined;
  const arrival = arrivalOf(events, item.state);
  if (!arrival) return undefined;
  const wanted = events.findLast(({ type, id }) => type === MERGE_CHECK_WANTED && id > arrival.id);
  if (!wanted || typeof wanted.data.tip !== 'string') return undefined;
  const answered = events.some(
    ({ type, id }) => id > wanted.id && (type === LANDING_VERIFIED || type === MERGE_CHECKED),
  );
  if (answered) return undefined;
  const started = events.filter(
    ({ type, id, data }) =>
      type === 'merge_check_started' && id > wanted.id && data.job === 'landing',
  ).length;
  return { id: item.id, tip: wanted.data.tip, wanted: wanted.id, started };
}

// The landing check passed: what it covered, kept for the gate.
export function recordVerified(
  ctx: Context,
  id: string,
  pending: PendingLanding,
  check: Extract<MergeCheck, { carried: true }>,
): boolean {
  return transaction(ctx.db, () => {
    const item = requireItem(ctx.db, id);
    if (pendingLanding(ctx, item)?.wanted !== pending.wanted) return false;
    appendEvent(ctx.db, {
      itemId: id,
      type: LANDING_VERIFIED,
      actor: OTEA_ACTOR,
      at: systemClock(),
      data: {
        tip: pending.tip,
        tree: check.evidence.tree,
        onto: check.evidence.onto,
        evidence: check.evidence,
      },
    });
    return true;
  });
}

// The landing check did not pass: Otea does not land it. The item goes back to the person's review,
// the step they approved it in, with the cause and the evidence (the same warning as for a merge round);
// it is signed `otea`, never the person.
export function returnToReview(
  ctx: Context,
  id: string,
  pending: PendingLanding,
  warned: Extract<MergeCheck, { carried: false }>,
): boolean {
  return transaction(ctx.db, () => {
    const item = requireItem(ctx.db, id);
    if (pendingLanding(ctx, item)?.wanted !== pending.wanted) return false;
    const arrival = arrivalOf(selectEvents(ctx.db, id), item.state);
    const back = String(arrival?.data.from ?? '');
    const at = positionOf(back);
    const tip = lastHandoff(ctx, id)?.data.tip;
    if (back === '' || isClosed(at) || at.phase === 'doing' || tip === undefined) return false;
    const now = systemClock();
    landMove(
      ctx,
      workflowOf(ctx, item),
      item,
      { to: back, actor: OTEA_ACTOR, at: now, lease: null, board: true },
      { tip, checked: 'landing', channel: 'cli' },
    );
    appendEvent(ctx.db, {
      itemId: id,
      type: MERGE_CHECKED,
      actor: OTEA_ACTOR,
      at: now,
      data: { tip: pending.tip, carried: false, cause: warned.cause, evidence: warned.evidence },
    });
    return true;
  });
}
