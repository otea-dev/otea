import { isClosed, isLandStep, positionOf } from '../core/board/engine.ts';
import { guardedBranch, stepById, workedBase } from '../core/board/model.ts';
import { activeLease } from '../core/lease.ts';
import { timeText } from '../core/time.ts';
import { type ItemRecord, selectItems, selectStateEntries } from '../store/queries.ts';
import { mergeReturns } from './approval-wait.ts';
import type { Context } from './context.ts';
import {
  itemOnBoard,
  type LiveBoard,
  leftFor,
  liveBoardOf,
  liveBoards,
  setAsideBy,
} from './next.ts';
import { filesText, scanned, sharedFiles } from './overlap.ts';
import { sessionEnded, sessionRuns } from './presence.ts';
import { type Priority, priorityOf } from './priority.ts';
import { approvedTipOf } from './tips.ts';

// One agent lands at a time on a base branch, and the next to land is the item highest in the
// person's order (P1-R3-2): approved items raced into main, the lower and unordered ones landed
// first, and the ones on top conflicted again and again, each conflict another review round. It
// holds on any board's land step (the step an agent integrates what the person approved in,
// however the board names it), across the boards that land in the same base of the same repo.
// The person still moves anything by hand: they reorder the Matrix, put an item on top, move an
// item themselves or leave it for one agent (Reasignar), which lands it when it takes it.

// Where an item stands on a land step: the base it lands in, and the key of that base in its repo
// (boards whose guard reads the repo from a field keep each repo apart). Undefined anywhere else.
// On a board that works straight on its base (Código en main), the step that does the work is on
// the same footing (`work`): every agent commits on the one checkout of main, so two at once
// change each other's files and fight over the git index (P1-F2).
function landingIn(
  board: LiveBoard,
  item: ItemRecord,
): { key: string; base: string; work: boolean } | undefined {
  const position = positionOf(item.state);
  if (isClosed(position) || position.phase !== 'doing') return undefined;
  const guard = guardedBranch(board.def);
  if (!guard) return undefined;
  const lands = isLandStep(board.def, position.step);
  const works =
    !lands &&
    workedBase(board.def) !== undefined &&
    stepById(board.def, position.step)?.hand.some(({ ref }) => ref === guard.id) === true;
  if (!lands && !works) return undefined;
  const base = guard.guard.base ?? 'the base';
  const repo = guard.guard.repo === undefined ? '' : item.fields[guard.guard.repo];
  return {
    key: `${typeof repo === 'string' ? repo.toLowerCase() : ''}\0${base}`,
    base,
    work: works,
  };
}

// The base an item that came back to merge main (app/approval-wait.ts) still lands in, with the
// key of that base in its repo; undefined when its board protects no branch.
function keyOf(board: LiveBoard, item: ItemRecord): { key: string; base: string } | undefined {
  const guard = guardedBranch(board.def);
  if (!guard) return undefined;
  const repo = guard.guard.repo === undefined ? '' : item.fields[guard.guard.repo];
  const base = guard.guard.base ?? 'the base';
  return { key: `${typeof repo === 'string' ? repo.toLowerCase() : ''}\0${base}`, base };
}

// The other items an approved item shares files with that are still to land: on a land step, or
// back from one to merge main and not landed yet. They are what its approval waits for, however the
// person's order puts them: whichever lands second must merge main with the other's change in it.
export function overlapPeers(ctx: Context, item: ItemRecord): string[] {
  const board = liveBoardOf(ctx, item.collection);
  const own = board && landingIn(board, item);
  if (!own) return [];
  const scan = scanned(ctx);
  const returned = mergeReturns(ctx);
  return liveBoards(ctx).flatMap((each) =>
    selectItems(ctx.db, { collection: each.collection }).flatMap((other) => {
      if (other.id === item.id) return [];
      const key =
        landingIn(each, other)?.key ?? (returned.has(other.id) ? keyOf(each, other)?.key : '');
      return key === own.key &&
        setAsideBy(ctx, other.id) === undefined &&
        sharedFiles(scan, item, other).length > 0
        ? [other.id]
        : [];
    }),
  );
}

