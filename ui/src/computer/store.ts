import { useEffect, useSyncExternalStore } from 'react';
import type { ComputerView } from '../../../src/app/computer-view.ts';
import { fetchComputer } from '../api.ts';

// The computer's view, read once for whatever on the page shows it (the menu's line, its page, the
// switch) and only while one does: again on every change of the project, and every few seconds while
// the page is in sight, unless turns are known to be off.

export type ComputerRead = {
  // Undefined until the first answer.
  view: ComputerView | undefined;
  // The last read did not answer.
  failed?: true;
  // When the last answer came, and the time this state was last looked at (both this device's).
  at: number;
  now: number;
};

export const POLL_MS = 5000;

const EMPTY: ComputerRead = { view: undefined, at: 0, now: 0 };

let read = EMPTY;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let abort = new AbortController();
// An older answer never goes over a newer one, or over a write's; and a slow one still counts while
// nothing newer has come, so changes faster than the answers never leave the page with none.
let asked = 0;
let taken = 0;

// Those that only look at what others read: they make no read and keep no timer.
const onlookers = new Set<() => void>();

function set(next: ComputerRead): void {
  read = next;
  for (const tell of listeners) tell();
  for (const tell of onlookers) tell();
}

function land(mine: number, view: ComputerView): void {
  if (mine <= taken) return;
  taken = mine;
  set({ view, at: Date.now(), now: Date.now() });
}

// A view a write answered with.
export function takeComputer(view: ComputerView): void {
  land(++asked, view);
}

export async function refreshComputer(): Promise<void> {
  const mine = ++asked;
  try {
    const view = await fetchComputer(abort.signal);
    if (typeof view?.state !== 'string') throw new Error('not a view');
    land(mine, view);
  } catch {
    // The computer did not answer: what was read stays, and grows old (`now` moves on).
    if (mine === asked) set({ ...read, now: Date.now(), failed: true });
  }
}

const visible = () => document.visibilityState === 'visible';

function tick(): void {
  if (!visible()) return;
  set({ ...read, now: Date.now() });
  // Off is the one state nothing here changes: the switch comes as a change of the project.
  if (read.view?.state !== 'off') void refreshComputer();
}

function front(): void {
  if (!visible()) return;
  set({ ...read, now: Date.now() });
  void refreshComputer();
}

function subscribe(tell: () => void): () => void {
  listeners.add(tell);
  if (listeners.size === 1) {
    timer = setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', front);
  }
  return () => {
    listeners.delete(tell);
    if (listeners.size > 0) return;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', front);
    abort.abort();
    abort = new AbortController();
  };
}

const snapshot = () => read;

const onlook = (tell: () => void) => {
  onlookers.add(tell);
  return () => {
    onlookers.delete(tell);
  };
};

// What was last read, for who reads nothing on its own (the on-screen guide): the menu's line, the
// page or the switch read it while they are there.
export function useComputerSeen(): ComputerView | undefined {
  return useSyncExternalStore(onlook, snapshot, snapshot).view;
}

// `version`: the project's changes, which include the switch and the mode.
export function useComputer(version: number): ComputerRead {
  const value = useSyncExternalStore(subscribe, snapshot, snapshot);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again on each change
  useEffect(() => {
    void refreshComputer();
  }, [version]);
  return value;
}

export function resetComputer(): void {
  abort.abort();
  abort = new AbortController();
  taken = ++asked;
  set(EMPTY);
}
