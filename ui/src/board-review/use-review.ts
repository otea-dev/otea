import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../app/context.tsx';
import { fetchReview, type PhoneReview, type PhoneWhy, type ReviewRead } from './api.ts';
import { sinceRead, stampsOf } from './model.ts';

// The draft the person reads, and whether it is still the draft. The page reads the board an agent
// handed in once and keeps that reading: the stamp of every board in it is what a publish sends. The
// project's change feed reads it again; a read that differs is `changed`, and the person decides
// when to read the new one (`reread`): nothing they read is swapped under them.

export type Review =
  | { status: 'loading' }
  | { status: 'failed'; message: string; retry: () => void }
  // Nothing for the phone to publish (a board drawn on the computer, a draft nobody handed in…).
  | { status: 'closed'; why: PhoneWhy }
  | {
      status: 'reading';
      read: ReviewRead;
      // The draft changed since `read`; `how` says whether they found out reading or tapping.
      changed: boolean;
      how: 'live' | 'tap';
      // What changed since what they read, after reading again; null when they did not.
      since: string[] | null;
      // A publish was refused because the draft had changed: the page says so from here on.
      refused: () => void;
      reread: () => void;
      // The draft the next reading would show (when `changed`).
      latest: ReviewRead | null;
    };

export function useReview(board: string, on = true): Review {
  const app = useApp();
  const [latest, setLatest] = useState<PhoneReview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [read, setRead] = useState<ReviewRead | null>(null);
  const [tap, setTap] = useState(false);
  const [since, setSince] = useState<string[] | null>(null);
  const [again, setAgain] = useState(0);
  const latestRef = useRef<PhoneReview | null>(null);
  latestRef.current = latest;
  const readRef = useRef<ReviewRead | null>(null);
  readRef.current = read;

  // biome-ignore lint/correctness/useExhaustiveDependencies: read again whenever the project changes
  useEffect(() => {
    if (!on) return;
    let alive = true;
    fetchReview(board).then(
      (review) => {
        if (!alive) return;
        setFailed(null);
        setLatest(review);
        if (review.ok) setRead((was) => was ?? review);
      },
      (error: unknown) => {
        if (alive) setFailed(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      alive = false;
    };
  }, [board, on, app.version, again]);

  const retry = useCallback(() => setAgain((n) => n + 1), []);
  const refused = useCallback(() => {
    setTap(true);
    setAgain((n) => n + 1);
  }, []);
  const reread = useCallback(() => {
    const next = latestRef.current;
    const was = readRef.current;
    if (!next?.ok) return;
    setSince(was ? sinceRead(was.boards, next.boards) : null);
    setRead(next);
    setTap(false);
  }, []);

  if (read) {
    const newest = latest?.ok ? latest : null;
    // A draft that was there and is not (published on the computer, discarded) is a change too.
    const changed =
      latest !== null && (!latest.ok || stampsOf(latest.boards) !== stampsOf(read.boards));
    return {
      status: 'reading',
      read,
      changed,
      how: tap ? 'tap' : 'live',
      since,
      refused,
      reread,
      latest: newest,
    };
  }
  if (latest && !latest.ok) return { status: 'closed', why: latest.why };
  if (failed !== null) return { status: 'failed', message: failed, retry };
  return { status: 'loading' };
}
