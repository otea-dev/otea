import { useSyncExternalStore } from 'react';

// «Conectar asistente» (the floating button, the phone's button) leads straight to the steps: the
// page that holds them opens them instead of waiting for a tap on their line. Said once, taken by
// the first piece that shows the steps; nothing is remembered.
let wanted = false;
const listeners = new Set<() => void>();

export const connectIntent = {
  want() {
    wanted = true;
    for (const fn of [...listeners]) fn();
  },
  // Takes it: the piece that opened for it says so, and it is no longer asked.
  take() {
    if (!wanted) return false;
    wanted = false;
    for (const fn of [...listeners]) fn();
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
