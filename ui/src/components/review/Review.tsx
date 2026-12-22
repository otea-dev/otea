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
import { t } from '../../i18n/i18n.ts';
import { useEscape } from '../../kit/escape.ts';
import { Icon } from '../../kit/Icon.tsx';
import { focusFirst, onDialogTab, returnFocus } from '../../kit/pop/focus.ts';
import { reduced } from '../../motion/reduced.ts';
import { holdBackOnPhone } from '../../phone/back.ts';
import type { Evidence } from '../../types.ts';
import { NoteBox } from '../annotate/NoteBox.tsx';
import type { ReaderDecide, ReaderNote } from '../evidence/EvidenceViewer.tsx';
import type { ReaderPick } from '../evidence/reader-pick.ts';
import { type Asked, askLine, judgePress, type Left, tooSoon } from './approve.ts';
import { composing, type ReviewApi, ReviewContext } from './context.tsx';
import { ItemBody } from './ItemBody.tsx';
import { earlierVersions, itemOfFile, type ReviewItem, statusOf, walk } from './model.ts';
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
import {
  type Anchor,
  anchorFrom,
  anchorWord,
  noteAnchor,
  noteFrom,
  placeFrom,
  type ReviewNote,
} from './notes.ts';
import { Glyph, ICON, Rail, stateWord } from './Rail.tsx';
import { useHandIn } from './use-hand-in.ts';
import { rv } from './words.ts';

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

type Writing = { item: string; evidence: number; anchor: Anchor; id?: number };

const roundsOf = (item: ReviewItem | undefined) => ({
  round: item?.round ?? 0,
  ...(item?.priorRound ? { priorRound: item.priorRound } : {}),
});

const same = (a: Anchor, b: Anchor) =>
  JSON.stringify(placeFrom(a, { round: 2, priorRound: 1 })) ===
  JSON.stringify(placeFrom(b, { round: 2, priorRound: 1 }));

