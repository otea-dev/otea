import {
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { pickAt } from '../../../src/core/board/choices.ts';
import { isClosed, positionOf } from '../../../src/core/board/engine.ts';
import type { BoardDefinition } from '../../../src/core/board/model.ts';
import { waitsOf } from '../actions.ts';
import { evidenceFileUrl, fetchItem } from '../api.ts';
import { typeOfItem, useApp, useAppAround } from '../app/context.tsx';
import { setTriageCard } from '../assistant/triage-card.ts';
import { onPublishedBoard } from '../board-studio/home/boards-store.ts';
import { blindPartsOf, diffOrigin, sideWord } from '../evidence.ts';
import { usePhone } from '../hooks.ts';
import { listOf, t, tx } from '../i18n/i18n.ts';
import { useEscape } from '../kit/escape.ts';
import { Button, Count, StepPill } from '../kit/index.ts';
import { cleared, toast } from '../kit/pop/toast.tsx';
import { SEND_KEYS, sendsOnCtrlEnter } from '../kit/send-keys.ts';
import { type Look, lookOf } from '../lanes/looks.ts';
import { NodeGlyph } from '../lanes/NodeGlyph.tsx';
import { anim } from '../motion/anim.ts';
import { Choreo, part } from '../motion/choreo.ts';
import { reduced } from '../motion/reduced.ts';
import { useStanding } from '../motion/standing.ts';
import { keepRevealed } from '../phone/reveal.ts';
import { stateWord, valueWord } from '../preset-words.ts';
import { approvalWaitWords } from '../refusals.ts';
import { roundOf } from '../rounds.ts';
import {
  approvalGate,
  askedFields,
  cardFiles,
  cardWords,
  type Direction,
  deliveredFields,
  dragIntent,
  type Gate,
  HANDOVER,
  movedByYou,
  type Pile,
  type PileEntry,
  pileLanding,
  pileOf,
  pileSide,
  pileView,
  releaseDirection,
  resist,
  roundEvidence,
  type TriagePlan,
  type TriKind,
  type TriState,
  triagePlan,
  triageQueue,
  triCurrent,
  triDecide,
  triDecideAway,
  triNext,
  triPile,
  triPlace,
  triReturn,
  triStart,
  triSync,
} from '../triage.ts';
import type { Evidence, Item, ItemView, Move } from '../types.ts';
import { useStudioBoard } from '../views/board/studio-board.tsx';
import {
  evidenceGaps,
  type ItemBoardBlock,
  shortGroupCaution,
} from '../views/detail/board-item.ts';
import { ClampValue } from '../views/detail/ClampValue.tsx';
import { toastOf } from '../views/detail/frame.ts';
import { draftWaitsOf } from '../views/detail/moves.ts';
import { draftKeyOf, draftStore, keepDraft } from '../views/detail/note-draft.ts';
import { threadOf } from '../views/detail/notes.ts';
import { diffSummary } from '../views/detail/PhoneDiff.tsx';
import { askPick } from '../views/detail/pick-intent.ts';
import { ReviewNotices } from '../views/detail/ReviewNotices.tsx';
import { noticeIdOf, useReviewNotices } from '../views/detail/review-notices.ts';
import { useUnseen } from '../views/detail/use-unseen.ts';
import { v2Caution } from '../views/detail/v2/caution.ts';
import { DeskReader } from './evidence/DeskReader.tsx';
import { BlindPick, EvidenceViewer, type ReaderNote } from './evidence/EvidenceViewer.tsx';
import { Freed, isFreed } from './evidence/Freed.tsx';
import { Pic } from './evidence/Pic.tsx';
import { DiffView, useEvidenceText } from './evidence/TextViews.tsx';
import { NoteText } from './NoteText.tsx';
import { PhoneReview } from './review/phone/PhoneReview.tsx';
import { useUnsentIn } from './review/unsent.ts';
import { ViewBoundary } from './review/views/ViewBoundary.tsx';
import {
  arriveUnder,
  dropFace,
  dropLater,
  type Flight,
  heldAt,
  hold,
  type Landing,
  lift,
  returnIn,
  settleStack,
  springHome,
  throwOut,
} from './triage-flight.ts';
import { focusNewCard, handedByKeys } from './triage-focus.ts';

// Triaje (#/triage, SPEC §10.4, mock:829-847, 3995-4036): the reviews, one card at a time over the
// next one. The card follows the pointer or the finger, stamped with the move a release would make;
// let go past the threshold it is thrown that way (right approves, left sends back), short of it it
// springs home. The buttons do the same without a drag: Aprobar throws it right, Devolver…
// opens notes in the card and throws it left with them, Después drops it to the end of the pass;
// the card under it rises into its place. Deshacer (the toast's) brings a card back from its side.
// "Todo al día." once every card is decided.
// The card holds the middle; what the pass decided piles up beside it, on the side it was thrown
// to: sent back on the left, approved on the right, the last one on top. Where the view is too
// narrow for the piles they fold to their counts under the card, and a card is thrown off the side.

// The views of the card on top and of the one under it (their moves and evidence), read ahead, so
// a card rises ready. Read again when the live stream says something changed.
function useViews(ids: readonly string[], version: number): ReadonlyMap<string, ItemView> {
  const [views, setViews] = useState<ReadonlyMap<string, ItemView>>(new Map());
  const key = ids.join(' ');
  // biome-ignore lint/correctness/useExhaustiveDependencies: version asks for a fresh read
  useEffect(() => {
    const controller = new AbortController();
    for (const id of key.split(' ').filter(Boolean)) {
      fetchItem(id, controller.signal).then(
        (view) => {
          if (view) setViews((known) => new Map(known).set(id, view));
        },
        () => undefined,
      );
    }
    return () => controller.abort();
  }, [key, version]);
  return views;
}

const NO_BLIND: ReadonlySet<string> = new Set();
const fileView = (file: Evidence) => <EvidenceViewer evidence={file} phone />;

// The card's pictures read larger, from a tap: the phone's review or the desk's, over the card, the
// same the item's page opens (zoom, before against after), with no decision of its own.
// Only the card's own pictures are in it: the item's other files are a tap on «abrir el ítem» away
// (D-2bef05: on the phone they were 75 px wide and nothing enlarged them).
function FigureReader({
  files,
  at,
  onAt,
  onClose,
}: {
  files: readonly Evidence[];
  at: number;
  onAt: (at: number) => void;
  onClose: () => void;
}) {
  const phone = usePhone();
  if (!phone) {
    return <DeskReader open onClose={onClose} evidence={files} at={at} onAt={onAt} />;
  }
  return (
    <PhoneReview
      open
      onClose={onClose}
      files={files}
      at={at}
      onAt={onAt}
      canNote={false}
      renderFile={fileView}
    />
  );
}

// Images side by side, before then after, each captioned under a caps kicker (mock:2576-2611):
// the round's newest (cardFigures). A compare judged blind names its sides A and B, never before
// and after, with «Me quedo con A/B» while you review, as the item's page does (P5-R3-10).
export function Figures({
  shown,
  blind,
  note,
}: {
  shown: readonly Evidence[];
  blind: ReadonlySet<string>;
  note?: ReaderNote | undefined;
}) {
  const [reading, setReading] = useState<number | null>(null);
  if (shown.length === 0) return null;
  const [a, b] = shown;
  const blindPair =
    a?.role === 'before' && b?.role === 'after' && sideWord(a, blind) === 'A' ? [a, b] : null;
  return (
    <>
      <div className="figs">
        {shown.map((e, at) => {
          const side = sideWord(e, blind);
          return (
            <figure key={e.id}>
              {/* A tap opens the picture in the reader, as the item's page does. A blind compare
                  stays as it is: the reader names the sides, and the sides are A and B here. */}
              {isFreed(e) ? (
                <Freed evidence={e} />
              ) : (
                <Pic
                  src={evidenceFileUrl(e.id)}
                  alt={e.caption ?? e.filename}
                  name={e.filename}
                  loading="lazy"
                  draggable={false}
                  {...(e.module === null || !blind.has(e.module)
                    ? {
                        onOpen: () => setReading(at),
                        openLabel: t('triage.figure', { file: e.caption ?? e.filename }),
                      }
                    : {})}
                />
              )}
              <figcaption>
                {side === null ? null : <b className="fk">{side}</b>}
                {e.caption ?? e.filename}
              </figcaption>
            </figure>
          );
        })}
      </div>
      {reading !== null ? (
        <FigureReader
          files={shown}
          at={reading}
          onAt={setReading}
          onClose={() => setReading(null)}
        />
      ) : null}
      {note && blindPair ? (
        <div className="ev-blind-pick">
          {(['A', 'B'] as const).map((side, at) => {
            const file = blindPair[at];
            return file ? (
              <BlindPick
                key={side}
                ids={blindPair.map(({ id }) => id)}
                shown={file}
                side={side}
                note={note}
              />
            ) : null;
          })}
        </div>
      ) : null}
    </>
  );
}

// The diff a card shows of a code change (D-aab435): the branch's own, which Otea computed, else the
// newest the round attached; an agent's file beside the branch's stays in the list of files.
export function changesOf(files: readonly Evidence[]): Evidence | undefined {
  const diffs = files.filter((e) => e.kind === 'diff');
  const own = diffs.filter((e) => diffOrigin(e, diffs) === 'branch');
  return (own.length > 0 ? own : diffs).reduce<Evidence | undefined>(
    (newest, e) => (newest === undefined || e.id > newest.id ? e : newest),
    undefined,
  );
}

// What changed, under one line before Approve: how many files and lines, and each file's changed
// hunks folded until opened. It reads the same text the item page's diff does.
function CardChanges({ diff }: { diff: Evidence }) {
  const state = useEvidenceText(diff);
  if (isFreed(diff)) return <Freed evidence={diff} />;
  if (state.status !== 'ready') return null;
  const sum = diffSummary(state.text);
  if (sum.files.length === 0) return null;
  return (
    <details className="tc-diff">
      <summary>
        <span className="tc-hk">{t('triage.changes')}</span>{' '}
        <span className="tc-dn">
          {t('common.files', { count: sum.files.length })} ·{' '}
          <span className="ev-plus">+{sum.additions}</span>{' '}
          <span className="ev-minus">−{sum.deletions}</span>
        </span>
      </summary>
      <DiffView evidence={diff} wrap fold />
    </details>
  );
}

// What was asked, under the card's title: each field whole, held to a few lines with «show all».
export function Asked({ asked }: { asked: RoundShown['asked'] }) {
  if (!asked?.length) return null;
  return (
    <div className="tc-hand tc-asked">
      <p className="tc-hk">{t('iv2.asked')}</p>
      <dl>
        {asked.map((f) => (
          <div key={f.ref}>
            <dt>{f.name}</dt>
            <dd>
              <ClampValue>{f.value}</ClampValue>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// What the round hands in: the step's fields with their values, and the round's files the images
// below do not show.
export function Delivered({ round }: { round: RoundShown }) {
  const { fields, files } = round;
  if (fields.length === 0 && files.length === 0) return null;
  const changes = changesOf(files);
  return (
    <div className="tc-hand">
      {changes ? (
        <ViewBoundary after={[changes]}>
          <CardChanges diff={changes} />
        </ViewBoundary>
      ) : null}
      {fields.length > 0 ? (
        <>
          <p className="tc-hk">{t('triage.delivered')}</p>
          <dl>
            {fields.map((f) => (
              <div key={f.ref}>
                <dt>{f.name}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
      {files.length > 0 ? (
        <p className="tc-files">
          {t('triage.alsoFiles', { list: listOf(files.map((f) => f.filename)) })}
        </p>
      ) : null}
    </div>
  );
}

// The notes that go back with Devolver…: unrolled from under the moves, the same gesture mirrored
// to close (mock:4023-4024).
export function Notes({
  open,
  onSend,
  onCancel,
  back,
}: {
  open: boolean;
  onSend: (reason: string) => void;
  onCancel: () => void;
  // Set when the notes go with Devolver (not with another move that asks a reason): how many
  // comments of the review already go with it, which makes its words optional and names the button.
  back?: { comments: number };
}) {
  const [mounted, setMounted] = useState(open);
  const [text, setText] = useState('');
  const el = useRef<HTMLDivElement>(null);
  const ch = useRef<Choreo | null>(null);
  const standing = useStanding();
  if (open && !mounted) setMounted(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on open, close and mount
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    if (open) {
      ch.current ??= new Choreo([
        part(
          node,
          { clipPath: 'inset(0px 0px 100% 0px)' },
          { clipPath: 'inset(0px 0px 0px 0px)' },
          440,
          'settle',
          0,
        ),
        part(node, { opacity: 0 }, { opacity: 1 }, 300, 'drift', 0),
        part(
          node,
          { transform: 'translateY(-6px)' },
          { transform: 'translateY(0px)' },
          440,
          'settle',
          0,
        ),
      ]);
      ch.current.go(1);
      node.querySelector('textarea')?.focus({ preventScroll: true });
    } else if (ch.current) {
      const c = ch.current;
      c.go(0).then((latest) => {
        if (standing.current && latest && c.dir === 0) {
          ch.current = null;
          setMounted(false);
        }
      });
    }
  }, [open, mounted]);
  // On the phone the box opens low on the card: the page scrolls it above the bottom bar and the
  // keyboard, so «Enviar» is never under them and a tap never lands on Te toca (DR2-9).
  useEffect(() => {
    const node = el.current;
    if (!open || !mounted || !node) return;
    return keepRevealed(node);
  }, [open, mounted]);
  useEscape(open, 'notes', onCancel);
  if (!mounted) return null;
  const comments = back?.comments ?? 0;
  const canSend = text.trim() !== '' || comments > 0;
  return (
    <div className="tri-notes" ref={el}>
      {back ? (
        <p className="nlead">
          {comments ? t('notes.back.lead', { count: comments }) : t('notes.back.leadNone')}
        </p>
      ) : null}
      <textarea
        rows={2}
        value={text}
        placeholder={comments ? t('notes.review.optional') : t('triage.notesPlaceholder')}
        aria-label={t('triage.notes')}
        aria-keyshortcuts={SEND_KEYS}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (canSend) sendsOnCtrlEnter(e, () => onSend(text.trim()));
        }}
      />
      <div className="nbtns">
        <Button variant="primary" size="sm" disabled={!canSend} onClick={() => onSend(text.trim())}>
          {back
            ? comments
              ? t('notes.back.send', { count: comments })
              : t('notes.back.sendPlain')
            : t('triage.send')}
        </Button>
        <Button variant="quiet" size="sm" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}

type Drag = {
  pointer: number;
  x: number;
  y: number;
  dx: number;
  t: number;
  vx: number;
  live: boolean;
};

// Where a decision starts from: the card's pull and speed when it was let go (none for a button).
export type From = { x: number; v: number };

// What a card shows of the round under review: its images, the fields and other files it hands in.
// pending: the board the item is on is still being read (its gate is not known yet). picks: where
// the approvals that carry a decision's pick lead, when the review asks for one.
type RoundShown = {
  // What the person asked for, read before what came back.
  asked?: { ref: string; name: string; value: string }[];
  figures: Evidence[];
  fields: { ref: string; name: string; value: string }[];
  files: Evidence[];
  gate: Gate | undefined;
  picks?: string[] | undefined;
  // What approving says once when an "at least N of" group of the delivery is short (P5-F5): the
  // card holds the first approval, by button or by swipe, and the next one for the same line goes.
  caution?: string | null | undefined;
  pending: boolean;
  // The compare parts of its type judged blind, by module id: their sides are A and B.
  blind?: ReadonlySet<string>;
};

type CardProps = {
  item: Item;
  under: boolean;
  view: ItemView | undefined;
  round: RoundShown;
  words: ReturnType<typeof cardWords>;
  state: string;
  phone: boolean;
  wordOf: (state: string) => string;
  register: (id: string, el: HTMLElement | null) => void;
  // to: one of the other moves (plan.more), made by its button, never by a swipe.
  onDecide: (kind: TriKind, reason?: string, from?: From, to?: string) => void;
  // Told just before words of the notes box are decided with: the hand-in the box was opened on.
  onWordsOn?: (handIn: string) => void;
  onOpen: () => void;
  // While you review it: a comment of the review on a file, as a blind pick leaves one.
  note?: ReaderNote | undefined;
  // The desk's clock, which dates what the assistant advised.
  now?: number;
  // The card has just come up after a decision: its Approve is not armed yet, so the press that
  // decided the last card (the pointer is still over it) cannot approve this one unseen.
  settling?: boolean;
};

// How long a card that comes up after a decision keeps its Approve still.
export const ARM_AFTER_MS = 700;

export function standfirst({
  agent,
  round,
  notes,
  merge,
  unchecked,
}: ReturnType<typeof cardWords>): ReactNode {
  if (!agent) return t('triage.yours');
  const who = <b>{agent}</b>;
  // A round that came back to merge main is no «after your notes»; it says «only» of the merge only
  // when Otea checked the round, else only that it came back after another change landed.
  if (merge && unchecked) return tx('triage.handsMergeUnchecked', { agent: who, round });
  if (merge) return tx('triage.handsMerge', { agent: who, round });
  // «After your notes» only when you sent it back: an agent that took it back (its approved change
  // clashed with one that landed first) is a later round with no notes of yours (D-730bcb).
  if (round > 1)
    return tx(notes ? 'triage.handsRound' : 'triage.handsAgain', { agent: who, round });
  return tx('triage.hands', { agent: who });
}

// The node a move lands the item on: closed, with an agent, or still yours.
const lookOfMove = (move: Move): Look =>
  move.turn === 'none' ? 'done' : move.turn === 'agent' ? 'queued' : 'yours';

// The move a release would make, stamped on the card's trailing corner: up with the pull, set
// (filled) once a release would make it.
function Stamp({ side, move, word }: { side: Direction; move: Move; word: string }) {
  return (
    <span className="tstamp" data-side={side} aria-hidden="true">
      <NodeGlyph look={lookOfMove(move)} size={14} />
      <b>{t(side === 'right' ? 'triage.approve' : 'triage.stampSend')}</b>
      <span className="to">{t('triage.stampTo', { state: word })}</span>
    </span>
  );
}

// The card's moves once its view is read and, on a board, the board too: an approval the board
// would refuse is never offered, it is shown held with why. A decision's approval is never made
// here: it opens the item, where the person picks one of its options as they approve. A Pedido
// whose drafted board waits is closed by publishing it, never here, as on its page.
function planOf(view: ItemView | undefined, round: RoundShown): TriagePlan | undefined {
  if (!view || round.pending) return undefined;
  const block = (view as ItemView & { board?: ItemBoardBlock }).board;
  return triagePlan(view.transitions, waitsOf(view), round.gate, round.picks, {
    draftWaits: draftWaitsOf(block),
  });
}

// What Aprobar says on a card, the same as the item's page says (v2Caution): the server's count of
// what was not seen and marked to change, the notes of the review that go with no send-back, what a
// closed review holds that no send took, and what the step requires. Null when there is nothing to
// say.
function useCardCaution(item: Item, view: ItemView | undefined, group: string | null) {
  const counted = useUnseen(item.id, true, item.updatedAt);
  const unsent = useUnsentIn(useAppAround()?.project?.id, item.id);
  const block = (view as (ItemView & { board?: ItemBoardBlock }) | undefined)?.board;
  const at = view ? positionOf(view.state) : null;
  // The review's notes of the round under review, as the card's own reader holds them pending.
  const notes =
    view && at && !isClosed(at)
      ? threadOf(block, view.events).filter(
          (n) => n.review !== undefined && n.step === at.step && n.round === roundOf(item, []),
        ).length
      : 0;
  return v2Caution({
    group,
    unseen: counted ? { n: counted.unopened, total: counted.total } : undefined,
    unread: !counted,
    flagged: counted?.flagged,
    notes,
    ...unsent,
    action: t('triage.approve'),
  });
}

export function TriCard({
  item,
  under,
  view,
  round,
  words,
  state,
  phone,
  wordOf,
  register,
  onDecide,
  onWordsOn,
  onOpen,
  note,
  now = Date.now(),
  settling = false,
}: CardProps) {
  const [notes, setNotes] = useState(false);
  // The other move the notes go with, when one asks for a reason; else they go with Devolver.
  const [noteFor, setNoteFor] = useState<Move | null>(null);
  // The hand-in on the card when the box was opened: what goes with its words, however long they
  // take to type.
  const openedOn = useRef<string | undefined>(undefined);
  const openNotes = () => {
    if (!notes) openedOn.current = view?.handIn;
    setNotes(true);
  };
  const card = useRef<HTMLElement | null>(null);
  const drag = useRef<Drag | null>(null);
  const home = useRef<Flight | null>(null);
  const plan = planOf(view, round);
  const forward = plan?.forward;
  const pick = plan?.pick;
  const back = plan?.back;
  const more = plan?.more ?? [];
  // The card under the top one waits complete (inert): it is the same card, brought forward.
  const ready = !!plan;

  // Aprobar with a group short, or with what the review holds back (files not seen or marked to
  // change, notes that go with no send-back), asks once: the first approval says the line and is
  // held, the next one for the same line goes through. Anything that changes the line asks again.
  const [warned, setWarned] = useState<string | null>(null);
  const line = useCardCaution(item, view, round.caution ?? null);
  // Once nothing is short, what was asked is forgotten: a group that falls short again asks again.
  useEffect(() => {
    if (line === null) setWarned(null);
  }, [line]);
  // The second click of a double-click or a double-tap is no answer to what was asked.
  const askFirst = (how?: { detail: number }): boolean => {
    if (line === null || (warned === line && (how?.detail ?? 0) <= 1)) return false;
    setWarned(line);
    return true;
  };
  const approve = (how?: { detail: number }) => {
    if (pick) {
      askPick(item.id);
      onOpen();
      return;
    }
    if (!forward) return;
    setNoteFor(null);
    if (askFirst(how)) return;
    if (forward.reasonRequired) openNotes();
    else onDecide('approve');
  };
  const sendBack = () => {
    if (!back) return;
    setNoteFor(null);
    if (back.reasonRequired) openNotes();
    else onDecide('send');
  };
  // An other move goes on as an approval does (onto the approved pile), asking its reason first
  // when it needs one.
  const moveOn = (move: Move) => {
    if (!move.reasonRequired) {
      onDecide('approve', '', undefined, move.to);
      return;
    }
    setNoteFor(move);
    openNotes();
  };

  // The card follows the pointer; toward a side with no move it gives only a little.
  const place = (dx: number) => {
    const el = card.current;
    if (!el) return;
    hold(el, resist(dx, dx > 0 ? !!forward : !!back));
  };
  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    if (under || !ready || notes || e.button !== 0) return;
    // What the card opened over itself (a picture in the reader) is a portal: its touches bubble
    // here by React's tree, but they are the reader's, never a swipe of the card.
    if (!e.currentTarget.contains(e.target as Node)) return;
    // A mouse or a trackpad never drags the card: pressing and moving over its words is selecting
    // them, and it approved a change with the diff unopened (D-a4bb3f). Only a finger or a pen
    // swipes, which is deliberate and has its Deshacer; on the desk the buttons decide.
    if (e.pointerType === 'mouse') return;
    // A diff's own code scrolls sideways and its folds open: neither pulls the card.
    if ((e.target as HTMLElement).closest('button, a, input, textarea, summary, .ev-code')) return;
    // A card caught as it springs home is held from where it is.
    home.current?.cancel();
    home.current = null;
    const at = heldAt(e.currentTarget);
    drag.current = {
      pointer: e.pointerId,
      x: e.clientX - at,
      y: e.clientY,
      dx: at,
      t: e.timeStamp,
      vx: 0,
      live: at !== 0,
    };
    if (at !== 0) {
      e.currentTarget.setPointerCapture(e.pointerId);
      lift(e.currentTarget);
    }
  };
  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    const dx = e.clientX - d.x;
    if (!d.live) {
      const intent = dragIntent(dx, e.clientY - d.y);
      if (intent === 'pending') return;
      if (intent === 'scroll') {
        drag.current = null;
        return;
      }
      d.live = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      window.getSelection()?.removeAllRanges();
      lift(e.currentTarget);
    }
    const dt = e.timeStamp - d.t;
    // The speed, smoothed over the last moves, so one jittery event is not a flick.
    if (dt > 0) d.vx = 0.6 * ((dx - d.dx) / dt) + 0.4 * d.vx;
    d.dx = dx;
    d.t = e.timeStamp;
    place(dx);
  };
  const release = (el: HTMLElement, d: Drag, at: number) => {
    // A pause before letting go is not a flick.
    const vx = at - d.t > 120 ? 0 : d.vx;
    const x = heldAt(el);
    const side = releaseDirection({ dx: x, vx, width: el.offsetWidth });
    const move = side === 'right' ? forward : side === 'left' ? back : undefined;
    // A swipe to approve with a group short comes home and says so: it asks once, as a press does.
    if (side === 'right' && move && askFirst()) {
      home.current = springHome(el, x, vx);
      return;
    }
    if (side && move && !move.reasonRequired) {
      onDecide(side === 'right' ? 'approve' : 'send', '', { x, v: vx });
      return;
    }
    home.current = springHome(el, x, vx);
    // A move that needs a reason is never made by a gesture: the card comes home and asks for it.
    if (move) openNotes();
  };
  const onPointerUp = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.live || e.pointerId !== d.pointer) return;
    release(e.currentTarget, d, e.timeStamp);
  };
  const onPointerCancel = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    if (d.live) home.current = springHome(e.currentTarget, heldAt(e.currentTarget), 0);
  };
  useEffect(() => {
    const el = card.current;
    return () => {
      home.current?.cancel();
      if (el) dropFace(el);
    };
  }, []);

  const blocked = plan?.blocked?.[0];
  const waitId = `tc-wait-${item.id}`;
  const pickId = `tc-pick-${item.id}`;
  // What every page that offers Aprobar says beside it (the attached diff is not what lands, what
  // the assistant advised), asked of the card that is on top and can approve.
  const notices = useReviewNotices(
    {
      id: item.id,
      updatedAt: view?.updatedAt ?? item.updatedAt,
      altered: view?.altered,
      advice: view?.advice,
      carried: view?.carried,
      noChange: view?.noChange,
      checks: view?.checks,
      noChecks: view?.noChecks,
    },
    !under && !!forward,
    now,
  );
  return (
    <article
      ref={(el) => {
        card.current = el;
        register(item.id, el);
      }}
      className={under ? 'tcard under' : 'tcard'}
      data-tk={item.id}
      data-ready={!under && ready && !notes ? '' : undefined}
      aria-hidden={under || undefined}
      inert={under}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {forward ? <Stamp side="right" move={forward} word={wordOf(forward.to)} /> : null}
      {back ? <Stamp side="left" move={back} word={wordOf(back.to)} /> : null}
      <div className="tc-k">
        <NodeGlyph look="yours" size={14} />
        <span className="id">{item.id}</span>
        <StepPill tone="you">{state}</StepPill>
        <span>{item.collection}</span>
      </div>
      <h2>{item.title}</h2>
      <p className="sf">{standfirst(words)}</p>
      {words.say ? <NoteText className="say" text={words.say} /> : null}
      <Asked asked={round.asked} />
      <Delivered round={round} />
      <Figures shown={round.figures} blind={round.blind ?? NO_BLIND} note={note} />
      <ReviewNotices item={item.id} notices={notices} className="tc-rvn" />
      <div className="tc-acts">
        <Button
          variant="primary"
          disabled={!ready || !(forward || pick) || settling}
          data-settling={settling ? '' : undefined}
          onClick={approve}
          // A key held down clicks again and again: only the first press counts.
          onKeyDown={(e) => {
            if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
          }}
          aria-describedby={
            blocked
              ? waitId
              : pick
                ? pickId
                : notices.length > 0
                  ? notices.map((notice) => noticeIdOf(item.id, notice)).join(' ')
                  : undefined
          }
          data-pick={pick ? '' : undefined}
        >
          {t(pick ? 'triage.pick' : 'triage.approve')}
        </Button>
        {!plan || back ? (
          <Button
            variant="quiet"
            disabled={!ready || !back}
            onClick={sendBack}
            aria-expanded={notes && !noteFor}
          >
            {t('triage.sendBack')}
          </Button>
        ) : null}
        {/* The other ways on, as the item's page has them: «Mover a Hecho» (P7-R3-2). */}
        {more.map((move) => (
          <Button key={move.to} variant="text" data-move={move.to} onClick={() => moveOn(move)}>
            {t('sheet.move.moveTo', { state: wordOf(move.to) })}
          </Button>
        ))}
        <Button variant="text" onClick={() => onDecide('later')}>
          {t('triage.later')}
        </Button>
        <span className="sp" />
        <Button variant="text" onClick={onOpen}>
          {t('triage.open')}
        </Button>
      </div>
      {blocked ? (
        <p className="tc-wait" id={waitId} data-gate={round.gate ? '' : undefined}>
          {blocked.note}
        </p>
      ) : pick ? (
        <p className="tc-wait" id={pickId} data-pick="">
          {t('triage.pickNote')}
        </p>
      ) : null}
      {line !== null && warned === line ? (
        <p className="tc-wait tc-caution" role="status">
          {line}
        </p>
      ) : null}
      {/* The hint names both ways: said only while both are open. On the desk it says the keyboard's
          way too (the buttons), and a reader reads it: the drag is the only way it leaves out. */}
      {ready && forward && back ? (
        <p className="tc-hint" {...(phone ? { 'aria-hidden': true } : {})}>
          {phone ? t('triage.swipeHint') : t('triage.dragHint')}
        </p>
      ) : null}
      <Notes
        open={notes}
        {...(noteFor
          ? {}
          : {
              back: {
                comments: note?.left?.filter((n) => note.pending?.(n)).length ?? 0,
              },
            })}
        onCancel={() => {
          setNotes(false);
          setNoteFor(null);
        }}
        onSend={(reason) => {
          setNotes(false);
          setNoteFor(null);
          if (openedOn.current !== undefined) onWordsOn?.(openedOn.current);
          if (noteFor) onDecide('approve', reason, undefined, noteFor.to);
          else onDecide('send', reason);
        }}
      />
    </article>
  );
}

// How many cards a pile shows whole; the rest are its edges, counted.
const PILE_SHOWN = 6;

type PileProps = {
  pile: Pile;
  entries: readonly PileEntry[];
  // The card flying onto this pile now, if any: its place is made at once, unseen until it lands.
  landing: PileEntry | undefined;
  titleOf: (id: string) => string;
  lookOf: (id: string) => Look;
  wordOf: (id: string, state: string) => string;
  onOpen: (id: string) => void;
};

// One pile beside the card: what this pass approved (right) or sent back (left), the last decided
// on top. The cards already on it make way for one landing and close up over one taken back,
// sliding to their new places (360, settle); under reduced motion they just are there. A card taken
// back off the pile leaves its entry as the landing's handover reversed: the entry crossfades out
// (HANDOVER ms) as the card comes up out of it.
function PileOf({ pile, entries, landing, titleOf, lookOf, wordOf, onOpen }: PileProps) {
  const side = pileSide(pile);
  const all = landing ? [landing, ...entries] : entries;
  const { shown, more } = pileView(all, PILE_SHOWN);
  const list = useRef<HTMLOListElement>(null);
  const tops = useRef(new Map<string, number>());
  const copies = useRef(new Map<string, HTMLElement>());
  const held = all.map((e) => e.id).join(' ');
  const keys = shown.map((e) => e.id).join(' ');
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when the pile changes
  useLayoutEffect(() => {
    const ol = list.current;
    if (!ol) return;
    const was = tops.current;
    const now = new Map<string, number>();
    const still = new Set(held.split(' '));
    for (const [id, top] of was) {
      const copy = copies.current.get(id);
      if (still.has(id) || !copy || ol.offsetWidth === 0) continue;
      copy.classList.add('tpile-ghost');
      copy.style.top = `${top}px`;
      copy.inert = true;
      ol.append(copy);
      void anim(copy, [{ opacity: 1 }, { opacity: 0 }], HANDOVER, 'drift', 0, 'forwards')
        .finished.catch(() => undefined)
        .then(() => copy.remove());
    }
    copies.current = new Map();
    for (const li of ol.querySelectorAll<HTMLElement>(':scope > li[data-id]')) {
      const id = li.dataset.id ?? '';
      const top = li.offsetTop;
      now.set(id, top);
      copies.current.set(id, li.cloneNode(true) as HTMLElement);
      const before = was.get(id);
      if (before !== undefined && before !== top && !reduced()) {
        anim(
          li,
          [{ transform: `translateY(${before - top}px)` }, { transform: 'none' }],
          360,
          'settle',
          0,
          'backwards',
        );
      }
    }
    tops.current = now;
  }, [keys, held, landing?.id]);
  const label = t(pile === 'approved' ? 'triage.pileApproved' : 'triage.pileSent');
  return (
    <aside className="tpile" data-side={side} aria-label={label}>
      <div className="tpile-k">
        <span>{label}</span>
        <Count value={entries.length} />
      </div>
      <ol className="tpile-list" ref={list} data-pile-land={side}>
        {all.length === 0 ? (
          <li className="tpile-empty">
            {t(pile === 'approved' ? 'triage.pileApprovedEmpty' : 'triage.pileSentEmpty')}
          </li>
        ) : (
          shown.map((e) => (
            <li
              key={e.id}
              data-id={e.id}
              data-landing={e === landing ? '' : undefined}
              className="tpile-card"
            >
              <button type="button" onClick={() => onOpen(e.id)}>
                <span className="tpile-id">
                  <NodeGlyph look={lookOf(e.id)} size={14} />
                  {e.id}
                </span>
                <span className="tpile-title">{titleOf(e.id)}</span>
                <span className="tpile-to">
                  {t('triage.stampTo', { state: wordOf(e.id, e.to) })}
                </span>
              </button>
            </li>
          ))
        )}
      </ol>
      {more > 0 ? (
        <p className="tpile-more" data-more={Math.min(more, 3)}>
          {t('triage.pileMore', { count: more })}
        </p>
      ) : null}
    </aside>
  );
}

export function Triage() {
  const app = useApp();
  const ctx = {
    now: app.now,
    feed: app.feed,
    types: (it: Item) => typeOfItem(it, app.collectionOf),
    onBoard: (it: Item) => onPublishedBoard(it.collection),
  };
  const loading = app.items.status === 'loading';
  const waiting = loading ? [] : triageQueue(app.all, ctx);
  const [pass, setPass] = useState<TriState | null>(null);
  if (!pass && !loading) setPass(triStart(waiting));
  // The cards met in this pass, kept so a decided card still renders while it flies.
  const known = useRef(new Map<string, Item>());
  for (const it of app.all) known.current.set(it.id, it);
  const els = useRef(new Map<string, HTMLElement>());
  // A decided card keeps what it showed while it flies, whatever the data says meanwhile.
  type Shown = {
    item: Item;
    view: ItemView | undefined;
    round: RoundShown;
    words: ReturnType<typeof cardWords>;
    state: string;
  };
  const frozen = useRef(new Map<string, Shown>());
  // The card in flight, if any: the pass waits for it before it moves on.
  const flying = useRef<string | null>(null);
  const flight = useRef<Flight | null>(null);
  // Where Devolver would send each card shown, to tell on which pile a card you decided on its own
  // page belongs.
  const backs = useRef(new Map<string, string | undefined>());
  // The side each decided card left by, so a card taken back returns from there.
  const exits = useRef(new Map<string, Direction>());
  // Cards whose move failed while they flew: they come back once they land.
  const failed = useRef(new Set<string>());
  const settled = useRef<string | undefined>(undefined);
  const stack = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // The card flying onto its pile now: its place on the pile is made as it leaves.
  const [landing, setLanding] = useState<PileEntry | undefined>(undefined);
  const standing = useStanding();

  const s = pass ?? triStart([]);
  const cur = triCurrent(s);
  const next = triNext(s);
  // The assistant's panel names the card on top in its chip; leaving the pass clears it.
  useEffect(() => {
    setTriageCard(cur);
    return () => setTriageCard(undefined);
  }, [cur]);
  const nextShown = next !== cur ? next : undefined;
  const views = useViews(
    [cur, nextShown].filter((id): id is string => !!id),
    app.version,
  );
  // The boards the two cards are on, when Studio publishes them: what a step hands in, and what
  // its approval waits for.
  const collectionOf = (id: string | undefined) =>
    id ? (known.current.get(id)?.collection ?? '') : '';
  const boards = [
    [collectionOf(cur), useStudioBoard(collectionOf(cur))?.live],
    [collectionOf(nextShown), useStudioBoard(collectionOf(nextShown))?.live],
  ] as const;
  const defOf = (collection: string): BoardDefinition | undefined =>
    boards.find(([c, def]) => c === collection && def)?.[1];

  // New reviews join the pass, reviews moved elsewhere drop out, a decided one taken back returns
  // (never mid-flight).
  const waitKey = waiting.join(' ');
  // biome-ignore lint/correctness/useExhaustiveDependencies: the reviews, by their ids
  useEffect(() => {
    if (flying.current) return;
    setPass((was) => {
      if (!was) return was;
      // What you decided somewhere else (the item's page or its reader) while its card waited is a
      // decision of the pass too, on the pile its move put it on (D-324ead).
      let next = was;
      for (const id of was.q.slice(was.i)) {
        const it = known.current.get(id);
        if (waiting.includes(id) || !it || !backs.current.has(id) || !movedByYou(it, app.feed))
          continue;
        const kind = it.state === backs.current.get(id) ? 'send' : 'approve';
        next = triDecideAway(next, id, kind, it.state);
      }
      return triSync(next, waiting);
    });
  }, [waitKey]);

  // The stack is as tall as its top card. When a new card is on top it is let go of its flight
  // (or, taken back, it returns from the side it left by); the card that came to wait under it
  // resolves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: after every change of the pass
  useLayoutEffect(() => {
    const top = cur ? els.current.get(cur) : undefined;
    if (top && stack.current) {
      stack.current.style.minHeight = `${top.offsetHeight + 40}px`;
      stack.current.style.setProperty('--h', `${top.offsetHeight}px`);
    }
    // No card left: the stack is no longer as tall as the one that went.
    if (!cur && stack.current) stack.current.style.minHeight = '';
    if (cur === settled.current) return;
    const first = settled.current === undefined;
    settled.current = cur;
    if (!top || !cur) return;
    settleStack(top);
    const side = exits.current.get(cur);
    if (side) {
      exits.current.delete(cur);
      returnIn(top, side, landingOn(top, side));
      return;
    }
    const under = nextShown ? els.current.get(nextShown) : undefined;
    if (under && !first) arriveUnder(under);
  }, [cur, nextShown, pass]);

  useEffect(() => () => flight.current?.cancel(), []);

  // Whether the keys decided the card that went: the focus then follows to the card that comes up.
  const handoff = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: when the card on top changes only
  useLayoutEffect(() => {
    if (!handoff.current) return;
    handoff.current = false;
    focusNewCard(root.current);
  }, [cur]);

  // The card that comes up after a decision (D-eccc6d): it opens at its top, its title and what was
  // asked first, never at the foot the last card was read down to; and its Approve waits a moment,
  // so the press that decided the last card (the pointer is still there) cannot decide this one.
  // A card decided on its own page (the reader's Aprobar) is followed by the next the same way: it
  // opened half way down, under the toast, with no title (D-bd5e80).
  const decidedNow = useRef(false);
  const lastTop = useRef<string | undefined>(undefined);
  const [armedAfter, setArmedAfter] = useState<string | undefined>(undefined);
  useLayoutEffect(() => {
    const was = lastTop.current;
    lastTop.current = cur;
    if (!decidedNow.current && !(was !== undefined && cur !== undefined)) return;
    decidedNow.current = false;
    const top = cur ? els.current.get(cur) : undefined;
    if (!cur || !top) return;
    top.scrollIntoView({ block: 'start', inline: 'nearest' });
    setArmedAfter(cur);
    const timer = setTimeout(() => setArmedAfter(undefined), ARM_AFTER_MS);
    return () => clearTimeout(timer);
  }, [cur]);

  // The stack keeps the top card's height as it changes (the notes unrolling, evidence loading).
  useEffect(() => {
    const top = cur ? els.current.get(cur) : undefined;
    const box = stack.current;
    if (!top || !box || typeof ResizeObserver === 'undefined') return;
    const fit = new ResizeObserver(() => {
      box.style.minHeight = `${top.offsetHeight + 40}px`;
      box.style.setProperty('--h', `${top.offsetHeight}px`);
    });
    fit.observe(top);
    return () => fit.disconnect();
  }, [cur]);

  // The reviews as they are when the flight lands (the decided one may still be listed).
  const live = useRef(waiting);
  live.current = waiting;

  function shownOf(id: string): Shown | undefined {
    const it = known.current.get(id);
    if (!it) return undefined;
    const type = typeOfItem(it, app.collectionOf);
    const view = views.get(id);
    return {
      item: it,
      view,
      round: roundShown(it, view, type),
      words: cardWords(it, app.feed, view),
      state: stateWord(type, it.state),
    };
  }

  // The round under review, as the card shows it (on a board, read with the board).
  function roundShown(
    it: Item,
    view: ItemView | undefined,
    type: ReturnType<typeof typeOfItem>,
  ): RoundShown {
    const def = defOf(it.collection);
    const pending = !def && onPublishedBoard(it.collection);
    if (!view) return { figures: [], fields: [], files: [], gate: undefined, pending };
    const round = roundEvidence(view, def, type?.states);
    const { figures, files } = cardFiles(round);
    const block = (view as ItemView & { board?: ItemBoardBlock }).board;
    const held = def ? approvalGate(def, { state: view.state, board: block }) : undefined;
    return {
      figures,
      asked: def ? askedFields(def, view, (f, v) => valueWord(type, f, v)) : [],
      fields: def ? deliveredFields(def, view, (f, v) => valueWord(type, f, v)) : [],
      files,
      gate: held ? { to: held.to, note: approvalWaitWords(held.missing) } : undefined,
      picks: def ? pickAt(def, view)?.forward : undefined,
      caution: def ? shortGroupCaution(evidenceGaps(def, view).groups, t('triage.approve')) : null,
      pending,
      blind: blindPartsOf(type),
    };
  }

  // A comment of the review on one of the round's files, the way the item's page leaves one: what a
  // blind pick sends, and the picks already left on them, still open while the round is reviewed.
  const reviewNote = (id: string, view: ItemView | undefined): ReaderNote | undefined => {
    const at = view ? positionOf(view.state) : null;
    if (!view || !at || isClosed(at) || at.phase !== 'review' || !app.session.canWrite)
      return undefined;
    const block = (view as ItemView & { board?: ItemBoardBlock }).board;
    const failed = () => {
      toast({ msg: t('notes.failed'), id, fail: `note:${id}` });
      return false;
    };
    return {
      onSend: (text, on) =>
        app.note(id, text, on).then(
          () => {
            cleared(`note:${id}`);
            return true;
          },
          (why) => {
            // A change proposed on a diagram is asked from the review, which says why itself.
            const place = (on as { place?: { kind?: unknown } }).place;
            if (place?.kind === 'proposal') throw why;
            return failed();
          },
        ),
      left: threadOf(block, view.events),
      pending: (n) => n.review !== undefined && n.step === at.step,
      onWithdraw: (n) => app.withdrawNote(id, n).then(() => true, failed),
      onChange: (n, proposal) => app.changeProposal(id, n, proposal).then(() => true),
    };
  };

  const wordOf = (id: string) => (state: string) => {
    const it = known.current.get(id);
    return it ? stateWord(typeOfItem(it, app.collectionOf), state) : state;
  };

  // Where a card resting on the stack lands on the pile of its side, if that pile is on the screen
  // (on a narrow view the piles fold to their counts, and the card is thrown off the side).
  const landingOn = (card: HTMLElement, side: Direction): Landing | undefined => {
    const list = root.current?.querySelector<HTMLElement>(`[data-pile-land="${side}"]`);
    const box = list?.getBoundingClientRect();
    const at = stack.current?.getBoundingClientRect();
    if (!box || !at || box.width === 0 || reduced()) return undefined;
    return {
      ...pileLanding(
        { left: at.left, top: at.top, width: card.offsetWidth, height: card.offsetHeight },
        { left: box.left, top: box.top, width: box.width, height: 0 },
      ),
      entry: () => list?.querySelector<HTMLElement>('.tpile-card[data-landing]'),
    };
  };

  // The hand-in of the words about to be decided with, when a card's box gave them.
  const wordsOn = useRef<string | undefined>(undefined);
  const decide = (kind: TriKind, reason = '', from?: From, to?: string) => {
    const on = wordsOn.current;
    wordsOn.current = undefined;
    if (!cur || flying.current) return;
    const id = cur;
    const it = known.current.get(id);
    const shown = shownOf(id);
    const plan = shown ? planOf(shown.view, shown.round) : undefined;
    // An other move (Mover a …) goes on as an approval does: thrown right, onto the approved pile.
    const other = to === undefined ? undefined : plan?.more?.find((m) => m.to === to);
    const move =
      to !== undefined
        ? other
        : kind === 'approve'
          ? plan?.forward
          : kind === 'send'
            ? plan?.back
            : undefined;
    if (kind !== 'later' && !move) return;
    const side: Direction = kind === 'approve' ? 'right' : 'left';
    flying.current = id;
    decidedNow.current = true;
    if (shown) frozen.current.set(id, shown);
    const card = els.current.get(id);
    // Decided from the keys with the focus in the card: it goes to the next card's heading once it
    // is up, never to its Aprobar.
    handoff.current = handedByKeys() && !!card?.contains(document.activeElement);
    const pile = pileOf(kind);
    if (pile && move) setLanding({ id, pile, to: move.to });
    const out = card
      ? kind === 'later'
        ? dropLater(card)
        : throwOut(card, side, from?.x ?? 0, from?.v ?? 0, landingOn(card, side))
      : null;
    flight.current = out;
    if (move && it) {
      exits.current.set(id, side);
      const state = stateWord(typeOfItem(it, app.collectionOf), move.to);
      // An other move says what the item's page says for it.
      const msg = other
        ? toastOf(other.closes === 'done' ? 'close' : 'move', it.title, state)
        : kind === 'approve'
          ? t('triage.toastApprove', { state })
          : t('triage.toastSend');
      app
        .move(id, move.to, reason, msg, undefined, on ?? shown?.view?.handIn)
        .catch((error: unknown) => {
          toast({
            msg: error instanceof Error ? error.message : t('common.failed'),
            id,
            fail: `move:${id}`,
          });
          // The words that went with it are kept where the item's page finds them (its send-back box
          // reads this draft): the error goes when the person leaves, the words do not.
          if (reason?.trim()) keepDraft(draftStore(), draftKeyOf(id, move.to), reason);
          // A move that did not go through brings its card back, from the side it left by.
          if (flying.current === id) failed.current.add(id);
          else setPass((was) => (was ? triReturn(was, id) : was));
        });
    }
    (out?.done ?? Promise.resolve()).then(() => {
      if (!standing.current) return;
      flying.current = null;
      flight.current = null;
      frozen.current.delete(id);
      const back = failed.current.delete(id);
      // A card that comes back at once is the same card on top: it is shown again from its side.
      if (back) settled.current = '';
      setLanding(undefined);
      setPass((was) => {
        if (!was) return was;
        const after = triSync(triDecide(was, kind, move?.to), live.current);
        return back ? triReturn(after, id) : after;
      });
    });
  };

  const { at, n } = triPlace(s);
  const behind = Math.max(0, Math.min(2, n - s.i - 1));
  const card = (id: string, under: boolean) => {
    const shown = frozen.current.get(id) ?? shownOf(id);
    if (!shown) return null;
    if (shown.view) backs.current.set(id, planOf(shown.view, shown.round)?.back?.to);
    return (
      <TriCard
        key={id}
        item={shown.item}
        under={under}
        view={shown.view}
        round={shown.round}
        words={shown.words}
        state={shown.state}
        phone={app.phone}
        wordOf={wordOf(id)}
        register={(key, el) => {
          if (el) els.current.set(key, el);
          else els.current.delete(key);
        }}
        onDecide={decide}
        onWordsOn={(handIn) => {
          wordsOn.current = handIn;
        }}
        onOpen={() => app.openItem(id)}
        note={reviewNote(id, shown.view)}
        now={app.now}
        settling={!under && armedAfter === id}
      />
    );
  };
  const approved = triPile(s, 'approved');
  const sent = triPile(s, 'sent');
  const pileProps = {
    titleOf: (id: string) => known.current.get(id)?.title ?? id,
    lookOf: (id: string): Look => {
      const it = known.current.get(id);
      return it ? lookOf(it, app.now) : 'done';
    },
    wordOf: (id: string, state: string) => wordOf(id)(state),
    onOpen: (id: string) => app.openItem(id),
  };
  return (
    <div className="tri" ref={root}>
      <div className="thd" data-enter="head" data-toast-clear="">
        <button type="button" className="back" onClick={() => app.go({ view: 'toca' })}>
          <span aria-hidden="true">← </span>
          {t('triage.back')}
        </button>
        <div className="ttitle">
          <h1 className="display">{t('triage.title')}</h1>
          {pass ? (
            <span className="tpos">
              {cur ? (
                <>
                  {tx('triage.pos', { at: <Count value={at} />, n })}
                  {' · '}
                </>
              ) : null}
              {t('triage.decided', { count: s.decided })}
            </span>
          ) : null}
        </div>
      </div>
      <div className="tbody">
        <PileOf
          pile="sent"
          entries={sent}
          landing={landing?.pile === 'sent' ? landing : undefined}
          {...pileProps}
        />
        <div className="tmain">
          <div className="tstack" ref={stack} data-enter="fade" data-behind={behind}>
            {loading ? (
              <p className="tri-loading">{t('common.loading')}</p>
            ) : cur ? (
              <>
                {nextShown ? card(nextShown, true) : null}
                {card(cur, false)}
              </>
            ) : (
              <Done decided={s.decided} onBack={() => app.go({ view: 'toca' })} />
            )}
          </div>
          {s.decided > 0 ? (
            <p className="tcounts">
              <span data-side="left">
                <span aria-hidden="true">← </span>
                {t('triage.countSent', { count: sent.length })}
              </span>
              <span data-side="right">
                {t('triage.countApproved', { count: approved.length })}
                <span aria-hidden="true"> →</span>
              </span>
            </p>
          ) : null}
        </div>
        <PileOf
          pile="approved"
          entries={approved}
          landing={landing?.pile === 'approved' ? landing : undefined}
          {...pileProps}
        />
      </div>
    </div>
  );
}

export function Done({ decided, onBack }: { decided: number; onBack: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (decided > 0 && el.current) {
      // The card that went was tall and the page was scrolled down to its buttons: this is short and
      // at the top, so without this the screen stays on blank space (D-14cde0).
      el.current.scrollIntoView({ block: 'start', inline: 'nearest' });
      const kf = reduced()
        ? [{ opacity: 0 }, { opacity: 1 }]
        : [
            { opacity: 0, transform: 'translateY(8px)' },
            { opacity: 1, transform: 'none' },
          ];
      anim(el.current, kf, reduced() ? 160 : 480, reduced() ? 'drift' : 'glide', 0, 'backwards');
    }
  }, [decided]);
  return (
    <div className="tdone" ref={el}>
      <h2>{t('triage.done')}</h2>
      <p>{decided > 0 ? t('triage.doneBody', { count: decided }) : t('triage.nothingBody')}</p>
      <div className="acts2">
        <Button variant="quiet" onClick={onBack}>
          {t('triage.backTo')}
        </Button>
      </div>
    </div>
  );
}
