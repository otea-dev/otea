import { useCallback, useEffect, useRef, useState } from 'react';
import { SURFACE_HEADER } from '../../../../../src/core/surface.ts';
import { REVIEW_MARKED } from '../../../api.ts';
import { apiUrl } from '../../../base.ts';
import type { FilesOfHandIn } from '../views/use-hand-in.ts';

// What the person judged of each file, on the phone: the server's marks (shared with the desk) with
// what was done here laid over them, field by field. Only what was done here is written back, so a
// verdict given on the desk is never undone by a file being looked at. A write the computer has not
// taken is kept on the phone, through a closed review or a reload, and goes when it answers; one it
// refuses is taken back. A write it took stands until the hand-in is read again. A verdict goes with
// the time of the one the person was looking at, so the computer never lets it replace a «needs a
// change» they had not seen. Which items are seen or to change is the desk's rule (model.ts).

type Verdict = 'ok' | 'fix';
// What was done here to a file, of the round it was done on; a field not touched is the server's.
type Patch = { seen?: true; verdict?: Verdict | null; round: number; knownAt?: string | null };
export type FileMark = { seen: boolean; verdict: Verdict | null };
// Why a mark is not on the computer yet: it is tried again, or it was refused.
export type NotKept = 'retry' | 'refused';

const RETRY_MS = 3000;

const keyOf = (project: string | undefined, item: string) => `otea.marks.${project ?? ''}.${item}`;

// The writes not taken yet, what was done to each file of an item.
function readWaiting(key: string): Map<number, Patch> {
  try {
    const kept = JSON.parse(window.localStorage.getItem(key) ?? '{}') as Record<string, Patch>;
    return new Map(Object.entries(kept).map(([id, patch]) => [Number(id), patch]));
  } catch {
    return new Map();
  }
}

function keepWaiting(key: string, waiting: ReadonlyMap<number, Patch>): void {
  try {
    if (waiting.size === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(Object.fromEntries(waiting)));
  } catch {
    // No storage: they are kept while the page lives.
  }
}

