import type { DatabaseSync } from 'node:sqlite';
import {
  type ItemQuestion,
  openQuestion,
  QUESTION_ANSWERED,
  QUESTION_ASKED,
  QUESTION_UNANSWERED,
} from '../core/board/questions.ts';
import { type EventRecord, selectEvents, selectEventsOfTypes } from '../store/queries.ts';

// What a reader sees of an item an agent asked the person about (otea ask): the question still
// open, which hands the turn to the person until they answer it.
export type Asks = {
  question: number;
  by: string;
  text: string;
  at: string;
  // The holder the assistant asked it for, on an item that agent holds (`by` is then the assistant).
  for?: string;
  options?: string[];
  recommended?: number;
  // The options that need the person's own words (ask --option-text), by number from 1.
  optionText?: number[];
  // The options whose tap drops the item (ask --drop-option), by number from 1.
  drops?: number[];
  // The options whose tap sets the item aside for later (ask --later-option), by number from 1.
  later?: number[];
};

// The open question of every item that has one, by item id, read in one query.
export function askingItems(db: DatabaseSync): Map<string, ItemQuestion> {
  const events = selectEventsOfTypes(db, [
    QUESTION_ASKED,
    QUESTION_ANSWERED,
    QUESTION_UNANSWERED,
    'transitioned',
  ]);
  const byItem = new Map<string, EventRecord[]>();
  for (const event of events) {
    const list = byItem.get(event.itemId) ?? [];
    list.push(event);
    byItem.set(event.itemId, list);
  }
  const out = new Map<string, ItemQuestion>();
  for (const [id, each] of byItem) {
    const open = openQuestion(each);
    if (open) out.set(id, open);
  }
  return out;
}

// The open question of one item, if any.
export function askingItem(db: DatabaseSync, id: string): ItemQuestion | undefined {
  return openQuestion(selectEvents(db, id));
}

// An item as readers see it while a question waits: the person's turn, and the question.
export function withAsks<T extends { turn: string }>(
  item: T,
  open: ItemQuestion | undefined,
): T & { asks?: Asks } {
  if (!open || item.turn !== 'agent') return item;
  const asks: Asks = { question: open.question, by: open.by, text: open.text, at: open.at };
  if (open.for !== undefined) asks.for = open.for;
  if (open.options) asks.options = open.options;
  if (open.recommended !== undefined) asks.recommended = open.recommended;
  if (open.optionText) asks.optionText = open.optionText;
  if (open.drops) asks.drops = open.drops;
  if (open.later) asks.later = open.later;
  return { ...item, turn: 'human', asks };
}

// The item an agent holds while its own question waits for the person on another one (P7-R3-9):
// the desk says it waits for the answer there, not that it is doing this one. `asking`: from
// askingItems, read once for a whole list. Undefined while the item has no live lease, or its
// holder asks nothing elsewhere.
export function holderAsksOf(
  asking: ReadonlyMap<string, ItemQuestion>,
  item: { id: string; lease: { holder: string; expiresAt: string } | null },
  now: string,
): { by: string; item: string } | undefined {
  const holder = item.lease && item.lease.expiresAt > now ? item.lease.holder : undefined;
  if (holder === undefined || asking.has(item.id)) return undefined;
  const asked = [...asking]
    .filter(([, open]) => open.by === holder)
    .sort(([, a], [, b]) => a.at.localeCompare(b.at))[0];
  return asked ? { by: holder, item: asked[0] } : undefined;
}
