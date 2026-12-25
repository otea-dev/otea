import { useSyncExternalStore } from 'react';

// Whether the search is open: the magnifier in the top bar or Ctrl+K (⌘K) opens it, it closes
// itself. Each opening starts blank (`seq`).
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

// Ctrl+K (⌘K on a Mac), the chord most pages search with.
export function isSearchShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
): boolean {
  return e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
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
