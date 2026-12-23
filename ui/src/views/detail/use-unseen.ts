import { useEffect, useState } from 'react';
import { fetchHandIn, REVIEW_MARKED } from '../../api.ts';
import { useAppAround } from '../../app/context.tsx';

type Count = { item: string; unopened: number; total: number; flagged: number; unshown?: number };

// What is left to see of the round under review and what was marked «needs a change», as the server
// reads the hand-in (the review and `otea show` say the same count): the item's bar reads it and never
// counts its own. Undefined while it is not read and where it cannot be. `stamp` changes when
// something that may move it happened.
export function useUnseen(
  item: string,
  wanted: boolean,
  stamp: string,
): { unopened: number; total: number; flagged: number; unshown?: number } | undefined {
  const [count, setCount] = useState<Count | undefined>(undefined);
  const [marks, setMarks] = useState(0);
  // Anything the server says changed, a mark made on another device too.
  const version = useAppAround()?.version;
  useEffect(() => {
    const again = () => setMarks((n) => n + 1);
    window.addEventListener(REVIEW_MARKED, again);
    window.addEventListener('focus', again);
    return () => {
      window.removeEventListener(REVIEW_MARKED, again);
      window.removeEventListener('focus', again);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each of them only asks again
  useEffect(() => {
    if (!wanted) return;
    const stop = new AbortController();
    fetchHandIn(item, stop.signal).then(
      (hand) => {
        const progress = hand?.progress;
        if (stop.signal.aborted) return;
        setCount(
          progress
            ? {
                item,
                unopened: progress.unseen,
                total: progress.total,
                flagged: progress.fix ?? 0,
                ...(progress.unshown ? { unshown: progress.unshown } : {}),
              }
            : undefined,
        );
      },
      () => {
        if (!stop.signal.aborted) setCount(undefined);
      },
    );
    return () => stop.abort();
  }, [item, wanted, stamp, marks, version]);
  return wanted && count?.item === item ? count : undefined;
}
