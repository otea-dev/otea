import { isLandStep, positionOf } from '../core/board/engine.ts';
import type { UnreadHow } from '../core/board/questions.ts';
import { activeLease } from '../core/lease.ts';
import type { Pickup, WakeHold } from '../store/assistant.ts';
import { selectEvents, selectRecentAgentWork } from '../store/queries.ts';
import { freedUnread } from './answer-unread.ts';
import { wakesWhileAsking } from './asking-wakes.ts';
import { assistantAgentsMax } from './assistant-agents.ts';
import { atMaximum, BETWEEN_ITEMS_MS, workersAtWork, workersByBoard } from './board-workers.ts';
import type { Context } from './context.ts';
import { type Clock, type Item, listItems, requireItem } from './items.ts';
import { landWaitOf, liveBoardOf, offerableTo } from './next.ts';
import { scanned } from './overlap.ts';
import { type AgentPresence, listAgents } from './presence.ts';
import { setAsideOf } from './set-aside.ts';
import { openBlockersOf, waitsForWorker } from './worker-queue.ts';

// Which items wait for a worker nobody brings, for the assistant's wake «launch a worker». It uses
// the queue's own judgement (worker-queue.ts waitsForWorker: not blocked, not held, not set aside;
// and not waiting its turn to land behind another item), and counts as hearing an item only a waiter
// the item would really wake: the wait's own filter (offerableTo, and while it asks, wakesWhileAsking),
// on the board it waits for, compared as the boards are named, never as typed.

// How long a worker that was waiting when the person approved or sent back an item has to claim it
// before the assistant is told: it is woken by the move, and takes a moment to read and claim.
export const CLAIM_GRACE_MS = 75_000;

// An item that waits for an agent nobody brings: its board (the name a worker is launched under),
// whether the person put it in the agents' hands themselves, and the waiter that did not claim it.
export type UnheardItem = {
  id: string;
  board: string;
  byPerson: boolean;
  unclaimedBy?: string;
  // The agent whose question the person answered and that never read the answer (answer-unread.ts):
  // the item waits for a worker because of it, and the assistant is told so in those words.
  unreadBy?: string;
  // What was known when Otea gave the item back (answer-unread.ts), for what the assistant is told.
  unreadHow?: UnreadHow;
};

export type Hearer = {
  name: string;
  waitsOn: string | null;
  // The one item its wait is for (otea wait <id>): it hears that item and no other.
  waitsItem: string | null;
  wakes: (item: { id: string; collection: string; createdAt: string }) => boolean;
};

// The names of a board a wait for it may be typed with: the collection, case ignored.
const sameBoard = (waitsOn: string | null, collection: string): boolean =>
  waitsOn === null || waitsOn.trim().toLowerCase() === collection.toLowerCase();

// The agents waiting for the boards' work whose wait the item below would wake.
function hearersOf(ctx: Context, agents: readonly AgentPresence[], now: Clock): Hearer[] {
  return agents
    .filter(
      ({ status, role, waitsForPerson }) =>
        status === 'listening' && role !== 'assistant' && role !== 'refiner' && !waitsForPerson,
    )
    .map(({ name, waitsOn, waitsItem }) => {
      const offerable = offerableTo(ctx, name, now);
      const asking = wakesWhileAsking(ctx, name);
      return {
        name,
        waitsOn,
        waitsItem,
        wakes: (item) => offerable(item) && (asking?.(item) ?? true),
      };
    });
}

// An item on a board waits for a worker by the queue's judgement. One off the boards (a plain
// collection) has no step to judge: it waits when an agent's turn is on it, nothing holds it, it is
// not set aside and nothing open blocks it.
function waitsForWake(ctx: Context, item: Item, at: string): boolean {
  if (liveBoardOf(ctx, item.collection) !== undefined) return waitsForWorker(ctx, item, at);
  return (
    item.turn === 'agent' &&
    activeLease(item.lease, at) === null &&
    setAsideOf(selectEvents(ctx.db, item.id)) === undefined &&
    openBlockersOf(ctx, item).length === 0
  );
}

export type WakeScan = {
  unheard: Map<string, UnheardItem>;
  // Why a worker's wait did not leave the item for the assistant: who waits for it (the record that
  // explains a wake that did not come). Nothing for what a worker works or tends.
  held: Map<string, string>;
  // Every item that waits for a worker (heard or not): what a pickup record is kept for.
  waiting: Set<string>;
  // Why an item that waits for a worker is left out of `unheard`: what a start asked for it is told.
  notHeard: Map<string, NotHeard>;
};

export type NotHeard =
  // It waits its turn to land behind another item.
  | { why: 'landing'; first: string }
  // Workers count on its board, each for what is known of it: an item it holds there, or the last it
  // did there a moment ago.
  | { why: 'tended'; there: Tending[] }
  // The person's maximum of agents is at work.
  | { why: 'full' }
  // A worker was woken for it, or one waits for it; neither has claimed it.
  | { why: 'woken' | 'listening'; who: string };

export type Tending = { who: string; id: string; did: 'holds' | 'released' | 'moved' | 'claimed' };

const DID = { released: 'released', transitioned: 'moved', claimed: 'claimed' } as const;

// What makes each of the workers count on the item's board (workersByBoard).
function tending(
  ctx: Context,
  items: readonly Item[],
  item: Item,
  there: readonly { name: string }[],
  at: string,
): Tending[] {
  const since = new Date(Date.parse(at) - BETWEEN_ITEMS_MS).toISOString();
  const recent = selectRecentAgentWork(ctx.db, since).filter(
    ({ collection }) => collection === item.collection,
  );
  return there.flatMap(({ name }): Tending[] => {
    const held = items.find(
      (each) => each.collection === item.collection && activeLease(each.lease, at)?.holder === name,
    );
    if (held) return [{ who: name, id: held.id, did: 'holds' }];
    const last = recent.findLast(({ agent }) => agent === name);
    return last ? [{ who: name, id: last.item, did: DID[last.type] }] : [];
  });
}

