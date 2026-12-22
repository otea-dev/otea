// The verdicts a phone gave that the computer has not taken: kept in the phone's storage with the
// hand-in each was said on, and sent from the review that is open or, with none, from wherever the
// app is. One said on a hand-in that is no longer there lands nowhere and is kept as not saved until
// the person opens that review.

import { SURFACE_HEADER } from '../../../src/core/surface.ts';
import { apiUrl } from '../base.ts';
import { PROJECT } from './sw-routes.ts';

export type Verdict = 'ok' | 'fix';

// What was done to a file, of the hand-in it was done on; a field not touched is the computer's.
export type Patch = {
  seen?: true;
  verdict?: Verdict | null;
  round: number;
  handoff?: string;
  knownAt?: string | null;
  // It could not go when it was given: no connection, or a write that failed. Aprobar says it.
  held?: true;
};

type Waiting = Map<number, Patch>;

const WAITING = 'otea.marks.';
const LOST = 'otea.marks-lost.';

// `project` is the project's identity, '' for none; `item` the item's id, which has no dot.
export const marksKey = (project: string | undefined, item: string): string =>
  `${WAITING}${project ?? ''}.${item}`;
const lostKey = (key: string): string => `${LOST}${key.slice(WAITING.length)}`;

// Where the storage is blocked, they are kept while the page lives.
const memory = new Map<string, string>();
const listeners = new Set<() => void>();

export const subscribeMarks = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
    memory.delete(key);
  } catch {
    if (value === null) memory.delete(key);
    else memory.set(key, value);
  }
  for (const fn of [...listeners]) fn();
}

export function waitingMarks(key: string): Waiting {
  try {
    const kept = JSON.parse(read(key) ?? '{}') as Record<string, Patch>;
    return new Map(Object.entries(kept).map(([id, patch]) => [Number(id), patch]));
  } catch {
    return new Map();
  }
}

export function editMarks(key: string, edit: (waiting: Waiting) => void): void {
  const waiting = waitingMarks(key);
  edit(waiting);
  write(key, waiting.size === 0 ? null : JSON.stringify(Object.fromEntries(waiting)));
}

// The one still waiting is the one that was sent: nothing was done to the file since.
export const samePatch = (a: Patch | undefined, b: Patch | undefined): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const lostIn = (key: string): number => Number(read(lostKey(key)) ?? 0) || 0;

export function loseVerdicts(key: string, count: number): void {
  if (count > 0) write(lostKey(key), String(lostIn(key) + count));
}

// The verdicts of an item that did not reach the computer: waiting to, or not saved at all.
export function verdictsIn(project: string | undefined, item: string): number {
  const key = marksKey(project, item);
  const held = [...waitingMarks(key).values()].filter((p) => p.held && p.verdict !== undefined);
  return held.length + lostIn(key);
}

// How many were not saved, said once by the review that opens: they are forgotten then.
export function takeLost(project: string | undefined, item: string): number {
  const key = marksKey(project, item);
  const lost = lostIn(key);
  if (lost > 0) write(lostKey(key), null);
  return lost;
}

export type Outcome =
  | { kind: 'taken'; answer: unknown }
  | { kind: 'unheard' }
  // The computer keeps a later «needs a change».
  | { kind: 'overruled' }
  // Another hand-in is there than the one it was said on.
  | { kind: 'moved' }
  | { kind: 'refused' };

const UNHEARD = new Set([401, 408, 429]);

export async function sendMark(
  project: string | undefined,
  item: string,
  evidence: number,
  patch: Patch,
  fetcher: typeof fetch = fetch.bind(globalThis),
): Promise<Outcome> {
  const { held: _held, ...said } = patch;
  const path = `/api/items/${encodeURIComponent(item)}/review-marks`;
  let response: Response;
  try {
    response = await fetcher(project ? `/p/${encodeURIComponent(project)}${path}` : apiUrl(path), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [SURFACE_HEADER]: '1',
        ...(project ? { [PROJECT]: project } : {}),
      },
      body: JSON.stringify({ evidence, ...said }),
    });
  } catch {
    return { kind: 'unheard' };
  }
  if (response.status >= 500 || UNHEARD.has(response.status)) return { kind: 'unheard' };
  const body = (await response.json().catch(() => undefined)) as
    | { error?: { code?: unknown } }
    | undefined;
  if (response.ok) return { kind: 'taken', answer: body };
  if (body?.error?.code === 'hand_in_moved') return { kind: 'moved' };
  return { kind: response.status === 409 ? 'overruled' : 'refused' };
}

// The items whose review is open: it sends its own.
const holders = new Map<string, number>();
export function holdMarks(key: string): () => void {
  holders.set(key, (holders.get(key) ?? 0) + 1);
  return () => {
    const left = (holders.get(key) ?? 1) - 1;
    if (left > 0) holders.set(key, left);
    else holders.delete(key);
  };
}

function waitingKeys(): string[] {
  const keys = new Set(memory.keys());
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key) keys.add(key);
    }
  } catch {
    // Blocked storage: what memory holds.
  }
  return [...keys].filter((key) => key.startsWith(WAITING));
}

async function flushAll(fetcher: typeof fetch | undefined): Promise<void> {
  for (const key of waitingKeys()) {
    if (holders.has(key)) continue;
    const rest = key.slice(WAITING.length);
    const dot = rest.lastIndexOf('.');
    const project = rest.slice(0, dot);
    const item = rest.slice(dot + 1);
    for (const [evidence, patch] of waitingMarks(key)) {
      const out = await sendMark(project, item, evidence, patch, fetcher);
      if (out.kind === 'unheard') return;
      // Said again meanwhile: that one goes on its own turn.
      if (!samePatch(waitingMarks(key).get(evidence), patch)) continue;
      editMarks(key, (waiting) => waiting.delete(evidence));
      if (out.kind === 'moved' || out.kind === 'refused')
        loseVerdicts(key, patch.verdict === undefined ? 0 : 1);
    }
  }
}

let running: Promise<void> | null = null;
export function flushMarks(fetcher?: typeof fetch): Promise<void> {
  running ??= flushAll(fetcher).finally(() => {
    running = null;
  });
  return running;
}

// Once, as the app starts: they go as it opens, comes back to the front and goes online.
export function startMarks(): void {
  const send = () => void flushMarks();
  send();
  window.addEventListener('online', send);
  window.addEventListener('focus', send);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') send();
  });
}
