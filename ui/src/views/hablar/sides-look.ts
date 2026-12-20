import { useSyncExternalStore } from 'react';

// The two looks of the conversation's lanes: «juntos» (both on the left, as it has always been) and
// «separados» (the assistant's on the left edge, yours on the right edge, each message beside its own
// lane). One state, read by the desk, an open topic and the phone; the choice is the person's, kept on
// this device (localStorage: the server never sees it).

export type Look = 'together' | 'apart';

export const LANES_KEY = 'otea.lanes';

const listeners = new Set<() => void>();

// A browser that keeps nothing (site data blocked) still switches for this page.
let memory: Look | null = null;

// What this device kept, or null while it has never chosen.
export function storedLook(): Look | null {
  // a choice that could not be written is newer than anything the storage still reads back
  if (memory) return memory;
  try {
    const v = localStorage.getItem(LANES_KEY);
    return v === 'apart' || v === 'together' ? v : null;
  } catch {
    return null;
  }
}

// The look to start with when this device has not chosen: the lanes apart for someone new, today's
// (together) for someone who already uses Otea, until they press the button. Who already uses it is
// read from the conversation when it is first drawn: it has history.
export function firstLook(history: boolean): Look {
  return history ? 'together' : 'apart';
}

// Keeps a look as this device's choice, and tells every page that shows it (the desk's Hablar and the
// panel can both be open).
export function keepLook(look: Look): void {
  try {
    localStorage.setItem(LANES_KEY, look);
    memory = null;
  } catch {
    // kept for this page only
    memory = look;
  }
  for (const fn of listeners) fn();
}

// The person pressed the lanes' button themselves (not the page settling the first look): the guide's
// news of the lanes is for who has not, and is never told to who has.
export const LANES_PRESSED_KEY = 'otea.lanes.pressed';
let pressedHere = false;

export function markPressed(): void {
  try {
    localStorage.setItem(LANES_PRESSED_KEY, '1');
    pressedHere = false;
  } catch {
    // kept for this page only
    pressedHere = true;
  }
  for (const fn of listeners) fn();
}

export function lanesPressed(): boolean {
  if (pressedHere) return true;
  try {
    return localStorage.getItem(LANES_PRESSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function subscribeLook(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (event: StorageEvent) => {
    if (event.key === LANES_KEY || event.key === null) fn();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', onStorage);
  };
}

// The look this device wants (the button's state), reactive: another tab or the panel changing it
// reaches this page too. `history`: whether the conversation had messages when it was read, undefined
// until it is read (today's look meanwhile, so nothing is drawn twice).
export function useWantedLook(history: boolean | undefined): Look {
  const kept = useSyncExternalStore(subscribeLook, storedLook, () => null);
  return kept ?? lookOf(history);
}

// The look in force now, read once (not subscribed to): what a page draws when it renders. A change of
// the choice after that is made by `useSides`, which moves the lanes without drawing the thread again.
export function lookOf(history: boolean | undefined): Look {
  return storedLook() ?? (history === undefined ? 'together' : firstLook(history));
}

// Said once by the page when it first draws the conversation with nothing kept: the decision stays, so
// a person who is new and then writes is still on the look they started with, and someone with history
// is on today's until they press the button.
export function settleFirstLook(history: boolean): void {
  if (storedLook() === null) keepLook(firstLook(history));
}

export const otherLook = (look: Look): Look => (look === 'apart' ? 'together' : 'apart');
