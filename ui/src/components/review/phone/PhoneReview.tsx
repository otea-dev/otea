import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import type { Place as TypedPlace } from '../../../../../src/core/note-place.ts';
import { postSendBack, refusalOf } from '../../../api.ts';
import { useAppAround } from '../../../app/context.tsx';
import { viewportOf } from '../../../evidence.ts';
import { t } from '../../../i18n/i18n.ts';
import { useEscape } from '../../../kit/escape.ts';
import { Icon } from '../../../kit/Icon.tsx';
import { reduced } from '../../../motion/reduced.ts';
import { captureId, type QueuedCapture } from '../../../offline/capture-queue.ts';
import { discard, flushQueue, useQueue } from '../../../offline/queue-store.ts';
import { holdBackOnPhone } from '../../../phone/back.ts';
import { useKeyboardInset } from '../../../phone/CaptureSheet.tsx';
import type { Evidence } from '../../../types.ts';
import type { ReaderDecide, ReaderNote } from '../../evidence/EvidenceViewer.tsx';
import type { ReaderPick } from '../../evidence/reader-pick.ts';
import { type Asked, askLine, judgePress, type Left } from '../approve.ts';
import { askAbout } from '../ask-about.ts';
import { Blind } from '../Blind.tsx';
import { type Focus, type ReviewApi, ReviewContext } from '../context.tsx';
import { ItemBody } from '../ItemBody.tsx';
import {
  countOf,
  itemOfFile,
  notesShown,
  type ReviewItem,
  roundsOf,
  statusOf,
  walk,
} from '../model.ts';
import {
  type Anchor,
  anchorFrom,
  anchorOfPick,
  anchorWord,
  noteAnchor,
  type ReviewNote,
} from '../notes.ts';
import { ICON, stateWord, useOlderRound } from '../Rail.tsx';
import { forgetDrafts, useDrafts, useUnsentIn } from '../unsent.ts';
import { useHandIn } from '../use-hand-in.ts';
import { rv } from '../words.ts';
import { mv } from '../words-media.ts';
import { leaveReviewNote } from './note-queue.ts';
import { useMarks } from './use-marks.ts';

// The review of a hand-in on a phone: one file at a time, its view filling the screen (pinch, pan and
// double-tap), with the verdicts, the notes and the decision under the thumb. What it reads, counts
// and sends is the desk review's (useHandIn, model.ts, approve.ts, the send-back route). A file is
// seen once its view drew it and it stayed there. A note is left as it is saved; with no connection it
// waits in the phone's queue and says so. Approving and sending back are not offered with no
// connection, as the page does not.

export type PhoneReviewProps = {
  open: boolean;
  onClose: () => void;
  // The files of the item, and the place among them of the one it opens on.
  files: readonly Evidence[];
  at: number;
  onAt?: ((at: number) => void) | undefined;
  // The page's own decision.
  decide?: ReaderDecide | undefined;
  // The round waits for the person's word on its files, though no move can be made from here (with
  // no connection): what is judged is kept on the phone and goes when the computer answers.
  judges?: boolean | undefined;
  // The person's notes already left, and how one of the review still open is taken back.
  note?:
    | (Pick<ReaderNote, 'left' | 'pending' | 'onWithdraw' | 'onEdit' | 'agent'> &
        Partial<Pick<ReaderNote, 'onSend'>>)
    | undefined;
  // Whether a note can be left (when offline, into the queue).
  canNote: boolean;
  offline?: boolean | undefined;
  // The project's identity, so a queued note goes where it was written.
  project?: string | undefined;
  // A file of no kind the review draws. While it loads it says so (`aria-busy`), and a failure is a
  // `role="alert"`: neither counts as seen.
  renderFile: (file: Evidence) => ReactNode;
  // A file was drawn and stayed on the screen.
  onSeen?: ((evidence: number) => void) | undefined;
  // A line or a node picked on the page, and whether to write a note on it.
  start?: ReaderPick | undefined;
  write?: boolean | undefined;
};

// How often the view is looked at for what it drew; a file drawn twice running has been seen.
const LOOK_MS = 300;
// How long a question beside Aprobar stands before it settles.
const ASK_MS = 6000;

type Said = { id: string; state: 'sent' | 'queued' };
type Place = { item: ReviewItem; evidence: Evidence; anchor: Anchor };
// The box a note is written in: where it goes, and the id it is sent under.
// `edit`: a note not sent yet whose words are being changed, one on the item or one in the queue.
type Composer = Place & {
  target: string;
  id: string;
  edit?: { text: string; note?: number; capture?: string };
};
// What is written in a box and not sent yet; `tried` is what was last sent under its id, and
// `wrote` the hand-off it was written on.
// `ask` is a question not sent: no note, so no send-back takes it.
type Draft = Composer & { text: string; tried?: string; wrote?: string | undefined; ask?: true };

const targetOf = ({ item, evidence, anchor }: Place) =>
  `${item.key}:${evidence.id}:${JSON.stringify(anchor)}`;
// By the file's name and the place, so the next round's card still shows it.
const askKey = (file: Evidence, anchor: Anchor) => `ask:${file.filename}:${JSON.stringify(anchor)}`;

// A sheet takes the focus as it opens and gives it back where it was.
function useGivenFocus(take: RefObject<HTMLElement | null>) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: on opening and closing only
  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    take.current?.focus({ preventScroll: true });
    return () => {
      const back = opener?.isConnected ? opener : document.querySelector<HTMLElement>('.rvp');
      back?.focus({ preventScroll: true });
    };
  }, []);
}

// Android's Back closes what is open on top, not the review under it.
function useBack(on: boolean, onBack: () => void) {
  const latest = useRef(onBack);
  latest.current = onBack;
  useEffect(() => (on ? holdBackOnPhone(() => latest.current()) : undefined), [on]);
}

