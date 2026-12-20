import { isClosed, positionOf, waysOf } from '../../../src/core/board/engine.ts';
import type { BoardDefinition } from '../../../src/core/board/model.ts';
import { legacyAsks } from '../../../src/core/board/questions.ts';
import { isStuck, landingWaitsForPerson, waitsForPerson } from '../../../src/core/waiting.ts';
import { activeLease } from '../active-lease.ts';
import type { FeedEvent } from '../activity.ts';
import { onPublishedBoard } from '../board-studio/home/boards-store.ts';
import type { Agent } from '../presence.ts';
import type { Item, TypeView } from '../types.ts';

// The sections of Te toca (SPEC §6.7). Otea has no "question" or "own step" in its data, so they are
// read from what it does have: the handoff's words, who created the item, where its type starts.
export type TocaSection =
  | 'atasco'
  | 'preguntas'
  | 'revisiones'
  | 'propios'
  | 'otros'
  | 'encamino'
  | 'apartados'
  | 'cerrados';

// `otros`: what you marked as waiting on someone else, and `apartados`: what an agent set aside for
// later, with nobody. Neither is yours nor with an agent, so neither counts in Te toca's number; each
// shows only while it has a row.
export const TOCA_SECTIONS: readonly TocaSection[] = [
  'atasco',
  'preguntas',
  'revisiones',
  'propios',
  'otros',
  'encamino',
  'apartados',
  'cerrados',
];

export const OPTIONAL_SECTIONS: readonly TocaSection[] = ['otros', 'apartados'];

export type TocaContext = {
  now: number;
  feed: readonly FeedEvent[];
  types: (item: Item) => TypeView | undefined;
  // Whether the item is on a published board: there a step on your turn that is being done (not
  // reviewed) is your own step, whoever handed it to you.
  onBoard?: (item: Item) => boolean;
  // Another listed item by id: what blocks a row on the way, to say it waits for it while open.
  find?: (id: string) => Item | undefined;
  // On a board, the state its step leads the item to by default (boardThen), when known.
  leadsTo?: (item: Item) => string | undefined;
  // The agents the server has seen, to tell a holder that went quiet on an answer (P6-R3-4).
  agents?: readonly Agent[] | null;
};

// Where a board item's step leads it by default, as the engine reads the item: the lead that
// holds for it first (Pendientes' own to-dos lead to Hecho, P4-R3-6), else the next step. A state
// name (done for Hecho); undefined off a step being done.
export function boardThen(
  def: BoardDefinition,
  item: Pick<Item, 'state' | 'fields'>,
): string | undefined {
  const at = positionOf(item.state);
  if (isClosed(at) || at.phase !== 'doing') return undefined;
  return waysOf(def, at.step, { fields: item.fields })[0];
}

// Closed work stays in Cerrados for a week.
export const CLOSED_FOR = 7 * 24 * 60 * 60_000;

// An agent's lease ran out with nobody releasing it, and nobody took the item again: the one rule of
// the server and every screen (src/core/waiting.ts).
export { isStuck };

export type HandedNote = { agent: string; reason: string; at: string };

// The agent asking you something: the one whose question waits for your answer (otea ask), or, for
// a handoff written before there was one, the agent whose handoff ended in a question mark.
export function askingAgent(item: Item, feed: readonly FeedEvent[]): string | null {
  if (item.asks) return item.asks.by;
  if (item.turn !== 'human') return null;
  const note = handedNote(item, feed);
  return note && legacyAsks(note.reason) ? note.agent : null;
}

export function asksYou(item: Item, feed: readonly FeedEvent[]): boolean {
  return askingAgent(item, feed) !== null;
}

