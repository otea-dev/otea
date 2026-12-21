import { useSyncExternalStore } from 'react';

// Whether this browser has ever been told «Conectar asistente»: the person pressed the button that
// says it. Until then the button stays whole and in sight (it is what leads to the steps); after, a
// reading person may have it step back like any other state. A fact of the device, never of the
// project, and it only ever turns true.
const KEY = 'otea.orb.connectTold';
const listeners = new Set<() => void>();

export function connectTold(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function tellConnect(): void {
  if (connectTold()) return;
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // a browser that keeps nothing starts over on the next load: the button is whole until pressed
  }
  for (const fn of [...listeners]) fn();
}

export function useConnectTold(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    connectTold,
    () => false,
  );
}
