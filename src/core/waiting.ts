// What waits for the person, defined once. The server (`otea pending`, the projects overview, the
// notifier) and every screen (the rail, the tab bar, the title, Te toca, the desktop tray) read these
// two rules and no others, so a number on one surface can never differ from the same number on
// another (docs/internal/shown-facts.md).

import type { PendingEntry } from './pending.ts';

type LeaseFacts = { holder: string; expiresAt: string };

// How long the name of who an item waits on may be (the person's own words, on one line).
export const WAITING_ON_WHO_MAX = 80;

// What an item says about itself that the rules need, as /api/items serves it.
export type WaitFacts = {
  turn: 'human' | 'agent' | 'none';
  lease?: LeaseFacts | null | undefined;
  // A lease that ran out with nobody releasing it; `connected`: its holder is still there (or
  // another agent waits to take the item). `gone`: it did not run out, its holder's session ended, so
  // nobody is on the item: `expiresAt` is when the holder was last there (src/app/items.ts).
  expiredLease?:
    | (LeaseFacts & { connected?: true | boolean | undefined; gone?: true | boolean | undefined })
    | null
    | undefined;
  // The person marked it as waiting on someone else (D-2e8543): it is not theirs to act on until
  // they clear it or it moves.
  waitingOn?: WaitingOnFacts | null | undefined;
};

// Who an item waits on and since when. `checking`: it is Otea itself, checking a merge of main into
// work the person approved (src/app/merge-carry.ts): an item in review that is no wait of the
// person's until Otea has its verdict, and every surface says so in one voice, never as something the
// person marked. It is the one place the rule lives: `waitsForPerson` leaves it out like any other
// item that waits on someone else.
export type WaitingOnFacts = { who: string; at: string; checking?: true | undefined };

export const OTEA_CHECKING = 'Otea';

export const isChecking = (item: { waitingOn?: WaitingOnFacts | null | undefined }): boolean =>
  item.waitingOn?.checking === true;

// An agent's lease ran out with nobody releasing it and nobody took the item again, or the session
// of the agent that holds it ended: the work is stuck, from the moment nobody is on it (D-448242),
// not after the lease runs out. A lapsed lease of an agent that is still connected is no stuck
// item: it went back to the queue (field study 5, V2), and neither is one another agent waits for.
export function isStuck<T extends WaitFacts>(
  item: T,
  now: number,
): item is T & { expiredLease: NonNullable<T['expiredLease']> } {
  if (item.turn !== 'agent' || !item.expiredLease || item.expiredLease.connected) return false;
  return !(item.lease && Date.parse(item.lease.expiresAt) > now);
}

// An item is the person's to act on: it is on their turn and they did not mark it as waiting on
// someone else, or it is stuck.
export function waitsForPerson(item: WaitFacts, now: number): boolean {
  return (item.turn === 'human' && !item.waitingOn) || isStuck(item, now);
}

// A decision is one thing the person must decide, and it counts once (D-615c59, D-1a5bdc):
// - A card of the assistant that acts on an item that waits for the person (to send it back, to drop
//   it: `message.action`) IS that item's decision, the same thing offered a second way. It counts
//   once, with the item, and its row shows the card (`coversItem`).
// - A question about the item that asks something else (a choice with options about security, a
//   date) is a decision of its own: it counts beside the item and its row names the item.
// - What is no item (a note's question, a report, a board nobody works) counts beside the items on
//   the person's turn.
// `waiting`: the refs of the items that wait for the person.
export function coversItem(
  entry: Pick<PendingEntry, 'kind' | 'about' | 'card'>,
  waiting: ReadonlySet<string>,
): boolean {
  return (
    entry.kind === 'assistant' &&
    entry.card !== undefined &&
    entry.about !== undefined &&
    waiting.has(entry.about)
  );
}

// The entries that are no item and not an item's own card: what the person counts beside their
// items (Te toca's number, the rail, the tab's title).
export function countedOff<T extends Pick<PendingEntry, 'kind' | 'about' | 'card'>>(
  off: readonly T[],
  waiting: ReadonlySet<string>,
): T[] {
  return off.filter((entry) => !coversItem(entry, waiting));
}