// An item of a board that works straight on its base that is committed there and waits for the
// person's review (or, once approved, for the push that lands it): until then its commits are on
// the base, so the next one starting would ride along in the push. It holds the base like work in
// progress does. An item that made no commit (its handoff recorded no code change) holds nothing.
function holdsBase(
  ctx: Context,
  board: LiveBoard,
  item: ItemRecord,
): { key: string; base: string } | undefined {
  const position = positionOf(item.state);
  if (isClosed(position)) return undefined;
  const guard = guardedBranch(board.def);
  if (!guard || workedBase(board.def) === undefined) return undefined;
  const branch = String(item.fields[guard.id] ?? '').trim();
  const tip = approvedTipOf(ctx, item.id, branch);
  if (tip?.unchanged) return undefined;
  // Until it is Done, in every phase: in review, being landed (with or without an agent holding
  // it), or sent back for another round after it was handed off once. A fresh item, never handed
  // off, has committed nothing yet.
  const landing = position.phase === 'doing' && isLandStep(board.def, position.step);
  const reviewed =
    position.phase !== 'doing' &&
    stepById(board.def, position.step)?.hand.some(({ ref }) => ref === guard.id) === true;
  const again = position.phase === 'doing' && tip !== undefined;
  if (!landing && !reviewed && !again) return undefined;
  const base = guard.guard.base ?? 'the base';
  const repo = guard.guard.repo === undefined ? '' : item.fields[guard.guard.repo];
  return { key: `${typeof repo === 'string' ? repo.toLowerCase() : ''}\0${base}`, base };
}

// Why an item comes first in the person's order: what they put on top, their order on the
// Matrix, else that it was approved first.
function placeText(priority: Priority | undefined, work: boolean): string {
  if (priority?.pin !== undefined) return `on top ${priority.pin}`;
  if (priority?.rank !== undefined) return `order ${priority.rank}`;
  return work ? 'asked before it' : 'approved before it';
}

// What lands before the item: `holder` lands `first` now, or `first` lands next (its `place` in
// the person's order says why). `work`: the item does its work on the base, not lands in it;
// `review`: `first` is committed on the base and waits for its review or its push (`parked`: it is set
// aside for later, so nobody reviews it, yet its commits are still there). `until`: when the
// holder's lease runs out, if it holds one now (its calls extend it).
// `overlap`: the files `first` and the item both change (app/overlap.ts), the reason to wait for
// `first` even when nothing else would hold the item back.
export type LandsFirst = {
  first: string;
  base: string;
  work?: true;
  overlap?: string[];
  // Why `first` is waited for though no agent could take it now: it waits for an answer, was left
  // for another agent, or is held up otherwise. Said with the way out.
  blocked?: string;
} & ({ holder: string; until?: string } | { place: string } | { review: true; parked?: true });

// What lands in the item's base before it, for the agent asking; undefined when the item is not on
// a land step, or its turn to land is now. `takeable` says whether the agent could take another
// item now, leaving this order aside: an item no agent can take (a question waits for the person)
// never holds up the ones after it.
export function landsFirst(
  ctx: Context,
  item: ItemRecord,
  agent: string,
  at: string,
  takeable: (board: LiveBoard, item: ItemRecord) => boolean,
): LandsFirst | undefined {
  return landsFirstFrom(ctx, item, agent, at, takeable, new Set());
}

