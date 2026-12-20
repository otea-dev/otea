import { useSyncExternalStore } from 'react';

// «Conectar asistente» (the floating button, the phone's button) leads straight to the steps: the page
// that holds them opens them instead of waiting for a tap on their line. Said once, taken by the first
// piece that shows the steps, and spent soon: a page that shows none never opens them much later.
// Nothing is remembered.
export const INTENT_MS = 4_000;

let wanted = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const notify = () => {
  for (const fn of [...listeners]) fn();
};

export const connectIntent = {
  want() {
    wanted = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      wanted = false;
      notify();
    }, INTENT_MS);
    notify();
  },
  // Takes it: the piece that opened for it says so, and it is no longer asked.
  take() {
    if (!wanted) return false;
    wanted = false;
    clearTimeout(timer);
    notify();
    return true;
  },
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

export function useConnectWanted(): boolean {
  return useSyncExternalStore(
    connectIntent.subscribe,
    () => wanted,
    () => false,
  );
}
