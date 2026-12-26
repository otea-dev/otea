import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { postSendBack, refusalOf } from '../../api.ts';
import { useAppAround } from '../../app/context.tsx';
import { useFileUrl } from '../../evidence-files.ts';
import { t } from '../../i18n/i18n.ts';
import { useEscape } from '../../kit/escape.ts';
import { Icon } from '../../kit/Icon.tsx';
import { focusFirst, holdTab, returnFocus } from '../../kit/pop/focus.ts';
import { toast } from '../../kit/pop/toast.tsx';
import { assistantUnknown } from '../../listening.ts';
import { reduced } from '../../motion/reduced.ts';
import { captureId } from '../../offline/capture-queue.ts';
import { takeLost } from '../../offline/marks-queue.ts';
import { useQueue } from '../../offline/queue-store.ts';
import { holdBackOnPhone } from '../../phone/back.ts';
import type { Evidence } from '../../types.ts';
import { NoteBox } from '../annotate/NoteBox.tsx';
import type { ReaderDecide, ReaderNote } from '../evidence/EvidenceViewer.tsx';
import { isFreed } from '../evidence/Freed.tsx';
import type { ReaderPick } from '../evidence/reader-pick.ts';
import { MarkNotes } from '../mark/MarkNotes.tsx';
import { RemoveFile } from '../RemoveFile.tsx';
import { type Asked, askLine, judgePress, type Left } from './approve.ts';
import { askAbout } from './ask-about.ts';
import { Blind } from './Blind.tsx';
import { composing, type Focus, type ReviewApi, ReviewContext } from './context.tsx';
import { ItemBody } from './ItemBody.tsx';
import {
  countOf,
  itemOfFile,
  kindOf,
  notesShown,
  type ReviewItem,
  roundsOf,
  statusOf,
  walk,
} from './model.ts';
import {
  type Exit,
  enter,
  followRoute,
  type Leave,
  leave,
  moveAfterMs,
  type Origin,
  takeOrigin,
} from './motion.ts';
import { NoteCrop } from './NoteCrop.tsx';
import {
  type Anchor,
  anchorOfPick,
  anchorWord,
  noteAnchor,
  placeFrom,
  type ReviewNote,
} from './notes.ts';
import { besideState, Glyph, ICON, Rail, stateWord, useOlderRound } from './Rail.tsx';
import { useAskBeforeTakingBack } from './take-back.tsx';
import { askKey, forgetDrafts, settleDrafts, useDrafts, useUnsentIn } from './unsent.ts';
import { useHandIn } from './use-hand-in.ts';
import { rv } from './words.ts';
import { mv } from './words-media.ts';

// The review of a whole hand-in, in the whole window: a checklist of everything the round
// delivered, the walk that goes only to what changed, «looks good» or «needs a change» for each,
// notes on the exact place, and the decision at the top right. What is paired, changed and seen is
// the server's reading (GET /items/:id/hand-in); the notes are the item's own review comments.

export type ReviewProps = {
  open: boolean;
  onClose: () => void;
  // The files of the item, and the one the review was opened on.
  evidence: readonly Evidence[];
  at: number;
  onAt: (at: number) => void;
  decide?: ReaderDecide | undefined;
  note?: ReaderNote | undefined;
  // A line or a node the person picked on the page, and whether to write a note on it.
  start?: ReaderPick | undefined;
  write?: boolean | undefined;
  // A file was drawn and stood on the screen.
  onSeen?: ((evidence: number) => void) | undefined;
  renderFile: (file: Evidence) => ReactNode;
};

// What the way in and the way out share: the card the review came from, and the leave that is
// running (started by the back arrow, Escape or a decision, whichever came first).
type Handle = {
  root: HTMLElement | null;
  origin: Origin | null;
  leaving: Leave | null;
  // What the person has left on the files of the card, to show on it when the review is back in it.
  notes: () => number;
};

export function Review(props: ReviewProps) {
  const [mounted, setMounted] = useState(props.open);
  const handle = useRef<Handle>({ root: null, origin: null, leaving: null, notes: () => 0 });
  if (props.open && !mounted) {
    setMounted(true);
    handle.current.origin = takeOrigin() ?? handle.current.origin;
  }
  const begin = useCallback((kind: Exit): Leave | null => {
    const h = handle.current;
    if (h.leaving || !h.root) return h.leaving;
    h.leaving = leave(h.root, h.origin, kind, { notes: h.notes() });
    return h.leaving;
  }, []);
  useEffect(() => {
    const h = handle.current;
    if (props.open) {
      // Asked for again while it is leaving: it stays.
      if (h.leaving && h.root) {
        h.leaving.revert();
        h.leaving = null;
      }
      return;
    }
    if (!mounted) return;
    const going = h.leaving ?? begin('back');
    let alive = true;
    void (going?.done ?? Promise.resolve()).then(() => {
      if (!alive) return;
      h.leaving = null;
      h.origin = null;
      h.root = null;
      setMounted(false);
    });
    return () => {
      alive = false;
    };
  }, [props.open, mounted, begin]);
  if (!mounted) return null;
  return createPortal(<Shell {...props} handle={handle.current} begin={begin} />, document.body);
}

// `key`: the box of words already kept, opened again from the list.
type Writing = { item: string; evidence: number; anchor: Anchor; id?: number; key?: string };

// Words typed for a place and not saved: kept for that place while the page lives, through Escape,
// another place and a review closed and opened again. The phone's review keeps its own in the same
// store (`unsent.ts`), so both write the same shape: `id` is the one a note would be sent under,
// `edit` the note on the item whose words are being changed, `wrote` the hand-off they were
// written on.
type Draft = {
  item: ReviewItem;
  evidence: Evidence;
  anchor: Anchor;
  target: string;
  id: string;
  edit?: { text: string; note?: number };
  text: string;
  wrote?: string | undefined;
  // A question not sent: no note, so no send-back takes it.
  ask?: true;
};

const targetOf = (item: string, evidence: number, anchor: Anchor) =>
  `${item}:${evidence}:${JSON.stringify(placeFrom(anchor, { round: 2, priorRound: 1 }))}`;

// How long a question beside Aprobar stands before it settles.
const ASK_MS = 6000;

const same = (a: Anchor, b: Anchor) =>
  JSON.stringify(placeFrom(a, { round: 2, priorRound: 1 })) ===
  JSON.stringify(placeFrom(b, { round: 2, priorRound: 1 }));

// Why a change proposed was not taken, as the server said it.
const whyNot = (why: unknown): false | string => (why instanceof Error ? why.message : false);

