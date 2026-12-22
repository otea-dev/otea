import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { markKey, type Verdict } from '../../../../src/core/hand-in.ts';
import { fetchHandIn, type HandInView, postReviewMark } from '../../api.ts';
import { useAppAround } from '../../app/context.tsx';
import type { Evidence } from '../../types.ts';
import { countOf, type ItemFile, type Mark, markedItems, reviewOf } from './model.ts';

// The state of a review that is not the screen's: the hand-in as the server reads it, pinned to the
// round it was opened on (a newer one is only said, never swapped in), and what the person judged of
// each file, kept on the server for the desk and the phone. The desk's review reads it, and so can
// the phone's.
export function useHandIn({
  itemId,
  evidence,
  wanted,
}: {
  itemId: string;
  evidence: readonly Evidence[];
  wanted: number | undefined;
}) {
  const [hand, setHand] = useState<HandInView | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [newer, setNewer] = useState<HandInView | undefined>(undefined);
  const [local, setLocal] = useState<Map<string, Mark>>(new Map());
  const [unsaved, setUnsaved] = useState(false);
  const pinned = useRef<number | undefined>(undefined);
  const [tries, setTries] = useState(0);
  // Read again when the files change or the server says something moved (a new round, a mark made
  // on the phone).
  const files = evidence.map((e) => e.id).join(',');
  const moved = useAppAround()?.all;
  // biome-ignore lint/correctness/useExhaustiveDependencies: each of them only asks again
  useEffect(() => {
    if (!itemId) return;
    const stop = new AbortController();
    void (async () => {
      try {
        const latest = await fetchHandIn(itemId, stop.signal);
        if (stop.signal.aborted) return;
        // An answer that is no hand-in (another server's) is not read as an empty one.
        if (!Array.isArray(latest?.items)) throw new Error('no hand-in');
        const at = pinned.current;
        if (at === undefined || latest.round === at) {
          pinned.current = latest.round;
          setHand(latest);
          setNewer(undefined);
        } else setNewer(latest);
        setFailed(false);
      } catch {
        if (!stop.signal.aborted) setFailed(true);
      }
    })();
    return () => stop.abort();
  }, [itemId, files, moved, tries]);

  const review = useMemo(() => reviewOf(hand, evidence, wanted), [hand, evidence, wanted]);
  const marked = useMemo(() => markedItems(hand, local), [hand, local]);
  const count = useMemo(() => countOf(marked), [marked]);

  // What the person just did shows at once; the server is told, and a refusal is said.
  const round = hand?.round;
  const mark = useCallback(
    (files_: readonly ItemFile[], patch: Mark) => {
      if (round === undefined || files_.length === 0) return;
      setLocal((was) => {
        const next = new Map(was);
        for (const file of files_) {
          const key = markKey({ id: file.id, sha256: file.sha256 });
          next.set(key, { ...was.get(key), ...patch });
        }
        return next;
      });
      for (const file of files_)
        postReviewMark(itemId, { evidence: file.id, round, ...patch }).then(
          () => setUnsaved(false),
          () => setUnsaved(true),
        );
    },
    [itemId, round],
  );

  const verdicts = useCallback(
    (): { evidence: number; verdict: Verdict }[] =>
      marked.flatMap((h) =>
        h.mark.verdict ? [{ evidence: h.evidence, verdict: h.mark.verdict }] : [],
      ),
    [marked],
  );

  // The newer round, asked for: the review turns to it.
  const see = useCallback(() => {
    if (!newer) return;
    pinned.current = newer.round;
    setHand(newer);
    setNewer(undefined);
  }, [newer]);

  return {
    hand,
    failed,
    retry: useCallback(() => setTries((n) => n + 1), []),
    ready: newer?.round,
    see,
    review,
    marked,
    count,
    mark,
    verdicts,
    unsaved,
  };
}
