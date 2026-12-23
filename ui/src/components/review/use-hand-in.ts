import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { markKey } from '../../../../src/core/hand-in.ts';
import {
  fetchHandIn,
  type HandInView,
  postOpened,
  postReviewMark,
  REVIEW_MARKED,
} from '../../api.ts';
import { useAppAround } from '../../app/context.tsx';
import type { Evidence } from '../../types.ts';
import { countOf, type ItemFile, type Mark, markedItems, reviewOf } from './model.ts';

// An answer that is no hand-in (another server's) is never read as an empty one.
const isHandIn = (value: unknown): value is HandInView =>
  Array.isArray((value as HandInView | undefined)?.items);

// The state of a review that is not the screen's: the hand-in as the server reads it, pinned to
// the hand-off it was opened on (another, of any round or step, is only said, never swapped in),
// and what the person judged of each file, kept on the server for the desk and the phone. What the
// server answers is what stands: the person's own mark shows at once and gives way to the answer,
// or is taken back and said when it was not saved. The desk's review reads it, and so can the
// phone's.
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
  // The files whose mark was not saved.
  const [unsaved, setUnsaved] = useState<ReadonlySet<string>>(new Set());
  // The hand-off on the screen.
  const pinned = useRef<{ handoff: string } | undefined>(undefined);
  const [tries, setTries] = useState(0);
  const again = useCallback(() => setTries((n) => n + 1), []);
  // Read again when the files change or the server says something moved (another hand-off), and
  // when the window is come back to (a mark made on the phone).
  const files = evidence.map((e) => e.id).join(',');
  const moved = useAppAround()?.all;
  useEffect(() => {
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [again]);

  // Answers are applied in the order they were asked: an older one never covers a newer one.
  const asked = useRef(0);
  const applied = useRef(0);
  // The last reading of the hand-off on the screen, before it is drawn.
  const read = useRef<HandInView | undefined>(undefined);
  const latestRead = useCallback(() => read.current, []);
  const take = useCallback((latest: HandInView, n: number): boolean => {
    if (n < applied.current) return false;
    applied.current = n;
    const at = pinned.current;
    if (!at || latest.handoff === at.handoff) {
      pinned.current = { handoff: latest.handoff };
      read.current = latest;
      setHand(latest);
      setNewer(undefined);
    } else setNewer(latest);
    return true;
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: each of them only asks again
  useEffect(() => {
    if (!itemId) return;
    const stop = new AbortController();
    const n = ++asked.current;
    void (async () => {
      try {
        const latest = await fetchHandIn(itemId, stop.signal);
        if (stop.signal.aborted) return;
        if (!isHandIn(latest)) throw new Error('no hand-in');
        take(latest, n);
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

  // The writes go one at a time, so each answer holds the ones before it.
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef(new Map<string, number>());
  const round = hand?.round;
  const mark = useCallback(
    (files_: readonly ItemFile[], patch: Mark) => {
      if (round === undefined || files_.length === 0) return;
      const mine = files_.map((file) => {
        const key = markKey({ id: file.id, sha256: file.sha256 });
        const n = (latest.current.get(key) ?? 0) + 1;
        latest.current.set(key, n);
        return { file, key, n };
      });
      setLocal((was) => {
        const next = new Map(was);
        for (const { key } of mine) next.set(key, { ...was.get(key), ...patch });
        return next;
      });
      // The person's own word for a file gives way once nothing newer of it is on its way.
      const drop = (key: string, n: number) => {
        if (latest.current.get(key) !== n) return;
        setLocal((was) => {
          const next = new Map(was);
          next.delete(key);
          return next;
        });
      };
      const failedFor = (key: string, is: boolean) =>
        setUnsaved((was) => {
          if (was.has(key) === is) return was;
          const next = new Set(was);
          if (is) next.add(key);
          else next.delete(key);
          return next;
        });
      for (const { file, key, n } of mine) {
        writes.current = writes.current.then(async () => {
          const at = ++asked.current;
          try {
            const answer = await postReviewMark(itemId, { evidence: file.id, round, ...patch });
            failedFor(key, false);
            if (!isHandIn(answer)) return;
            // An answer older than what was read meanwhile says nothing more: it is read again,
            // and the word of before it goes with it.
            if (!take(answer, at)) again();
            drop(key, n);
          } catch {
            drop(key, n);
            failedFor(key, true);
          }
        });
      }
    },
    [itemId, round, take, again],
  );

  // A file of a diff too large to draw, downloaded: the person has it, as one opened in the reader.
  const got = useCallback(
    (id: number) => {
      void postOpened(itemId, id).then(
        () => {
          window.dispatchEvent(new Event(REVIEW_MARKED));
          again();
        },
        () => undefined,
      );
    },
    [itemId, again],
  );

  // Every mark sent has been answered.
  const settled = useCallback(() => writes.current.then(() => undefined), []);

  // Asks once more whether what is on the screen is still the newest hand-off: what an approval is
  // of. 'unknown' when the server could not be asked.
  const stillNewest = useCallback(async (): Promise<'same' | 'newer' | 'unknown'> => {
    const at = pinned.current;
    try {
      const n = ++asked.current;
      const now = await fetchHandIn(itemId, new AbortController().signal);
      if (!isHandIn(now)) return 'unknown';
      take(now, n);
      return !at || now.handoff === at.handoff ? 'same' : 'newer';
    } catch {
      return 'unknown';
    }
  }, [itemId, take]);

  // The newer hand-off, asked for: the review turns to it.
  const see = useCallback(() => {
    if (!newer) return;
    pinned.current = { handoff: newer.handoff };
    setHand(newer);
    setNewer(undefined);
  }, [newer]);

  return {
    hand,
    failed,
    retry: again,
    newer,
    see,
    review,
    marked,
    count,
    mark,
    got,
    settled,
    stillNewest,
    latestRead,
    unsaved: unsaved.size > 0,
  };
}
