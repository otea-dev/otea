import type {
  BandejaEntry,
  BandejaQuestion,
  BandejaState,
  FromBandeja,
} from '../../src/core/bandeja.ts';
import { quotedSnippet } from './conversation.ts';

// The Bandeja on the page (src/app/bandeja.ts): the person's rough captures with where each stands,
// and the words the desk says it with.

export type { BandejaEntry, BandejaQuestion, BandejaState, FromBandeja };

// What GET /api/bandeja answers.
export type BandejaView = { entries: BandejaEntry[] };

// How an entry shows its state, by its message key: «esperando a tu asistente», «puliendo · <agent>»,
// «te pregunta», «archivado en CAM-12». The words are the catalog's.
// A note that waits says who will take it (`waitsFor`): the refiner that is there, else the assistant.
export function stateKey(
  entry: Pick<BandejaEntry, 'state' | 'waitsFor'>,
): `bandeja.st.${BandejaState}` | 'bandeja.st.waitingRefiner' {
  return entry.state === 'waiting' && entry.waitsFor === 'refiner'
    ? 'bandeja.st.waitingRefiner'
    : `bandeja.st.${entry.state}`;
}

// The first line of what was captured: the title of its row, a preview (no backticks). A capture of
// only files has none.
export function entryTitle(entry: Pick<BandejaEntry, 'text'>, max = 120): string {
  return quotedSnippet(entry.text, max);
}

// Whether the entry is done with: filed as an item, or closed with a reason.
export const isDone = (entry: Pick<BandejaEntry, 'state'>): boolean =>
  entry.state === 'filed' || entry.state === 'closed';

// The entries that need the person (a question waits for their tap) come first, then those that
// are being worked on or wait, then the filed and closed ones, newest first. Within a group, oldest
// first.
export function ordered(entries: readonly BandejaEntry[]): BandejaEntry[] {
  const rank = (entry: BandejaEntry) => (entry.state === 'asking' ? 0 : isDone(entry) ? 2 : 1);
  return [...entries].sort((a, b) => {
    const by = rank(a) - rank(b);
    if (by !== 0) return by;
    return rank(a) === 2 ? b.id - a.id : a.id - b.id;
  });
}
