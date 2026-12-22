import { useCallback, useEffect, useRef, useState } from 'react';
import { SURFACE_HEADER } from '../../../../../src/core/surface.ts';
import { apiUrl } from '../../../base.ts';
import { NONE, type ReviewItem, type Status } from '../model.ts';
import type { FilesOfHandIn } from '../views/use-hand-in.ts';

// What the person judged of each file, on the phone: the server's marks (shared with the desk), what
// is judged here on top, and each new mark written back. One not heard is written when the
// computer answers again.

type Mark = { evidence: number; seen?: boolean; verdict?: 'ok' | 'fix' | null; round: number };

// Every file of this round an item of the review stands for: a capture's sizes are several.
export const filesOf = (item: ReviewItem): number[] =>
  item.pairs ? item.pairs.flatMap((p) => (p.after ? [p.after.id] : [])) : [item.after.id];

export function useMarks(
  itemId: string,
  files: FilesOfHandIn | null,
  offline: boolean,
): {
  statusOf: (item: ReviewItem) => Status;
  mark: (item: ReviewItem, patch: Partial<Status>) => void;
} {
  const [own, setOwn] = useState<ReadonlyMap<string, Status>>(new Map());
  const ownRef = useRef(own);
  ownRef.current = own;
  // The writes not heard yet, the newest of each file.
  const waiting = useRef(new Map<number, Mark>());

  const statusOf = useCallback(
    (item: ReviewItem): Status => {
      const here = ownRef.current.get(item.key);
      if (here) return here;
      const marks = filesOf(item).map((id) => files?.get(id)?.mark);
      if (marks.length === 0 || marks.some((m) => !m)) return NONE;
      return {
        seen: marks.every((m) => m?.seen),
        verdict: marks.some((m) => m?.verdict === 'fix')
          ? 'fix'
          : marks.every((m) => m?.verdict === 'ok')
            ? 'ok'
            : null,
      };
    },
    [files],
  );

  const write = useCallback(
    async (mark: Mark) => {
      try {
        const response = await fetch(
          apiUrl(`/api/items/${encodeURIComponent(itemId)}/review-marks`),
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', [SURFACE_HEADER]: '1' },
            body: JSON.stringify(mark),
          },
        );
        // Heard, taken or refused: it does not go again.
        if (response.status < 500) waiting.current.delete(mark.evidence);
      } catch {
        // Kept for when the computer answers.
      }
    },
    [itemId],
  );

  const mark = useCallback(
    (item: ReviewItem, patch: Partial<Status>) => {
      const was = statusOf(item);
      const next = { ...was, ...patch };
      if (next.seen === was.seen && next.verdict === was.verdict) return;
      ownRef.current = new Map(ownRef.current).set(item.key, next);
      setOwn(ownRef.current);
      for (const evidence of filesOf(item)) {
        const sent: Mark = {
          evidence,
          seen: next.seen,
          ...('verdict' in patch ? { verdict: next.verdict } : {}),
          round: item.round,
        };
        const earlier = waiting.current.get(evidence);
        const merged = { ...earlier, ...sent };
        waiting.current.set(evidence, merged);
        if (!offline) void write(merged);
      }
    },
    [statusOf, offline, write],
  );

  useEffect(() => {
    if (offline) return;
    for (const pending of waiting.current.values()) void write(pending);
  }, [offline, write]);

  return { statusOf, mark };
}
