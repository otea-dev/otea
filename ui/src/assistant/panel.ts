import { useSyncExternalStore } from 'react';

// The assistant's slide-over (the desk): open or not, and what to give the focus back to when it
// closes. Nothing here is remembered: a reload shows the page as it was, with the panel away.
type PanelState = { open: boolean };

let state: PanelState = { open: false };
const listeners = new Set<() => void>();

function set(next: PanelState) {
  if (next.open === state.open) return;
  state = next;
  for (const fn of [...listeners]) fn();
}

export const assistantPanel = {
  get: () => state,
  open: () => set({ open: true }),
  close: () => set({ open: false }),
  toggle: () => set({ open: !state.open }),
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export function usePanelOpen(): boolean {
  return useSyncExternalStore(
    assistantPanel.subscribe,
    () => state.open,
    () => false,
  );
}

// Ctrl+J (⌘J on a Mac) asks for the assistant from anywhere. It is no browser-reserved chord for a
// page (downloads is the browser's, which the page may take), none of the app's own (`/` focuses
// Hablar's box, Ctrl+Enter sends, Alt+Shift+Z undoes), and it has no meaning in a text box.
export function isAssistantShortcut(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
): boolean {
  return e.key.toLowerCase() === 'j' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
}
