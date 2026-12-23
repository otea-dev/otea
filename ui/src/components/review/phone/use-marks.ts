import { useCallback, useEffect, useRef, useState } from 'react';
import { REVIEW_MARKED } from '../../../api.ts';
import {
  editMarks,
  holdMarks,
  marksKey,
  type Patch,
  samePatch,
  sendMark,
  takeLost,
  type Verdict,
  waitingMarks,
} from '../../../offline/marks-queue.ts';
import type { FilesOfHandIn } from '../views/use-hand-in.ts';

// What the person judged of each file, on the phone: the server's marks (shared with the desk) with
// what was done here laid over them, field by field. Only what was done here is written back, so a
// verdict given on the desk is never undone by a file being looked at. A write the computer has not
// taken is kept on the phone, through a closed review or a reload, and goes when it answers; one it
// refuses is taken back. One said on a hand-in that is no longer there lands nowhere and is said so.
// A write it took stands until the hand-in is read again. A verdict goes with
// the time of the one the person was looking at, so the computer never lets it replace a «needs a
// change» they had not seen. Which items are seen or to change is the desk's rule (model.ts).

export type FileMark = { seen: boolean; verdict: Verdict | null };
// Why a mark is not on the computer yet: it is tried again, or it was refused.
export type NotKept = 'retry' | 'refused';

const RETRY_MS = 3000;

