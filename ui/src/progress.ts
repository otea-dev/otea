import { useEffect, useId, useMemo, useSyncExternalStore } from 'react';
import type { FeedEvent } from './activity.ts';
import {
  type AssistantStatus,
  isHolding,
  judgeProgress,
  type Progress,
  saysWorking,
  type Turn,
} from './conversation.ts';

// Every surface that says the assistant works on a message (the thread's row, the header, the mark,
// the mark's words) reads `judgeProgress` through here, with one clock: the desk's own beat or the
// moment a limit of the stretch passes, whichever is later, shared by all of them, so they change
// together. A limit that only time reaches (quiet for two minutes, four) ends the stretch with no
// event: each surface tells this module when its answer next changes, and one timer wakes them all.

let ticked = 0;
const listeners = new Set<() => void>();
const wants = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | undefined;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

function schedule() {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  const now = Date.now();
  const next = Math.min(...[...wants.values()].filter((at) => at > now));
  if (!Number.isFinite(next)) return;
  timer = setTimeout(
    () => {
      timer = undefined;
      ticked = Date.now();
      for (const fn of listeners) fn();
      schedule();
    },
    next - now + 20,
  );
}

function want(key: string, at: number | null) {
  if (at === null) wants.delete(key);
  else wants.set(key, at);
  schedule();
}

// Forgets the shared clock (the tests of a page that runs for a moment, and the next one).
export function resetProgressClock() {
  ticked = 0;
  wants.clear();
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
}

// The progress of the turn the assistant holds. `appNow` is the desk's beat, `skew` what to add to
// this device's clock to get the PC's (the server says it), `feed` the project's events.
export function useProgress(
  turns: readonly Turn[],
  assistant: AssistantStatus | null,
  feed: readonly FeedEvent[],
  appNow: number,
  skew = 0,
): Progress | undefined {
  const id = useId();
  const wake = useSyncExternalStore(
    subscribe,
    () => ticked,
    () => 0,
  );
  const now = Math.max(appNow, wake) + skew;
  const { progress, until } = useMemo(
    () => judgeProgress(turns, assistant, feed, now),
    [turns, assistant, feed, now],
  );
  const at = until === null ? null : until - skew;
  useEffect(() => {
    want(id, at);
    return () => want(id, null);
  }, [id, at]);
  return progress;
}

// What the mark's words say of the assistant, published by the one place that reads its progress for
// the mark (`useOrbState`): whether it works on a message, as the header says it.
let working = false;
const watchers = new Set<() => void>();

export function publishWorking(next: boolean) {
  if (working === next) return;
  working = next;
  for (const fn of watchers) fn();
}

export function useAssistantWorking(): boolean {
  return useSyncExternalStore(
    (fn) => {
      watchers.add(fn);
      return () => watchers.delete(fn);
    },
    () => working,
    () => false,
  );
}

export { isHolding, saysWorking };
