import { isClosed, positionOf } from '../core/board/engine.ts';
import { selectEvents } from '../store/queries.ts';
import type { Context } from './context.ts';

// The commit and tree of a branch an agent handed off for review (recorded with its handoff): what
// the person approved, which is all the branch may bring in once it is approved. `unchanged`: a
// main-only item handed off with nothing on the base the remote lacks, no code change (P2S-R3-3).
export type Tip = {
  branch: string;
  commit: string;
  tree: string;
  unchanged?: true;
  // The handoff said the item changes no code, and why (otea handoff --no-changes). The tip is the
  // branch's own, held as any other: a commit made after the approval is not the approved one.
  noChange?: string;
};

function isTip(value: unknown): value is Tip {
  if (value === null || typeof value !== 'object') return false;
  const { branch, commit, tree } = value as Record<string, unknown>;
  return typeof branch === 'string' && typeof commit === 'string' && typeof tree === 'string';
}

// Every branch and commit a handoff of the item recorded, oldest first.
export function recordedTips(ctx: Context, id: string): { branch: string; commit: string }[] {
  return selectEvents(ctx.db, id).flatMap(({ type, data }) =>
    type === 'transitioned' && isTip(data.tip) && !data.tip.unchanged
      ? [{ branch: data.tip.branch, commit: data.tip.commit }]
      : [],
  );
}

// Whether the value of the field (`names`: its id and its name) is one Otea wrote itself, with no
// change by anyone since.
export function writtenByOtea(
  ctx: Context,
  id: string,
  names: readonly string[],
  value: string,
): boolean {
  const changes = selectEvents(ctx.db, id).flatMap(({ type, actor, data }) => {
    if (type !== 'updated') return [];
    const all = (data.changes ?? {}) as Record<string, { to?: unknown }>;
    return names.flatMap((name) => (all[name] ? [{ by: actor.kind, to: all[name].to }] : []));
  });
  const last = changes.at(-1);
  return value !== '' && last?.by === 'otea' && last.to === value;
}

// What the person approved of an item's branch: the tip its last handoff into a review recorded
// (P3C-R2-1). A later handoff that recorded none (made outside the repo) leaves nothing to hold the
// branch to, never an older round's tip; a tip of another branch holds nothing either.
export function approvedTipOf(ctx: Context, id: string, branch: string): Tip | undefined {
  const tip = lastHandoff(ctx, id)?.data.tip;
  return isTip(tip) && tip.branch === branch ? tip : undefined;
}

// The tip the item's last handoff recorded when it names another branch than the one the item names
// now: the person approved that branch, and approvedTipOf has nothing to hold the new one to, which
// must never read as nothing to hold (the Rama was switched after the handoff). Undefined when the
// branch is the same, none is set, or the handoff recorded no tip (nothing was approved to hold).
export function movedTipOf(ctx: Context, id: string, branch: string): Tip | undefined {
  const tip = lastHandoff(ctx, id)?.data.tip;
  return branch !== '' && isTip(tip) && tip.branch !== branch ? tip : undefined;
}

// The item's moves into a review (its handoffs), oldest first. A move that is an Undo (it says what it
// `undoes`) is no handoff: it puts the item back in the review it was in and records no tip, and the
// tip the person looked at stays the one of the handoff they looked at.
function handoffs(ctx: Context, id: string) {
  return selectEvents(ctx.db, id)
    .filter(({ type, data }) => type === 'transitioned' && data.undoes === undefined)
    .filter(({ data }) => {
      const to = positionOf(String(data.to));
      return !isClosed(to) && to.phase !== 'doing';
    });
}

// The item's last move into a review: its last handoff.
export function lastHandoff(ctx: Context, id: string) {
  return handoffs(ctx, id).at(-1);
}

// Why the item's last handoff changed no code, when it said so (otea handoff --no-changes): what the
// review tells the person beside Aprobar, from this one place.
export type NoChange = { why: string; by: string };

// `by`: the agent that said it. Otea recorded it only after checking the branch (the command line),
// so the check is Otea's word and the reason is the agent's.
export function noChangeOf(ctx: Context, id: string): NoChange | undefined {
  const handoff = lastHandoff(ctx, id);
  const tip = handoff?.data.tip;
  const said = isTip(tip) ? tip.noChange : undefined;
  return typeof said === 'string' && said.trim() !== '' && handoff
    ? { why: said, by: handoff.actor.name }
    : undefined;
}

