import { useCallback, useSyncExternalStore } from 'react';
import type { QueuedCapture } from '../../offline/capture-queue.ts';
import { queueNow, useQueue } from '../../offline/queue-store.ts';

// What a review of an item holds that no send took: words typed and not saved, and notes the
// computer refused from the phone's queue. A review keeps its drafts here, while the page lives, so
// that the page reads them with the review closed. `item` is the item's id, `project` the project's
// identity (the one a queued note carries).

// `questions` (typed and not sent) are no note: told apart, and said only when there is one.
export type Unsent = { drafts: number; refused: number; questions?: number };

type Words = { text: string; ask?: true };
type Drafts = ReadonlyMap<string, Words>;

// A question is kept by the file's name and the place, so the next round's card still shows it.
export const askKey = (filename: string, anchor: unknown): string =>
  `ask:${filename}:${JSON.stringify(anchor)}`;

const NONE: ReadonlyMap<string, never> = new Map<string, never>();
const kept = new Map<string, Drafts>();
const listeners = new Set<() => void>();

// What is typed and not sent is kept on this device too, notes and questions alike, so that a
// reload loses none of it. A draft goes from here when it goes from the review: saved, sent or
// discarded. By item, so it comes back on no other.
const STORE = 'otea.review.drafts';
type Stored = [review: string, drafts: [key: string, draft: Words][]][];
type Whole = Words & {
  item?: { key?: string; title?: string; round?: number; priorRound?: number };
  evidence?: { id?: number; filename?: string };
};

function stored(): Stored {
  try {
    const read: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    return Array.isArray(read) ? (read as Stored) : [];
  } catch {
    return [];
  }
}

// Of the file and the item it is on, what it takes to list it and send it: the review that reads it
// again has the rest.
const small = ({ item, evidence, ...draft }: Whole): Words => ({
  ...draft,
  ...(item && {
    item: { key: item.key, title: item.title, round: item.round, priorRound: item.priorRound },
  }),
  ...(evidence && { evidence: { id: evidence.id, filename: evidence.filename } }),
});

// Only the review that changed is written: another tab's are left as they are.
function keepOnDevice(review: string, drafts: ReadonlyMap<string, Words>): void {
  // With no project to keep it under, it would come back on another's item of the same number.
  if (review.startsWith(':')) return;
  const all = new Map(stored());
  const words = [...drafts].flatMap(([key, d]): Stored[number][1] =>
    d.text.trim() ? [[key, small(d)]] : [],
  );
  if (words.length) all.set(review, words);
  else if (!all.delete(review)) return;
  try {
    localStorage.setItem(STORE, JSON.stringify([...all]));
  } catch {
    // No room or no store: the words stay as long as the page.
  }
}

for (const [review, drafts] of stored()) kept.set(review, new Map(drafts));

// Every string the device keeps under Otea's name, whoever keeps it.
function onDevice(): Set<string> {
  const found = new Set<string>();
  const walk = (value: unknown) => {
    if (typeof value === 'string') found.add(value);
    else if (value && typeof value === 'object')
      for (const each of Object.values(value)) walk(each);
  };
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (!name?.startsWith('otea.')) continue;
      const raw = localStorage.getItem(name) ?? '';
      found.add(raw);
      try {
        walk(JSON.parse(raw));
      } catch {
        // Kept as the words themselves.
      }
    }
  } catch {
    // No store: nothing is kept.
  }
  return found;
}

// Whether the page holds words that loading it again would lose: typed, and not kept on the device.
export function holdsWords(): boolean {
  const safe = onDevice();
  const lost = (text: string) => text.trim() !== '' && !safe.has(text);
  return (
    [...kept.values()].some((drafts) => [...drafts.values()].some((d) => lost(d.text))) ||
    (typeof document !== 'undefined' &&
      [...document.querySelectorAll('textarea')].some((field) => lost(field.value)))
  );
}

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
  keepOnDevice(key, next);
  changed();
}

// The words of the notes went with what was sent; a question is no part of it and stays.
export function forgetDrafts(project: string | undefined, item: string): void {
  changeDrafts(project, item, (all) => {
    for (const [key, d] of all) if (!d.ask) all.delete(key);
  });
}

export const forgetDraftsForTests = (): void => {
  for (const review of kept.keys()) keepOnDevice(review, NONE);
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
): Unsent => {
  const written = [...drafts.values()].filter((d) => d.text.trim() !== '');
  const questions = written.filter((d) => d.ask).length;
  return {
    drafts: written.length - questions,
    refused: captures.filter(
      (c) => c.review?.item === item && c.project === project && c.refused !== undefined,
    ).length,
    ...(questions > 0 ? { questions } : {}),
  };
};

export function unsentIn(project: string | undefined, item: string): Unsent {
  return read(draftsNow(keyOf(project, item)), queueNow().captures, project, item);
}

// The same, for a component that has to hear of a change.
export function useUnsentIn(project: string | undefined, item: string): Unsent {
  const [drafts] = useDrafts(project, item);
  const { captures } = useQueue();
  return read(drafts, captures, project, item);
}
