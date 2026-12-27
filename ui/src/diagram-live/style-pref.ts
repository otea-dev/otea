// How the person likes their diagrams to start: one answer for the computer, kept on the server
// (src/app/diagram-style.ts) and shared by every tab and the phone. It comes with the desk's read of
// /assistant (`heardStyle`), so a change made elsewhere reaches an open page with no reload; a choice
// made here shows at once and is taken back if it could not be kept.

import { useSyncExternalStore } from 'react';
import type { Liking } from '../../../src/core/diagram-look.ts';
import { postDiagramStyle } from '../api.ts';

const listeners = new Set<() => void>();
let kept: Liking | undefined;

export function heardStyle(liking: Liking | undefined): void {
  if (liking === kept) return;
  kept = liking;
  for (const listener of listeners) listener();
}

export function keepStyle(liking: Liking): Promise<boolean> {
  const before = kept;
  heardStyle(liking);
  return postDiagramStyle(liking).then(
    () => true,
    () => {
      heardStyle(before);
      return false;
    },
  );
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const read = () => kept;

// What the person said, or that the agent chooses while they have said nothing.
export const useLiking = (): Liking => useSyncExternalStore(subscribe, read, read) ?? 'agent';