// A round whose work holds the same files as the round it answers (P5-F2): `commit` is the tip of
// that earlier round, `round` its number among the handoffs made from the same step.
export type SameRound = { commit: string; round: number };

// Whether `tip`, handed off from the step `from`, holds the files the previous handoff from that
// step held: same branch, same tree, whatever commits (an empty one) came between. Handoffs from
// another step are never compared (a landing step hands the tree it was given, not a new one), so
// only a later round of the same step is. `before` counts only the first handoffs; none: all.
function sameAsEarlier(
  ctx: Context,
  id: string,
  from: string,
  tip: Tip,
  before?: number,
): SameRound | undefined {
  if (tip.unchanged) return undefined;
  const earlier = handoffs(ctx, id)
    .slice(0, before)
    .filter(({ data }) => data.from === from);
  const previous = earlier.at(-1)?.data.tip;
  return isTip(previous) && previous.branch === tip.branch && previous.tree === tip.tree
    ? { commit: previous.commit, round: earlier.length }
    : undefined;
}

// The round the item's last handoff into a review repeats, undefined when it repeats none (and while
// the item is in no review, or its handoff recorded no tip).
export function repeatedRound(ctx: Context, id: string): (SameRound & { tip: Tip }) | undefined {
  const all = handoffs(ctx, id);
  const last = all.at(-1);
  const tip = last?.data.tip;
  if (!last || !isTip(tip)) return undefined;
  const same = sameAsEarlier(ctx, id, String(last.data.from), tip, all.length - 1);
  return same && { ...same, tip };
}

// The same for a handoff about to be made from `from`, the step the item is doing, whose tip is not
// recorded yet.
export function repeatsLastRound(
  ctx: Context,
  id: string,
  from: string,
  tip: Tip,
): SameRound | undefined {
  return sameAsEarlier(ctx, id, from, tip);
}

// The tip of the last review the item was handed off into, when it was approved and then bounced
// from the land step: an agent met a conflict landing it and took it back to the step before
// (otea handoff --way), so the handoff now made is that step's next round. `lands` tells the state
// of a step an agent lands in. Undefined for any other round: a send-back by the person with
// comments, a first review, a round that never went through the land step.
export function bouncedTip(
  ctx: Context,
  id: string,
  lands: (state: string) => boolean,
): Tip | undefined {
  const last = lastHandoff(ctx, id);
  const tip = last?.data.tip;
  if (!last || !isTip(tip) || tip.unchanged) return undefined;
  const bounced = selectEvents(ctx.db, id)
    .filter(({ type, id: at }) => type === 'transitioned' && at > last.id)
    .some(({ data }) => lands(String(data.from)) && !lands(String(data.to)));
  return bounced ? tip : undefined;
}

// What a handoff into a review recorded of the round beyond its tip: the merge it only was
// (app/merge-only.ts), and the items that change the files it does (app/overlap.ts). Each is
// kept only with the tip it was worked out for.
export type Recorded = {
  merge?: { since: string; tip: string; joined: string; files: string[] };
  overlaps?: { stamp: string; list: unknown[] };
};

export function recordedWith(ctx: Context, id: string): (Recorded & { tip: Tip }) | undefined {
  const last = lastHandoff(ctx, id);
  const tip = last?.data.tip;
  if (!last || !isTip(tip)) return undefined;
  const { merge, overlaps } = last.data as Record<string, unknown>;
  const recorded: Recorded = {};
  if (isMerge(merge) && merge.tip === tip.commit) recorded.merge = merge;
  if (isOverlaps(overlaps)) recorded.overlaps = overlaps;
  return { tip, ...recorded };
}

function isMerge(value: unknown): value is NonNullable<Recorded['merge']> {
  if (value === null || typeof value !== 'object') return false;
  const { since, tip, joined, files } = value as Record<string, unknown>;
  return (
    typeof since === 'string' &&
    typeof tip === 'string' &&
    typeof joined === 'string' &&
    Array.isArray(files) &&
    files.every((file) => typeof file === 'string')
  );
}

function isOverlaps(value: unknown): value is NonNullable<Recorded['overlaps']> {
  if (value === null || typeof value !== 'object') return false;
  const { stamp, list } = value as Record<string, unknown>;
  return typeof stamp === 'string' && Array.isArray(list);
}

// Whether the item was ever handed off into a review: from then on its branch on the remote holds
// what a review read.
export function handedOff(ctx: Context, id: string): boolean {
  return lastHandoff(ctx, id) !== undefined;
}