export function PhoneReview(props: PhoneReviewProps) {
  if (!props.open) return null;
  return createPortal(<Body {...props} />, document.body);
}

function Body({
  onClose,
  files,
  at,
  onAt,
  decide,
  judges,
  note,
  canNote,
  offline = false,
  project,
  renderFile,
  onSeen,
  start,
  write,
}: PhoneReviewProps) {
  const app = useAppAround();
  const task = files[0]?.itemId ?? '';
  const [startFile] = useState(() => files[at]?.id);
  const data = useHandIn({ itemId: task, evidence: files, wanted: startFile });
  const { review, hand, newer } = data;
  const olderRound = useOlderRound(review);
  const list = useMemo(() => [...review.changed, ...review.folded, ...review.others], [review]);
  const [currentFile, setCurrentFile] = useState(startFile);
  const current = itemOfFile(review, currentFile) ?? review.changed[0] ?? list[0];
  // The thumb walks the round; the item's other files are walked only from one of them.
  const round = [...review.changed, ...review.folded];
  const walked = current && round.includes(current) ? round : list;
  const index = current ? walked.indexOf(current) : -1;
  const roundFiles = useMemo(
    () => new Set([...review.changed, ...review.folded].flatMap((i) => i.files.map((f) => f.id))),
    [review],
  );

  // ---- what was judged ----
  const server = useMemo(
    () => (hand ? new Map(hand.items.map((i) => [i.evidence, i])) : null),
    [hand],
  );
  const marks = useMarks({
    project,
    itemId: task,
    files: server,
    offline,
    round: hand?.round,
    onOverruled: data.retry,
  });
  const { fileMark, see, judge } = marks;
  const marked = useMemo(
    () => (hand?.items ?? []).map((i) => ({ ...i, mark: { ...i.mark, ...fileMark(i.evidence) } })),
    [hand, fileMark],
  );
  const status = useCallback((item: ReviewItem) => statusOf(item, marked), [marked]);
  // The one count of every surface (core/hand-in.ts).
  const count = countOf(marked);

  // ---- what is on the screen ----
  // The files drawn right now, by how many views hold each.
  const drawn = useRef(new Map<number, number>());
  const showing = useCallback((id: number) => {
    drawn.current.set(id, (drawn.current.get(id) ?? 0) + 1);
    return () => {
      const left = (drawn.current.get(id) ?? 1) - 1;
      if (left > 0) drawn.current.set(id, left);
      else drawn.current.delete(id);
    };
  }, []);
  // Those that stayed there.
  const [stood, setStood] = useState<ReadonlySet<number>>(new Set());

  // ---- notes ----
  const [local, setLocal] = useState<ReviewNote[]>([]);
  // How each note written here went, by its id (below zero: never one of the server's).
  const [went, setWent] = useState<ReadonlyMap<number, Said>>(new Map());
  const nextNote = useRef(0);
  const [composer, setComposer] = useState<Composer | null>(null);
  // Words typed and not sent are kept while the page lives, through a review closed and opened again.
  const [drafts, setDrafts] = useDrafts<Draft>(project, task);
  const left = note?.left;
  const isPending = note?.pending;
  const kept = useMemo(
    () => notesShown(review, files, left, isPending, !!decide),
    [review, files, left, isPending, decide],
  );
  const { captures } = useQueue();
  const queuedOf = (noteId: number) => {
    const said = went.get(noteId);
    return said?.state === 'queued' ? captures.find((c) => c.id === said.id) : undefined;
  };
  // What was written here, until the page reads it back: then the page's note is the only one, so a
  // change or a taking back of it leaves no copy. Each note read answers for one written here.
  const claimed = useRef(new Set<number>());
  const readBack = new Map<number, number>();
  for (const l of local) {
    if (queuedOf(l.id)) continue;
    const same = kept.findLast(
      (k) =>
        !claimed.current.has(k.id) &&
        ![...readBack.values()].includes(k.id) &&
        k.evidence === l.evidence &&
        k.text.trim() === l.text.trim(),
    );
    if (same) readBack.set(l.id, same.id);
  }
  useLayoutEffect(() => {
    if (readBack.size === 0) return;
    for (const id of readBack.values()) claimed.current.add(id);
    setLocal((was) => was.filter((n) => !readBack.has(n.id)));
  });
  const notes = [...kept, ...local.filter((l) => !readBack.has(l.id))];
  // What of this item still waits in the phone's queue for this project, a reload between or not.
  const inQueue = captures.filter((c) => c.review?.item === task && c.project === project);
  const waiting = inQueue.filter((c) => c.refused === undefined);
  // Refused by the computer: read as the item page reads them.
  const { refused } = useUnsentIn(project, task);
  // The ones written before this page was opened.
  const earlierQueued = inQueue.filter((c) => ![...went.values()].some((s) => s.id === c.id));
  // Words that would be a note: the desk's change of one already left, kept with them, is not.
  const unsent = [...drafts.values()].filter((d) => !d.edit && !d.ask && d.text.trim() !== '');
  const questions = [...drafts.values()].filter(
    (d) => d.ask && review.items.some((i) => i.after.filename === d.evidence.filename),
  ).length;
  const present = notes.filter((n) => !n.earlier);
  const notesCount = present.length + earlierQueued.length + unsent.length;

  const [sheet, setSheet] = useState<'list' | 'notes' | 'to' | null>(null);
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const [focus, setFocus] = useState<Focus | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [stopped, setStopped] = useState<'newer' | 'unknown' | undefined>(undefined);
  const [notDrawn, setNotDrawn] = useState<string | undefined>(undefined);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const held = useRef(false);
  const keyboard = useKeyboardInset(true);

  const go = useCallback((to: ReviewItem | null | undefined) => {
    if (!to) return;
    setCurrentFile(to.after.id);
    setFocus(null);
    setSheet(null);
    setRefusal(null);
    setNotDrawn(undefined);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: on each file shown
  useEffect(() => {
    if (current) onAt?.(files.findIndex((f) => f.id === current.after.id));
  }, [current?.after.id]);

  // A file is seen once its view drew it and it stayed, with nothing lying over it.
  const look = useRef<(ids: number[]) => void>(() => undefined);
  look.current = (ids) => {
    see(ids.filter((id) => roundFiles.has(id)));
    const fresh = ids.filter((id) => !stood.has(id));
    if (fresh.length === 0) return;
    setStood((was) => new Set([...was, ...fresh]));
    for (const id of fresh) onSeen?.(id);
  };
  const covered = !!composer || !!sheet;
  // biome-ignore lint/correctness/useExhaustiveDependencies: from the start on each file shown
  useEffect(() => {
    if (covered) return;
    let last: number[] = [];
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      const now = [...drawn.current.keys()];
      look.current(now.filter((id) => last.includes(id)));
      last = now;
    }, LOOK_MS);
    return () => window.clearInterval(timer);
  }, [current?.key, covered]);

  const close = useRef(onClose);
  close.current = onClose;
  useBack(true, () => close.current());
  useBack(!!sheet, () => setSheet(null));
  useBack(!!composer, () => setComposer(null));
  useEscape(true, 'dialog', () => {
    if (composer) setComposer(null);
    else if (sheet) setSheet(null);
    else close.current();
  });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);

  // ---- judging ----
  const judging = !!decide || !!judges;
  // What a verdict is said of: the files drawn now or seen before. What was never on the screen
  // cannot be called good.
  const lookedAt = (item: ReviewItem) =>
    item.files.map((f) => f.id).filter((id) => drawn.current.has(id) || fileMark(id).seen);
  const ok = () => {
    if (!current) return;
    const ids = lookedAt(current);
    if (ids.length === 0) return setNotDrawn(current.key);
    setNotDrawn(undefined);
    const on = ids.every((id) => fileMark(id).verdict === 'ok');
    judge(ids, on ? null : 'ok');
    // With sizes still to see, it stays.
    if (on || current.files.some((f) => !ids.includes(f.id))) return;
    const next = walk(review, status, current.key, 1);
    if (next && !status(next).seen) window.setTimeout(() => go(next), reduced() ? 0 : 380);
  };
  const fix = () => {
    if (!current) return;
    setNotDrawn(undefined);
    // A file that could not be read can still be said to need a change.
    const looked = lookedAt(current);
    const ids = looked.length > 0 ? looked : current.files.map((f) => f.id);
    const on = ids.every((id) => fileMark(id).verdict === 'fix');
    judge(ids, on ? null : 'fix');
    if (!on && !present.some((n) => n.item === current.key)) {
      openNote({ item: current, evidence: current.after, anchor: { t: 'item' } });
    }
  };

  // ---- writing a note ----
  // Where no round keeps a note, the review keeps it and sends it as the words of the send-back.
  const asReason = !!decide?.back?.asReason;
  const openNote = (place: Place) => {
    if (!canNote && !asReason) return setRefusal(mv('phone.cannotNote'));
    const target = targetOf(place);
    setSheet(null);
    setComposer({ ...place, target, id: drafts.get(target)?.id ?? captureId() });
  };
  const openEdit = (place: Place, edit: NonNullable<Composer['edit']>) => {
    setSheet(null);
    setComposer({ ...place, target: `edit:${edit.note ?? edit.capture}`, id: captureId(), edit });
  };
  // Words being written are kept as a draft; the change of a note already left is not one.
  const keep = (box: Composer, text: string) => {
    if (box.edit) return;
    setDrafts((all) => {
      if (text === '') all.delete(box.target);
      else {
        const was = all.get(box.target);
        all.set(box.target, { ...was, ...box, text, wrote: was?.wrote ?? hand?.handoff });
      }
    });
  };
  // Written before the hand-off on the screen arrived.
  const older = (d: Draft | undefined) =>
    d?.wrote !== undefined && hand?.handoff !== undefined && d.wrote !== hand.handoff;
  const drop = (target: string) => setDrafts((all) => void all.delete(target));

  const leave = (box: Composer, text: string, id: string) =>
    leaveReviewNote(
      {
        item: task,
        text,
        anchor: noteAnchor(box.evidence.id, box.anchor, roundsOf(box.item)),
      },
      { id, project, offline },
    );
  const said = (box: Composer, text: string, state: Said) => {
    nextNote.current -= 1;
    const noteId = nextNote.current;
    setLocal((was) => [
      ...was,
      {
        id: noteId,
        item: box.item.key,
        evidence: box.evidence.id,
        anchor: box.anchor,
        text,
        pending: true,
      },
    ]);
    setWent((was) => new Map(was).set(noteId, state));
  };
  // One id for a note however often it is sent; other words after a try are another note.
  const idFor = (draft: Draft | undefined, text: string, id: string) =>
    draft?.tried !== undefined && draft.tried !== text ? captureId() : id;

  const save = async (text: string): Promise<string | null> => {
    if (!composer) return null;
    const { target, edit } = composer;
    if (edit?.note !== undefined) {
      if (!(await note?.onEdit?.(edit.note, text))) return rv('notes.failed');
      setComposer(null);
      return null;
    }
    // A note in the queue changed: the one kept there goes, and this one is left in its place.
    if (edit?.capture !== undefined) {
      const old = edit.capture;
      await discard(old);
      const gone = [...went].filter(([, s]) => s.id === old).map(([noteId]) => noteId);
      setLocal((was) => was.filter((n) => !gone.includes(n.id)));
    }
    if (asReason) {
      keep(composer, text);
      setComposer(null);
      return null;
    }
    const id = idFor(drafts.get(target), text, composer.id);
    const sending = { ...composer, id };
    setComposer(sending);
    setDrafts((all) => {
      const wrote = all.get(target)?.wrote ?? hand?.handoff;
      all.set(target, { ...sending, text, tried: text, wrote });
    });
    const left = await leave(sending, text, id);
    if (left.kind === 'refused') return mv('phone.refused', { message: left.message });
    if (left.kind === 'failed') {
      return mv(left.why === 'full' ? 'phone.queueFull' : 'phone.noQueue');
    }
    said(sending, text, { id, state: left.kind });
    drop(target);
    see([sending.evidence.id].filter((e) => roundFiles.has(e)));
    setComposer(null);
    return null;
  };

  // A line or a node picked on the page, to write a note on: the box opens on it.
  const wroteOnStart = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the hand-in is read
  useEffect(() => {
    if (!write || !start || wroteOnStart.current || !current || !review.loaded) return;
    wroteOnStart.current = true;
    openNote({
      item: current,
      evidence: current.after,
      anchor: anchorOfPick(start, roundsOf(current)),
    });
  }, [write, start, current?.key, review.loaded]);
  // A note's cite or a proof chip on the page: the review opens at its place.
  const cited = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the hand-in is read
  useEffect(() => {
    if (write || !start || cited.current || !current || !(review.loaded || data.failed)) return;
    cited.current = true;
    const anchor = anchorOfPick(start, roundsOf(current));
    if (anchor.t !== 'item') setFocus({ anchor });
  }, [write, start, current?.key, review.loaded, data.failed]);

  const api: ReviewApi = {
    phone: true,
    pin: (item, evidence, anchor) => openNote({ item, evidence, anchor }),
    notesOf: (item) => notes.filter((n) => n.item === item.key),
    // A phone only looks, asks and notes: it proposes no change to a diagram.
    ask: askAbout({
      item: task,
      note: note?.onSend && !offline ? (note as ReaderNote) : undefined,
      words: (_, evidence, anchor) => drafts.get(askKey(evidence, anchor))?.text ?? '',
      keep: (item, evidence, anchor, text) =>
        setDrafts((all) => {
          const target = askKey(evidence, anchor);
          if (text.trim()) {
            all.set(target, { item, evidence, anchor, target, id: target, ask: true, text });
          } else all.delete(target);
        }),
    }),
    draft: composer ? { item: composer.item.key, anchor: composer.anchor } : null,
    size: (item, label) =>
      setSizes((was) => (was[item.key] === label ? was : { ...was, [item.key]: label })),
    showing,
    unseen: (id) => marked.some((h) => h.evidence === id && h.changed && !h.mark.seen),
    renderFile,
    focus,
    startFile,
  };

  // ---- the decision ----
  const approval = decide?.approve;
  const back = decide?.back;
  // The comments the send-back takes, counted as the desk counts them: those on the item still to go
  // with it, and those sent from here not read back yet. What waits in the queue is counted apart.
  const comments = present.filter((n) => n.pending && queuedOf(n.id) === undefined).length;
  const flagged = [...review.changed, ...review.folded].filter((i) => status(i).verdict === 'fix');
  const bare = flagged.filter(
    (i) =>
      !present.some((n) => n.item === i.key) &&
      !unsent.some((d) => d.item.key === i.key) &&
      !earlierQueued.some((c) => i.files.some((f) => f.id === c.review?.anchor?.evidence)),
  );
  const total = comments + waiting.length + unsent.length + bare.length;
  const takes = !!(back?.direct || back?.targets || back?.to);
  const what: Left = {
    unseen: count.unseen,
    total: count.total,
    flagged: flagged.length,
    notes: comments + waiting.length + unsent.length + refused,
    questions,
    ...(hand ? {} : { unread: true }),
  };
  const ask = asked && approval ? askLine(what, approval.ask, approval.label) : null;
  // A question stands only for what it was asked about, and settles by itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each of them unsettles the question
  useEffect(
    () => setAsked(null),
    [what.flagged, what.notes, questions, newer?.handoff, hand?.handoff, decide?.warn],
  );
  useEffect(() => {
    if (!asked) return;
    const timer = window.setTimeout(() => setAsked(null), ASK_MS);
    return () => window.clearTimeout(timer);
  }, [asked]);
  const nextRound =
    !!newer &&
    !!hand &&
    newer.round > hand.round &&
    newer.handoff.split(':')[0] === hand.handoff?.split(':')[0];

  // What waited in the queue goes before the word is given: how many could not.
  const stuckInQueue = async (): Promise<number> => {
    if (waiting.length === 0) return 0;
    const out = await flushQueue()?.catch(() => undefined);
    const gone = new Set(out?.made.map((m) => m.capture.id));
    return waiting.filter((c) => !gone.has(c.id)).length;
  };

  // Words typed and not saved stay on the item as notes of the round: approving loses none of them.
  // How many of them had to wait in the queue, or undefined when one could not be kept at all.
  const keepTyped = async (): Promise<number | undefined> => {
    if (asReason) return 0;
    let queued = 0;
    for (const d of unsent) {
      const text = d.text.trim();
      const id = idFor(d, text, d.id);
      const left = await leave(d, text, id);
      if (left.kind === 'refused' || left.kind === 'failed') return undefined;
      if (left.kind === 'queued') queued += 1;
      said(d, text, { id, state: left.kind });
      drop(d.target);
    }
    return queued;
  };

  const approving = useRef(false);
  const approveNow = async () => {
    if (!approval || approving.current) return;
    approving.current = true;
    setBusy(true);
    setStopped(undefined);
    setRefusal(null);
    try {
      // What is approved is what was looked at: the marks go first, then the hand-off is asked for
      // once more.
      await marks.settled();
      const still = await data.stillNewest();
      if (still !== 'same') {
        setAsked(null);
        setStopped(still);
        return;
      }
      // Marked to change since this screen was drawn, on the desk: nothing is approved over it.
      const flaggedSince = data
        .latestRead()
        ?.items.some((i) => i.mark.verdict === 'fix' && fileMark(i.evidence).verdict !== 'fix');
      if (flaggedSince) {
        setAsked(null);
        setRefusal(mv('phone.flaggedSince'));
        return;
      }
      const stuck = await stuckInQueue();
      const queued = stuck > 0 ? 0 : await keepTyped();
      if (queued === undefined || stuck + queued > 0) {
        setAsked(null);
        setRefusal(
          queued === undefined
            ? rv('notes.failed')
            : mv('phone.waitQueueApprove', { count: stuck + queued }),
        );
        return;
      }
      // The page's move says which hand-off was looked at, and closes the review itself.
      approval.confirm?.(hand?.handoff);
    } finally {
      approving.current = false;
      setBusy(false);
    }
  };
  const approve = (detail: number) => {
    if (!approval || approval.blocked || approving.current) return;
    if (newer) {
      setAsked(null);
      setStopped('newer');
      return;
    }
    const how = { detail, held: held.current };
    const now = Date.now();
    const verdict = judgePress(asked, what, approval.ask, how, now);
    if (verdict === 'go') void approveNow();
    else if (verdict === 'ask') setAsked({ left: what, ask: approval.ask, at: now });
  };

  // ---- sending back ----
  // One key for one send, so a send that is tried again is one send-back.
  const sendKey = useRef<{ sig: string; key: string } | null>(null);
  const sendingNow = useRef(false);
  const send = async (to: string | undefined) => {
    if (sendingNow.current) return;
    sendingNow.current = true;
    setBusy(true);
    setRefusal(null);
    setSheet(null);
    try {
      // A send-back would leave behind a note still in the queue: it goes first, or nothing does.
      const stuck = await stuckInQueue();
      if (stuck > 0) return setRefusal(mv('phone.waitQueue', { count: stuck }));
      await marks.settled();
      if (!hand) return setRefusal(rv('progress.unread'));
      const body = {
        round: hand.round,
        notes: [
          ...bare.map((item) => ({
            text: rv('flag.note'),
            anchor: noteAnchor(item.after.id, { t: 'item' }, { round: item.round }),
          })),
          ...unsent.map((d) => ({
            text: d.text.trim(),
            anchor: noteAnchor(d.evidence.id, d.anchor, roundsOf(d.item)),
          })),
        ],
        verdicts: [],
        ...(to === undefined ? {} : { to }),
        ...(hand.handoff === undefined ? {} : { handoff: hand.handoff }),
      };
      const sig = JSON.stringify(body);
      if (sendKey.current?.sig !== sig) sendKey.current = { sig, key: captureId() };
      const title = app?.all.find((i) => i.id === task)?.title ?? task;
      if (app) await app.sendBack(task, body, sendKey.current.key, rv('send.done', { title }));
      else await postSendBack(task, body, sendKey.current.key);
      forgetDrafts(project, task);
      onClose();
    } catch (error) {
      setRefusal(refusalOf(error, t('sheet.refused')));
    } finally {
      sendingNow.current = false;
      setBusy(false);
    }
  };
  const sendBack = () => {
    if (!back) return;
    setRefusal(null);
    if (takes && total > 0) {
      if (back.targets && back.targets.length > 1) return setSheet('to');
      return void send(back.targets?.[0]?.to ?? back.to);
    }
    if (back.direct) return setRefusal(rv('notes.nothing'));
    // With nothing of the review to take, the page's own box asks why.
    onClose();
    back.onClick?.();
  };

  const mine = current ? status(current) : undefined;
  // The sizes of a capture not looked at yet, by name.
  const toSee =
    hand && current?.pairs && current.pairs.length > 1
      ? current.pairs.flatMap((p) => {
          if (!p.after || fileMark(p.after.id).seen) return [];
          const size = viewportOf(p.after.filename);
          return [size ? rv(`vp.${size}`) : p.after.filename];
        })
      : [];
  const progress = !hand
    ? rv(data.failed ? 'progress.unread' : 'progress.reading')
    : hand.rounds.length === 0
      ? rv('progress.none')
      : count.unseen
        ? mv('phone.left', { count: count.unseen, total: count.total })
        : mv('phone.seenAll');
  const warn = decide?.warn && !ask?.includes(decide.warn) ? decide.warn : undefined;
  // `rvn`: one of the page's notices beside Aprobar.
  const says: { text: string; warn?: true; rvn?: true }[] = [
    ...(stopped === 'newer' && newer
      ? [
          {
            text: nextRound ? rv('round.first', { n: newer.round }) : rv('round.other.first'),
            warn: true as const,
          },
        ]
      : []),
    ...(stopped === 'unknown' ? [{ text: rv('round.unchecked'), warn: true as const }] : []),
    ...(current && notDrawn === current.key && !current.files.some((f) => stood.has(f.id))
      ? [{ text: rv('ok.notDrawn'), warn: true as const }]
      : []),
    ...(approval?.blocked ? [{ text: approval.blocked, warn: true as const }] : []),
    ...(waiting.length > 0 ? [{ text: mv('phone.queuedNow', { count: waiting.length }) }] : []),
    ...(unsent.length > 0
      ? [{ text: `${mv('phone.warn.unsent', { count: unsent.length })}.` }]
      : []),
    // The line of the question already counts them.
    ...(questions > 0 && !ask ? [{ text: `${rv('left.questions', { count: questions })}.` }] : []),
    ...(unsent.some(older)
      ? [
          {
            text: mv('phone.warn.older', { count: unsent.filter(older).length }),
            warn: true as const,
          },
        ]
      : []),
    ...(refused > 0
      ? [{ text: mv('phone.refusedNotes', { count: refused }), warn: true as const }]
      : []),
    // A later reading that fails (no connection) leaves the one on the screen standing.
    ...(data.failed && !hand ? [{ text: `${rv('progress.unread')}.`, warn: true as const }] : []),
    ...(marks.overruled.size > 0 ? [{ text: mv('phone.overruled'), warn: true as const }] : []),
    ...(marks.notKept
      ? [
          {
            text: marks.notKept === 'retry' ? mv('phone.marksRetry') : rv('marks.failed'),
            warn: true as const,
          },
        ]
      : []),
    ...(decide?.notices ?? []).map((text) => ({ text, rvn: true as const })),
    ...(decide?.extra ? [{ text: decide.extra }] : []),
    // The line of the question already counts the notes.
    ...(decide?.notice && !ask ? [{ text: decide.notice }] : []),
    ...(warn ? [{ text: warn, warn: true as const }] : []),
    ...(ask ? [{ text: ask, warn: true as const }] : []),
    ...(refusal ? [{ text: refusal, warn: true as const }] : []),
  ];
  const notDone = review.folded.filter((i) => status(i).verdict === 'fix');
  const entry = (i: ReviewItem) => (
    <li key={i.key}>
      <button
        type="button"
        className="rvp-entry"
        aria-current={i.key === current?.key ? 'true' : undefined}
        onClick={() => go(i)}
      >
        {i.title}
        <small>
          {[
            rv(`kind.${i.kind}`),
            olderRound(i),
            stateWord(review, i),
            status(i).verdict === 'ok'
              ? rv('ok.done')
              : status(i).verdict === 'fix'
                ? rv('fix.done')
                : status(i).seen
                  ? rv('seen')
                  : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </button>
    </li>
  );
  const noteState = (n: ReviewNote) => {
    const capture = queuedOf(n.id);
    if (capture?.refused !== undefined) return 'refused';
    return capture ? 'queued' : 'sent';
  };
  // A note written before this page was opened, still in the queue: its words can be changed.
  const editQueued = (capture: QueuedCapture) => {
    const queued = capture.review;
    const file = files.find((f) => f.id === queued?.anchor?.evidence);
    const on = file && itemOfFile(review, file.id);
    if (!queued || !file || !on || capture.refused !== undefined) return null;
    const place = queued.anchor?.place as TypedPlace | undefined;
    const anchor: Anchor = place ? anchorFrom(place, roundsOf(on)) : { t: 'item' };
    return (
      <button
        type="button"
        className="btn quiet sm"
        onClick={() =>
          openEdit({ item: on, evidence: file, anchor }, { text: queued.text, capture: capture.id })
        }
      >
        {rv('notes.edit')}
      </button>
    );
  };
  const noteRow = (n: ReviewNote) => {
    const capture = queuedOf(n.id);
    const state = noteState(n);
    const on = list.find((i) => i.key === n.item);
    return (
      <li key={n.id}>
        <button
          type="button"
          className="rvp-entry"
          disabled={!on}
          onClick={() => {
            go(on);
            setFocus({ note: n.id });
          }}
        >
          {n.text}
          <small>{on ? `${on.title} · ${anchorWord(n.anchor)}` : rv('notes.noFile')}</small>
        </button>
        <span className="rvp-state" data-state={state}>
          {state === 'refused'
            ? mv('phone.refused', { message: capture?.refused ?? '' })
            : mv(`phone.${state}`)}
        </span>
        {capture ? (
          <button
            type="button"
            className="btn quiet sm"
            onClick={() => {
              void discard(capture.id);
              setLocal((was) => was.filter((x) => x.id !== n.id));
            }}
          >
            {mv('phone.discard')}
          </button>
        ) : n.id > 0 && n.pending && note?.onWithdraw && !offline ? (
          <button
            type="button"
            className="btn quiet sm"
            onClick={() => void note.onWithdraw?.(n.id)}
          >
            {mv('phone.withdraw')}
          </button>
        ) : null}
        {on &&
        n.pending &&
        (capture ? capture.refused === undefined : n.id > 0 && !offline) &&
        (capture || note?.onEdit) &&
        // A proposed change is withdrawn, never reworded here.
        n.anchor.t !== 'proposal' ? (
          <button
            type="button"
            className="btn quiet sm"
            onClick={() => {
              const file = files.find((f) => f.id === n.evidence) ?? on.after;
              openEdit(
                { item: on, evidence: file, anchor: n.anchor },
                { text: n.text, ...(capture ? { capture: capture.id } : { note: n.id }) },
              );
            }}
          >
            {rv('notes.edit')}
          </button>
        ) : null}
      </li>
    );
  };
  const earlier = notes.filter((n) => n.earlier);

  return (
    <ReviewContext.Provider value={api}>
      <div
        ref={root}
        className="rv rv-phone rvp"
        role="dialog"
        aria-modal="true"
        aria-label={`${rv('title')} · ${task}`}
        tabIndex={-1}
        data-keyboard={keyboard > 0 ? 'true' : undefined}
        // What the keyboard takes of the screen: the sheets stand above it.
        style={{ '--kb': `${keyboard}px` } as CSSProperties}
      >
        <header className="rvp-top">
          <button
            type="button"
            className="rv-back"
            aria-label={rv('back.to', { task })}
            onClick={onClose}
          >
            <Icon name="left" />
            <b>{task}</b>
          </button>
          <button
            type="button"
            className="rvp-pill"
            aria-haspopup="dialog"
            onClick={() => setSheet('list')}
          >
            <span aria-live="polite">{progress}</span>
            <span className="rv-progress" aria-hidden="true">
              <i
                style={{
                  width: `${count.total ? ((count.total - count.unseen) / count.total) * 100 : 0}%`,
                }}
              />
            </span>
          </button>
        </header>
        {offline ? (
          <p className="rvp-offline" role="status">
            {mv('phone.offline')}
          </p>
        ) : null}
        {newer ? (
          <p className="rvp-new" role="status">
            <span>{nextRound ? rv('round.ready', { n: newer.round }) : rv('round.other')}</span>
            <button
              type="button"
              className="btn quiet sm"
              onClick={() => {
                setComposer(null);
                setAsked(null);
                setStopped(undefined);
                setCurrentFile(undefined);
                data.see();
              }}
            >
              {nextRound ? rv('round.see', { n: newer.round }) : rv('round.other.see')}
            </button>
          </p>
        ) : null}
        {current ? (
          <>
            <div className="rvp-head">
              <span className="rv-kind" aria-hidden="true">
                <Icon name={ICON[current.kind]} />
              </span>
              <div className="rvp-title">
                <h2>{current.title}</h2>
                <p>
                  <span>{rv(`kind.${current.kind}`)}</span>
                  {olderRound(current) ? <em>{olderRound(current)}</em> : null}
                  {stateWord(review, current) ? <em>{stateWord(review, current)}</em> : null}
                  {sizes[current.key] ? <span>{sizes[current.key]}</span> : null}
                  {toSee.length > 0 ? (
                    <span className="rvp-tosee">
                      {mv('phone.toSee', { sizes: toSee.join(', ') })}
                    </span>
                  ) : null}
                </p>
              </div>
              <span className="rvp-at">
                {mv('phone.item', { n: index + 1, total: walked.length })}
              </span>
            </div>
            <section
              className="rvp-view"
              data-kind={current.kind}
              key={current.key}
              aria-label={current.title}
            >
              <Blind
                item={current}
                files={files}
                // A pick is a comment on the computer: not offered with no connection.
                note={note?.onSend && !offline ? (note as ReaderNote) : undefined}
              >
                <ItemBody item={current} compact={false} />
              </Blind>
            </section>
          </>
        ) : null}
        <footer className="rvp-dock">
          {says.length > 0 ? (
            <ul className="rvp-says" aria-live="polite">
              {says.map((line) => (
                <li
                  key={line.text}
                  data-warn={line.warn ? 'true' : undefined}
                  data-rvn={line.rvn ? '' : undefined}
                >
                  {line.text}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="rvp-row">
            <button
              type="button"
              className="btn quiet rvp-step"
              aria-label={mv('phone.prev')}
              disabled={index <= 0}
              onClick={() => go(walked[index - 1])}
            >
              <Icon name="left" />
            </button>
            {judging ? (
              <>
                <button
                  type="button"
                  className="btn quiet"
                  aria-pressed={mine?.verdict === 'ok'}
                  disabled={!current || current.files.length === 0}
                  onClick={ok}
                >
                  <Icon name="check" />
                  {rv('ok')}
                </button>
                <button
                  type="button"
                  className="btn quiet"
                  data-danger="true"
                  aria-pressed={mine?.verdict === 'fix'}
                  disabled={!current || current.files.length === 0}
                  onClick={fix}
                >
                  {rv('fix')}
                </button>
              </>
            ) : (
              <span className="rvp-gap" />
            )}
            <button
              type="button"
              className="btn quiet rvp-step"
              aria-label={mv('phone.next')}
              disabled={index >= walked.length - 1}
              onClick={() => go(walked[index + 1])}
            >
              <Icon name="right" />
            </button>
          </div>
          <div className="rvp-row">
            <button
              type="button"
              className="btn quiet rvp-notes"
              aria-haspopup="dialog"
              aria-label={
                notesCount ? mv('phone.notes', { count: notesCount }) : mv('phone.notesNone')
              }
              onClick={() => setSheet('notes')}
            >
              <Icon name="list" />
              {notesCount > 0 ? <span className="rv-count">{notesCount}</span> : null}
            </button>
            {back ? (
              <button
                type="button"
                className="btn quiet"
                disabled={offline || busy}
                onClick={sendBack}
              >
                {takes && total > 0
                  ? rv('back.n', { count: total })
                  : back.direct
                    ? rv('back')
                    : back.label}
              </button>
            ) : null}
            {approval ? (
              <button
                type="button"
                className="btn primary"
                disabled={offline || busy || !!approval.blocked}
                data-asking={ask ? '' : undefined}
                onClick={(e) => approve(e.detail)}
                // A key held down repeats its click: never the second, deliberate one.
                onKeyDown={(e) => {
                  if (e.repeat) held.current = true;
                }}
                onKeyUp={() => {
                  held.current = false;
                }}
                onBlur={() => {
                  held.current = false;
                }}
              >
                {ask ? t('iv2.ask.any', { action: approval.label }) : approval.label}
              </button>
            ) : null}
          </div>
        </footer>

        {sheet ? (
          <Sheet
            label={
              sheet === 'list'
                ? mv('phone.list')
                : sheet === 'to'
                  ? rv('back.to.label')
                  : rv('notes')
            }
            onClose={() => setSheet(null)}
          >
            {sheet === 'list' ? (
              <>
                <h3>{mv('phone.list')}</h3>
                {/* As on the desk's rail: asked for and not done is never below the fold. */}
                {notDone.length > 0 ? (
                  <>
                    <h4>{rv('rail.flagged')}</h4>
                    <ul>{notDone.map(entry)}</ul>
                    <h4>{mv('phone.listRest')}</h4>
                  </>
                ) : null}
                <ul>{round.filter((i) => !notDone.includes(i)).map(entry)}</ul>
                {review.others.length > 0 ? (
                  <>
                    <h4>{rv('rail.others', { count: review.others.length })}</h4>
                    <ul>{review.others.map(entry)}</ul>
                  </>
                ) : null}
              </>
            ) : sheet === 'to' ? (
              <>
                <h3>{rv('back.to.label')}</h3>
                <ul>
                  {back?.targets?.map((target) => (
                    <li key={target.to}>
                      <button
                        type="button"
                        className="rvp-entry"
                        onClick={() => void send(target.to)}
                      >
                        {target.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <>
                <h3>{rv('notes')}</h3>
                {notesCount + earlier.length === 0 ? (
                  <p className="rv-dim">{rv('notes.empty')}</p>
                ) : null}
                <ul>
                  {unsent.map((d) => (
                    <li key={d.target}>
                      <button type="button" className="rvp-entry" onClick={() => openNote(d)}>
                        {d.text}
                        <small>
                          {d.item.title} · {anchorWord(d.anchor)}
                        </small>
                      </button>
                      <span className="rvp-state">
                        {mv(older(d) ? 'phone.unsentOlder' : 'phone.unsent')}
                      </span>
                      <button type="button" className="btn quiet sm" onClick={() => drop(d.target)}>
                        {mv('phone.discard')}
                      </button>
                    </li>
                  ))}
                  {present.map(noteRow)}
                  {earlierQueued.map((c) => (
                    <li key={c.id}>
                      <span className="rvp-entry">{c.review?.text}</span>
                      <span
                        className="rvp-state"
                        data-state={c.refused === undefined ? 'queued' : 'refused'}
                      >
                        {c.refused === undefined
                          ? mv('phone.queued')
                          : mv('phone.refused', { message: c.refused })}
                      </span>
                      <button
                        type="button"
                        className="btn quiet sm"
                        onClick={() => void discard(c.id)}
                      >
                        {mv('phone.discard')}
                      </button>
                      {editQueued(c)}
                    </li>
                  ))}
                </ul>
                {earlier.length > 0 ? (
                  <>
                    <h4>{rv('notes.earlier')}</h4>
                    <ul>{earlier.map(noteRow)}</ul>
                  </>
                ) : null}
                {(canNote || asReason) && current ? (
                  <button
                    type="button"
                    className="btn quiet"
                    onClick={() =>
                      openNote({ item: current, evidence: current.after, anchor: { t: 'item' } })
                    }
                  >
                    <Icon name="plus" />
                    {rv('other.whole')}
                  </button>
                ) : null}
              </>
            )}
          </Sheet>
        ) : null}
        {composer ? (
          <NoteBox
            key={composer.target}
            composer={composer}
            initial={composer.edit?.text ?? drafts.get(composer.target)?.text ?? ''}
            offline={offline}
            // What a comment does while the round waits for the person (DR2-15).
            goes={decide?.back && !asReason ? t('notes.review.phone') : undefined}
            older={older(drafts.get(composer.target))}
            onText={(text) => keep(composer, text)}
            onSave={save}
            onCancel={() => {
              drop(composer.target);
              setComposer(null);
            }}
          />
        ) : null}
      </div>
    </ReviewContext.Provider>
  );
}

function Sheet({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useGivenFocus(box);
  return (
    <>
      <button type="button" className="rvp-scrim" aria-label={rv('close')} onClick={onClose} />
      <div ref={box} className="rvp-sheet" role="dialog" aria-label={label} tabIndex={-1}>
        {children}
      </div>
    </>
  );
}

// The sheet a note is written in, standing on the keyboard.
function NoteBox({
  composer,
  initial,
  offline,
  goes,
  older,
  onText,
  onSave,
  onCancel,
}: {
  composer: Composer;
  initial: string;
  offline: boolean;
  goes: string | undefined;
  // The words in the box were written on a hand-off before the one on the screen.
  older: boolean;
  onText: (text: string) => void;
  onSave: (text: string) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useGivenFocus(area);
  const quote =
    composer.anchor.t === 'lines' || composer.anchor.t === 'text'
      ? composer.anchor.quote
      : undefined;
  return (
    <form
      className="rvp-sheet rvp-note rv-composer vw-ui"
      aria-label={rv('note.on')}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim() || saving) return;
        setSaving(true);
        setError(null);
        const no = await onSave(text.trim()).catch(() => mv('phone.noQueue'));
        if (no) {
          setError(no);
          setSaving(false);
        }
      }}
    >
      <p>
        {rv('note.on')} <b>{composer.item.title}</b> · {anchorWord(composer.anchor)}
      </p>
      {quote ? <blockquote>{quote.slice(0, 140)}</blockquote> : null}
      <textarea
        ref={area}
        rows={3}
        value={text}
        aria-label={rv('note.placeholder')}
        placeholder={rv('note.placeholder')}
        onChange={(e) => {
          setText(e.target.value);
          onText(e.target.value);
        }}
      />
      {older ? <p>{mv('phone.older')}</p> : null}
      {goes && !offline ? <p>{goes}</p> : null}
      {offline ? <p role="status">{mv('phone.offlineNote')}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      <div className="rvp-row">
        <button type="button" className="btn quiet" onClick={onCancel}>
          {rv('note.cancel')}
        </button>
        <button type="submit" className="btn primary" disabled={!text.trim() || saving}>
          {rv('note.save')}
        </button>
      </div>
    </form>
  );
}
