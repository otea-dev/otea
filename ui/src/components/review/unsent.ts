import { useCallback, useSyncExternalStore } from 'react';
import type { QueuedCapture } from '../../offline/capture-queue.ts';
import { subscribeMarks, verdictsIn } from '../../offline/marks-queue.ts';
import { queueNow, useQueue } from '../../offline/queue-store.ts';

// What a review of an item holds that no send took: words typed and not saved, notes and verdicts
// still waiting on the phone, and notes the computer refused from the phone's queue. A review keeps its drafts here, while the page lives, so
// that the page reads them with the review closed. `item` is the item's id, `project` the project's
// identity (the one a queued note carries).

export type Unsent = { drafts: number; refused: number; waiting: number; verdicts: number };

type Words = { text: string };
type Drafts = ReadonlyMap<string, Words>;

const NONE: ReadonlyMap<string, never> = new Map<string, never>();
const kept = new Map<string, Drafts>();
const listeners = new Set<() => void>();

const keyOf = (project: string | undefined, item: string) => `${project ?? ''}:${item}`;
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const changed = () => {
  for (const fn of [...listeners]) fn();
};

export function changeDrafts<D extends Words>(
  project: string | undefined,
  item: string,
  change: (drafts: Map<string, D>) => void,
): void {
  const key = keyOf(project, item);
  const next = new Map((kept.get(key) ?? NONE) as ReadonlyMap<string, D>);
  change(next);
  kept.set(key, next);
  changed();
}

// The words went with what was sent.
export function forgetDrafts(project: string | undefined, item: string): void {
  if (kept.delete(keyOf(project, item))) changed();
}

export const forgetDraftsForTests = (): void => {
  kept.clear();
  changed();
};

const draftsNow = <D extends Words>(key: string) =>
  (kept.get(key) ?? NONE) as ReadonlyMap<string, D>;

export function useDrafts<D extends Words>(
  project: string | undefined,
  item: string,
): [ReadonlyMap<string, D>, (change: (drafts: Map<string, D>) => void) => void] {
  const key = keyOf(project, item);
  const drafts = useSyncExternalStore(
    subscribe,
    () => draftsNow<D>(key),
    // A card drawn to a string (no DOM to subscribe in) reads the same.
    () => draftsNow<D>(key),
  );
  const change = useCallback(
    (how: (drafts: Map<string, D>) => void) => changeDrafts<D>(project, item, how),
    [project, item],
  );
  return [drafts, change];
}

const read = (
  drafts: Drafts,
  captures: readonly QueuedCapture[],
  project: string | undefined,
  item: string,
  verdicts: number,
): Unsent => {
  // A note taken back is none of the person's; one the computer would not take back is there.
  const notes = captures.filter(
    (c) => c.review?.item === item && c.project === project && !c.review.withdraw,
  );
  return {
    drafts: [...drafts.values()].filter((d) => d.text.trim() !== '').length,
    refused: notes.filter((c) => c.refused !== undefined).length,
    waiting: notes.filter((c) => c.refused === undefined).length,
    verdicts,
  };
};

export function unsentIn(project: string | undefined, item: string): Unsent {
  const verdicts = verdictsIn(project, item);
  return read(draftsNow(keyOf(project, item)), queueNow().captures, project, item, verdicts);
}

// The same, for a component that has to hear of a change.
export function useUnsentIn(project: string | undefined, item: string): Unsent {
  const [drafts] = useDrafts(project, item);
  const { captures } = useQueue();
  const verdicts = useSyncExternalStore(
    subscribeMarks,
    () => verdictsIn(project, item),
    () => verdictsIn(project, item),
  );
  return read(drafts, captures, project, item, verdicts);
}