// `asking`: the items whose wait is being worked out up the chain, so a wait that comes back to
// one of them ends there.
function landsFirstFrom(
  ctx: Context,
  item: ItemRecord,
  agent: string,
  at: string,
  takeableNow: (board: LiveBoard, item: ItemRecord) => boolean,
  asking: ReadonlySet<string>,
): LandsFirst | undefined {
  // An item that an agent could take but that waits in turn for another is no landing to wait for
  // (D-51842e): behind a chain that ends at the person's review, every item after it waited with
  // three workers free. It is waited for when the item shares files with it, or when it can land.
  const takeable = (each: LiveBoard, other: ItemRecord): boolean =>
    takeableNow(each, other) &&
    !asking.has(other.id) &&
    landsFirstFrom(ctx, other, agent, at, takeableNow, new Set([...asking, item.id])) === undefined;
  const board = liveBoardOf(ctx, item.collection);
  const own = board && landingIn(board, item);
  if (!own) return undefined;
  // The person left it for this agent: their say goes.
  if (leftFor(ctx, item.id) === agent) return undefined;
  // Its landing began with this agent, whose lease may have run out meanwhile: it goes on with it.
  if (item.lease?.holder === agent) return undefined;
  // A landing never waits for someone else's work in progress on the base (it could take hours,
  // with approved work held back); work waits for landings and for other work.
  // An item that came back to merge main after it was approved (app/approval-wait.ts) goes before
  // what overlaps it until the person has reviewed that merge and it landed: the others would land
  // past it, and it would conflict again when it came back.
  const returned = mergeReturns(ctx);
  const waiting = liveBoards(ctx).flatMap((each) =>
    selectItems(ctx.db, { collection: each.collection }).flatMap((other) => {
      if (other.id === item.id) return [];
      const there = landingIn(each, other);
      const merging = returned.has(other.id);
      if (there?.key === own.key && (own.work || !there.work))
        return [{ item: other, board: each, on: true, merging }];
      const held = there === undefined && merging ? keyOf(each, other) : undefined;
      return held?.key === own.key && !own.work
        ? [{ item: other, board: each, on: false, merging }]
        : [];
    }),
  );
  // A landing under way: another item of the base an agent holds, unless that agent's session
  // ended (a claim takes its lease over then, P3C-R3-11). A lease that ran out while its holder's
  // session runs is still its holder's: it may be at work on a long step with no otea call.
  const landing = waiting.flatMap(({ item: other, on }) => {
    if (!on) return [];
    const lease = activeLease(other.lease, at);
    const holder =
      lease && !sessionEnded(ctx.db, lease.holder, () => at)
        ? lease.holder
        : !lease && other.lease && sessionRuns(ctx.db, other.lease.holder, () => at)
          ? other.lease.holder
          : undefined;
    if (holder === undefined) return [];
    const overlap = sharedFiles(scanned(ctx), item, other);
    return [
      {
        first: other.id,
        base: own.base,
        holder,
        ...(lease ? { until: lease.expiresAt } : {}),
        ...(own.work ? { work: true as const } : {}),
        ...(overlap.length > 0 ? { overlap } : {}),
      },
    ];
  });
  if (landing[0]) return landing[0];
  // Work on the base waits until what is committed there has landed: an item in review, or
  // approved and waiting for its push, still holds it.
  // An item that is committed there itself (sent back after its handoff) is what the others wait
  // for, so it does not wait for another committed item at work (the order decides between them),
  // or each would wait for the other and nothing could move. It still waits for one in review or
  // on a land step: those commits are not its own to build on.
  const committed = own.work && holdsBase(ctx, board, item)?.key === own.key;
  if (own.work) {
    for (const each of liveBoards(ctx)) {
      for (const other of selectItems(ctx.db, { collection: each.collection })) {
        const held = other.id === item.id ? undefined : holdsBase(ctx, each, other);
        if (held?.key !== own.key) continue;
        if (committed && landingIn(each, other)?.work) continue;
        return {
          first: other.id,
          base: own.base,
          work: true,
          review: true,
          // Set aside holds nothing up except this: its commits are on the base, and the next change
          // would carry them in its push, unreviewed.
          ...(setAsideBy(ctx, other.id) === undefined ? {} : { parked: true as const }),
        };
      }
    }
  }
  const priority = priorityOf(ctx.db);
  const entered = selectStateEntries(ctx.db);
  const key = (each: ItemRecord) => [
    priority.get(each.id)?.pin ?? Number.POSITIVE_INFINITY,
    priority.get(each.id)?.rank ?? Number.POSITIVE_INFINITY,
  ];
  const since = (each: ItemRecord) => entered.get(each.id) ?? each.createdAt;
  const before = (a: ItemRecord, b: ItemRecord) => {
    const [pa = 0, ra = 0] = key(a);
    const [pb = 0, rb = 0] = key(b);
    if (pa !== pb) return pa < pb;
    if (ra !== rb) return ra < rb;
    const [sa, sb] = [since(a), since(b)];
    return sa !== sb ? sa < sb : a.createdAt < b.createdAt;
  };
  // Among the ones committed there the person's order decides; the ones not yet committed wait.
  // One that cannot be taken now holds up nothing, unless it is in flight (it waits for an answer,
  // was left for another agent) and changes files the item changes too: landing past it would put
  // the item's change on the base first, and when it came back it would conflict, another review
  // round. One set aside for later is parked, and parked holds nothing up.
  const scan = scanned(ctx);
  // One that came back to merge main goes first whatever the order, but only for the files it
  // shares with the item; and it waits for none of the others, which wait for it.
  const comesBack = returned.has(item.id);
  const ahead = waiting
    .filter(({ item: other, board: each, merging }) =>
      merging
        ? setAsideBy(ctx, other.id) === undefined && sharedFiles(scan, item, other).length > 0
        : !comesBack &&
          before(other, item) &&
          (!committed || holdsBase(ctx, each, other)?.key === own.key) &&
          (takeable(each, other) ||
            (setAsideBy(ctx, other.id) === undefined && sharedFiles(scan, item, other).length > 0)),
    )
    .map(({ item: other, board: each, merging }) => ({ other, each, merging }));
  const winner = ahead.reduce<(typeof ahead)[number] | undefined>(
    (best, now) =>
      best === undefined ||
      (now.merging !== best.merging ? now.merging : before(now.other, best.other))
        ? now
        : best,
    undefined,
  );
  if (!winner) return undefined;
  const { other: first, each, merging } = winner;
  const overlap = sharedFiles(scan, item, first);
  const blocked = takeable(each, first) ? undefined : heldUpText(ctx, each, first, item.id);
  return {
    first: first.id,
    base: own.base,
    place: merging ? 'its merge comes first' : placeText(priority.get(first.id), own.work),
    ...(own.work ? { work: true as const } : {}),
    ...(overlap.length > 0 ? { overlap } : {}),
    ...(blocked ? { blocked } : {}),
  };
}

