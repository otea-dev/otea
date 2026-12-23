// How the person likes their diagrams: one answer for the computer, kept on the server
// (src/app/diagram-style.ts) and shared by every tab and the phone. It comes with the desk's read of
// /assistant (`heardStyle`), so a change made elsewhere reaches an open page with no reload; a choice
// made here shows at once and is taken back if it could not be kept.

import { useSyncExternalStore } from 'react';
import { DEFAULT_STYLE, type Style } from '../../../src/core/diagram-look.ts';
import { postDiagramStyle } from '../api.ts';

const listeners = new Set<() => void>();
let kept: Style | undefined;

const same = (a: Style | undefined, b: Style | undefined) =>
  a === b || (!!a && !!b && a.colour === b.colour && a.kinds === b.kinds && a.icons === b.icons);

export function heardStyle(style: Style | undefined): void {
  if (same(style, kept)) return;
  kept = style;
  for (const listener of listeners) listener();
}

export function keepStyle(style: Style): Promise<boolean> {
  const before = kept;
  heardStyle(style);
  return postDiagramStyle(style).then(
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

// What the person said they like, or nothing when they never said.
export const usePreferredStyle = (): Style | undefined =>
  useSyncExternalStore(subscribe, read, read);

export const useStyle = (): Style => usePreferredStyle() ?? DEFAULT_STYLE;
