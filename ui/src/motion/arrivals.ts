import { pageHidden } from './line.ts';

// What arrived on an open page, told from its own events: nothing on the first look, nothing after
// the computer was out of reach or while the page is hidden, and no news older than a moment (a
// reconnect, or the copy kept from the last time the item was open).

export const RECENT_MS = 60_000;

export type Seen = { id: string; last: number; offline: boolean };

export function arrivedSince<E extends { id: number; at: string }>(
  seen: Seen | null,
  look: { id: string; events: readonly E[]; offline: boolean },
): { seen: Seen; arrived: E[] } {
  const { id, events, offline } = look;
  const last = events.reduce((max, e) => Math.max(max, e.id), 0);
  const same = seen?.id === id ? seen : null;
  const next = { id, last: Math.max(last, same?.last ?? 0), offline };
  if (!same || same.offline || offline || pageHidden()) return { seen: next, arrived: [] };
  const from = Date.now() - RECENT_MS;
  return {
    seen: next,
    arrived: events.filter((e) => e.id > same.last && Date.parse(e.at) >= from),
  };
}