// A button held down with Enter or Space clicks again and again: only the first counts.
const oncePerKey = (e: { repeat: boolean; key: string; preventDefault: () => void }) => {
  if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
};

function Shell({
  open,
  onClose,
  evidence,
  at,
  onAt,
  decide,
  note: given,
  start,
  write,
  onSeen,
  renderFile,
  handle,
  begin,
}: ReviewProps & { handle: Handle; begin: (kind: Exit) => Leave | null }) {
  const [note, takingBack] = useAskBeforeTakingBack(given);
  const root = useRef<HTMLDivElement>(null);
  const openNow = useRef(open);
  openNow.current = open;
  const app = useAppAround();
  // The task this review is of, named on the way back («← CAM-3»).
  const itemId = evidence[0]?.itemId ?? '';
  const [startFile] = useState(() => evidence[at]?.id);
  const data = useHandIn({ itemId, evidence, wanted: startFile });
  const fileUrl = useFileUrl();
  const { review, marked, count, mark } = data;
  const olderRound = useOlderRound(review);

  // ---- where the person is ----
  const [currentFile, setCurrentFile] = useState(startFile);
  const current = itemOfFile(review, currentFile) ?? review.changed[0] ?? review.items[0];
  const status = useCallback((item: ReviewItem) => statusOf(item, marked), [marked]);
  const [railOpen, setRailOpen] = useState(false);
  // Where the review was asked to look. A note asked for in the list is let go after a moment; a
  // place cited on the page stands until the person goes to another file, since its view may still
  // be reading it.
  const [focus, setFocus] = useState<Focus | null>(null);
  useEffect(() => {
    if (focus?.note === undefined) return;
    const timer = window.setTimeout(() => setFocus(null), 1500);
    return () => window.clearTimeout(timer);
  }, [focus]);
  const go = useCallback((item: ReviewItem | null | undefined) => {
    if (!item) return;
    setCurrentFile(item.after.id);
    setRailOpen(false);
    setFocus(null);
  }, []);
  const step = useCallback(
    (dir: 1 | -1) => go(walk(review, status, current?.key, dir)),
    [review, status, current?.key, go],
  );
  const all = useCallback(
    (dir: 1 | -1) => {
      const list = [...review.changed, ...review.folded, ...review.others];
      const found = list.findIndex((i) => i.key === current?.key);
      go(list[(found + dir + list.length) % list.length]);
    },
    [review, current?.key, go],
  );

  // ---- what is on the screen ----
  const told = useRef(onAt);
  told.current = onAt;
  // The page is told which file the review is on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each file the review turns to
  useEffect(() => {
    if (!openNow.current) return;
    const found = evidence.findIndex((e) => e.id === current?.after.id);
    if (found >= 0) told.current(found);
  }, [current?.after.id]);
  // A file is seen only once its view drew it and it stood half a second: never for being asked
  // for, while it loads, when it could not be read, or while the person runs past it.
  const [stood, setStood] = useState<ReadonlySet<number>>(new Set());
  const markDrawn = useRef<(ids: ReadonlySet<number>) => void>(() => undefined);
  markDrawn.current = (ids) => {
    const files = [...review.changed, ...review.folded]
      .flatMap((i) => i.files)
      .filter((f) => ids.has(f.id) && !marked.find((h) => h.evidence === f.id)?.mark.seen);
    mark(files, { seen: true });
  };
  const seenBy = useRef(onSeen);
  seenBy.current = onSeen;
  // The files drawn right now, by how many views hold each.
  const drawnNow = useRef(new Map<number, number>());
  // The files a view said it could not show, until one of them is drawn after all.
  const [unshown, setUnshown] = useState<ReadonlySet<number>>(new Set());
  const cannot = useCallback(
    (id: number) => setUnshown((was) => (was.has(id) ? was : new Set(was).add(id))),
    [],
  );
  // Those with a part too large to draw: seen by what was drawn, never recorded as opened.
  const partial = useRef(new Set<number>());
  const showing = useCallback((id: number, part?: boolean) => {
    if (part) partial.current.add(id);
    drawnNow.current.set(id, (drawnNow.current.get(id) ?? 0) + 1);
    setUnshown((was) => {
      if (!was.has(id)) return was;
      const next = new Set(was);
      next.delete(id);
      return next;
    });
    const timer = window.setTimeout(() => {
      if (!openNow.current) return;
      if (!partial.current.has(id)) seenBy.current?.(id);
      markDrawn.current(new Set([id]));
      setStood((was) => (was.has(id) ? was : new Set(was).add(id)));
    }, 500);
    return () => {
      window.clearTimeout(timer);
      const left_ = (drawnNow.current.get(id) ?? 1) - 1;
      if (left_ > 0) drawnNow.current.set(id, left_);
      else drawnNow.current.delete(id);
    };
  }, []);
  // What stood before the hand-in was read is marked once it is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the reading arrives
  useEffect(() => {
    if (review.loaded) markDrawn.current(stood);
  }, [review.loaded]);

  // ---- notes ----
  const left = note?.left;
  const isPending = note?.pending;
  const notes = useMemo(
    () => notesShown(review, evidence, left, isPending, !!decide),
    [left, isPending, review, evidence, decide],
  );
  // Those of this round: what the counts and the list of what goes back are of.
  const present = notes.filter((n) => !n.earlier);
  const pending = notes.filter((n) => n.pending);
  const notesOf = useCallback(
    (item: ReviewItem) => notes.filter((n) => n.item === item.key),
    [notes],
  );
  const noted = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of notes) if (n.item && !n.earlier) map.set(n.item, (map.get(n.item) ?? 0) + 1);
    return map;
  }, [notes]);
  const [writing, setWriting] = useState<Writing | null>(null);
  const writingKey = writing
    ? (writing.key ?? targetOf(writing.item, writing.evidence, writing.anchor))
    : '';
  const [drafts, keepDrafts] = useDrafts<Draft>(app?.project?.id, itemId);
  // What this device still holds of the item: its queued notes, and verdicts that did not arrive.
  const held = useUnsentIn(app?.project?.id, itemId);
  const [lost, setLost] = useState(0);
  const projectId = app?.project?.id;
  useEffect(() => {
    const gone = takeLost(projectId, itemId);
    if (gone > 0) setLost((n) => n + gone);
  }, [projectId, itemId]);
  const forget = (key: string) => keepDrafts((all_) => all_.delete(key));
  // What was kept is judged against the notes the item has now, and what still waits in the queue.
  const queue = useQueue();
  useEffect(() => {
    if (left && isPending)
      settleDrafts(app?.project?.id, itemId, {
        thread: left,
        pending: isPending,
        queued: (id) => !queue.read || queue.captures.some((c) => c.id === id),
      });
  });
  // Written before the hand-off on the screen arrived.
  const older = (d: Draft | undefined) =>
    d?.wrote !== undefined && data.hand?.handoff !== undefined && d.wrote !== data.hand.handoff;
  const [busy, setBusy] = useState(false);
  const [noteFailed, setNoteFailed] = useState(false);
  const [panel, setPanel] = useState<'none' | 'notes' | 'send'>('none');

  // Where no round keeps a note, the review keeps it and sends it as the words of the send-back.
  const asReason = !!decide?.back?.asReason;
  const writes = !!note || asReason;
  const pin = useCallback(
    (item: ReviewItem, file: Evidence, anchor: Anchor) => {
      if (!writes) return;
      const found = notes.find(
        (n) => n.item === item.key && n.evidence === file.id && same(n.anchor, anchor),
      );
      if (found && !(found.pending && note?.onEdit)) {
        setPanel('notes');
        setFocus({ note: found.id });
        return;
      }
      setNoteFailed(false);
      setWriting({
        item: item.key,
        evidence: file.id,
        anchor,
        ...(found ? { id: found.id } : {}),
      });
    },
    [note, notes, writes],
  );
  const writingOn = writing ? review.items.find((i) => i.key === writing.item) : undefined;
  const save = async (text: string) => {
    if (!writing) return;
    // Kept here with the words typed: they go with the send-back.
    if (asReason && writing.id === undefined) return setWriting(null);
    if (!note) return;
    setBusy(true);
    setNoteFailed(false);
    const went =
      writing.id !== undefined
        ? await note.onEdit?.(writing.id, text)
        : await note.onSend(
            text,
            noteAnchor(writing.evidence, writing.anchor, roundsOf(writingOn)),
          );
    setBusy(false);
    if (went) {
      forget(writingKey);
      setWriting(null);
    } else setNoteFailed(true);
  };
  const remove = async (id: number) => {
    if (!(await note?.onWithdraw?.(id))) return;
    keepDrafts((all_) => {
      for (const [key, d] of all_) if (d.edit?.note === id) all_.delete(key);
    });
    setWriting(null);
  };

  // A line or a node picked on the page, to write a note on: the box opens on it.
  const wrote = useRef(false);
  useEffect(() => {
    if (!write || !start || !note || wrote.current || !current || !review.loaded) return;
    wrote.current = true;
    setWriting({
      item: current.key,
      evidence: current.after.id,
      anchor: anchorOfPick(start, roundsOf(current)),
    });
  }, [write, start, note, current, review.loaded]);
  // A note's cite or a proof chip on the page: the review opens at its place.
  const cited = useRef(false);
  useEffect(() => {
    if (write || !start || cited.current || !current || !(review.loaded || data.failed)) return;
    cited.current = true;
    const anchor = anchorOfPick(start, roundsOf(current));
    if (anchor.t !== 'item') setFocus({ anchor });
  }, [write, start, current, review.loaded, data.failed]);

  // ---- judging ----
  // A verdict is on what was drawn: of a capture at several sizes, on those shown.
  const judging = !!decide;
  const [notDrawn, setNotDrawn] = useState<string | undefined>(undefined);
  const advance = useRef<number | undefined>(undefined);
  const drawnOf = useCallback(
    (item: ReviewItem) => item.files.filter((f) => drawnNow.current.has(f.id) || stood.has(f.id)),
    [stood],
  );
  const all_ = useCallback(
    (files_: ReviewItem['files'], verdict: 'ok' | 'fix') =>
      files_.every((f) => marked.find((h) => h.evidence === f.id)?.mark.verdict === verdict),
    [marked],
  );
  const ok = useCallback(
    (item: ReviewItem) => {
      if (!judging || item.files.length === 0) return;
      const drawn = drawnOf(item);
      // What is not on the screen cannot be called good.
      if (drawn.length === 0) return setNotDrawn(item.key);
      setNotDrawn(undefined);
      const on = all_(drawn, 'ok');
      mark(drawn, { seen: true, verdict: on ? null : 'ok' });
      if (on) return;
      // On to what is left, after a breath, so the mark is seen.
      const next = walk(review, status, item.key, 1);
      if (next && !status(next).seen)
        advance.current = window.setTimeout(() => openNow.current && go(next), reduced() ? 0 : 380);
    },
    [judging, drawnOf, all_, status, mark, review, go],
  );
  // Moved by the person in the meantime: the review does not move them again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each item shown
  useEffect(() => () => window.clearTimeout(advance.current), [current?.key]);
  const fix = useCallback(
    (item: ReviewItem) => {
      if (!judging || item.files.length === 0) return;
      setNotDrawn(undefined);
      // A file that could not be read can still be said to need a change.
      const drawn = drawnOf(item);
      const files_ = drawn.length > 0 ? drawn : item.files;
      const on = all_(files_, 'fix');
      // Seen only what was drawn: a change can be asked of a file that never was.
      mark(files_, { verdict: on ? null : 'fix', ...(drawn.length > 0 ? { seen: true } : {}) });
      if (!on && writes && !pending.some((n) => n.item === item.key))
        setWriting({ item: item.key, evidence: item.after.id, anchor: { t: 'item' } });
    },
    [judging, drawnOf, all_, mark, writes, pending],
  );

  // ---- the decision ----
  const flagged = [...review.changed, ...review.folded].filter((i) => status(i).verdict === 'fix');
  // Words typed for a place and not saved yet go with a send-back too.
  const unsaved = [...drafts].filter(
    ([, d]) => !d.edit && !d.ask && d.text.trim() && evidence.some((e) => e.id === d.evidence.id),
  );
  const questions = [...drafts.values()].filter(
    (d) => d.ask && review.items.some((i) => i.after.filename === d.evidence.filename),
  ).length;
  const draftItem = (d: Draft) => itemOfFile(review, d.evidence.id);
  const olderWords = unsaved.filter(([, d]) => older(d)).length;
  const bare = flagged.filter(
    (i) =>
      !pending.some((n) => n.item === i.key) &&
      !unsaved.some(([, d]) => draftItem(d)?.key === i.key),
  );
  const total = pending.length + bare.length + unsaved.length;
  const what: Left = {
    unseen: count.unseen,
    total: count.total,
    flagged: flagged.length,
    notes: pending.length + unsaved.length + held.waiting + held.refused,
    questions,
    verdicts: held.verdicts,
    ...(data.hand ? {} : { unread: true }),
  };
  const approval = decide?.approve;
  const [asked, setAsked] = useState<Asked | null>(null);
  // Pressed with another hand-off there, or with no way to tell: it is said, and nothing is
  // approved.
  const [stopped, setStopped] = useState<'newer' | 'unknown' | undefined>(undefined);
  const seeNewer = useRef<HTMLButtonElement>(null);
  const newer = data.newer;
  // A later round of the same step is named by its number; any other hand-off is only «new».
  const nextRound =
    !!newer &&
    !!data.hand &&
    newer.round > data.hand.round &&
    newer.handoff.split(':')[0] === data.hand.handoff?.split(':')[0];
  const keyDown = useRef(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const said = asked && approval ? askLine(what, approval.ask, approval.label) : null;
  // A question stands only for what it was asked about: anything flagged or written since, another
  // hand-off or a warning of the page's, and it is asked afresh; and it settles by itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each of them unsettles the question
  useEffect(
    () => setAsked(null),
    [
      what.flagged,
      what.notes,
      questions,
      what.verdicts,
      newer?.handoff,
      data.hand?.handoff,
      decide?.warn,
    ],
  );
  useEffect(() => {
    if (!asked) return;
    const timer = window.setTimeout(() => setAsked(null), ASK_MS);
    return () => window.clearTimeout(timer);
  }, [asked]);
  useEffect(() => {
    if (stopped === 'newer' && newer) seeNewer.current?.focus();
  }, [stopped, newer]);

  // What the person left on the files of the card the review came from, to show on it.
  handle.notes = () => {
    const ids = handle.origin?.ids ?? [];
    return pending.filter((n) => ids.length === 0 || ids.includes(n.evidence ?? 0)).length;
  };

  const goingBack = useRef(false);
  const sendingNow = useRef(false);
  const approving = useRef(false);
  // The parent still to be told that the person closed it, and it is told once: as the leave ends, or
  // as the review is taken off the page before that, or it would open again when it is put back.
  const owed = useRef<(() => void) | null>(null);
  const tell = useCallback(() => {
    const close = owed.current;
    owed.current = null;
    close?.();
  }, []);
  useLayoutEffect(() => tell, [tell]);
  const back = useCallback(() => {
    // Nothing is left half done: a send or an approval on its way is waited for.
    if (goingBack.current || sendingNow.current) return;
    goingBack.current = true;
    owed.current = onClose;
    const going = begin('back');
    void (going?.done ?? Promise.resolve()).then(tell);
  }, [begin, onClose, tell]);

  const stay = () => {
    handle.leaving?.revert();
    handle.leaving = null;
  };

  // Words typed or changed and not saved stay on the item as notes of the round: approving loses
  // none of them. False when one could not be saved.
  const keepTyped = async (): Promise<boolean> => {
    for (const [key, d] of drafts) {
      const text = d.text.trim();
      const was = pending.find((n) => n.id === d.edit?.note);
      if (d.ask || !text || !note) continue;
      if (!d.edit) {
        if (!evidence.some((e) => e.id === d.evidence.id)) continue;
        const anchor = noteAnchor(d.evidence.id, d.anchor, roundsOf(draftItem(d)));
        if (!(await note.onSend(text, anchor))) return false;
      } else if (was && text !== was.text) {
        if (!(await note.onEdit?.(was.id, text))) return false;
      } else continue;
      forget(key);
    }
    return true;
  };

  // Sent once: further presses wait until the page takes it, or says it did not.
  const approveNow = async () => {
    if (!approval || approving.current) return;
    approving.current = true;
    setStopped(undefined);
    // What is approved is what was looked at: the hand-off is asked for once more.
    const still = await data.stillNewest();
    if (still !== 'same') {
      approving.current = false;
      setAsked(null);
      setStopped(still);
      return;
    }
    if (!(await keepTyped())) {
      approving.current = false;
      setAsked(null);
      setRefusal(rv('notes.failed'));
      return;
    }
    if (!openNow.current) return;
    begin('approve');
    approval.confirm(data.hand?.handoff);
    // The page takes the move and closes the review; if it is still open, it did not take it.
    window.setTimeout(() => {
      if (!openNow.current) {
        followRoute('approve');
        return;
      }
      stay();
      setAsked(null);
      window.setTimeout(() => {
        approving.current = false;
      }, 1500);
    }, moveAfterMs('approve'));
  };

  const pressApprove = (detail: number) => {
    if (!approval || approval.blocked || approving.current) return;
    if (newer) {
      setAsked(null);
      setStopped('newer');
      seeNewer.current?.focus();
      return;
    }
    const how = { detail, held: keyDown.current };
    const now = Date.now();
    const verdict = judgePress(asked, what, approval.ask, how, now);
    if (verdict === 'go') void approveNow();
    else if (verdict === 'ask') setAsked({ left: what, ask: approval.ask, at: now });
  };

  // ---- sending back ----
  const [sending, setSending] = useState(false);
  // One key for one send, so a send that is tried again is one send-back.
  const sendKey = useRef<{ sig: string; key: string } | null>(null);
  const targets = decide?.back?.targets;
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const to = targets ? (picked ?? targets[0]?.to) : decide?.back?.to;
  // The send-back the review can make itself, with what it holds.
  const takes = !!(decide?.back?.direct || targets || decide?.back?.to);
  // What goes with the send-back and is not on the item yet: a note for what was flagged with
  // none, and the words typed and not saved.
  const unsent = () => [
    ...bare.map((item) => ({
      text: rv('flag.note'),
      anchor: noteAnchor(item.after.id, { t: 'item' }, { round: item.round }),
    })),
    ...unsaved.map(([, d]) => ({
      ...(d.id === undefined ? {} : { id: d.id }),
      text: d.text.trim(),
      anchor: noteAnchor(d.evidence.id, d.anchor, roundsOf(draftItem(d))),
    })),
  ];
  const send = async () => {
    if (!data.hand || total === 0 || sendingNow.current) return;
    sendingNow.current = true;
    setSending(true);
    setRefusal(null);
    const title = app?.all.find((i) => i.id === itemId)?.title ?? itemId;
    try {
      // The marks are on the server first; the send-back carries none, so none is written over.
      await data.settled();
      // A note changed and not saved goes as it was changed.
      for (const d of drafts.values()) {
        const was = pending.find((n) => n.id === d.edit?.note);
        if (was && d.text.trim() && d.text.trim() !== was.text)
          if (!(await note?.onEdit?.(was.id, d.text.trim()))) throw new Error(rv('notes.failed'));
      }
      const body = {
        round: data.hand.round,
        notes: unsent(),
        verdicts: [],
        ...(to === undefined ? {} : { to }),
        ...(data.hand.handoff === undefined ? {} : { handoff: data.hand.handoff }),
      };
      const sig = JSON.stringify([body, pending.map((n) => n.id)]);
      if (sendKey.current?.sig !== sig)
        sendKey.current = {
          sig,
          key: `rv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
        };
      begin('sendback');
      followRoute('sendback');
      if (app) await app.sendBack(itemId, body, sendKey.current.key, rv('send.done', { title }));
      else await postSendBack(itemId, body, sendKey.current.key);
      forgetDrafts(app?.project?.id, itemId);
      sendingNow.current = false;
      onClose();
    } catch (error) {
      sendingNow.current = false;
      stay();
      const why = refusalOf(error, t('sheet.refused'));
      setRefusal(why);
      // Said even when the review is no longer there to say it.
      if (!openNow.current) toast({ msg: why, id: itemId, fail: `move:${itemId}` });
    } finally {
      setSending(false);
    }
  };
  const openSend = () => {
    // With nothing of the review to take, and no round to keep a note for, the page's own box asks
    // why.
    if (decide?.back?.direct || (takes && total > 0)) {
      setPanel(panel === 'send' ? 'none' : 'send');
    } else decide?.back?.onClick?.();
  };

  // ---- keys ----
  const [keys, setKeys] = useState(false);
  const keysBox = useRef<HTMLElement>(null);
  const keysButton = useRef<HTMLButtonElement>(null);
  // Any press outside the box closes it; its own button's press is that button's to answer. A press
  // on a page drawn in a frame reaches this document only as the focus leaving for the frame.
  useEffect(() => {
    if (!keys) return;
    const down = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!keysBox.current?.contains(at) && !keysButton.current?.contains(at)) setKeys(false);
    };
    const away = () => {
      if (document.activeElement?.tagName === 'IFRAME') setKeys(false);
    };
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('blur', away);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      window.removeEventListener('blur', away);
    };
  }, [keys]);
  useEscape(open, 'dialog', () => {
    if (sendingNow.current || approving.current) return;
    const answered = !!asked;
    setAsked(null);
    if (writing) setWriting(null);
    else if (keys) setKeys(false);
    else if (panel !== 'none') setPanel('none');
    else if (railOpen) setRailOpen(false);
    else if (!answered) back();
  });
  useEffect(() => holdBackOnPhone(back), [back]);
  useLayoutEffect(() => {
    handle.root = root.current;
    if (!root.current) return;
    const coming = enter(root.current, handle.origin);
    return () => coming.cancel();
  }, [handle]);
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null;
    const node = root.current;
    if (node && !node.contains(document.activeElement)) focusFirst(node);
    return () => returnFocus(was);
  }, []);
  useEffect(() => holdTab(() => root.current), []);
  // What the keyboard was on may be gone with the item: it stays inside the review.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each item shown
  useEffect(() => {
    if (document.activeElement === document.body) root.current?.focus({ preventScroll: true });
  }, [current?.key, panel, writing === null]);
  useEffect(() => {
    // In the bubble, after the views: a key a view uses (a frame step, a divider) stays its own.
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        e.defaultPrevented ||
        // What is written in, a menu or a window hung from the layer, and what dictation shows keep
        // their keys.
        target.closest?.(
          'input, textarea, select, [contenteditable], [role="slider"], .take-back',
        ) ||
        target.closest?.('.rv-composer, .dl-composer, .pop, .vc-sheet, .vc-strip') ||
        composing() ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      )
        return;
      const key = e.key.toLowerCase();
      // A verdict is never given by a key held down.
      if (e.repeat && (key === 'o' || key === 'x')) return e.preventDefault();
      if (key === 'n') step(e.shiftKey ? -1 : 1);
      else if (key === 'p') step(-1);
      else if (key === 'j' || key === 'arrowright') all(1);
      else if (key === 'k' || key === 'arrowleft') all(-1);
      else if (key === 'o' && current) ok(current);
      else if (key === 'x' && current) fix(current);
      else if (key === '?') setKeys((k) => !k);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, all, ok, fix, current]);

  // ---- the parts ----
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const [diagramMode] = useState<NonNullable<ReviewApi['diagramMode']>>(() => ({}));
  const api: ReviewApi = useMemo(
    () => ({
      phone: false,
      diagramMode,
      pin,
      // A proposed change is a note with no words: its place says it, and it goes with the rest.
      // None while an agent works on the item: it would have it at once, with no way back.
      atWork: !!note?.agent,
      propose:
        note && !asReason && !note.agent
          ? (item, file, proposal) =>
              note
                .onSend('', noteAnchor(file.id, { t: 'proposal', proposal }, roundsOf(item)))
                .catch(whyNot)
          : undefined,
      change:
        note?.onChange && !asReason && !note.agent
          ? async (id, proposal) => (await note.onChange?.(id, proposal)?.catch(whyNot)) ?? false
          : undefined,
      withdraw: note?.onTakeBack ? async (...ids) => !!(await note.onTakeBack?.(ids)) : undefined,
      ask: askAbout({
        item: itemId,
        note,
        unheard:
          !!app && !assistantUnknown(app) && (!app.assistant || app.assistant.state === 'offline'),
        words: (_, file, anchor) => drafts.get(askKey(file.filename, anchor))?.text ?? '',
        keep: (item, file, anchor, text) =>
          keepDrafts((all_) => {
            const target = askKey(file.filename, anchor);
            if (!text.trim()) return void all_.delete(target);
            all_.set(target, {
              item,
              evidence: file,
              anchor,
              target,
              id: target,
              ask: true,
              text,
            });
          }),
      }),
      notesOf,
      draft:
        writing && writing.id === undefined ? { item: writing.item, anchor: writing.anchor } : null,
      size: (item, label) =>
        setSizes((was) => (was[item.key] === label ? was : { ...was, [item.key]: label })),
      showing,
      cannot,
      got: data.got,
      unseen: (id) => marked.some((h) => h.evidence === id && h.changed && !h.mark.seen),
      renderFile,
      focus,
      startFile,
    }),
    [
      diagramMode,
      pin,
      notesOf,
      writing,
      showing,
      cannot,
      data.got,
      renderFile,
      focus,
      startFile,
      marked,
      note,
      asReason,
      itemId,
      drafts,
      keepDrafts,
      app,
    ],
  );

  // Nothing handed in yet (a question with files): no round is named, and nothing is «all seen».
  const noRound = data.hand?.rounds.length === 0;
  // Of those not seen, the ones that cannot be: freed ones are known without opening them.
  const cant = countOf(
    marked.filter(
      (h) =>
        h.changed &&
        (unshown.has(h.evidence) || evidence.some((e) => e.id === h.evidence && isFreed(e))),
    ),
  ).unseen;
  const progress = !data.hand
    ? data.failed
      ? rv('progress.unread')
      : rv('progress.reading')
    : noRound
      ? rv('progress.none')
      : count.unseen === 0
        ? count.unshown
          ? rv('progress.unshown', { count: count.unshown })
          : rv(decide ? 'progress.decide' : 'progress.done')
        : [
            cant < count.unseen
              ? rv('progress.unseen', { n: count.unseen, total: count.total })
              : '',
            cant > 0 ? rv('cant.count', { count: cant }) : '',
          ]
            .filter(Boolean)
            .join(' · ');
  const title = data.hand && !noRound ? rv('round.review', { n: review.round }) : rv('title');
  const order = [...review.changed, ...review.folded, ...review.others];
  const place = order.findIndex((i) => i.key === current?.key) + 1;
  // With all seen there is nothing left to walk to; nor with no change but the one shown.
  const walks = count.unseen > 0 && review.changed.some((i) => i.key !== current?.key);
  // What the list of notes holds of this round: the number on its button, and on «Devolver».
  const listed = present.length + unsaved.length + bare.length;
  const editing = writing?.id === undefined ? undefined : notes.find((n) => n.id === writing.id);

  const noteBox = writing ? (
    <div className="rv-writing">
      <NoteBox
        key={writingKey}
        name={`review-note:${itemId}:${writingKey}`}
        onDraft={(text) =>
          keepDrafts((all_) => {
            const on = evidence.find((e) => e.id === writing.evidence);
            if (!text.trim() || text === editing?.text) return void all_.delete(writingKey);
            if (!writingOn || !on) return;
            const was = all_.get(writingKey);
            all_.set(writingKey, {
              item: writingOn,
              evidence: on,
              anchor: writing.anchor,
              target: writingKey,
              id: was?.id ?? captureId(),
              ...(writing.id === undefined
                ? {}
                : { edit: { note: writing.id, text: editing?.text ?? '' } }),
              text,
              wrote: was?.wrote ?? data.hand?.handoff,
            });
          })
        }
        words={{
          label: rv('note.on'),
          placeholder: rv('note.placeholder'),
          save: rv(judging ? 'note.save' : 'note.send'),
          cancel: rv('note.cancel'),
          remove: rv('notes.delete'),
        }}
        where={
          <>
            <span>{rv('note.on')}</span> <b>{writingOn?.title}</b> · {anchorWord(writing.anchor)}
          </>
        }
        quote={
          writing.anchor.t === 'lines' || writing.anchor.t === 'text'
            ? writing.anchor.quote
            : undefined
        }
        existing={drafts.get(writingKey)?.text ?? editing?.text}
        busy={busy}
        onSave={(text) => void save(text)}
        onCancel={() => {
          forget(writingKey);
          setWriting(null);
        }}
        onRemove={
          writing.id !== undefined && note?.onWithdraw
            ? () => void remove(writing.id as number)
            : undefined
        }
      />
      {older(drafts.get(writingKey)) ? <p className="rv-dim">{mv('phone.older')}</p> : null}
      {noteFailed ? (
        <p className="rv-refused" role="alert">
          {rv('notes.failed')}
        </p>
      ) : null}
    </div>
  ) : null;

  // What goes back is numbered in one run, 1 to N; the list of all notes numbers each file's own, as
  // the marks on it do.
  const sending_ = panel === 'send';
  const cropOf = (anchor: Anchor, evidenceId: number | undefined, item: ReviewItem | undefined) => {
    if (anchor.t !== 'zone' || anchor.page !== undefined || !(anchor.w > 0 && anchor.h > 0))
      return null;
    const shown =
      anchor.side === 'before' ? item?.before : evidence.find((e) => e.id === evidenceId);
    if (!shown || isFreed(shown) || kindOf(shown) !== 'picture') return null;
    return <NoteCrop src={fileUrl(shown)} zone={anchor} />;
  };
  const noteRow = (n: ReviewNote, at?: number) => {
    const item = review.items.find((i) => i.key === n.item);
    const number = (sending_ ? at : undefined) ?? (item ? notesOf(item).indexOf(n) + 1 : '·');
    return (
      <li key={n.id} data-note={n.id}>
        <button
          type="button"
          className="rv-nbody"
          disabled={!item}
          onClick={() => {
            go(item);
            setFocus({ note: n.id });
          }}
        >
          <b>{number}</b>
          <span className="rv-nwhere">
            {item ? `${item.title} · ${anchorWord(n.anchor)}` : rv('notes.noFile')}
            {n.pending || n.earlier ? '' : ` · ${rv('notes.saved')}`}
          </span>
          {cropOf(n.anchor, n.evidence, item)}
          <span className="rv-ntext">{n.text}</span>
        </button>
        {n.pending &&
        note?.onEdit &&
        item &&
        n.evidence !== undefined &&
        n.anchor.t !== 'proposal' ? (
          <button
            type="button"
            className="btn quiet sm"
            onClick={() => {
              go(item);
              setNoteFailed(false);
              setWriting({
                item: item.key,
                evidence: n.evidence as number,
                anchor: n.anchor,
                id: n.id,
              });
            }}
          >
            {rv('notes.edit')}
          </button>
        ) : null}
        {n.pending && note?.onWithdraw ? (
          <button type="button" className="btn quiet sm" onClick={() => void remove(n.id)}>
            {rv('notes.delete')}
          </button>
        ) : null}
      </li>
    );
  };
  // Notes of earlier rounds are read in the list, never among what goes back.
  const past = panel === 'notes' ? notes.filter((n) => n.earlier) : [];

  const notesPanel =
    panel !== 'none' ? (
      <aside className="rv-panel" data-mode={panel} aria-label={rv('notes')}>
        <header>
          <h3>{panel === 'send' ? rv('notes.title') : rv('notes')}</h3>
          <button
            type="button"
            className="btn quiet icon sm"
            aria-label={rv('close')}
            onClick={() => setPanel('none')}
          >
            <Icon name="close" />
          </button>
        </header>
        {present.length === 0 && past.length === 0 && bare.length === 0 && !unsaved.length ? (
          <p className="rv-dim" role={panel === 'send' ? 'alert' : undefined}>
            {rv(panel === 'send' ? 'notes.nothing' : 'notes.empty')}
          </p>
        ) : null}
        <ol>
          {present.map((n, i) => noteRow(n, i + 1))}
          {unsaved.map(([key, d], i) => (
            <li key={key} data-draft="true">
              <button
                type="button"
                className="rv-nbody"
                onClick={() => {
                  const item = draftItem(d);
                  if (!item) return;
                  go(item);
                  setWriting({ item: item.key, evidence: d.evidence.id, anchor: d.anchor, key });
                }}
              >
                <b>{sending_ ? present.length + i + 1 : '·'}</b>
                <span className="rv-nwhere">
                  {draftItem(d)?.title} · {anchorWord(d.anchor)} ·{' '}
                  {mv(older(d) ? 'phone.unsentOlder' : 'phone.unsent')}
                </span>
                {cropOf(d.anchor, d.evidence.id, draftItem(d))}
                <span className="rv-ntext">{d.text}</span>
              </button>
            </li>
          ))}
          {bare.map((item, i) => (
            <li key={`flag:${item.key}`} data-flag="true">
              <button type="button" className="rv-nbody" onClick={() => go(item)}>
                <b>{sending_ ? present.length + unsaved.length + i + 1 : '!'}</b>
                <span className="rv-nwhere">{item.title}</span>
                <span className="rv-ntext">{rv('notes.flagged')}</span>
              </button>
            </li>
          ))}
          {past.length > 0 ? (
            <li className="rv-past">
              <h4>{rv('notes.earlier')}</h4>
            </li>
          ) : null}
          {past.map((n) => noteRow(n))}
        </ol>
        {panel === 'send' && targets ? (
          <fieldset className="rv-targets">
            <legend>{rv('back.to.label')}</legend>
            {targets.map((target) => (
              <label key={target.to}>
                <input
                  type="radio"
                  name="rv-target"
                  value={target.to}
                  checked={to === target.to}
                  onChange={() => setPicked(target.to)}
                />
                <span>{target.label}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {panel === 'send' ? (
          <footer>
            <span className="rv-grow" />
            <button type="button" className="btn quiet" onClick={() => setPanel('none')}>
              {rv('notes.cancel')}
            </button>
            <button
              type="button"
              className="btn primary rv-send"
              disabled={sending || total === 0 || !data.hand}
              onClick={() => void send()}
            >
              {rv('notes.send')} ({total})
            </button>
          </footer>
        ) : null}
      </aside>
    ) : null;

  const decision =
    decide && (decide.back || approval) ? (
      <div className="rv-moves">
        {decide.back ? (
          <button
            type="button"
            className="btn quiet sm rv-sendback"
            aria-expanded={takes ? panel === 'send' : undefined}
            onClick={openSend}
          >
            {takes && total > 0
              ? rv('back.n', { count: total })
              : decide.back.direct
                ? rv('back')
                : decide.back.label}
          </button>
        ) : null}
        {approval ? (
          <button
            type="button"
            className="btn primary sm rv-approve"
            disabled={!!approval.blocked}
            aria-describedby={
              [approval.blocked || said ? 'rv-why' : '', decide?.notices?.length ? 'rv-rvn' : '']
                .filter(Boolean)
                .join(' ') || undefined
            }
            data-asking={said ? '' : undefined}
            onKeyDown={(e) => {
              if (e.repeat) keyDown.current = true;
            }}
            onKeyUp={() => {
              keyDown.current = false;
            }}
            // The keyboard left: the question it was asked is no longer standing.
            onBlur={() => {
              keyDown.current = false;
              setAsked(null);
            }}
            onClick={(e) => pressApprove(e.detail)}
          >
            {said ? t('iv2.ask.any', { action: approval.label }) : approval.label}
          </button>
        ) : null}
      </div>
    ) : (
      <div className="rv-moves" />
    );

  const notices = decide?.notices ?? [];
  const warn = decide?.warn && !said?.includes(decide.warn) ? decide.warn : undefined;

  return (
    <ReviewContext.Provider value={api}>
      <div
        ref={root}
        className="rv rd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`${rv('title')} · ${itemId}`}
        tabIndex={-1}
        data-notes={writes ? 'on' : 'off'}
      >
        <header className="rv-top">
          {/* The way back names the task the review is of; a cross would only close it. */}
          <button
            type="button"
            className="rv-back"
            aria-label={rv('back.to', { task: itemId })}
            title={`${rv('back.to', { task: itemId })} (Esc)`}
            onClick={back}
          >
            <Icon name="left" />
            <b>{itemId}</b>
          </button>
          <b className="rv-name">{title}</b>
          <div className="rv-walk">
            {walks ? (
              <button
                type="button"
                className="btn quiet sm"
                aria-label={rv('prev')}
                title={`${rv('prev')} (P)`}
                onClick={() => step(-1)}
              >
                <Icon name="up" />
                {rv('prev.short')}
              </button>
            ) : null}
            <button
              type="button"
              className="rv-pill"
              aria-expanded={railOpen}
              onClick={() => setRailOpen((o) => !o)}
            >
              <span role="status">{progress}</span>
              <span className="rv-progress" aria-hidden="true">
                <i
                  style={{
                    width: `${count.total === 0 ? 0 : ((count.total - count.unseen) / count.total) * 100}%`,
                  }}
                />
              </span>
            </button>
            {walks ? (
              <button
                type="button"
                className="btn quiet sm"
                aria-label={rv('next')}
                title={`${rv('next')} (N)`}
                onClick={() => step(1)}
              >
                {rv('next.short')}
                <Icon name="down" />
              </button>
            ) : null}
            <button
              type="button"
              className="btn quiet sm rv-notes-btn"
              onClick={() => setPanel(panel === 'notes' ? 'none' : 'notes')}
              aria-expanded={panel === 'notes'}
            >
              {rv('notes')}
              {listed > 0 ? <span className="rv-count">{listed}</span> : null}
            </button>
          </div>
          {decision}
          {/* In the corner, apart: beside the progress it read as the progress's own help. */}
          <button
            ref={keysButton}
            type="button"
            className="btn quiet icon sm rv-keys-btn"
            aria-label={rv('keys.title')}
            aria-expanded={keys}
            title={`${rv('keys.title')} (?)`}
            onClick={() => setKeys((k) => !k)}
          >
            <span aria-hidden="true">?</span>
          </button>
        </header>
        <div className="rv-say">
          {approval?.blocked ? (
            <p className="rv-blocked" id="rv-why">
              <Icon name="lock" />
              {approval.blocked}
            </p>
          ) : null}
          {decide?.extra ? <p className="rv-advice">{decide.extra}</p> : null}
          {/* Its place is kept while there is a decision: what is said later moves nothing. The
              advice stands in that place, from the left, so it adds no band of its own. */}
          <div className="rv-live" data-held={approval || decide?.back ? 'true' : undefined}>
            {notices.length > 0 ? (
              <div className="rv-notices" id="rv-rvn">
                {notices.map((line) => (
                  <p key={line} className="rv-advice" data-rvn="">
                    {line}
                  </p>
                ))}
              </div>
            ) : null}
            {newer ? (
              <p className="rv-new-round" role="status">
                {nextRound ? rv('round.ready', { n: newer.round }) : rv('round.other')}{' '}
                <button
                  ref={seeNewer}
                  type="button"
                  className="btn quiet sm"
                  onClick={() => {
                    setWriting(null);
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
            {stopped === 'newer' && newer ? (
              <p className="rv-ask" role="alert">
                {nextRound ? rv('round.first', { n: newer.round }) : rv('round.other.first')}
              </p>
            ) : null}
            {stopped === 'unknown' ? (
              <p className="rv-ask" role="alert">
                {rv('round.unchecked')}
              </p>
            ) : null}
            {current && notDrawn === current.key && !current.files.some((f) => stood.has(f.id)) ? (
              <p className="rv-ask" role="alert">
                {rv('ok.notDrawn')}
              </p>
            ) : null}
            {said ? (
              <p className="rv-ask" role="alert" id="rv-why">
                {said}
              </p>
            ) : null}
            {warn ? (
              <p className="rv-ask" role="alert">
                {warn}
              </p>
            ) : null}
            {lost > 0 ? (
              <p className="rv-ask" role="status">
                {mv('phone.lostVerdicts', { count: lost })}
              </p>
            ) : null}
            {olderWords > 0 ? (
              <p className="rv-ask" role="status">
                {mv('phone.warn.older', { count: olderWords })}
              </p>
            ) : null}
            {/* Before Devolver or Aprobar: a question goes with neither. */}
            {questions > 0 && !said ? (
              <p className="rv-advice">{rv('left.questions', { count: questions })}.</p>
            ) : null}
            {refusal ? (
              <p className="rv-refused" role="alert">
                {refusal}
              </p>
            ) : null}
            {data.unsaved ? (
              <p className="rv-refused" role="alert">
                {rv('marks.failed')}
              </p>
            ) : null}
            {data.failed ? (
              <p className="rv-refused" role="alert">
                {rv('progress.unread')}{' '}
                <button type="button" className="btn quiet sm" onClick={data.retry}>
                  {rv('retry')}
                </button>
              </p>
            ) : null}
            {/* The line of the question already counts the notes. */}
            {decide?.notice && !said ? <p className="rv-advice">{decide.notice}</p> : null}
          </div>
        </div>
        {keys ? (
          <section ref={keysBox} className="rv-keys" aria-label={rv('keys.title')}>
            <h3>{rv('keys.title')}</h3>
            <dl>
              {(
                [
                  ['N / P', 'keys.walk'],
                  ['J / K', 'keys.all'],
                  ['O', 'keys.ok'],
                  ['X', 'keys.fix'],
                  ['C', 'keys.mark'],
                  ['+ − 0 1', 'keys.zoom'],
                  ['M', 'keys.compare'],
                  ['F', 'keys.zones'],
                  ['Esc', 'keys.back'],
                ] as const
              ).map(([key, word]) => (
                <div key={key}>
                  <dt>
                    <kbd>{key}</kbd>
                  </dt>
                  <dd>{rv(word)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}
        <p className="visually-hidden" aria-live="polite">
          {current
            ? `${current.title}. ${rv(`kind.${current.kind}`)}. ${rv('progress.of', { n: place, total: order.length })}`
            : ''}
        </p>
        <div className="rv-main" data-rail={railOpen ? 'open' : undefined}>
          <Rail
            review={review}
            current={current?.key}
            status={status}
            sizes={sizes}
            noted={noted}
            onGo={go}
          />
          <section className="rv-content" aria-label={current?.title}>
            {current ? (
              <header className="rv-itemhead">
                <span className="rv-kind" aria-hidden="true">
                  <Icon name={ICON[current.kind]} />
                </span>
                <div className="rv-ititle">
                  <h2>{current.title}</h2>
                  <p>
                    {rv(`kind.${current.kind}`)}
                    {olderRound(current) ? (
                      <em className="rv-chip">{olderRound(current)}</em>
                    ) : null}
                    {stateWord(review, current) ? (
                      <em className="rv-chip" data-change={current.change}>
                        {stateWord(review, current)}
                      </em>
                    ) : null}
                    {besideState(review, current, sizes[current.key]) ? (
                      <span className="rv-size" title={rv('size')}>
                        {sizes[current.key]}
                      </span>
                    ) : null}
                    <Glyph status={status(current)} />
                  </p>
                </div>
                {judging && current.files.length > 0 ? (
                  <fieldset className="rv-verdict" aria-label={current.title}>
                    <button
                      type="button"
                      className="btn quiet sm"
                      aria-pressed={status(current).verdict === 'ok'}
                      onKeyDown={oncePerKey}
                      onClick={() => ok(current)}
                    >
                      <Icon name="check" />
                      {rv('ok')} <kbd>O</kbd>
                    </button>
                    <button
                      type="button"
                      className="btn quiet sm"
                      data-danger="true"
                      aria-pressed={status(current).verdict === 'fix'}
                      onKeyDown={oncePerKey}
                      onClick={() => fix(current)}
                    >
                      {rv('fix')} <kbd>X</kbd>
                    </button>
                  </fieldset>
                ) : null}
                <RemoveFile
                  id={itemId}
                  file={current.after}
                  onGone={() => setCurrentFile(undefined)}
                />
              </header>
            ) : null}
            <div className="rv-body" key={current?.key}>
              {current ? (
                <Blind item={current} files={evidence} note={note}>
                  <ItemBody item={current} compact={false} />
                </Blind>
              ) : null}
            </div>
            {current?.after.marks ? (
              <MarkNotes marks={current.after.marks} name={current.after.filename} />
            ) : null}
            {noteBox}
          </section>
          {notesPanel}
        </div>
      </div>
      {takingBack}
    </ReviewContext.Provider>
  );
}
