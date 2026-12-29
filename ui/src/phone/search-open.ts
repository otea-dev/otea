import { useSyncExternalStore } from 'react';
import { isMac } from '../version.ts';

// Whether the search is open: the rail's row on the desk, the magnifier in the phone's top bar or
// Ctrl+K (⌘K) opens it, it closes itself. Each opening starts blank (`seq`).
type SearchState = { open: boolean; seq: number };

let state: SearchState = { open: false, seq: 0 };
const listeners = new Set<() => void>();

function set(next: SearchState) {
  state = next;
  for (const fn of [...listeners]) fn();
}

export function openSearch(): void {
  set({ open: true, seq: state.seq + 1 });
}

export function closeSearch(): void {
  if (state.open) set({ ...state, open: false });
}

export const searchNow = (): boolean => state.open;

// Ctrl+K, the chord most pages search with; on a Mac only ⌘K, since Ctrl+K deletes to the end of
// the line in a text field there.
export function isSearchShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
): boolean {
  const chord = isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey || e.metaKey;
  return e.key.toLowerCase() === 'k' && chord && !e.altKey && !e.shiftKey;
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function useSearchOpen(): SearchState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}
