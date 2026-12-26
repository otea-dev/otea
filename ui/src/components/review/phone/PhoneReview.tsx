import {
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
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
import { holdTab } from '../../../kit/pop/focus.ts';
import { assistantUnknown } from '../../../listening.ts';
import { reduced } from '../../../motion/reduced.ts';
import {
  captureId,
  isWithdrawing,
  type NoteStamp,
  type QueuedCapture,
} from '../../../offline/capture-queue.ts';
import {
  discardQueued,
  flushQueue,
  moveQueuedNote,
  queueNow,
  rewriteQueuedNote,
  useQueue,
} from '../../../offline/queue-store.ts';
import { holdBackOnPhone } from '../../../phone/back.ts';
import { useKeyboardInset } from '../../../phone/CaptureSheet.tsx';
import type { Evidence } from '../../../types.ts';
import { useDictation } from '../../../voice/Dictation.tsx';
import type { ReaderDecide, ReaderNote } from '../../evidence/EvidenceViewer.tsx';
import { isFreed } from '../../evidence/Freed.tsx';
import { ItemReview, useRoundWords } from '../../evidence/item-evidence.ts';
import type { ReaderPick } from '../../evidence/reader-pick.ts';
import { MarkLinked } from '../../mark/link.tsx';
import { MarkNotes } from '../../mark/MarkNotes.tsx';
import { type Asked, askLine, judgePress, type Left } from '../approve.ts';
import { askAbout } from '../ask-about.ts';
import { Blind } from '../Blind.tsx';
import { type Focus, type ReviewApi, ReviewContext } from '../context.tsx';
import { ItemBody } from '../ItemBody.tsx';
import {
  besideOf,
  countOf,
  fileRound,
  itemOfFile,
  notesShown,
  othersOf,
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
import { besideState, stateWord, useOlderRound } from '../Rail.tsx';
import { useAskBeforeTakingBack } from '../take-back.tsx';
import { askKey, forgetDrafts, settleDrafts, useDrafts, useUnsentIn } from '../unsent.ts';
import { useHandIn } from '../use-hand-in.ts';
import { rv } from '../words.ts';
import { mv } from '../words-media.ts';
import { Card } from './Card.tsx';
import { FullView } from './FullView.tsx';
import { useGivenFocus } from './given-focus.ts';
import { leaveReviewNote } from './note-queue.ts';
import { look as lookAtCard, reading, type Trace } from './sight.ts';
import { useMarks } from './use-marks.ts';

// The review of a hand-in on a phone: one column of cards, one per file or group of sizes, each with
// its content, what changed outlined in it, and the word on it; the whole view of one over the screen
// when asked; and the decision under the thumb. What it reads, counts and sends is the desk review's
// (useHandIn, model.ts, approve.ts, the send-back route). A file is seen once its view drew it and it
// was on the screen (sight.ts). A note is left as it is saved; with no connection it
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

// How often the cards are looked at for what they drew and what of them is on the screen.
const LOOK_MS = 300;
// How far from the screen a card still draws its content.
const NEAR_PX = 900;
// The cards drawn before any was measured.
const FIRST_CARDS = 3;
// What of these says something only over its picture: a place in it opens the whole view.
const GRAPHIC: readonly ReviewItem['kind'][] = ['picture', 'diagram', 'pdf'];
// How long a question beside Aprobar stands before it settles.
const ASK_MS = 6000;

type Said = { id: string; state: 'sent' | 'queued' };
type Place = { item: ReviewItem; evidence: Evidence; anchor: Anchor };
// The box a note is written in: where it goes, and the id it is sent under.
// `edit`: a note not sent yet whose words are being changed, one on the item or one in the queue.
type Composer = Place & {
  target: string;
  id: string;
  edit?: { text: string; note?: number; capture?: QueuedCapture };
};
// What is written in a box and not sent yet; `tried` is what was last sent under its id, and
// `on` the hand-in it was written on.
// `ask` is a question not sent: no note, so no send-back takes it.
type Draft = Composer & { text: string; tried?: string; on?: NoteStamp | null; ask?: true };

const targetOf = ({ item, evidence, anchor }: Place) =>
  `${item.key}:${evidence.id}:${JSON.stringify(anchor)}`;

const queuedAgain = (said: Said): Said => ({ ...said, state: 'queued' });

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
  note: given,
  canNote,
  offline = false,
  project,
  renderFile,
  onSeen,
  start,
  write,
}: PhoneReviewProps) {
  const [note, takingBack] = useAskBeforeTakingBack(given);
  const app = useAppAround();
  const { roundOf } = useContext(ItemReview);
  const task = files[0]?.itemId ?? '';
  const [startFile] = useState(() => files[at]?.id);
  const data = useHandIn({ itemId: task, evidence: files, wanted: startFile });
  const { review, hand, newer } = data;
  // What a note saved now is written on; null before the hand-in is read, or where none goes.
  const stamp: NoteStamp | null =
    hand?.notes && hand.handoff !== undefined
      ? { round: hand.round, handoff: hand.handoff, phase: hand.notes }
      : null;
  const olderRound = useOlderRound(review);
  const apart = useMemo(() => othersOf(review), [review]);
  // The earlier versions drawn inside this round's cards: of the item's other files too, counted
  // and listed with them as on the computer.
  const beside = useMemo(() => besideOf(review), [review]);
  const besideRound = useRoundWords([
    ...apart.others.map((i) => i.after),
    ...beside.map((b) => b.file),
  ]);
  const besideWords = ({ file, item }: (typeof beside)[number]) =>
    [besideRound(file), rv('rail.beside', { title: item.title })].filter(Boolean).join(' · ');
  const elsewhere = apart.others.length + beside.length;
  const list = useMemo(
    () => [...review.changed, ...review.folded, ...apart.yours, ...apart.others],
    [review, apart],
  );
  const [currentFile, setCurrentFile] = useState(startFile);
  const current = itemOfFile(review, currentFile) ?? review.changed[0] ?? list[0];
  const round = [...review.changed, ...review.folded];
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
    handoff: hand?.handoff,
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
  // Those a view said it could not show whole (a diff with a file past the limit), until drawn.
  const shut = useRef(new Set<number>());
  const cannot = useCallback((id: number) => void shut.current.add(id), []);
  // Those with a part too large to draw: seen by what was drawn, never recorded as opened.
  const partial = useRef(new Set<number>());
  const showing = useCallback((id: number, part?: boolean) => {
    if (part) partial.current.add(id);
    shut.current.delete(id);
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
  const { captures, read } = useQueue();
  // What was kept is judged against the notes the item has now, and what still waits in the queue.
  useEffect(() => {
    if (left && isPending)
      settleDrafts(project, task, {
        thread: left,
        pending: isPending,
        queued: (id) => !read || captures.some((c) => c.id === id),
      });
  });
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
  const shownQueued = inQueue.filter((c) => !isWithdrawing(c));
  const waiting = shownQueued.filter((c) => c.refused === undefined);
  // A note that came too late says the screen may be old: the hand-in is read again.
  const late = inQueue.filter((c) => c.why === 'hand_in_moved').length;
  const reread = data.retry;
  useEffect(() => {
    if (late > 0) reread();
  }, [late, reread]);
  // Refused by the computer: read as the item page reads them.
  const { refused, verdicts } = useUnsentIn(project, task);
  // Those no note written here stands for: written before this page was opened, or changed after it
  // had gone.
  const standing = new Set(local.filter((l) => !readBack.has(l.id)).map((l) => went.get(l.id)?.id));
  const earlierQueued = shownQueued.filter((c) => !standing.has(c.id));
  // Words that would be a note: the desk's change of one already left, kept with them, is not.
  // One kept through a reload names its item and its file, and takes the rest from what is read.
  const unsent = [...drafts.values()]
    .filter((d) => !d.edit && !d.ask && d.text.trim() !== '')
    .map((d) => ({
      ...d,
      item: review.items.find((i) => i.key === d.item.key) ?? d.item,
      evidence: files.find((e) => e.id === d.evidence.id) ?? d.evidence,
    }));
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

  // ---- the column ----
  const feed = useRef<HTMLDivElement>(null);
  // The item over the whole screen, the cards opened from their fold, and those near the screen.
  const [full, setFull] = useState<string | null>(null);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  // The cards the person folded: a long one is not scrolled through to reach the next.
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [near, setNear] = useState<ReadonlySet<string> | null>(null);
  // The items whose card cannot show their file.
  const [cant, setCant] = useState<ReadonlySet<string>>(new Set());
  const onShows = useCallback(
    (key: string, shows: boolean) =>
      setCant((was) => {
        if (was.has(key) !== shows) return was;
        const next = new Set(was);
        if (shows) next.delete(key);
        else next.add(key);
        return next;
      }),
    [],
  );
  const cardOf = (key: string) =>
    [...(feed.current?.querySelectorAll<HTMLElement>('.rvp-card') ?? [])].find(
      (el) => el.dataset.card === key,
    );
  const unfold = (key: string) => {
    setUnfolded((was) => (was.has(key) ? was : new Set([...was, key])));
    setClosed((was) => (was.has(key) ? new Set([...was].filter((k) => k !== key)) : was));
  };
  const fold = (key: string) => {
    setClosed((was) => new Set([...was, key]));
    // Folded from its middle, its head takes the top of the column and the next one follows it.
    window.requestAnimationFrame(() => {
      const el = cardOf(key);
      const top = feed.current?.getBoundingClientRect().top ?? 0;
      if (el && el.getBoundingClientRect().top < top) el.scrollIntoView?.({ block: 'start' });
    });
  };
  // The card gone to is kept at the top and current until the person does anything in the review: what is drawn above it
  // afterwards moved it off the screen, and the card most in sight took its place.
  const pin = useRef<() => void>(undefined);
  const release = () => {
    pin.current?.();
    pin.current = undefined;
  };
  useEffect(() => () => pin.current?.(), []);
  // Once the person has moved, the review no longer takes them anywhere on its own.
  const touched = useRef(false);
  const took = () => {
    touched.current = true;
    release();
  };
  const bring = (key: string, behavior: ScrollBehavior) => {
    release();
    let grows: ResizeObserver | undefined;
    const mine = () => grows?.disconnect();
    pin.current = mine;
    // Once the card stands open.
    window.requestAnimationFrame(() => {
      const el = cardOf(key);
      // Let go of, or asked for again meanwhile: an older ask never starts watching, since nothing
      // could stop it any more.
      if (!el || pin.current !== mine) return;
      const up = () => el.scrollIntoView?.({ block: 'start', behavior });
      up();
      if (typeof ResizeObserver === 'undefined') return;
      grows = new ResizeObserver(up);
      for (const card of feed.current?.querySelectorAll('.rvp-card') ?? []) grows.observe(card);
    });
  };
  const go = (to: ReviewItem | null | undefined, instant = false) => {
    if (!to) return;
    touched.current = true;
    setCurrentFile(to.after.id);
    setFocus(null);
    setSheet(null);
    setRefusal(null);
    setNotDrawn(undefined);
    unfold(to.key);
    bring(to.key, instant || reduced() ? 'auto' : 'smooth');
  };
  // The cards in the order they stand: what «next» and «previous» step through.
  const notDone = review.folded.filter((i) => status(i).verdict === 'fix');
  const order = [
    ...notDone,
    ...round.filter((i) => !notDone.includes(i)),
    ...apart.yours,
    ...apart.others,
  ];
  const place = order.findIndex((i) => i.key === current?.key);
  // The card asked for when the review opens, and its place.
  const began = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the hand-in is read
  useEffect(() => {
    if (began.current || !current || !(review.loaded || data.failed)) return;
    began.current = true;
    // A file of an earlier round or another step is in a card too, one with no files to judge.
    const asked = itemOfFile(review, startFile);
    if (!touched.current && asked && asked.key !== order[0]?.key) go(asked, true);
  }, [current?.key, review.loaded, data.failed]);

  // Which cards are near enough to draw.
  const measure = useCallback(() => {
    const view = feed.current?.getBoundingClientRect();
    if (!view) return;
    const next = new Set<string>();
    for (const el of feed.current?.querySelectorAll<HTMLElement>('.rvp-card') ?? []) {
      const r = el.getBoundingClientRect();
      if (view.height > 0 && (r.bottom < view.top - NEAR_PX || r.top > view.bottom + NEAR_PX))
        continue;
      next.add(el.dataset.card ?? '');
    }
    setNear((was) =>
      was && was.size === next.size && [...next].every((k) => was.has(k)) ? was : next,
    );
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: on each file shown
  useEffect(() => {
    if (current) onAt?.(files.findIndex((f) => f.id === current.after.id));
  }, [current?.after.id]);

  // Which card's verdict stays at the foot of the screen (sight.ts); the others' lie at their end.
  const stick = useCallback(() => {
    const view = feed.current?.getBoundingClientRect();
    if (!view) return;
    for (const el of feed.current?.querySelectorAll<HTMLElement>('.rvp-card') ?? []) {
      const body = el.querySelector('[data-body]')?.getBoundingClientRect();
      el.toggleAttribute('data-reading', !!body && reading(body, view));
    }
  }, []);

  // A file is seen once its view drew it and it was on the screen, with nothing lying over it.
  const look = useRef<(ids: number[]) => void>(() => undefined);
  look.current = (ids) => {
    see(ids.filter((id) => roundFiles.has(id)));
    const fresh = ids.filter((id) => !stood.has(id));
    if (fresh.length === 0) return;
    setStood((was) => new Set([...was, ...fresh]));
    for (const id of fresh) if (!partial.current.has(id)) onSeen?.(id);
  };
  const covered = !!composer || !!sheet;
  const traces = useRef(new Map<string, Trace>());
  const glance = useRef<() => void>(() => undefined);
  glance.current = () => {
    measure();
    stick();
    if (covered || document.visibilityState === 'hidden') return;
    const whole = root.current?.querySelector<HTMLElement>('.rvp-full');
    const cards = whole
      ? [whole]
      : [...(feed.current?.querySelectorAll<HTMLElement>('.rvp-card') ?? [])];
    const seen: number[] = [];
    let most = { key: '', shown: 0 };
    let shownOfCurrent = 0;
    for (const el of cards) {
      const key = el.dataset.card ?? '';
      const item = list.find((i) => i.key === key);
      const body = el.querySelector<HTMLElement>('[data-body]');
      // Over the whole screen the body scrolls what it holds; in the column the column does.
      const view = (whole ? body : feed.current)?.getBoundingClientRect();
      if (!item || !body || !view) {
        traces.current.delete(key);
        continue;
      }
      const card = el.getBoundingClientRect();
      const shown = Math.min(card.bottom, view.bottom) - Math.max(card.top, view.top);
      if (shown > most.shown) most = { key, shown };
      if (key === current?.key) shownOfCurrent = shown;
      const ids = item.files.map((f) => f.id).filter((id) => drawn.current.has(id));
      // What the card hides (it could not show its file) is never seen, whatever was drawn.
      const hidden = body.querySelector(':scope > .rvp-content[hidden]') !== null;
      if (ids.length === 0 || hidden || body.dataset.pending !== undefined) {
        traces.current.delete(key);
        continue;
      }
      const content = (whole ? (body.firstElementChild ?? body) : body).getBoundingClientRect();
      // The card's actions and the whole view's tools stick to the foot: what they cover is not seen.
      const over = el.querySelector(whole ? '.rv-bar' : ':scope > footer')?.getBoundingClientRect();
      const under = over && over.height > 0 ? over.top : undefined;
      const out = lookAtCard(traces.current.get(key), ids.join(), card, content, view, under);
      traces.current.set(key, out.trace);
      if (out.seen) seen.push(...ids);
    }
    look.current(seen);
    // The card the screen is on, once the one it was on has mostly left it.
    // Until the hand-in is read, the file asked for stands as current unless the person moves.
    const moved =
      (began.current || touched.current) && !pin.current && most.key && most.key !== current?.key;
    if (!whole && moved && shownOfCurrent < most.shown / 2) {
      const on = list.find((i) => i.key === most.key);
      if (on) setCurrentFile(on.after.id);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: from the start with what lies over changed
  useEffect(() => {
    traces.current.clear();
    const timer = window.setInterval(() => glance.current(), LOOK_MS);
    return () => window.clearInterval(timer);
  }, [covered, full]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the cards change
  useLayoutEffect(() => {
    measure();
    stick();
  }, [list.length, unfolded, closed]);

  const close = useRef(onClose);
  close.current = onClose;
  useBack(true, () => close.current());
  // Back is the person too, and leaves no touch behind.
  useBack(!!full, () => {
    took();
    setFull(null);
  });
  useBack(!!sheet, () => {
    took();
    setSheet(null);
  });
  useBack(!!composer, () => {
    took();
    setComposer(null);
  });
  useEscape(true, 'dialog', () => {
    if (composer) setComposer(null);
    else if (sheet) setSheet(null);
    else if (full) setFull(null);
    else close.current();
  });
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  useEffect(() => holdTab(() => root.current), []);

  // ---- judging ----
  const judging = !!decide || !!judges;
  // What a verdict is said of: the files drawn now or seen before. What was never on the screen
  // cannot be called good.
  const lookedAt = (item: ReviewItem) =>
    item.files.map((f) => f.id).filter((id) => drawn.current.has(id) || fileMark(id).seen);
  const ok = (item: ReviewItem) => {
    setCurrentFile(item.after.id);
    const ids = lookedAt(item);
    if (ids.length === 0) return setNotDrawn(item.key);
    setNotDrawn(undefined);
    const on = ids.every((id) => fileMark(id).verdict === 'ok');
    judge(ids, on ? null : 'ok');
    // With sizes still to see, it stays open.
    if (on || item.files.some((f) => !ids.includes(f.id))) return;
    // Its word said, it folds and the next one takes the screen.
    setUnfolded((was) => new Set([...was].filter((k) => k !== item.key)));
    setFull(null);
    const next = walk(review, status, item.key, 1);
    if (next && next.key !== item.key) go(next);
  };
  const fix = (item: ReviewItem) => {
    setCurrentFile(item.after.id);
    setNotDrawn(undefined);
    // A file that could not be read can still be said to need a change.
    const looked = lookedAt(item);
    const ids = looked.length > 0 ? looked : item.files.map((f) => f.id);
    const on = ids.every((id) => fileMark(id).verdict === 'fix');
    // Seen only what was on the screen.
    judge(ids, on ? null : 'fix', looked.length > 0 && !cant.has(item.key));
    // Flagged, the card stays open with its note.
    unfold(item.key);
    if (!on && !present.some((n) => n.item === item.key)) {
      openNote({ item, evidence: item.after, anchor: { t: 'item' } });
    }
  };
  // A place of an item asked for: in its card, or over the whole screen for a place in a picture.
  const showPlace = (item: ReviewItem, place: Focus) => {
    go(item);
    setFocus(place);
    const anchor = place.anchor ?? notes.find((n) => n.id === place.note)?.anchor;
    if (anchor && anchor.t !== 'item' && GRAPHIC.includes(item.kind)) setFull(item.key);
  };

  // ---- writing a note ----
  // Where no round keeps a note, the review keeps it and sends it as the words of the send-back.
  const asReason = !!decide?.back?.asReason;
  // `target`: that of words already kept, opened again from the list.
  const openNote = (place: Place & { target?: string }) => {
    if (!canNote && !asReason) return setRefusal(mv('phone.cannotNote'));
    const target = place.target ?? targetOf(place);
    setSheet(null);
    setComposer({ ...place, target, id: drafts.get(target)?.id ?? captureId() });
  };
  const openEdit = (place: Place, edit: NonNullable<Composer['edit']>) => {
    setSheet(null);
    setComposer({ ...place, target: `edit:${edit.note ?? edit.capture}`, id: captureId(), edit });
  };
  // Words being written are kept as a draft, and so is a note being changed until it is as it was.
  const keep = (box: Composer, text: string) => {
    setDrafts((all) => {
      if (text === '' || text === box.edit?.text) all.delete(box.target);
      else {
        const was = all.get(box.target);
        all.set(box.target, { ...was, ...box, text, on: was?.on ?? stamp });
      }
    });
  };
  // Written on another hand-in than the one on the screen.
  const older = (d: Draft | undefined) =>
    !!d?.on &&
    !!hand &&
    (d.on.handoff !== hand.handoff || d.on.round !== hand.round || d.on.phase !== hand.notes);
  const drop = (target: string) => setDrafts((all) => void all.delete(target));

  // Left on what is on the screen as it is saved, where the person has been told it is another.
  const leave = (box: Composer, text: string, id: string, on: NoteStamp | null) =>
    leaveReviewNote(
      {
        item: task,
        text,
        anchor: noteAnchor(box.evidence.id, box.anchor, roundsOf(box.item)),
        on,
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
      drop(target);
      setComposer(null);
      return null;
    }
    // A note in the queue changed: the same note, with these words.
    if (edit?.capture !== undefined) {
      const { id } = edit.capture;
      if (!(await rewriteQueuedNote(edit.capture, text))) return mv('phone.noQueue');
      const mine = new Set([...went].filter(([, s]) => s.id === id).map(([noteId]) => noteId));
      setLocal((was) => was.map((n) => (mine.has(n.id) ? { ...n, text } : n)));
      setWent((was) => new Map([...was].map(([n, s]) => [n, mine.has(n) ? queuedAgain(s) : s])));
      drop(target);
      setComposer(null);
      return null;
    }
    if (asReason) {
      keep(composer, text);
      setComposer(null);
      return null;
    }
    const id = idFor(drafts.get(target), text, composer.id);
    const sending = { ...composer, id };
    setComposer(sending);
    const on = stamp ?? drafts.get(target)?.on ?? null;
    setDrafts((all) => {
      all.set(target, { ...sending, text, tried: text, on: all.get(target)?.on ?? on });
    });
    const left = await leave(sending, text, id, on);
    if (left.kind === 'refused')
      return left.code === 'hand_in_moved'
        ? mv('phone.moved')
        : mv('phone.refused', { message: left.message });
    if (left.kind === 'failed') {
      return mv(left.why === 'full' ? 'phone.queueFull' : 'phone.noQueue');
    }
    said(sending, text, { id, state: left.kind });
    drop(target);
    // A note on a file its card or its view cannot show does not make it seen.
    const seenNow = [sending.evidence.id].filter((e) => roundFiles.has(e) && !shut.current.has(e));
    if (!cant.has(sending.item.key)) see(seenNow);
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
    if (anchor.t !== 'item') showPlace(current, { anchor });
  }, [write, start, current?.key, review.loaded, data.failed]);

  // A note taken back: the one that waits in the queue is dropped there, one already sent is
  // withdrawn on the computer, and with no connection that one cannot be.
  const takesBack = (id: number) => !!queuedOf(id) || (id > 0 && !!note?.onWithdraw && !offline);
  const takeBack = async (...ids: number[]): Promise<boolean> => {
    const sent: number[] = [];
    for (const id of ids) {
      const capture = queuedOf(id);
      if (!capture) {
        sent.push(id);
        continue;
      }
      void discardQueued(capture);
      setLocal((was) => was.filter((x) => x.id !== id));
    }
    return sent.length === 0 || !!(await note?.onTakeBack?.(sent));
  };

  const [diagramMode] = useState<NonNullable<ReviewApi['diagramMode']>>(() => ({}));
  const api: ReviewApi = {
    phone: true,
    diagramMode,
    pin: (item, evidence, anchor) => openNote({ item, evidence, anchor }),
    notesOf: (item) => notes.filter((n) => n.item === item.key),
    withdraw: takeBack,
    canWithdraw: takesBack,
    // A phone only looks, asks and notes: it proposes no change to a diagram.
    ask: askAbout({
      item: task,
      note: note?.onSend && !offline ? (note as ReaderNote) : undefined,
      unheard:
        !!app && !assistantUnknown(app) && (!app.assistant || app.assistant.state === 'offline'),
      words: (_, evidence, anchor) => drafts.get(askKey(evidence.filename, anchor))?.text ?? '',
      keep: (item, evidence, anchor, text) =>
        setDrafts((all) => {
          const target = askKey(evidence.filename, anchor);
          if (text.trim()) {
            all.set(target, { item, evidence, anchor, target, id: target, ask: true, text });
          } else all.delete(target);
        }),
    }),
    draft: composer ? { item: composer.item.key, anchor: composer.anchor } : null,
    size: (item, label) =>
      setSizes((was) => (was[item.key] === label ? was : { ...was, [item.key]: label })),
    showing,
    cannot,
    got: data.got,
    unseen: (id) => marked.some((h) => h.evidence === id && h.changed && !h.mark.seen),
    renderFile,
    focus,
    startFile,
    openFull: (item) => {
      setCurrentFile(item.after.id);
      setFull(item.key);
    },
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
  // The round waits for the person and there is no computer to tell: the dock keeps its two places.
  const away = !decide && !!judges && offline;
  const what: Left = {
    unseen: count.unseen,
    total: count.total,
    flagged: flagged.length,
    notes: comments + waiting.length + unsent.length + refused,
    questions,
    verdicts,
    ...(hand ? {} : { unread: true }),
  };
  const ask = asked && approval ? askLine(what, approval.ask, approval.label) : null;
  // A question stands only for what it was asked about, and settles by itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each of them unsettles the question
  useEffect(
    () => setAsked(null),
    [
      what.flagged,
      what.notes,
      questions,
      what.verdicts,
      newer?.handoff,
      hand?.handoff,
      decide?.warn,
    ],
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

  // What waited in the queue goes before the word is given, what was discarded too: how many could
  // not.
  const stuckInQueue = async (): Promise<number> => {
    const toGo = inQueue.filter((c) => c.refused === undefined);
    if (toGo.length === 0) return 0;
    await flushQueue()?.catch(() => undefined);
    const left = new Set(queueNow().captures.map((c) => c.id));
    return toGo.filter((c) => left.has(c.id)).length;
  };
  // Whether what is on the screen is still what waits, asked before anything is sent on it.
  const stillOnScreen = async (): Promise<boolean> => {
    const still = await data.stillNewest();
    if (still !== 'same') {
      setStopped(still);
      return false;
    }
    const latest = data.latestRead();
    if (latest && hand && (latest.round !== hand.round || latest.notes !== hand.notes)) {
      setRefusal(mv('phone.movedSince'));
      return false;
    }
    return true;
  };

  // A note changed and not saved goes as it was changed; false when one could not be saved.
  const keepChanged = async (): Promise<boolean> => {
    for (const d of drafts.values()) {
      const n = d.edit?.note;
      const text = d.text.trim();
      if (!text || text === d.edit?.text || !present.some((p) => p.pending && p.id === n)) continue;
      if (n === undefined || !(await note?.onEdit?.(n, text))) return false;
      drop(d.target);
    }
    return true;
  };

  // Words typed and not saved stay on the item as notes of the round: approving loses none of them.
  // How many of them had to wait in the queue, or undefined when one could not be kept at all.
  const keepTyped = async (): Promise<number | undefined> => {
    if (asReason) return 0;
    if (!(await keepChanged())) return undefined;
    let queued = 0;
    for (const d of unsent) {
      const text = d.text.trim();
      const id = idFor(d, text, d.id);
      const left = await leave(d, text, id, stamp);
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
      if (!(await stillOnScreen())) {
        setAsked(null);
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
      if (!hand) return setRefusal(rv('progress.unread'));
      await marks.settled();
      if (!(await stillOnScreen())) return;
      // A send-back would leave behind a note still in the queue: it goes first, or nothing does.
      const stuck = await stuckInQueue();
      if (stuck > 0) return setRefusal(mv('phone.waitQueue', { count: stuck }));
      if (!(await keepChanged())) return setRefusal(rv('notes.failed'));
      const body = {
        round: hand.round,
        notes: [
          ...bare.map((item) => ({
            text: rv('flag.note'),
            anchor: noteAnchor(item.after.id, { t: 'item' }, { round: item.round }),
          })),
          ...unsent.map((d) => ({
            ...(d.id === undefined ? {} : { id: d.id }),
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

  // The sizes of a group not looked at yet: its verdict is of those that were.
  const toSee = (item: ReviewItem) =>
    item.pairs && item.pairs.length > 1
      ? item.pairs.flatMap((p) => {
          if (!p.after || fileMark(p.after.id).seen) return [];
          const size = viewportOf(p.after.filename);
          return [size ? rv(`vp.${size}`) : p.after.filename];
        })
      : [];
  // Said apart from what is left: a file that cannot be shown is never seen.
  const unshowable = round.filter((i) => cant.has(i.key) || isFreed(i.after)).length;
  const progress = !hand
    ? rv(data.failed ? 'progress.unread' : 'progress.reading')
    : hand.rounds.length === 0
      ? rv('progress.none')
      : count.unseen
        ? mv('phone.left', { count: count.unseen, total: count.total })
        : count.unshown
          ? rv('progress.unshown', { count: count.unshown })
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
    ...(list.some((i) => i.key === notDrawn && !i.files.some((f) => stood.has(f.id)))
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
    ...(marks.lost > 0
      ? [{ text: mv('phone.lostVerdicts', { count: marks.lost }), warn: true as const }]
      : []),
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
            cant.has(i.key) || isFreed(i.after) ? mv('phone.cant') : '',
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
  // Why a queued note did not go, or could not be taken back.
  const whyNot = (c: QueuedCapture | undefined) => {
    if (c?.review?.withdraw) return mv('phone.notTakenBack');
    if (c?.why === 'hand_in_moved') return mv('phone.moved');
    return mv('phone.refused', { message: c?.refused ?? '' });
  };
  // Came too late, and the screen already shows another hand-in than the one it was written on.
  const movable = (c: QueuedCapture) => {
    const on = c.review?.on;
    if (c.why !== 'hand_in_moved' || c.review?.withdraw || !stamp) return false;
    return (
      !on || on.round !== stamp.round || on.handoff !== stamp.handoff || on.phase !== stamp.phase
    );
  };
  // What can be done with a queued note but change its words: take it back, or, one that came too
  // late, put it in the round on the screen.
  const queuedActs = (capture: QueuedCapture, after?: () => void) => (
    <>
      {movable(capture) && stamp ? (
        <button
          type="button"
          className="btn quiet sm"
          onClick={() => {
            void moveQueuedNote(capture, stamp);
            after?.();
          }}
        >
          {mv('phone.moveHere')}
        </button>
      ) : null}
      <button
        type="button"
        className="btn quiet sm"
        onClick={() => {
          void discardQueued(capture);
          after?.();
        }}
      >
        {mv(capture.review?.withdraw ? 'phone.understood' : 'phone.discard')}
      </button>
    </>
  );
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
          openEdit({ item: on, evidence: file, anchor }, { text: queued.text, capture })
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
          onClick={() => on && showPlace(on, { note: n.id })}
        >
          {n.text}
          <small>{on ? `${on.title} · ${anchorWord(n.anchor)}` : rv('notes.noFile')}</small>
        </button>
        <span className="rvp-state" data-state={state}>
          {state === 'refused' ? whyNot(capture) : mv(`phone.${state}`)}
        </span>
        {capture ? (
          queuedActs(capture, () => setLocal((was) => was.filter((x) => x.id !== n.id)))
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
                { text: n.text, ...(capture ? { capture } : { note: n.id }) },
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
  const fullItem = list.find((i) => i.key === full);
  // A pick is a comment on the computer: not offered with no connection.
  const picks = note?.onSend && !offline ? (note as ReaderNote) : undefined;
  const meta = (item: ReviewItem) => {
    const older = olderRound(item);
    const word = stateWord(review, item);
    const left = toSee(item);
    return (
      <>
        <span>{rv(`kind.${item.kind}`)}</span>
        {older ? <em>{older}</em> : null}
        {word ? <em>{word}</em> : null}
        {besideState(review, item, sizes[item.key]) ? <span>{sizes[item.key]}</span> : null}
        {left.length > 0 ? (
          <span className="rvp-tosee">{mv('phone.toSee', { sizes: left.join(', ') })}</span>
        ) : null}
      </>
    );
  };
  // The person's notes on an item marked to change, in its card.
  const mine = (item: ReviewItem) => [
    ...present.filter((n) => n.item === item.key).map((n) => ({ key: String(n.id), text: n.text })),
    ...unsent.filter((d) => d.item.key === item.key).map((d) => ({ key: d.target, text: d.text })),
  ];
  const theirNotes = (item: ReviewItem) =>
    item.after.marks ? <MarkNotes marks={item.after.marks} name={item.after.filename} /> : null;
  // A marked picture that is there to be looked at: its numbers and its notes point at each other.
  const linked = (item: ReviewItem, view: ReactElement) =>
    item.after.marks && !isFreed(item.after) ? (
      <MarkLinked key={item.key}>{view}</MarkLinked>
    ) : (
      view
    );
  const card = (item: ReviewItem, at: number) => {
    const said = status(item);
    const judged = judging && round.includes(item);
    // What was judged good, what came back as it was and the other files wait folded.
    const folds =
      said.verdict === 'ok' ||
      review.others.includes(item) ||
      (review.folded.includes(item) && said.verdict !== 'fix');
    const folded = closed.has(item.key) || (folds && !unfolded.has(item.key));
    const drawn = (
      <Card
        key={item.key}
        item={item}
        current={item.key === current?.key}
        folded={folded}
        near={
          item.key !== full &&
          (near ? near.has(item.key) : at < FIRST_CARDS || item.key === current?.key)
        }
        status={said}
        meta={meta(item)}
        gone={item.after.changed ? 'changed' : isFreed(item.after) ? 'freed' : undefined}
        round={fileRound(item, roundOf)}
        offline={offline}
        onUnfold={() => {
          setCurrentFile(item.after.id);
          unfold(item.key);
        }}
        onFold={() => fold(item.key)}
        onShows={onShows}
        notes={theirNotes(item)}
        foot={
          judged ? (
            <>
              {said.verdict === 'fix' && mine(item).length > 0 ? (
                <ul className="rvp-mine">
                  {mine(item).map((n) => (
                    <li key={n.key}>
                      <button type="button" onClick={() => setSheet('notes')}>
                        <b>{mv('phone.yourNote')}</b> {n.text}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="rvp-row">
                <button
                  type="button"
                  className="btn quiet"
                  aria-pressed={said.verdict === 'ok'}
                  // Not in sight, not good: it can only be taken back, or said to need a change.
                  disabled={
                    item.files.length === 0 || (cant.has(item.key) && said.verdict !== 'ok')
                  }
                  onClick={() => ok(item)}
                >
                  <Icon name="check" />
                  {rv('ok')}
                </button>
                <button
                  type="button"
                  className="btn quiet"
                  data-danger="true"
                  aria-pressed={said.verdict === 'fix'}
                  disabled={item.files.length === 0}
                  onClick={() => fix(item)}
                >
                  {rv('fix')}
                </button>
              </div>
            </>
          ) : undefined
        }
      >
        {() => (
          <Blind item={item} files={files} note={picks}>
            <ItemBody item={item} compact />
          </Blind>
        )}
      </Card>
    );
    return linked(item, drawn);
  };

  // One file back or on, from anywhere in a long one.
  const step = (dir: 1 | -1) =>
    order.length > 1 ? (
      <button
        type="button"
        className="rvp-x"
        aria-label={t(dir < 0 ? 'evidence.prevFile' : 'evidence.nextFile')}
        disabled={!order[place + dir]}
        onClick={() => go(order[place + dir])}
      >
        <Icon name={dir < 0 ? 'left' : 'right'} />
      </button>
    ) : null;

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
        // Anywhere in the review, not the column alone: closing what lay over it is moving too.
        onPointerDown={took}
        onTouchStart={took}
        onWheel={took}
        onKeyDown={took}
        // What the keyboard takes of the screen: the sheets stand above it.
        style={{ '--kb': `${keyboard}px` } as CSSProperties}
      >
        <header className="rvp-top">
          <button
            type="button"
            className="rvp-x"
            aria-label={rv('back.to', { task })}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
          {step(-1)}
          <button
            type="button"
            className="rvp-pill"
            aria-haspopup="dialog"
            onClick={() => setSheet('list')}
          >
            <span aria-live="polite">
              {progress}
              {unshowable ? (
                <em
                  className="rvp-cant"
                  role="img"
                  aria-label={mv('phone.cannotShow', { count: unshowable })}
                >
                  <Icon name="warn" />
                  {unshowable}
                </em>
              ) : null}
            </span>
            <span className="rv-progress" aria-hidden="true">
              <i
                style={{
                  width: `${count.total ? ((count.total - count.unseen) / count.total) * 100 : 0}%`,
                }}
              />
            </span>
          </button>
          {step(1)}
          <button
            type="button"
            className="btn quiet rvp-notes"
            aria-haspopup="dialog"
            aria-label={
              notesCount ? mv('phone.notes', { count: notesCount }) : mv('phone.notesNone')
            }
            onClick={() => setSheet('notes')}
          >
            {mv('phone.notesNone')}
            {notesCount > 0 ? <span className="rv-count">{notesCount}</span> : null}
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
                setFull(null);
                setUnfolded(new Set());
                setClosed(new Set());
                setCurrentFile(undefined);
                feed.current?.scrollTo?.({ top: 0 });
                data.see();
              }}
            >
              {nextRound ? rv('round.see', { n: newer.round }) : rv('round.other.see')}
            </button>
          </p>
        ) : null}
        <div
          ref={feed}
          className="rvp-feed"
          onScroll={() =>
            window.requestAnimationFrame(() => {
              measure();
              stick();
            })
          }
        >
          {notDone.length > 0 ? <h3 className="rvp-group">{rv('rail.flagged')}</h3> : null}
          {notDone.map(card)}
          {notDone.length > 0 ? <h3 className="rvp-group">{mv('phone.listRest')}</h3> : null}
          {round.filter((i) => !notDone.includes(i)).map(card)}
          {apart.yours.length > 0 ? (
            <h3 className="rvp-group">{t('iv2.yours', { count: apart.yours.length })}</h3>
          ) : null}
          {apart.yours.map(card)}
          {elsewhere > 0 ? (
            <h3 className="rvp-group">{mv('phone.others', { count: elsewhere })}</h3>
          ) : null}
          {apart.others.map(card)}
          {beside.map((b) => (
            <button
              key={`b${b.file.id}`}
              type="button"
              className="rvp-entry rvp-beside"
              onClick={() => go(b.item)}
            >
              {b.file.filename}
              <small>{besideWords(b)}</small>
            </button>
          ))}
        </div>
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
            {away ? (
              <>
                <button type="button" className="btn quiet" disabled>
                  {rv('back')}
                </button>
                <button type="button" className="btn primary" disabled>
                  {rv('approve')}
                </button>
              </>
            ) : null}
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
        {fullItem
          ? linked(
              fullItem,
              <FullView
                item={fullItem}
                meta={meta(fullItem)}
                notes={theirNotes(fullItem)}
                onClose={() => setFull(null)}
              >
                <Blind item={fullItem} files={files} note={picks}>
                  <ItemBody key={fullItem.key} item={fullItem} compact={false} />
                </Blind>
              </FullView>,
            )
          : null}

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
                {apart.yours.length > 0 ? (
                  <>
                    <h4>{t('iv2.yours', { count: apart.yours.length })}</h4>
                    <ul>{apart.yours.map(entry)}</ul>
                  </>
                ) : null}
                {elsewhere > 0 ? (
                  <>
                    <h4>{rv('rail.others', { count: elsewhere })}</h4>
                    <ul>
                      {apart.others.map(entry)}
                      {beside.map((b) => (
                        <li key={`b${b.file.id}`}>
                          <button type="button" className="rvp-entry" onClick={() => go(b.item)}>
                            {b.file.filename}
                            <small>{besideWords(b)}</small>
                          </button>
                        </li>
                      ))}
                    </ul>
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
                        {c.refused === undefined ? mv('phone.queued') : whyNot(c)}
                      </span>
                      {queuedActs(c)}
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
            name={`review-note:${task}:${composer.target}`}
            composer={composer}
            initial={drafts.get(composer.target)?.text ?? composer.edit?.text ?? ''}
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
      {takingBack}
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

// The sheet a note is written in, standing on the keyboard, typed or dictated.
function NoteBox({
  name,
  composer,
  initial,
  offline,
  goes,
  older,
  onText,
  onSave,
  onCancel,
}: {
  // Names the box for dictation: its item and the place the note is about.
  name: string;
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
  // What the box holds, ahead of its drawing: dictated words come in one after another.
  const held = useRef(text);
  held.current = text;
  const write = (value: string) => {
    held.current = value;
    setText(value);
    onText(value);
  };
  const voice = useDictation({
    field: area,
    box: name,
    onText: (change) => write(change(held.current)),
  });
  const save = () => {
    if (!text.trim() || saving) return false;
    setSaving(true);
    setError(null);
    void onSave(text.trim())
      .catch(() => mv('phone.noQueue'))
      .then((no) => {
        if (!no) return;
        setError(no);
        setSaving(false);
      });
    return true;
  };
  // Pressed while it listens, it takes the words still to come along.
  const submit = voice.sends(save);
  const quote =
    composer.anchor.t === 'lines' || composer.anchor.t === 'text'
      ? composer.anchor.quote
      : undefined;
  return (
    <form
      className="rvp-sheet rvp-note rv-composer vw-ui"
      aria-label={rv('note.on')}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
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
        onChange={(e) => write(e.target.value)}
      />
      {older ? <p>{mv('phone.older')}</p> : null}
      {goes && !offline ? <p>{goes}</p> : null}
      {offline ? <p role="status">{mv('phone.offlineNote')}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      <div className="rvp-row">
        <button
          type="button"
          className="btn quiet"
          onClick={() => {
            voice.cancel();
            onCancel();
          }}
        >
          {rv('note.cancel')}
        </button>
        {voice.button}
        <button
          type="submit"
          className="btn primary"
          disabled={(!text.trim() && !voice.listening) || saving || voice.closing}
        >
          {voice.closing ? t('voice.sending') : rv('note.save')}
        </button>
      </div>
      {voice.box}
    </form>
  );
}
