import { useCallback, useEffect, useRef, useState } from 'react';
import { SURFACE_HEADER } from '../../../../../src/core/surface.ts';
import { apiUrl } from '../../../base.ts';
import type { ReviewItem, Status } from '../model.ts';
import type { FilesOfHandIn } from '../views/use-hand-in.ts';

// What the person judged of each file, on the phone: the server's marks (shared with the desk) with
// what was done here laid over them, field by field. Only what was done here is written back, so a
// verdict given on the desk is never undone by a file being looked at. A write not heard goes when
// the computer answers again.

type Verdict = 'ok' | 'fix';
// What was done here to a file; a field not touched is the server's.
type Patch = { seen?: true; verdict?: Verdict | null };
export type FileMark = { seen: boolean; verdict: Verdict | null };

// Every file of this round an item of the review stands for: a capture's sizes are several.
export const filesOf = (item: ReviewItem): number[] =>
  item.pairs ? item.pairs.flatMap((p) => (p.after ? [p.after.id] : [])) : [item.after.id];

export function useMarks(
  itemId: string,
  files: FilesOfHandIn | null,
  offline: boolean,
  round: number,
) {
  const [patches, setPatches] = useState<ReadonlyMap<number, Patch>>(new Map());
  const patchesRef = useRef(patches);
  // The writes not heard yet, what was done to each file.
  const waiting = useRef(new Map<number, Patch>());

  const fileMark = useCallback(
    (id: number): FileMark => {
      const server = files?.get(id)?.mark;
      const here = patches.get(id);
      const verdict = here?.verdict === undefined ? (server?.verdict ?? null) : here.verdict;
      return { seen: !!(here?.seen || server?.seen || verdict), verdict };
    },
    [files, patches],
  );

  // An item is seen when all its files are; it wants a change when one does, and is good when every
  // file seen of it was said to be.
  const statusOf = useCallback(
    (item: ReviewItem): Status => {
      const marks = filesOf(item).map(fileMark);
      const looked = marks.filter((m) => m.seen);
      return {
        seen: looked.length === marks.length,
        verdict: marks.some((m) => m.verdict === 'fix')
          ? 'fix'
          : looked.length > 0 && looked.every((m) => m.verdict === 'ok')
            ? 'ok'
            : null,
      };
    },
    [fileMark],
  );

  const write = useCallback(
    async (evidence: number, patch: Patch) => {
      try {
        const response = await fetch(
          apiUrl(`/api/items/${encodeURIComponent(itemId)}/review-marks`),
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', [SURFACE_HEADER]: '1' },
            body: JSON.stringify({ evidence, ...patch, round }),
          },
        );
        // Heard, taken or refused: it does not go again (one done since waits for its own write).
        if (response.status < 500 && waiting.current.get(evidence) === patch) {
          waiting.current.delete(evidence);
        }
      } catch {
        // Kept for when the computer answers.
      }
    },
    [itemId, round],
  );

  const change = useCallback(
    (ids: readonly number[], patch: Patch) => {
      const next = new Map(patchesRef.current);
      for (const id of ids) {
        next.set(id, { ...next.get(id), ...patch });
        const out = { ...waiting.current.get(id), ...patch };
        waiting.current.set(id, out);
        if (!offline) void write(id, out);
      }
      patchesRef.current = next;
      setPatches(next);
    },
    [offline, write],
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

  useEffect(() => {
    if (offline) return;
    for (const [evidence, patch] of waiting.current) void write(evidence, patch);
  }, [offline, write]);

  return { fileMark, statusOf, see, judge };
}
