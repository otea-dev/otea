import { currentProjectId, projectPage } from '../../base.ts';
import { PROJECTS_HASH } from '../../selection.ts';

// What this device keeps of Te toca of every project: the form you read it in and what you left open
// (for good), and, while you are in another project for something you opened from it, where you were
// and the way back (for this tab).

export type AllMode = 'project' | 'all';

export type AllPrefs = { mode: AllMode; open: Record<string, boolean> };

export type AllPlace = { order: string[]; scroll: number; row: string };

export type WayBack = { from: string; to: string; at: number };

const PREFS = 'otea.all';
const PLACE = 'otea.all.place';
const BACK = 'otea.all.back';
// A way back nobody used is forgotten: it would lead to a list of another day.
const BACK_MS = 4 * 3_600_000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function storeOf(kind: 'localStorage' | 'sessionStorage'): Store | undefined {
  try {
    return window[kind];
  } catch {
    return undefined;
  }
}

function read<T>(store: Store | undefined, key: string): T | undefined {
  try {
    const kept = store?.getItem(key);
    return kept ? (JSON.parse(kept) as T) : undefined;
  } catch {
    return undefined;
  }
}

function write(store: Store | undefined, key: string, value: unknown): void {
  try {
    if (value === undefined) store?.removeItem(key);
    else store?.setItem(key, JSON.stringify(value));
  } catch {
    // Nowhere to keep it: the page still works, it just starts afresh next time.
  }
}

export function readPrefs(store = storeOf('localStorage')): AllPrefs {
  const kept = read<Partial<AllPrefs>>(store, PREFS);
  return {
    mode: kept?.mode === 'all' ? 'all' : 'project',
    open: typeof kept?.open === 'object' && kept.open !== null ? kept.open : {},
  };
}

export const keepPrefs = (prefs: AllPrefs, store = storeOf('localStorage')): void =>
  write(store, PREFS, prefs);

// Leaving for something of project `to`: where you were, and the way back to it.
export function leaveFor(
  to: string,
  place: AllPlace,
  now = Date.now(),
  store = storeOf('sessionStorage'),
): void {
  const from = currentProjectId();
  write(store, PLACE, place);
  write(store, BACK, {
    from: from === undefined ? PROJECTS_HASH : projectPage(from, PROJECTS_HASH),
    to,
    at: now,
  } satisfies WayBack);
}

// The place you left, read once: the list opens where it was, in the order it had.
export function takePlace(store = storeOf('sessionStorage')): AllPlace | undefined {
  const place = read<AllPlace>(store, PLACE);
  write(store, PLACE, undefined);
  return Array.isArray(place?.order) ? place : undefined;
}

// The way back a page of project `here` offers, if you came to it from the list.
export function wayBack(
  here: string | undefined,
  now = Date.now(),
  store = storeOf('sessionStorage'),
): WayBack | undefined {
  const back = read<WayBack>(store, BACK);
  if (!back || back.to !== here || now - back.at > BACK_MS) return undefined;
  return back;
}

export const forgetWayBack = (store = storeOf('sessionStorage')): void =>
  write(store, BACK, undefined);