export function useMarks({
  project,
  itemId,
  files,
  offline,
  round,
  handoff,
  onOverruled,
}: {
  project: string | undefined;
  itemId: string;
  files: FilesOfHandIn | null;
  offline: boolean;
  // The hand-in on the screen: its round and hand-off; none until it is read, and nothing is judged
  // then.
  round: number | undefined;
  handoff: string | undefined;
  // The computer kept a later «needs a change», or another hand-in is there: read it again.
  onOverruled: () => void;
}) {
  const key = marksKey(project, itemId);
  const [patches, setPatches] = useState<ReadonlyMap<number, Patch>>(() => waitingMarks(key));
  const patchesRef = useRef(patches);
  const [notKept, setNotKept] = useState<NotKept | undefined>(undefined);
  const [failures, setFailures] = useState(0);
  // The verdicts given on an earlier hand-in that were not saved, said while this review is open.
  const [lost, setLost] = useState(0);
  // The files whose verdict here gave way to the computer's, until they are judged again.
  const [overruled, setOverruled] = useState<ReadonlySet<number>>(new Set());
  // When the computer gave each verdict it took from here, until the hand-in says it.
  const taken = useRef(new Map<number, string | null>());
  const heard = useRef(onOverruled);
  heard.current = onOverruled;
  // The writes go one at a time.
  const writes = useRef<Promise<unknown>>(Promise.resolve());

  // While it is open this review sends its own; closed, they go from wherever the app is.
  useEffect(() => holdMarks(key), [key]);
  useEffect(() => {
    const gone = takeLost(project, itemId);
    if (gone > 0) setLost((n) => n + gone);
  }, [project, itemId]);

  const lay = useCallback((next: ReadonlyMap<number, Patch>) => {
    patchesRef.current = next;
    setPatches(next);
  }, []);

  // A new reading says what stands: only what has not gone yet is still laid over it.
  useEffect(() => {
    if (!files) return;
    taken.current.clear();
    const waiting = waitingMarks(key);
    const still = [...patchesRef.current].filter(([id]) => waiting.has(id));
    if (still.length < patchesRef.current.size) lay(new Map(still));
  }, [files, lay, key]);

  const fileMark = useCallback(
    (id: number): FileMark => {
      const server = files?.get(id)?.mark;
      const here = patches.get(id);
      const verdict = here?.verdict === undefined ? (server?.verdict ?? null) : here.verdict;
      return { seen: !!(here?.seen || server?.seen || verdict === 'ok'), verdict };
    },
    [files, patches],
  );

  const write = useCallback(
    (evidence: number) => {
      writes.current = writes.current.then(async () => {
        const patch = waitingMarks(key).get(evidence);
        if (!patch) return;
        const out = await sendMark(project, itemId, evidence, patch);
        // Not heard: it stays, said as waiting, and is tried again.
        if (out.kind === 'unheard') {
          if (!patch.held)
            editMarks(key, (waiting) => {
              const now = waiting.get(evidence);
              if (now) waiting.set(evidence, { ...now, held: true });
            });
          setNotKept('retry');
          setFailures((n) => n + 1);
          return;
        }
        if (out.kind === 'taken' && patch.verdict !== undefined) {
          const answer = out.answer as
            | { items?: { evidence: number; mark?: { verdictAt?: string } }[] }
            | undefined;
          const item = answer?.items?.find((i) => i.evidence === evidence);
          if (item) {
            const at = item.mark?.verdictAt ?? null;
            taken.current.set(evidence, at);
            // One given here while this one was on its way was given over it.
            editMarks(key, (waiting) => {
              const next = waiting.get(evidence);
              if (next && !samePatch(next, patch) && next.verdict !== undefined)
                waiting.set(evidence, { ...next, knownAt: at });
            });
          }
        }
        // Taken or refused, it does not go again (one done since waits for its own write).
        if (samePatch(waitingMarks(key).get(evidence), patch)) {
          editMarks(key, (waiting) => waiting.delete(evidence));
          if (out.kind !== 'taken') {
            const next = new Map(patchesRef.current);
            next.delete(evidence);
            lay(next);
          }
        }
        if (out.kind === 'moved') {
          if (patch.verdict !== undefined) setLost((n) => n + 1);
          heard.current();
        } else if (out.kind === 'overruled') {
          setOverruled((was) => new Set(was).add(evidence));
          heard.current();
        } else if (out.kind === 'refused') return setNotKept('refused');
        setNotKept((was) => (waitingMarks(key).size ? was : undefined));
        // What else counts what is left to see reads it again (the item's bar).
        window.dispatchEvent(new Event(REVIEW_MARKED));
      });
    },
    [project, itemId, key, lay],
  );

  const flush = useCallback(() => {
    for (const evidence of waitingMarks(key).keys()) write(evidence);
  }, [key, write]);

  const change = useCallback(
    (ids: readonly number[], patch: Pick<Patch, 'seen' | 'verdict'>) => {
      if (round === undefined) return;
      const on = { round, ...(handoff === undefined ? {} : { handoff }) };
      const next = new Map(patchesRef.current);
      let carried = 0;
      editMarks(key, (waiting) => {
        for (const id of ids) {
          const before = waiting.get(id);
          // Nothing said on another hand-in is carried onto this one.
          const was = before?.round === round && before.handoff === handoff ? before : undefined;
          if (!was && before?.verdict !== undefined && patch.verdict === undefined) carried += 1;
          // What the person was looking at: their own verdict still to go, else the computer's.
          const knownAt =
            was?.verdict !== undefined
              ? (was.knownAt ?? null)
              : taken.current.has(id)
                ? (taken.current.get(id) ?? null)
                : (files?.get(id)?.mark.verdictAt ?? null);
          const said = patch.verdict === undefined ? patch : { ...patch, knownAt };
          next.set(id, { ...next.get(id), ...said, ...on });
          waiting.set(id, { ...was, ...said, ...on, ...(offline ? { held: true as const } : {}) });
        }
      });
      if (carried > 0) setLost((n) => n + carried);
      if (patch.verdict !== undefined)
        setOverruled((now) => {
          if (!ids.some((id) => now.has(id))) return now;
          return new Set([...now].filter((id) => !ids.includes(id)));
        });
      lay(next);
      if (!offline) for (const id of ids) write(id);
    },
    [offline, write, round, handoff, key, lay, files],
  );

  // The files looked at, the ones not seen yet.
  const see = useCallback(
    (ids: readonly number[]) => {
      // Read from what was just done, not from the last drawing: a file is written as seen once.
      const unseen = ids.filter((id) => {
        const mark = files?.get(id)?.mark;
        return !(patchesRef.current.get(id)?.seen || mark?.seen || mark?.verdict === 'ok');
      });
      if (unseen.length > 0) change(unseen, { seen: true });
    },
    [files, change],
  );
  // An OK says the files were looked at. A change can be asked of one never on the screen, so it
  // says so only when it was (`seen`); a word taken back says nothing of that.
  const judge = useCallback(
    (ids: readonly number[], verdict: Verdict | null, seen = verdict === 'ok') =>
      change(ids, seen && verdict ? { seen, verdict } : { verdict }),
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

  return {
    fileMark,
    see,
    judge,
    settled,
    overruled,
    lost,
    notKept: offline ? undefined : notKept,
  };
}