export function useMarks({
  project,
  itemId,
  files,
  offline,
  round,
  onOverruled,
}: {
  project: string | undefined;
  itemId: string;
  files: FilesOfHandIn | null;
  offline: boolean;
  // The round of the hand-in on the screen; none until it is read, and nothing is judged then.
  round: number | undefined;
  // The computer kept a later «needs a change»: the hand-in is to be read again.
  onOverruled: () => void;
}) {
  const key = keyOf(project, itemId);
  const waiting = useRef<Map<number, Patch> | null>(null);
  waiting.current ??= readWaiting(key);
  const [patches, setPatches] = useState<ReadonlyMap<number, Patch>>(
    () => new Map(waiting.current ?? []),
  );
  const patchesRef = useRef(patches);
  const [notKept, setNotKept] = useState<NotKept | undefined>(undefined);
  const [failures, setFailures] = useState(0);
  // The files whose verdict here gave way to the computer's, until they are judged again.
  const [overruled, setOverruled] = useState<ReadonlySet<number>>(new Set());
  // When the computer gave each verdict it took from here, until the hand-in says it.
  const taken = useRef(new Map<number, string | null>());
  const heard = useRef(onOverruled);
  heard.current = onOverruled;
  // The writes go one at a time.
  const writes = useRef<Promise<unknown>>(Promise.resolve());

  const lay = useCallback((next: ReadonlyMap<number, Patch>) => {
    patchesRef.current = next;
    setPatches(next);
  }, []);

  // A new reading says what stands: only what has not gone yet is still laid over it.
  useEffect(() => {
    if (!files) return;
    taken.current.clear();
    const still = [...patchesRef.current].filter(([id]) => waiting.current?.has(id));
    if (still.length < patchesRef.current.size) lay(new Map(still));
  }, [files, lay]);

  const fileMark = useCallback(
    (id: number): FileMark => {
      const server = files?.get(id)?.mark;
      const here = patches.get(id);
      const verdict = here?.verdict === undefined ? (server?.verdict ?? null) : here.verdict;
      return { seen: !!(here?.seen || server?.seen || verdict), verdict };
    },
    [files, patches],
  );

  const write = useCallback(
    (evidence: number) => {
      writes.current = writes.current.then(async () => {
        const patch = waiting.current?.get(evidence);
        if (!patch) return;
        let status: number;
        try {
          const response = await fetch(
            apiUrl(`/api/items/${encodeURIComponent(itemId)}/review-marks`),
            {
              method: 'POST',
              headers: { 'content-type': 'application/json', [SURFACE_HEADER]: '1' },
              body: JSON.stringify({ evidence, ...patch }),
            },
          );
          status = response.status;
          if (response.ok && patch.verdict !== undefined) {
            const answer = (await response.json().catch(() => undefined)) as
              | { items?: { evidence: number; mark?: { verdictAt?: string } }[] }
              | undefined;
            const item = answer?.items?.find((i) => i.evidence === evidence);
            if (item) {
              const at = item.mark?.verdictAt ?? null;
              taken.current.set(evidence, at);
              // One given here while this one was on its way was given over it.
              const next = waiting.current?.get(evidence);
              if (next && next !== patch && next.verdict !== undefined) {
                waiting.current?.set(evidence, { ...next, knownAt: at });
                if (waiting.current) keepWaiting(key, waiting.current);
              }
            }
          }
        } catch {
          status = 0;
        }
        // Not heard: it stays, and is tried again.
        if (status === 0 || status >= 500) {
          setNotKept('retry');
          setFailures((n) => n + 1);
          return;
        }
        // Taken or refused, it does not go again (one done since waits for its own write).
        if (waiting.current?.get(evidence) === patch) {
          waiting.current.delete(evidence);
          keepWaiting(key, waiting.current);
          if (status >= 400) {
            const next = new Map(patchesRef.current);
            next.delete(evidence);
            lay(next);
          }
        }
        if (status === 409) {
          setOverruled((was) => new Set(was).add(evidence));
          heard.current();
        } else if (status >= 400) return setNotKept('refused');
        setNotKept((was) => (waiting.current?.size ? was : undefined));
        // What else counts what is left to see reads it again (the item's bar).
        window.dispatchEvent(new Event(REVIEW_MARKED));
      });
    },
    [itemId, key, lay],
  );

  const flush = useCallback(() => {
    for (const evidence of waiting.current?.keys() ?? []) write(evidence);
  }, [write]);

  const change = useCallback(
    (ids: readonly number[], patch: Omit<Patch, 'round'>) => {
      if (round === undefined || !waiting.current) return;
      const next = new Map(patchesRef.current);
      for (const id of ids) {
        const was = waiting.current.get(id);
        // What the person was looking at: their own verdict still to go, else the computer's.
        const knownAt =
          was?.verdict !== undefined
            ? (was.knownAt ?? null)
            : taken.current.has(id)
              ? (taken.current.get(id) ?? null)
              : (files?.get(id)?.mark.verdictAt ?? null);
        const said = patch.verdict === undefined ? patch : { ...patch, knownAt };
        next.set(id, { ...next.get(id), ...said, round });
        waiting.current.set(id, { ...was, ...said, round });
      }
      if (patch.verdict !== undefined)
        setOverruled((now) => {
          if (!ids.some((id) => now.has(id))) return now;
          return new Set([...now].filter((id) => !ids.includes(id)));
        });
      keepWaiting(key, waiting.current);
      lay(next);
      if (!offline) for (const id of ids) write(id);
    },
    [offline, write, round, key, lay, files],
  );

  // The files looked at, the ones not seen yet.
  const see = useCallback(
    (ids: readonly number[]) => {
      // Read from what was just done, not from the last drawing: a file is written as seen once.
      const unseen = ids.filter((id) => {
        const mark = files?.get(id)?.mark;
        return !(patchesRef.current.get(id)?.seen || mark?.seen || mark?.verdict);
      });
      if (unseen.length > 0) change(unseen, { seen: true });
    },
    [files, change],
  );
  // A verdict says the files were looked at; taking it back says nothing of that.
  const judge = useCallback(
    (ids: readonly number[], verdict: Verdict | null) =>
      change(ids, verdict ? { seen: true, verdict } : { verdict }),
    [change],
  );

  // Every mark sent has been answered.
  const settled = useCallback(() => writes.current.then(() => undefined), []);

  // What was left to send goes as the review opens, and again when the computer is back.
  useEffect(() => {
    if (!offline) flush();
  }, [offline, flush]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each failure sets the next try
  useEffect(() => {
    if (offline || notKept !== 'retry') return;
    const timer = window.setTimeout(flush, RETRY_MS);
    return () => window.clearTimeout(timer);
  }, [offline, notKept, failures, flush]);

  return { fileMark, see, judge, settled, overruled, notKept: offline ? undefined : notKept };
}
