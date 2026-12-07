import { useSyncExternalStore } from 'react';

// The card on top of Review one by one, which the assistant's panel names in its chip (D-28e977): the
// pass is where the card is known, the panel (a sibling of it) reads it here. One value, nobody
// else's: it is cleared when the pass is left.
let card: string | undefined;
const listeners = new Set<() => void>();

export function setTriageCard(id: string | undefined): void {
  if (card === id) return;
  card = id;
  for (const listener of listeners) listener();
}

export function useTriageCard(): string | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => card,
    () => undefined,
  );
}
