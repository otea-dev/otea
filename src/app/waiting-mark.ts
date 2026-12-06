import type { DatabaseSync } from 'node:sqlite';
import { type EventRecord, selectEventsOfTypes } from '../store/queries.ts';

// An item that waits for the person on their turn can be marked as waiting on someone else (D-2e8543:
// a teammate, free text): the person asked Mara, and until she answers it is no longer theirs to
// act on. It leaves what waits for them (core/waiting.ts: the one rule) and shows under «Waiting on
// others» with who and since when. It ends when the person clears it («back to me») or the item
// moves; agents read it in `otea show` and `otea pending`, so the assistant does not nag.
//
// Two events of the item's own history say it, so nothing is stored twice: the mark, and the
// clearing. The last of them, a move included, is the state. (The acts are in waiting-on.ts; this
// leaf is what items.ts reads.)
export const WAITING_ON = 'waiting_on';
export const WAITING_ON_CLEARED = 'waiting_on_cleared';

// `checking`: not the person's mark but Otea checking a merge (core/waiting.ts), read in items.ts.
export type WaitingOn = { who: string; at: string; checking?: true };

const STATE_EVENTS: readonly string[] = [WAITING_ON, WAITING_ON_CLEARED, 'transitioned'];

// Who the item waits on and since when, while nothing cleared it or moved the item since.
export function waitingOnOf(events: readonly EventRecord[]): WaitingOn | undefined {
  const last = events.findLast(({ type }) => STATE_EVENTS.includes(type));
  if (last?.type !== WAITING_ON || typeof last.data.who !== 'string') return undefined;
  return { who: last.data.who, at: last.at };
}

// The mark of every item that has one, by item id, read in one query.
export function waitingOnItems(db: DatabaseSync): Map<string, WaitingOn> {
  const byItem = new Map<string, EventRecord[]>();
  for (const event of selectEventsOfTypes(db, STATE_EVENTS)) {
    byItem.set(event.itemId, [...(byItem.get(event.itemId) ?? []), event]);
  }
  const out = new Map<string, WaitingOn>();
  for (const [id, events] of byItem) {
    const mark = waitingOnOf(events);
    if (mark) out.set(id, mark);
  }
  return out;
}

// An item as readers see it while it waits on someone else: only an item on the person's turn can.
export function withWaitingOn<T extends { turn: string }>(
  item: T,
  mark: WaitingOn | undefined,
): T & { waitingOn?: WaitingOn } {
  return mark && item.turn === 'human' ? { ...item, waitingOn: mark } : item;
}