// What keeps an item no agent can take from landing, and the way out for `waiting`, the item
// behind it. A parked item never gets here (set aside holds nothing up).
function heldUpText(ctx: Context, board: LiveBoard, item: ItemRecord, waiting: string): string {
  const matrix = `move ${waiting} above ${item.id} on the Matrix`;
  if (mergeReturns(ctx).has(item.id))
    return `${item.id} came back to merge main and waits for the review of that merge before it lands: review it, or send it back to let ${waiting} go on`;
  if (itemOnBoard(ctx, item, board.def).asking)
    return `${item.id} waits for your answer to its question: answer it, ${matrix}, or have its agent set it aside`;
  const left = leftFor(ctx, item.id);
  if (left !== undefined)
    return `${item.id} was left for ${left}: ${matrix}, or have ${left} set it aside`;
  return `${item.id} is held up: ${matrix}, or have its agent set it aside`;
}

// Why the item waits for that one besides its place: they change the same files, and it may be
// stuck, with the way out.
const bothText = (first: LandsFirst) => {
  if (!first.overlap) return '';
  const both = `both change ${filesText(first.overlap)}`;
  return first.blocked ? `${both}; ${first.blocked}` : both;
};

// The item's place in the person's order, and the files it shares with the one before it.
const placed = (first: LandsFirst) => {
  const place = 'place' in first ? first.place : '';
  const both = bothText(first);
  return both ? `${place}; ${both}` : place;
};

// The holder's lease, so the agent knows until when the base is taken at the latest: its calls
// extend it, and the item moving on frees the base sooner (P1-S4).
const leaseUntil = (first: LandsFirst) =>
  'until' in first && first.until ? ` (its lease runs until ${timeText(first.until)})` : '';

// Why a claim of the item is refused while another lands first, in one line. It names the item that
// holds the base, and says what the agent can take meanwhile: anything that is not on that base.
export function landsFirstText(id: string, first: LandsFirst): string {
  const { base } = first;
  if (first.work) {
    const meanwhile = `Items that do not work on ${base} can be taken now: otea next.`;
    if ('review' in first && first.parked) {
      return `${id} not claimed: ${first.first} is set aside for later, but its change is committed on ${base} and was not reviewed or pushed, and ${id} waits for it: this board works straight on ${base}, so one change at a time, or the next one's commits would ride along in that push. Setting it aside does not free ${id}: it goes on once ${first.first} is taken up again and lands, or the person drops it. ${meanwhile}`;
    }
    if ('review' in first) {
      return `${id} not claimed: ${first.first} is committed on ${base} and waits for its review and its push, and ${id} waits for it: this board works straight on ${base}, so one change at a time until it has landed, or the next one's commits would ride along in that push. ${meanwhile}`;
    }
    const ahead =
      'holder' in first
        ? `${first.holder} works on ${base} with ${first.first} now${leaseUntil(first)}, and ${id} waits for it`
        : `${first.first} goes first on ${base} (${first.place}), then ${id}`;
    return `${id} not claimed: ${ahead}: this board works straight on ${base}, so one agent at a time, in the person's order, or two would change the same files. ${meanwhile}`;
  }
  const both = bothText(first);
  const ahead =
    'holder' in first
      ? `${first.holder} lands ${first.first} in ${base} now${leaseUntil(first)}; ${id} lands after it${both ? ` (${both})` : ''}`
      : `${first.first} lands in ${base} first (${placed(first)}), then ${id}`;
  return `${id} not claimed: ${ahead}: one agent lands at a time on ${base}, in the person's order, so no landing conflicts with another under way. Items that do not land in ${base} can be taken now: otea next.`;
}

// What next says, with nothing to offer, of the items that wait for their turn to land.
export function landsFirstLine(id: string, first: LandsFirst): string {
  const { base } = first;
  if (first.work) {
    const waits =
      'review' in first
        ? first.parked
          ? `${first.first} is set aside, but its change is committed there and was not reviewed or pushed`
          : `${first.first} is committed there and waits for its review and its push`
        : 'holder' in first
          ? `${first.holder} works on ${first.first} there now`
          : `${first.first} goes first there (${first.place})`;
    return `${id} waits to work on ${base}: ${waits}; one agent at a time works straight on ${base}, in the person's order.`;
  }
  const both = bothText(first);
  const ahead =
    'holder' in first
      ? `${first.holder} lands ${first.first} there now${both ? ` (${both})` : ''}`
      : `${first.first} lands there first (${placed(first)})`;
  return `${id} waits to land in ${base}: ${ahead}; one agent lands at a time on ${base}, in the person's order.`;
}