// The judgement above, for whoever says it: whether another worker could be launched now.
export function agentsFull(
  ctx: Context,
  now: Clock,
  agents: readonly AgentPresence[] = listAgents(ctx.db, now),
): boolean {
  const most = assistantAgentsMax(ctx);
  if (most === undefined) return false;
  const at = now();
  return atMaximum(most, workersAtWork(ctx.db, listItems(ctx, {}, now), agents, at));
}

export function wakeScan(
  ctx: Context,
  agents: readonly AgentPresence[],
  now: Clock,
  keyOf: (item: Item) => string,
  holds: ReadonlyMap<string, WakeHold>,
  pickups: ReadonlyMap<string, Pickup> = new Map(),
): WakeScan {
  const at = now();
  const items = listItems(ctx, {}, now);
  const workers = workersByBoard(ctx.db, items, agents, at);
  const hearers = hearersOf(ctx, agents, now);
  const scan = scanned(ctx);
  const most = assistantAgentsMax(ctx);
  const counted = workersAtWork(ctx.db, items, agents, at);
  const unheard = new Map<string, UnheardItem>();
  const held = new Map<string, string>();
  const waiting = new Set<string>();
  const notHeard = new Map<string, NotHeard>();
  for (const item of items) {
    if (!waitsForWake(ctx, item, at)) continue;
    waiting.add(item.id);
    // Waiting its turn to land behind another item: no worker could take it yet.
    const board = liveBoardOf(ctx, item.collection);
    const position = positionOf(item.state);
    if (board && 'step' in position && isLandStep(board.def, position.step)) {
      const behind = landWaitOf(scan, requireItem(ctx.db, item.id), at);
      if (behind !== undefined) {
        notHeard.set(item.id, { why: 'landing', first: behind.first });
        continue;
      }
    }
    // The asker whose answer nobody read is no worker coming to this item: it ended its turn, or its
    // wait ran out, with the answer unread. What it did elsewhere on the board (it took another item)
    // does not make it one for this: read from the record Otea left when it freed the item, so
    // nothing it does after (a `show` is no claim) changes what the assistant is told.
    const unread = freedUnread(ctx, item.id);
    // A worker at work on the board, or between two items of it: it comes to this one.
    const there = (workers.get(item.collection) ?? []).filter(({ name }) => name !== unread?.asker);
    if (there.length > 0) {
      notHeard.set(item.id, { why: 'tended', there: tending(ctx, items, item, there, at) });
      continue;
    }
    // At the person's maximum there is no worker to launch.
    if (atMaximum(most, counted, unread?.asker)) {
      notHeard.set(item.id, { why: 'full' });
      continue;
    }
    // A worker its wait woke for this item is on its way to claim it: it counts as coming for the
    // claim grace from then, until it claims it (the item is then held), claims something else, or
    // its session ends. Its wait returned, so it no longer waits: this is what keeps the assistant
    // from launching a second worker.
    const woken = pickups.get(item.id);
    const comer = woken && agents.find(({ name }) => name === woken.agent);
    if (
      woken &&
      comer &&
      !comer.ended &&
      comer.holding.length === 0 &&
      Date.parse(at) - Date.parse(woken.at) < CLAIM_GRACE_MS
    ) {
      held.set(item.id, `${woken.agent} was woken for it`);
      notHeard.set(item.id, { why: 'woken', who: woken.agent });
      continue;
    }
    const events = selectEvents(ctx.db, item.id);
    const moved = events.findLast(({ type }) => type === 'transitioned');
    // The person's answer is work they put in the agents' hands as much as an approval is.
    const byPerson = moved?.actor.kind === 'human' || unread !== undefined;
    // A wait for one item (otea wait <id>) hears that item, whatever its board; any other wait, the
    // boards it waits for.
    const hearing = hearers.filter(
      (hearer) =>
        (hearer.waitsItem === null
          ? sameBoard(hearer.waitsOn, item.collection)
          : hearer.waitsItem === item.id) && hearer.wakes(item),
    );
    const first = hearing[0];
    if (first !== undefined) {
      const scope =
        first.waitsItem !== null
          ? `${item.id}`
          : first.waitsOn === null
            ? 'any board'
            : `board ${first.waitsOn}`;
      const why = `${first.name} waits for ${scope}${hearing.length > 1 ? ` (and ${hearing.length - 1} more)` : ''}`;
      held.set(item.id, why);
      // What the person put in their hands is claimed in a moment by a worker that waits for it;
      // one that did not claim it in time leaves it to the assistant. Counted from when the hold
      // was first noted (recorded), never from a wait that began long after.
      const since = holds.get(item.id);
      const noted = since?.why === why ? Date.parse(since.at) : Date.parse(at);
      if (!byPerson || Date.parse(at) - noted < CLAIM_GRACE_MS) {
        notHeard.set(item.id, { why: 'listening', who: first.name });
        continue;
      }
    }
    // An item no worker of the board comes to: the stretch is counted under its state and round.
    unheard.set(keyOf(item), {
      id: item.id,
      board: item.collection,
      byPerson,
      ...(first === undefined ? {} : { unclaimedBy: first.name }),
      ...(unread === undefined ? {} : { unreadBy: unread.asker, unreadHow: unread.how }),
    });
  }
  return { unheard, held, waiting, notHeard };
}
