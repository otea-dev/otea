// What waits for the person, defined once. The server (`otea pending`, the projects overview, the
// notifier) and every screen (the rail, the tab bar, the title, Te toca, the desktop tray) read these
// two rules and no others, so a number on one surface can never differ from the same number on
// another (docs/internal/shown-facts.md).

type LeaseFacts = { holder: string; expiresAt: string };

// How long the name of who an item waits on may be (the person's own words, on one line).
export const WAITING_ON_WHO_MAX = 80;

// What an item says about itself that the rules need, as /api/items serves it.
export type WaitFacts = {
  turn: 'human' | 'agent' | 'none';
  lease?: LeaseFacts | null | undefined;
  // A lease that ran out with nobody releasing it; `connected`: its holder is still there.
  expiredLease?: (LeaseFacts & { connected?: true | boolean | undefined }) | null | undefined;
  // The person marked it as waiting on someone else (D-2e8543): it is not theirs to act on until
  // they clear it or it moves.
  waitingOn?: { who: string; at: string } | null | undefined;
};

// An agent's lease ran out with nobody releasing it and nobody took the item again: the work is
// stuck. A lapsed lease of an agent that is still connected is no stuck item: it went back to the
// queue (field study 5, V2).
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

// Every decision the person must make counts, each once: a review and a question of the assistant's
// about that review are two decisions (D-615c59, which reversed the earlier rule that counted them
// as one). So there is no «covered» entry: the entries that are no item (a note's question, the
// assistant's, a report, a board nobody works) all count beside the items on the person's turn.