// The agent move that brought the item into its current state, and what it said (the feed is in
// id order, oldest first).
export function handedNote(item: Item, feed: readonly FeedEvent[]): HandedNote | null {
  const last = feed.findLast(
    (event) =>
      event.itemId === item.id && event.type === 'transitioned' && event.data.to === item.state,
  );
  if (last?.actor.kind !== 'agent' || typeof last.data.via === 'string') return null;
  const reason = typeof last.data.reason === 'string' ? last.data.reason : '';
  return { agent: last.actor.name, reason, at: last.at };
}

type LeaseEvent = Pick<FeedEvent, 'type' | 'actor' | 'data'>;

// After you took a stuck item in hand, of its events: the agent you left it for (Reasignar), or
// null when you put it back in the queue of its step (Retomar: any agent may take it). Undefined
// when you did neither, or an agent has claimed it or moved it since.
export function leftFor(events: readonly LeaseEvent[]): string | null | undefined {
  const last = events.findLast(
    (e) => e.type === 'claimed' || e.type === 'released' || e.type === 'transitioned',
  );
  if (last?.type !== 'released' || last.actor.kind !== 'human') return undefined;
  if (last.data.cause === 'reassign' && typeof last.data.next === 'string') return last.data.next;
  return last.data.cause === 'restart' ? null : undefined;
}

// Who has the item: the lease holder, else the one whose lease ran out, else the agent you left it
// for (Reasignar) or none (Retomar: any agent may take it) until an agent takes it or it moves,
// else the last agent that acted on it.
// On a published board, an agent's step nobody holds waits for whichever agent takes it, as the
// item page says: the last agent that acted on it is not its doer.
export function agentOf(
  item: Item,
  feed: readonly FeedEvent[],
  onBoard: (collection: string) => boolean = onPublishedBoard,
): string | null {
  if (item.lease) return item.lease.holder;
  if (item.expiredLease) return item.expiredLease.holder;
  const left = leftFor(feed.filter((e) => e.itemId === item.id));
  if (left !== undefined) return left;
  if (item.turn === 'agent' && onBoard(item.collection)) return null;
  // A closed board item names the agent that did it, not the last one that touched it (a lander).
  if (item.doer) return item.doer;
  const last = feed.findLast((event) => event.itemId === item.id && event.actor.kind === 'agent');
  return last ? last.actor.name : null;
}

export function tocaSection(item: Item, ctx: TocaContext): TocaSection | null {
  if (item.turn === 'none') {
    return ctx.now - Date.parse(item.updatedAt) <= CLOSED_FOR ? 'cerrados' : null;
  }
  if (item.turn === 'agent') {
    // Approved, and Otea could not land it for a reason only the person can settle: their own step,
    // counted in their number (core/waiting.ts).
    if (landingWaitsForPerson(item)) return 'propios';
    if (isStuck(item, ctx.now)) return 'atasco';
    // Set aside for later: with no agent, and no review promised (D-7e9322).
    return item.setAside ? 'apartados' : 'encamino';
  }
  // The person asked someone else: not theirs to act on until they take it back (D-2e8543).
  if (item.waitingOn) return 'otros';
  if (asksYou(item, ctx.feed)) return 'preguntas';
  if (ctx.onBoard?.(item)) {
    const at = positionOf(item.state);
    return 'phase' in at && at.phase === 'doing' ? 'propios' : 'revisiones';
  }
  const type = ctx.types(item);
  if (item.createdBy.kind === 'human' && type && item.state === type.initial) return 'propios';
  return 'revisiones';
}

export function stuckCount(items: readonly Item[], ctx: Pick<TocaContext, 'now'>): number {
  return items.filter((item) => isStuck(item, ctx.now)).length;
}

// A board's pair in the rail: what waits for you on it (your turn, or stuck: the same rule as the
// number of Te toca) / open.
export function boardCounts(
  items: readonly Item[],
  board: string,
  now: number,
): { yours: number; open: number } {
  let yours = 0;
  let open = 0;
  for (const item of items) {
    if (item.collection !== board) continue;
    if (waitsForPerson(item, now)) yours++;
    if (item.turn !== 'none') open++;
  }
  return { yours, open };
}
