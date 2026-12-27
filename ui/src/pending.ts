import {
  counted,
  OFF_ITEM,
  type Pending,
  type PendingAssistant,
  type PendingEntry,
  type PendingKind,
  type PendingUnverified,
  type QueueBlock,
  type QueueLine,
  queueLines,
} from '../../src/core/pending.ts';
import { countedOff, coversItem, waitsForPerson } from '../../src/core/waiting.ts';
import type { AssistantView } from './conversation.ts';
import { hablarHash, hashOf, type ViewRoute } from './selection.ts';
import type { Item } from './types.ts';

// What waits for the person, as Otea counts it (src/app/pending.ts, GET /api/pending): Te toca adds
// what is no item to its lists (a question on a Bandeja note, a question of the assistant), Hablar
// pins the whole of it, and the board says what holds its queue.

export type {
  Pending,
  PendingAssistant,
  PendingEntry,
  PendingKind,
  PendingUnverified,
  QueueBlock,
  QueueLine,
};
export { counted, queueLines };

// What the screens read to count: the items as the desk holds them live, the time, and what Otea
// counted of what is no item (GET /api/pending).
export type WaitItem = Pick<Item, 'id' | 'turn' | 'lease'> & Partial<Pick<Item, 'expiredLease'>>;

export type Waiting = {
  all: readonly WaitItem[];
  now: number;
  pending?: Pending | null | undefined;
};

// What waits for the person that no list of items holds: the Bandeja's and the assistant's
// questions, what agents escalated, a board nobody works. Te toca shows each under its own heading
// and counts them with the rest. A card of the assistant's that acts on an item that waits for them
// (send it back, drop it) is that item's decision, not another: it is left out here and shown on the
// item's row (core/waiting.ts coversItem, `cardsOn`). Any other question of its about the item is a
// decision of its own beside it (D-615c59, D-1a5bdc): it counts, and its row names the item.
export function offItemEntries({ pending, all, now }: Waiting): PendingEntry[] {
  const off = (pending?.entries ?? []).filter(({ kind }) => OFF_ITEM.includes(kind));
  const theirs = all.filter((item) => waitsForPerson(item, now)).map(({ id }) => id);
  return countedOff(off, new Set(theirs));
}

// The cards of the assistant that act on an item that waits for the person, by the item: each is
// shown on that item's row, where it is the item's own decision.
export function cardsOn({ pending, all, now }: Waiting): Map<string, PendingEntry> {
  const theirs = new Set(all.filter((item) => waitsForPerson(item, now)).map(({ id }) => id));
  const cards = (pending?.entries ?? []).filter((entry) => coversItem(entry, theirs));
  return new Map(
    cards.flatMap((entry) => (entry.about === undefined ? [] : [[entry.about, entry]])),
  );
}

// The same, from the pending list alone (Hablar's «Te espera» holds no items): the cards of the
// assistant whose item is one of the entries that wait, by that item. The entry that is the item
// carries the card's mark and points at it, so a decision pinned over the conversation is never
// left out of the list that says what waits (D-5727d7).
export function cardsIn(entries: readonly PendingEntry[]): Map<string, PendingEntry> {
  const items = new Set(
    entries.filter(({ kind }) => !OFF_ITEM.includes(kind)).map(({ ref }) => ref),
  );
  return new Map(
    entries.flatMap((entry) =>
      coversItem(entry, items) && entry.about !== undefined ? [[entry.about, entry] as const] : [],
    ),
  );
}

// How many notes of the Bandeja wait for the person's answer: the number on «Lo que salió». It is
// read from the same pending the rest of the desk counts with, never from the Bandeja's own list,
// which is another read and may be a tick behind or ahead (docs/internal/shown-facts.md, fact 21).
export function bandejaAsking(pending: Pending | null | undefined): number {
  return (pending?.entries ?? []).filter(({ kind }) => kind === 'note').length;
}

// How many requests for permission wait: while one does, the header and the mark say so.
export function permitsAsked(pending: Pending | null | undefined): number {
  return (pending?.entries ?? []).filter(({ kind }) => kind === 'permission').length;
}

// How many of them, for the number of Your turn.
export const offItemCount = (waiting: Waiting): number => offItemEntries(waiting).length;

// The number of Te toca, the one number every surface shows for what waits for the person: the
// items on their turn, what got stuck, and what is no item (the rail, the tab bar, the tab's title,
// the project menu, the dek, the tray).
export function waitingCount(waiting: Waiting): number {
  return waitingTotal(waiting.all, waiting.now, offItemCount(waiting));
}

// Whether what the number is made of was read: before, a count is of nothing or of a part (it read 0,
// then 17, then 20 as a page opened), so no surface says one.
export const waitingRead = (app: {
  items: { status: string };
  pendingLoading?: boolean | undefined;
}): boolean => app.items.status !== 'loading' && !app.pendingLoading;

// The formula, once: the items on their turn or stuck, and what is no item.
export function waitingTotal(items: readonly WaitItem[], now: number, off: number): number {
  return items.filter((item) => waitsForPerson(item, now)).length + off;
}

// The oldest of the entries that are no item, for «waiting since».
export function oldestOffItem(waiting: Waiting): string | null {
  const times = offItemEntries(waiting).flatMap(({ since }) => (since === null ? [] : [since]));
  return times.sort()[0] ?? null;
}

// Where an entry that is no item is answered: the Bandeja note, or the turn of the assistant's
// question, in Hablar.
export function entryRoute(entry: PendingEntry): ViewRoute {
  if (entry.kind === 'note') return { view: 'hablar', bandeja: entry.ref };
  if (entry.kind === 'assistant' && entry.turn !== undefined) {
    return { view: 'hablar', turn: entry.turn };
  }
  // Otea's offer to do the paperwork is answered where the project is set up (and on Te toca's row).
  if (entry.kind === 'proposal') return { view: 'settings' };
  // A board nobody works is that board, never the conversation, which holds no text to copy. Several
  // are Your turn, where each is named with its way in.
  if (entry.kind === 'worker')
    return entry.boards ? { view: 'toca' } : { view: 'board', board: entry.ref };
  return { view: 'hablar' };
}

export function entryHash(entry: PendingEntry): string {
  const route = entryRoute(entry);
  return route.view === 'hablar' ? hablarHash(route) : hashOf(route);
}

// The key of the row of Te toca that stands for an entry that is no item (a note, a message, a
// report). A report names the item it is about, which may be a row of its own: its key never is the
// item's.
export const rowKeyOf = (entry: PendingEntry): string =>
  entry.kind === 'assistant'
    ? `msg:${entry.ref}`
    : entry.kind === 'permission'
      ? `perm:${entry.ref}`
      : entry.kind === 'escalation'
        ? `esc:${entry.ref}:${entry.signal ?? ''}`
        : entry.kind === 'worker'
          ? // The one row of several boards stays the same row as they come and go.
            `worker:${entry.boards ? 'boards' : entry.ref}`
          : entry.ref;

// The assistant shown offline with something waiting for it: Te toca says so, with a way to Hablar.
export function offlineWithWaiting(
  assistant: AssistantView | null | undefined,
): AssistantView | null {
  return assistant?.state === 'offline' && assistant.waiting.count > 0 ? assistant : null;
}