function Shell({
  open,
  onClose,
  evidence,
  at,
  onAt,
  decide,
  note,
  start,
  write,
  renderFile,
  handle,
  begin,
}: ReviewProps & { handle: Handle; begin: (kind: Exit) => Leave | null }) {
  const root = useRef<HTMLDivElement>(null);
  const openNow = useRef(open);
  openNow.current = open;
  const app = useAppAround();
  // The task this review is of, named on the way back («← CAM-3»).
  const itemId = evidence[0]?.itemId ?? '';
  const [startFile] = useState(() => evidence[at]?.id);
  const data = useHandIn({ itemId, evidence, wanted: startFile });
  const { review, marked, count, mark } = data;

  // ---- where the person is ----
  const [currentFile, setCurrentFile] = useState(startFile);
  const current = itemOfFile(review, currentFile) ?? review.changed[0] ?? review.items[0];
  const status = useCallback((item: ReviewItem) => statusOf(item, marked), [marked]);
  const [railOpen, setRailOpen] = useState(false);
  const go = useCallback((item: ReviewItem | null | undefined) => {
    if (!item) return;
    setCurrentFile(item.after.id);
    setRailOpen(false);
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

  // ---- what is on the screen: seen once it has stayed a moment ----
  const [shown, setShown] = useState<number | undefined>(undefined);
  // A picture says when it is loaded; every other kind is on the screen as soon as it is current.
  const onScreen =
    current?.kind === 'picture'
      ? current.files.some((f) => f.id === shown) || current.after.id === shown
        ? shown
        : undefined
      : current?.after.id;
  const told = useRef(onAt);
  told.current = onAt;
  const markNow = useRef<() => void>(() => undefined);
  markNow.current = () => {
    if (!current || onScreen === undefined) return;
    const pair = current.pairs?.find((p) => p.after?.id === onScreen);
    const files =
      current.kind === 'picture'
        ? current.files.filter((f) => f.id === onScreen || f.id === pair?.before?.id)
        : current.files;
    const unseen = files.filter((f) => !marked.find((h) => h.evidence === f.id)?.mark.seen);
    mark(unseen, { seen: true });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each file shown, and once read
  useEffect(() => {
    if (onScreen === undefined || !openNow.current) return;
    const found = evidence.findIndex((e) => e.id === onScreen);
    if (found >= 0) told.current(found);
    const timer = window.setTimeout(() => {
      if (openNow.current) markNow.current();
    }, 500);
    return () => window.clearTimeout(timer);
  }, [onScreen, review.loaded]);

  // ---- notes ----
  const roundFiles = useMemo(
    () => new Set([...review.changed, ...review.folded].flatMap((i) => i.files.map((f) => f.id))),
    [review],
  );
  const left = note?.left;
  const isPending = note?.pending;
  // The notes of the item the review shows: those still to go with it, those an agent at work has
  // not answered, and those written on earlier versions of the round's files.
  const notes = useMemo(() => {
    const before = earlierVersions(review, evidence);
    const itemFor = (id: number) => {
      const item = before.get(id) ?? itemOfFile(review, id);
      return item ? { key: item.key, rounds: roundsOf(item) } : undefined;
    };
    return (left ?? []).flatMap((n): ReviewNote[] => {
      const pending = isPending?.(n) ?? false;
      const on = n.anchor?.evidence;
      if (!pending && on !== undefined && before.has(on))
        return [{ ...noteFrom(n, itemFor, false), earlier: true }];
      const open_ = !n.answer && !n.review && on !== undefined && roundFiles.has(on) && !decide;
      return pending || open_ ? [noteFrom(n, itemFor, pending)] : [];
    });
  }, [left, isPending, review, evidence, roundFiles, decide]);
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
  const [typed, setTyped] = useState('');
  const writingKey = writing ? `${writing.item}:${JSON.stringify(writing.anchor)}` : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: another box starts empty
  useEffect(() => setTyped(''), [writingKey]);
  const [busy, setBusy] = useState(false);
  const [noteFailed, setNoteFailed] = useState(false);
  const [panel, setPanel] = useState<'none' | 'notes' | 'send'>('none');
  const [focus, setFocus] = useState<{ note: number } | null>(null);
  useEffect(() => {
    if (!focus) return;
    const timer = window.setTimeout(() => setFocus(null), 1500);
    return () => window.clearTimeout(timer);
  }, [focus]);

  const pin = useCallback(
    (item: ReviewItem, file: Evidence, anchor: Anchor) => {
      if (!note) return;
      const found = notes.find(
        (n) => n.item === item.key && n.evidence === file.id && same(n.anchor, anchor),
      );
      if (found && !(found.pending && note.onEdit)) {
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
    [note, notes],
  );
  const writingOn = writing ? review.items.find((i) => i.key === writing.item) : undefined;
  const save = async (text: string) => {
    if (!writing || !note) return;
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
    if (went) setWriting(null);
    else setNoteFailed(true);
  };
  const remove = async (id: number) => {
    if (await note?.onWithdraw?.(id)) setWriting(null);
  };

  // A line or a node picked on the page, to write a note on: the box opens on it.
  const wrote = useRef(false);
  useEffect(() => {
    if (!write || !start || !note || wrote.current || !current || !review.loaded) return;
    wrote.current = true;
    setWriting({
      item: current.key,
      evidence: current.after.id,
      anchor: anchorFrom(
        start.node !== undefined
          ? { kind: 'node', node: start.node }
          : start.line !== undefined
            ? { kind: 'lines', line: start.line, side: 'new', quote: start.quote ?? '' }
            : start.quote !== undefined
              ? { kind: 'text', quote: start.quote }
              : { kind: 'item' },
        { round: current.round },
      ),
    });
  }, [write, start, note, current, review.loaded]);

  // ---- judging ----
  const judging = !!decide;
  const ok = useCallback(
    (item: ReviewItem) => {
      if (!judging || item.files.length === 0) return;
      const on = status(item).verdict === 'ok';
      mark(item.files, { seen: true, verdict: on ? null : 'ok' });
      if (on) return;
      // On to what is left, after a breath, so the mark is seen.
      const next = walk(review, status, item.key, 1);
      if (next && !status(next).seen)
        window.setTimeout(() => openNow.current && go(next), reduced() ? 0 : 380);
    },
    [judging, status, mark, review, go],
  );
  const fix = useCallback(
    (item: ReviewItem) => {
      if (!judging || item.files.length === 0) return;
      const on = status(item).verdict === 'fix';
      mark(item.files, { seen: true, verdict: on ? null : 'fix' });
      if (!on && note && !pending.some((n) => n.item === item.key))
        setWriting({ item: item.key, evidence: item.after.id, anchor: { t: 'item' } });
    },
    [judging, status, mark, note, pending],
  );

  // ---- the decision ----
  const flagged = [...review.changed, ...review.folded].filter((i) => status(i).verdict === 'fix');
  // Words typed in the note's box and not saved yet go with a send-back too.
  const draft = writing && writing.id === undefined && typed.trim() ? writing : null;
  const bare = flagged.filter(
    (i) => !pending.some((n) => n.item === i.key) && draft?.item !== i.key,
  );
  const total = pending.length + bare.length + (draft ? 1 : 0);
  const what: Left = {
    unseen: count.unseen,
    total: count.total,
    flagged: flagged.length,
    notes: pending.length + (draft ? 1 : 0),
    ...(data.hand ? {} : { unread: true }),
  };
  const approval = decide?.approve;
  const [asked, setAsked] = useState<Asked | null>(null);
  // The page held the approval for a question of its own: the next deliberate press answers it.
  const [held, setHeld] = useState<number | null>(null);
  const keyDown = useRef(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const said = asked && approval ? askLine(what, approval.ask, approval.label) : null;

  // What the person left on the files of the card the review came from, to show on it.
  handle.notes = () => {
    const ids = handle.origin?.ids ?? [];
    return pending.filter((n) => ids.length === 0 || ids.includes(n.evidence ?? 0)).length;
  };

  const goingBack = useRef(false);
  const back = useCallback(() => {
    if (goingBack.current) return;
    goingBack.current = true;
    const going = begin('back');
    void (going?.done ?? Promise.resolve()).then(() => onClose());
  }, [begin, onClose]);

  const stay = () => {
    handle.leaving?.revert();
    handle.leaving = null;
  };

  const approveNow = () => {
    if (!approval) return;
    begin('approve');
    approval.onClick();
    // The page takes the move and closes the review; if it is still open, it did not take it.
    window.setTimeout(() => {
      if (openNow.current) {
        stay();
        setHeld(Date.now());
      } else followRoute('approve');
    }, moveAfterMs('approve'));
  };

  const pressApprove = (detail: number) => {
    if (!approval || approval.blocked) return;
    const how = { detail, held: keyDown.current };
    const now = Date.now();
    if (held !== null) {
      if (tooSoon(held, how, now)) return;
      approveNow();
      return;
    }
    const verdict = judgePress(asked, what, approval.ask, how, now);
    if (verdict === 'go') approveNow();
    else if (verdict === 'ask') {
      setAsked({ left: what, ask: approval.ask, at: now });
      // The page's own question is asked too, so the next press answers both.
      if (approval.ask) approval.onClick();
    }
  };

  const [sending, setSending] = useState(false);
  // One key for one send, so a send that is tried again is one send-back.
  const sendKey = useRef<{ sig: string; key: string } | null>(null);
  // What goes with the send-back and is not on the item yet: a note for what was flagged with
  // none, and the words still in the box.
  const unsent = () => [
    ...bare.map((item) => ({
      text: rv('flag.note'),
      anchor: noteAnchor(item.after.id, { t: 'item' }, { round: item.round }),
    })),
    ...(draft
      ? [
          {
            text: typed.trim(),
            anchor: noteAnchor(draft.evidence, draft.anchor, roundsOf(writingOn)),
          },
        ]
      : []),
  ];
  const send = async () => {
    if (!data.hand || total === 0 || sending) return;
    const body = { round: data.hand.round, notes: unsent(), verdicts: data.verdicts() };
    const sig = JSON.stringify([body, pending.map((n) => n.id)]);
    if (sendKey.current?.sig !== sig)
      sendKey.current = {
        sig,
        key: `rv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
      };
    const title = app?.all.find((i) => i.id === itemId)?.title ?? itemId;
    setSending(true);
    setRefusal(null);
    begin('sendback');
    followRoute('sendback');
    try {
      if (app) await app.sendBack(itemId, body, sendKey.current.key, rv('send.done', { title }));
      else await postSendBack(itemId, body, sendKey.current.key);
      onClose();
    } catch (error) {
      stay();
      setRefusal(refusalOf(error, t('sheet.refused')));
    } finally {
      setSending(false);
    }
  };
  // Where the send-back goes is chosen on the page: the flagged items go with it as notes.
  const handOver = async () => {
    for (const n of unsent()) if (!(await note?.onSend(n.text, n.anchor))) return;
    decide?.back?.onClick(0);
  };

  // ---- keys ----
  const [keys, setKeys] = useState(false);
  useEscape(open, 'dialog', () => {
    if (writing) setWriting(null);
    else if (keys) setKeys(false);
    else if (panel !== 'none') setPanel('none');
    else if (railOpen) setRailOpen(false);
    else if (asked) setAsked(null);
    else back();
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
        target.closest?.('input, textarea, select, [contenteditable], [role="slider"]') ||
        composing() ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      )
        return;
      const key = e.key.toLowerCase();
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
  const api: ReviewApi = useMemo(
    () => ({
      phone: false,
      pin,
      notesOf,
      draft:
        writing && writing.id === undefined ? { item: writing.item, anchor: writing.anchor } : null,
      size: (item, label) =>
        setSizes((was) => (was[item.key] === label ? was : { ...was, [item.key]: label })),
      showing: setShown,
      unseen: (id) => marked.some((h) => h.evidence === id && h.changed && !h.mark.seen),
      renderFile,
      focus,
      startFile,
    }),
    [pin, notesOf, writing, renderFile, focus, startFile, marked],
  );

  const progress = !data.hand
    ? data.failed
      ? rv('progress.unread')
      : rv('progress.reading')
    : count.unseen === 0
      ? rv('progress.done')
      : rv('progress.unseen', { n: count.unseen, total: count.total });
  const title = data.hand ? rv('round.review', { n: review.round }) : rv('title');
  const order = [...review.changed, ...review.folded, ...review.others];
  const place = order.findIndex((i) => i.key === current?.key) + 1;
  const editing = writing?.id === undefined ? undefined : notes.find((n) => n.id === writing.id);

  const noteBox = writing ? (
    <div className="rv-writing">
      <NoteBox
        key={writingKey}
        onDraft={setTyped}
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
        existing={editing?.text}
        busy={busy}
        onSave={(text) => void save(text)}
        onCancel={() => setWriting(null)}
        onRemove={
          writing.id !== undefined && note?.onWithdraw
            ? () => void remove(writing.id as number)
            : undefined
        }
      />
      {noteFailed ? (
        <p className="rv-refused" role="alert">
          {rv('notes.failed')}
        </p>
      ) : null}
    </div>
  ) : null;

  const noteRow = (n: ReviewNote) => {
    const item = review.items.find((i) => i.key === n.item);
    const number = item ? notesOf(item).indexOf(n) + 1 : '·';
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
            {n.pending || n.earlier ? '' : ` · ${rv('notes.sent')}`}
          </span>
          <span className="rv-ntext">{n.text}</span>
        </button>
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
        {present.length === 0 && past.length === 0 && bare.length === 0 && !draft ? (
          <p className="rv-dim" role={panel === 'send' ? 'alert' : undefined}>
            {rv(panel === 'send' ? 'notes.nothing' : 'notes.empty')}
          </p>
        ) : null}
        <ol>
          {present.map(noteRow)}
          {draft ? (
            <li data-draft="true">
              <span className="rv-nbody">
                <b>·</b>
                <span className="rv-nwhere">
                  {writingOn?.title} · {anchorWord(draft.anchor)}
                </span>
                <span className="rv-ntext">{typed}</span>
              </span>
            </li>
          ) : null}
          {bare.map((item) => (
            <li key={`flag:${item.key}`} data-flag="true">
              <button type="button" className="rv-nbody" onClick={() => go(item)}>
                <b>!</b>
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
          {past.map(noteRow)}
        </ol>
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
            aria-expanded={decide.back.direct ? panel === 'send' : undefined}
            onClick={() => {
              if (decide.back?.direct) setPanel(panel === 'send' ? 'none' : 'send');
              else void handOver();
            }}
          >
            {decide.back.direct
              ? total > 0
                ? rv('back.n', { count: total })
                : rv('back')
              : decide.back.label}
          </button>
        ) : null}
        {approval ? (
          <button
            type="button"
            className="btn primary sm rv-approve"
            disabled={!!approval.blocked}
            aria-describedby={approval.blocked || said ? 'rv-why' : undefined}
            data-asking={said ? '' : undefined}
            onKeyDown={(e) => {
              if (e.repeat) keyDown.current = true;
            }}
            onKeyUp={() => {
              keyDown.current = false;
            }}
            onBlur={() => {
              keyDown.current = false;
            }}
            onClick={(e) => pressApprove(e.detail)}
          >
            {approval.label}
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
        data-notes={note ? 'on' : 'off'}
        onKeyDown={(e) => onDialogTab(e.currentTarget, e.nativeEvent)}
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
            <button
              type="button"
              className="btn quiet icon sm"
              aria-label={rv('prev')}
              title={`${rv('prev')} (P)`}
              onClick={() => step(-1)}
            >
              <Icon name="up" />
            </button>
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
            <button
              type="button"
              className="btn quiet sm"
              title={`${rv('next')} (N)`}
              onClick={() => step(1)}
            >
              {rv('next')} <kbd>N</kbd>
            </button>
            <button
              type="button"
              className="btn quiet sm rv-notes-btn"
              onClick={() => setPanel(panel === 'notes' ? 'none' : 'notes')}
              aria-expanded={panel === 'notes'}
            >
              {rv('notes')}
              {present.length > 0 ? <span className="rv-count">{present.length}</span> : null}
            </button>
            <button
              type="button"
              className="btn quiet icon sm"
              aria-label={rv('keys.title')}
              aria-expanded={keys}
              title={`${rv('keys.title')} (?)`}
              onClick={() => setKeys((k) => !k)}
            >
              <span aria-hidden="true">?</span>
            </button>
          </div>
          {decision}
        </header>
        <div className="rv-say">
          {data.ready !== undefined ? (
            <p className="rv-new-round" role="status">
              {rv('round.ready', { n: data.ready })}{' '}
              <button
                type="button"
                className="btn quiet sm"
                onClick={() => {
                  setWriting(null);
                  setAsked(null);
                  setCurrentFile(undefined);
                  data.see();
                }}
              >
                {rv('round.see', { n: data.ready })}
              </button>
            </p>
          ) : null}
          {approval?.blocked ? (
            <p className="rv-blocked" id="rv-why">
              <Icon name="lock" />
              {approval.blocked}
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
          {notices.map((line) => (
            <p key={line} className="rv-advice" data-rvn="">
              {line}
            </p>
          ))}
        </div>
        {keys ? (
          <section className="rv-keys" aria-label={rv('keys.title')}>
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
            head={{ title, left: progress }}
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
                    {stateWord(review, current) ? (
                      <em className="rv-chip" data-change={current.change}>
                        {stateWord(review, current)}
                      </em>
                    ) : null}
                    {sizes[current.key] ? (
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
                      onClick={() => fix(current)}
                    >
                      {rv('fix')} <kbd>X</kbd>
                    </button>
                  </fieldset>
                ) : null}
              </header>
            ) : null}
            <div className="rv-body" key={current?.key}>
              {current ? <ItemBody item={current} compact={false} /> : null}
            </div>
            {noteBox}
          </section>
          {notesPanel}
        </div>
      </div>
    </ReviewContext.Provider>
  );
}
