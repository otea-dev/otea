import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../i18n/i18n.ts';
import { useEscape } from '../../kit/escape.ts';
import { Icon, type IconName } from '../../kit/Icon.tsx';
import { reduced } from '../../motion/reduced.ts';
import { holdBackOnPhone } from '../../phone/back.ts';
import { useKeyboardInset } from '../../phone/CaptureSheet.tsx';
import type { Evidence } from '../../types.ts';
import type { ReaderNote } from '../evidence/EvidenceViewer.tsx';
import { composing, type ReviewApi, ReviewContext } from './context.tsx';
import { ItemBody } from './ItemBody.tsx';
import {
  handInOf,
  type Kind,
  NONE,
  progressOf,
  type ReviewItem,
  type Status,
  walk,
} from './model.ts';
import {
  type Exit,
  enter,
  fallAside,
  followRoute,
  type Leave,
  leave,
  moveAfterMs,
  type Origin,
  takeOrigin,
} from './motion.ts';
import { type Anchor, anchorWord, newNoteId, type ReviewNote, toInput } from './notes.ts';
import { writeReason } from './reason.ts';
import { rv } from './words.ts';

// The review of a whole hand-in, in the whole window (a prototype, harness only). A checklist of
// everything the round delivered, of every kind; the walk that goes only to what changed; for each
// item «looks good» or «needs a change»; notes on the exact place, whatever the kind; Aprobar when
// everything is seen, Devolver with the notes listed. On a phone, one column of cards.

export type ReviewDecide = {
  seen: number;
  notice?: string | undefined;
  notices?: readonly string[] | undefined;
  warn?: string | undefined;
  back?: { label: string; onClick: () => void } | undefined;
  approve?: { label: string; onClick: () => void; hold?: () => boolean } | undefined;
};

export type ReviewProps = {
  open: boolean;
  onClose: () => void;
  files: readonly Evidence[];
  roundOf: ReadonlyMap<number, number>;
  // The file the reader was opened on: the review starts at the item it belongs to.
  at: number;
  onAt: (at: number) => void;
  phone?: boolean;
  decide?: ReviewDecide | undefined;
  note?: ReaderNote | undefined;
  renderFile: (file: Evidence) => ReactNode;
};

const ICON: Record<Kind, IconName> = {
  picture: 'image',
  code: 'code',
  prose: 'list',
  diagram: 'diagram',
  data: 'grid',
  video: 'video',
  pdf: 'log',
  other: 'attach',
};

// The page's own «Descartar…», under the review: it asks why in its own box.
const pageDrop = (): HTMLButtonElement | null =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => !b.closest('.rv') && b.textContent?.trim() === t('bi.drop.open'),
  ) ?? null;

// What the way in and the way out share: the card the review came from, its window, and the leave
// that is running (started by the back arrow, Escape or a decision, whichever came first).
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
  // The review goes the way the person asked (back, a move); a move starts it before the page
  // hears of it, so the page's own drawing then runs under a review that has left.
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
        h.leaving.cancel();
        h.root.style.pointerEvents = '';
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
  return createPortal(<Body {...props} handle={handle.current} begin={begin} />, document.body);
}

// A card that renders its body only when it is near the screen: a hand-in of twenty items on a phone
// does not decode twenty pictures and a video at once.
function useNear(ref: React.RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: '700px 0px' },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref, near]);
  return near;
}

function Body({
  onClose,
  files,
  roundOf,
  at,
  onAt,
  phone = false,
  decide,
  note,
  renderFile,
  open,
  handle,
  begin,
}: ReviewProps & { handle: Handle; begin: (kind: Exit) => Leave | null }) {
  const hand = useMemo(() => handInOf(files, roundOf), [files, roundOf]);
  const root = useRef<HTMLDivElement>(null);
  const openNow = useRef(open);
  openNow.current = open;
  // The task this review is of, named on the way back («← CAM-3»).
  const task = files[0]?.itemId ?? '';
  // The file it was opened on, for the picture of several sizes that starts on that one.
  const startFile = useRef(files[at]?.id).current;
  // It comes from the card the person pressed, before the first frame is painted.
  useLayoutEffect(() => {
    handle.root = root.current;
    if (!root.current) return;
    const coming = enter(root.current, handle.origin);
    return () => coming.cancel();
  }, [handle]);
  const [status, setStatus] = useState<Map<string, Status>>(new Map());
  const [notes, setNotes] = useState<ReviewNote[]>([]);
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const [composer, setComposer] = useState<{
    item: ReviewItem;
    evidence: Evidence;
    anchor: Anchor;
    editing?: number;
  } | null>(null);
  const [panel, setPanel] = useState<'none' | 'notes' | 'send'>('none');
  const [focus, setFocus] = useState<{ note: number } | null>(null);
  const [foldedOpen, setFoldedOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const keyboard = useKeyboardInset(phone);

  // The item the review is on: the one of the file the reader was opened on, else the first change.
  const startKey = useMemo(() => {
    const file = files[at];
    const own = hand.items.find(
      (i) =>
        i.after === file ||
        i.before === file ||
        i.pairs?.some((p) => p.after === file || p.before === file),
    );
    return (own ?? hand.changed[0] ?? hand.items[0])?.key;
  }, [files, at, hand]);
  const [currentKey, setCurrent] = useState<string | undefined>(startKey);
  const current = hand.items.find((i) => i.key === currentKey) ?? hand.items[0];
  const of = (i: ReviewItem) => status.get(i.key) ?? NONE;

  // An item is seen once it has been on the screen a moment; the reader is told which file.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each item shown
  useEffect(() => {
    if (!current || phone) return;
    onAt(files.indexOf(current.after));
    const timer = window.setTimeout(() => mark(current.key, { seen: true }), 500);
    return () => window.clearTimeout(timer);
  }, [current?.key, phone]);

  const mark = useCallback((key: string, patch: Partial<Status>) => {
    setStatus((was) => {
      const next = new Map(was);
      next.set(key, { ...(was.get(key) ?? NONE), ...patch });
      return next;
    });
  }, []);

  const progress = progressOf(hand, status);
  const go = useCallback((key: string | undefined) => {
    if (!key) return;
    setCurrent(key);
    setRailOpen(false);
  }, []);
  const step = useCallback(
    (dir: 1 | -1, onlyLeft = true) => {
      const to = walk(hand, status, current?.key, dir, onlyLeft);
      if (to) go(to.key);
    },
    [hand, status, current?.key, go],
  );
  const all = useCallback(
    (dir: 1 | -1) => {
      const list = [...hand.changed, ...hand.folded];
      const at0 = list.findIndex((i) => i.key === current?.key);
      const to = list[(at0 + dir + list.length) % list.length];
      if (to) go(to.key);
    },
    [hand, current?.key, go],
  );

  // ---- judging ----
  const ok = useCallback(
    (key: string) => {
      const on = (status.get(key) ?? NONE).verdict === 'ok';
      mark(key, { seen: true, verdict: on ? null : 'ok' });
      if (!on) {
        // On to what is left, after a breath, so the mark is seen.
        const next = walk(
          hand,
          new Map(status).set(key, { seen: true, verdict: 'ok' }),
          key,
          1,
          true,
        );
        if (
          next &&
          progressOf(hand, new Map(status).set(key, { seen: true, verdict: 'ok' })).left > 0
        )
          window.setTimeout(() => go(next.key), reduced() ? 0 : 380);
      }
    },
    [status, mark, hand, go],
  );
  const fix = useCallback(
    (item: ReviewItem) => {
      const on = (status.get(item.key) ?? NONE).verdict === 'fix';
      mark(item.key, { seen: true, verdict: on ? null : 'fix' });
      if (!on && !notes.some((n) => n.item === item.key))
        setComposer({ item, evidence: item.after, anchor: { t: 'item' } });
    },
    [status, mark, notes],
  );

  // ---- notes ----
  const pin = useCallback(
    (item: ReviewItem, evidence: Evidence, anchor: Anchor) => {
      const same = notes.find(
        (n) => n.item === item.key && JSON.stringify(n.anchor) === JSON.stringify(anchor),
      );
      setComposer({ item, evidence, anchor, ...(same ? { editing: same.id } : {}) });
    },
    [notes],
  );
  const saveNote = (text: string) => {
    if (!composer || !text.trim()) return;
    const { item, evidence, anchor, editing } = composer;
    setNotes((was) =>
      editing !== undefined
        ? was.map((n) => (n.id === editing ? { ...n, text: text.trim() } : n))
        : [
            ...was,
            { id: newNoteId(), item: item.key, evidence: evidence.id, anchor, text: text.trim() },
          ],
    );
    mark(item.key, { seen: true });
    setComposer(null);
  };
  const removeNote = (id: number) => {
    setNotes((was) => was.filter((n) => n.id !== id));
    setComposer(null);
  };

  const api: ReviewApi = useMemo(
    () => ({
      phone,
      pin,
      notesOf: (item) => notes.filter((n) => n.item === item.key),
      draft:
        composer && composer.editing === undefined
          ? { item: composer.item.key, anchor: composer.anchor }
          : null,
      size: (item, label) =>
        setSizes((was) => (was[item.key] === label ? was : { ...was, [item.key]: label })),
      renderFile,
      focus,
      startFile,
    }),
    [phone, pin, notes, composer, renderFile, focus, startFile],
  );

  // ---- the moves ----
  const flagged = hand.items.filter((i) => of(i).verdict === 'fix');
  const total = notes.length + flagged.filter((i) => !notes.some((n) => n.item === i.key)).length;
  const canApprove = progress.ready && notes.length === 0;
  // What the person left on the files of the card the review came from, to show on it when it is back.
  handle.notes = () => {
    const ids = handle.origin?.ids ?? [];
    return notes.filter((n) => ids.length === 0 || ids.includes(n.evidence)).length;
  };
  // A decision: the review leaves toward the item first (the route's dot for a move, the card for a
  // discard), and the page is told of the move once it has nearly gone, so what the move changes
  // is drawn by the page itself, in sight. If the page does not take it (a held approval, a refusal)
  // the review comes back.
  // Going back: the review walks into its card first, and the page is told it is closed once it is
  // there, so the page's own render (the heaviest thing here) never lands in the middle of the move.
  const back = useCallback(() => {
    const going = begin('back');
    void (going?.done ?? Promise.resolve()).then(() => onClose());
  }, [begin, onClose]);
  const exit = (kind: Exit, act: () => void) => {
    const going = begin(kind);
    window.setTimeout(() => {
      act();
      window.setTimeout(() => {
        if (openNow.current && going && handle.leaving === going) {
          going.revert();
          handle.leaving = null;
        }
      }, 1400);
    }, moveAfterMs(kind));
  };
  const send = async () => {
    setSending(true);
    try {
      if (note) for (const n of notes) await note.onSend(toInput(n).text, toInput(n).anchor);
      setPanel('none');
      // The notes are the reason: the page's box opens with them written in it and they go.
      const reason = [
        ...notes.map((n, k) => {
          const item = hand.items.find((i) => i.key === n.item);
          return `${k + 1}. ${item?.title ?? ''} · ${anchorWord(n.anchor)}: ${n.text}`;
        }),
        ...flagged
          .filter((i) => !notes.some((n) => n.item === i.key))
          .map((i) => `- ${i.title}: ${rv('notes.flagged')}`),
      ].join('\n');
      exit('sendback', () => {
        decide?.back?.onClick();
        void writeReason(reason).then((sent) => sent && followRoute('sendback'));
      });
    } finally {
      setSending(false);
    }
  };
  const approve = () =>
    exit('approve', () => {
      decide?.approve?.onClick();
      followRoute('approve');
    });
  // Discard is the page's own: its box asks why, and the review has gone before it opens. Once the
  // person confirms there, the card they came from dissolves aside.
  const canDrop = !!decide && pageDrop() !== null;
  const discard = () => {
    const card = handle.origin?.el ?? null;
    exit('discard', () => {
      onClose();
      requestAnimationFrame(() => pageDrop()?.click());
      const confirm = (e: Event) => {
        const b = (e.target as HTMLElement | null)?.closest('[role="dialog"] button');
        if (b && !b.closest('.rv') && /^(Descartar|Discard)$/.test(b.textContent?.trim() ?? '')) {
          document.removeEventListener('click', confirm, true);
          fallAside(card);
        }
      };
      document.addEventListener('click', confirm, true);
      window.setTimeout(() => document.removeEventListener('click', confirm, true), 30000);
    });
  };

  // ---- keys ----
  useEscape(open, 'dialog', () => {
    if (composer) setComposer(null);
    else if (panel !== 'none') setPanel('none');
    else if (railOpen) setRailOpen(false);
    else back();
  });
  useEffect(() => {
    if (!phone) return;
    return holdBackOnPhone(back);
  }, [phone, back]);
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
    const back = document.activeElement as HTMLElement | null;
    return () => back?.focus?.({ preventScroll: true });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]') ||
        composing()
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const used = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === 'n' || e.key === 'N') {
        step(e.shiftKey ? -1 : 1);
        used();
      } else if (e.key === 'p' || e.key === 'P') {
        step(-1);
        used();
      } else if (e.key === 'j' || e.key === 'J') {
        all(1);
        used();
      } else if (e.key === 'k' || e.key === 'K') {
        all(-1);
        used();
      } else if ((e.key === 'o' || e.key === 'O') && current) {
        ok(current.key);
        used();
      } else if ((e.key === 'x' || e.key === 'X') && current) {
        fix(current);
        used();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [step, all, ok, fix, current]);

  // ---- the parts ----
  const stateWord = (i: ReviewItem) =>
    i.change === 'same'
      ? rv('state.same')
      : i.change === 'new' && hand.prior !== undefined
        ? rv('state.new')
        : i.change === 'changed'
          ? rv('state.changed')
          : '';
  const glyph = (i: ReviewItem) => {
    const s = of(i);
    return s.verdict === 'ok' ? (
      <span className="rv-g ok" role="img" aria-label={rv('ok.done')}>
        <Icon name="check" />
      </span>
    ) : s.verdict === 'fix' ? (
      <span className="rv-g fix" role="img" aria-label={rv('fix.done')}>
        !
      </span>
    ) : s.seen ? (
      <span className="rv-g seen" role="img" aria-label={rv('seen')} />
    ) : null;
  };
  const row = (i: ReviewItem) => (
    <li key={i.key}>
      <button
        type="button"
        className="rv-row"
        aria-current={i.key === current?.key ? 'true' : undefined}
        data-change={i.change}
        onClick={() => go(i.key)}
      >
        <span className="rv-kind" aria-hidden="true">
          <Icon name={ICON[i.kind]} />
        </span>
        <span className="rv-rowtext">
          <b title={i.title}>{i.title}</b>
          <small>
            {rv(`kind.${i.kind}`)}
            {i.pairs && i.pairs.length > 1
              ? ` · ${i.pairs.length} ${rv('sizes').toLowerCase()}`
              : ''}
            {sizes[i.key]
              ? ` · ${sizes[i.key]}`
              : i.change === 'new' && hand.prior !== undefined
                ? ` · ${rv('state.new')}`
                : ''}
          </small>
        </span>
        {notes.some((n) => n.item === i.key) ? (
          <span className="rv-count" role="img" aria-label={rv('notes')}>
            {notes.filter((n) => n.item === i.key).length}
          </span>
        ) : null}
        {glyph(i)}
      </button>
    </li>
  );

  const rail = (
    <nav className="rv-rail" aria-label={rv('rail.label')}>
      <div className="rv-rail-head">
        <b>{rv('round.review', { n: hand.round })}</b>
        <span>
          {hand.prior === undefined
            ? rv('progress.first', { count: hand.items.length })
            : progress.left === 0
              ? rv('progress.done')
              : rv('progress.left', { count: progress.left, total: progress.total })}
        </span>
      </div>
      <h4>{hand.prior === undefined ? rv('rail.first') : rv('rail.changed', { n: hand.round })}</h4>
      <ul>{hand.changed.map(row)}</ul>
      {hand.folded.length > 0 ? (
        <>
          <button
            type="button"
            className="rv-foldbtn"
            aria-expanded={foldedOpen}
            onClick={() => setFoldedOpen((o) => !o)}
          >
            <Icon name="chevron" />
            {rv('rail.same', { count: hand.folded.length, prior: hand.prior ?? 0 })}
          </button>
          {foldedOpen ? <ul className="rv-folded">{hand.folded.map(row)}</ul> : null}
        </>
      ) : null}
    </nav>
  );

  const bar = (
    <div className="rv-progress" role="status">
      <i
        style={{
          width: `${progress.total === 0 ? 100 : ((progress.total - progress.left) / progress.total) * 100}%`,
        }}
      />
    </div>
  );

  const moves = (
    <div className="rv-moves">
      {canDrop ? (
        <button type="button" className="btn quiet sm rv-drop" onClick={discard}>
          {rv('drop')}
        </button>
      ) : null}
      {decide?.back ? (
        <button
          type="button"
          className="btn quiet sm"
          disabled={total === 0}
          onClick={() => setPanel('send')}
        >
          {rv('back.n', { count: total })}
        </button>
      ) : null}
      {decide?.approve ? (
        <button
          type="button"
          className="btn primary sm"
          disabled={!canApprove}
          title={
            canApprove
              ? ''
              : flagged.length > 0 || notes.length > 0
                ? rv('approve.fix')
                : rv('approve.wait')
          }
          onClick={approve}
        >
          {decide.approve.label}
        </button>
      ) : null}
    </div>
  );

  const notesButton = (
    <button
      type="button"
      className="btn quiet sm"
      onClick={() => setPanel(panel === 'notes' ? 'none' : 'notes')}
      aria-expanded={panel === 'notes'}
    >
      {rv('notes')}
      {notes.length > 0 ? <span className="rv-count">{notes.length}</span> : null}
    </button>
  );

  // The way back names the task the review is of; a cross would only close it.
  const backArrow = (
    <button
      type="button"
      className="rv-back"
      aria-label={rv('back.to', { task })}
      title={`${rv('back.to', { task })} (Esc)`}
      onClick={back}
    >
      <Icon name="left" />
      <b>{task}</b>
    </button>
  );

  const itemHead = current ? (
    <header className="rv-itemhead">
      <span className="rv-kind" aria-hidden="true">
        <Icon name={ICON[current.kind]} />
      </span>
      <div className="rv-ititle">
        <h2>{current.title}</h2>
        <p>
          {rv(`kind.${current.kind}`)}
          {stateWord(current) ? (
            <em className="rv-chip" data-change={current.change}>
              {stateWord(current)}
            </em>
          ) : null}
          {sizes[current.key] ? (
            <span className="rv-size" title={rv('size')}>
              {sizes[current.key]}
            </span>
          ) : null}
        </p>
      </div>
      <fieldset className="rv-verdict" aria-label={rv('ok')}>
        <button
          type="button"
          className="btn quiet sm"
          aria-pressed={of(current).verdict === 'ok'}
          onClick={() => ok(current.key)}
        >
          <Icon name="check" />
          {rv('ok')} <kbd>O</kbd>
        </button>
        <button
          type="button"
          className="btn quiet sm"
          data-danger="true"
          aria-pressed={of(current).verdict === 'fix'}
          onClick={() => fix(current)}
        >
          {rv('fix')} <kbd>X</kbd>
        </button>
      </fieldset>
    </header>
  ) : null;

  // The panel of notes: what will be sent back, with where each one is.
  const notesPanel =
    panel !== 'none' ? (
      <aside className="rv-panel" data-mode={panel} aria-label={rv('notes.title')}>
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
        {notes.length === 0 && flagged.length === 0 ? (
          <p className="rv-dim">{rv('notes.empty')}</p>
        ) : null}
        <ol>
          {notes.map((n, k) => {
            const item = hand.items.find((i) => i.key === n.item);
            return (
              <li key={n.id}>
                <button
                  type="button"
                  className="rv-nbody"
                  onClick={() => {
                    go(n.item);
                    setFocus({ note: n.id });
                    if (phone) setPanel('none');
                  }}
                >
                  <b>{k + 1}</b>
                  <span className="rv-nwhere">
                    {item?.title} · {anchorWord(n.anchor)}
                  </span>
                  <span className="rv-ntext">{n.text}</span>
                </button>
                <button type="button" className="btn quiet sm" onClick={() => removeNote(n.id)}>
                  {rv('notes.delete')}
                </button>
              </li>
            );
          })}
          {flagged
            .filter((i) => !notes.some((n) => n.item === i.key))
            .map((i) => (
              <li key={`f${i.key}`} data-flag="true">
                <button type="button" className="rv-nbody" onClick={() => go(i.key)}>
                  <b>!</b>
                  <span className="rv-nwhere">{i.title}</span>
                  <span className="rv-ntext">{rv('notes.flagged')}</span>
                </button>
              </li>
            ))}
        </ol>
        {panel === 'send' ? (
          <footer>
            {canDrop ? (
              <button type="button" className="btn quiet rv-drop" onClick={discard}>
                {rv('drop')}
              </button>
            ) : null}
            <span className="rv-grow" />
            <button type="button" className="btn quiet" onClick={() => setPanel('none')}>
              {rv('notes.cancel')}
            </button>
            <button type="button" className="btn primary" disabled={sending} onClick={send}>
              {rv('notes.send')} ({total})
            </button>
          </footer>
        ) : null}
      </aside>
    ) : null;

  const noteBox = composer ? (
    <Composer
      key={`${composer.item.key}:${JSON.stringify(composer.anchor)}`}
      composer={composer}
      existing={
        composer.editing !== undefined
          ? notes.find((n) => n.id === composer.editing)?.text
          : undefined
      }
      onSave={saveNote}
      onCancel={() => setComposer(null)}
      onDelete={
        composer.editing !== undefined ? () => removeNote(composer.editing as number) : undefined
      }
    />
  ) : null;

  const ctxFocusClear = useRef(0);
  useEffect(() => {
    if (!focus) return;
    window.clearTimeout(ctxFocusClear.current);
    ctxFocusClear.current = window.setTimeout(() => setFocus(null), 1500);
  }, [focus]);

  // ---- the phone: one column of cards ----
  if (phone)
    return (
      <ReviewContext.Provider value={api}>
        <div
          ref={root}
          className="rv rv-phone"
          role="dialog"
          aria-modal="true"
          aria-label={rv('title')}
          tabIndex={-1}
          // What the keyboard takes of the screen: the note's box and the sheets stand above it.
          style={{ '--kb': `${keyboard}px` } as CSSProperties}
        >
          <header className="rv-top">
            {backArrow}
            <button
              type="button"
              className="rv-pill"
              onClick={() => setRailOpen(true)}
              aria-haspopup="dialog"
            >
              <span>
                {hand.prior === undefined
                  ? rv('progress.first', { count: hand.items.length })
                  : progress.left === 0
                    ? rv('progress.done')
                    : rv('progress.left', { count: progress.left, total: progress.total })}
              </span>
              {bar}
            </button>
          </header>
          <div className="rv-feed">
            {[...hand.changed, ...hand.folded].map((item) => (
              <Card
                key={item.key}
                item={item}
                status={of(item)}
                state={stateWord(item)}
                size={sizes[item.key]}
                notes={notes.filter((n) => n.item === item.key).length}
                onOk={() => ok(item.key)}
                onFix={() => fix(item)}
                onSeen={() => mark(item.key, { seen: true })}
                active={item.key === current?.key}
                onActive={() => setCurrent(item.key)}
                folded={item.change === 'same'}
              />
            ))}
          </div>
          <footer className="rv-dock">
            <button
              type="button"
              className="btn quiet rv-dock-notes"
              aria-label={rv('notes')}
              aria-expanded={panel === 'notes'}
              onClick={() => setPanel(panel === 'notes' ? 'none' : 'notes')}
            >
              <Icon name="list" />
              {notes.length > 0 ? <span className="rv-count">{notes.length}</span> : null}
            </button>
            {decide?.back ? (
              <button
                type="button"
                className="btn quiet"
                disabled={total === 0}
                onClick={() => setPanel('send')}
              >
                {rv('back.n', { count: total })}
              </button>
            ) : null}
            {decide?.approve ? (
              <button
                type="button"
                className="btn primary"
                disabled={!canApprove}
                onClick={approve}
              >
                {decide.approve.label}
              </button>
            ) : null}
          </footer>
          {railOpen ? (
            <div className="rv-sheet" role="dialog" aria-label={rv('rail.label')}>
              <button
                type="button"
                className="rv-sheet-scrim"
                aria-label={rv('close')}
                onClick={() => setRailOpen(false)}
              />
              <div className="rv-sheet-in">{rail}</div>
            </div>
          ) : null}
          {notesPanel}
          {noteBox}
        </div>
      </ReviewContext.Provider>
    );

  return (
    <ReviewContext.Provider value={api}>
      <div
        ref={root}
        className="rv"
        role="dialog"
        aria-modal="true"
        aria-label={rv('title')}
        tabIndex={-1}
      >
        <header className="rv-top">
          {backArrow}
          <b className="rv-name">{rv('round.review', { n: hand.round })}</b>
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
            <span className="rv-pill">
              <span>
                {hand.prior === undefined
                  ? rv('progress.first', { count: hand.items.length })
                  : progress.left === 0
                    ? rv('progress.done')
                    : rv('progress.left', { count: progress.left, total: progress.total })}
              </span>
              {bar}
            </span>
            <button
              type="button"
              className="btn quiet sm"
              title={`${rv('next')} (N)`}
              onClick={() => step(1)}
            >
              {rv('next')} <kbd>N</kbd>
            </button>
            {notesButton}
          </div>
          {moves}
        </header>
        <div className="rv-main">
          {rail}
          <section className="rv-content" aria-label={current?.title}>
            {itemHead}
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

// ---- a card of the phone's column ----
function Card({
  item,
  status,
  state,
  size,
  notes,
  onOk,
  onFix,
  onSeen,
  active,
  onActive,
  folded,
}: {
  item: ReviewItem;
  status: Status;
  state: string;
  size: string | undefined;
  notes: number;
  onOk: () => void;
  onFix: () => void;
  onSeen: () => void;
  active: boolean;
  onActive: () => void;
  folded: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  const near = useNear(ref);
  const [shown, setShown] = useState(!folded);
  // The mark takes the card away: the column shows a thin row for what is judged, and goes to the next.
  const judged = status.verdict === 'ok';
  // biome-ignore lint/correctness/useExhaustiveDependencies: set up once for the card
  useLayoutEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.intersectionRatio > 0.5)) {
          onSeen();
          onActive();
        }
      },
      { threshold: [0.5] },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <article
      ref={ref}
      className="rv-card"
      id={`card-${item.key}`}
      data-verdict={status.verdict ?? undefined}
      data-folded={folded ? 'true' : undefined}
      data-active={active ? 'true' : undefined}
    >
      <header>
        <span className="rv-kind" aria-hidden="true">
          <Icon name={ICON[item.kind]} />
        </span>
        <div className="rv-ititle">
          <h3>{item.title}</h3>
          <p>
            {rv(`kind.${item.kind}`)}
            {state ? (
              <em className="rv-chip" data-change={item.change}>
                {state}
              </em>
            ) : null}
            {size ? <span className="rv-size">{size}</span> : null}
          </p>
        </div>
        {notes > 0 ? <span className="rv-count">{notes}</span> : null}
        {judged ? (
          <span className="rv-g ok" role="img" aria-label={rv('ok.done')}>
            <Icon name="check" />
          </span>
        ) : null}
      </header>
      {folded && !shown ? (
        <button type="button" className="btn quiet sm rv-showfolded" onClick={() => setShown(true)}>
          {rv('show')}
        </button>
      ) : near && shown ? (
        <div className="rv-card-body" data-kind={item.kind}>
          <ItemBody item={item} compact />
        </div>
      ) : (
        <div className="rv-card-body rv-card-skel" />
      )}
      <footer>
        <button
          type="button"
          className="btn quiet"
          aria-pressed={status.verdict === 'ok'}
          onClick={() => {
            onOk();
            // On to the next card, after the mark has been seen.
            window.setTimeout(() => {
              const cards = [
                ...document.querySelectorAll<HTMLElement>(
                  '.rv-card:not([data-folded="true"]):not([data-verdict])',
                ),
              ];
              const mine = ref.current;
              const next = cards.find(
                (c) => mine && c.compareDocumentPosition(mine) & Node.DOCUMENT_POSITION_PRECEDING,
              );
              next?.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
            }, 420);
          }}
        >
          <Icon name="check" />
          {rv('ok')}
        </button>
        <button
          type="button"
          className="btn quiet"
          data-danger="true"
          aria-pressed={status.verdict === 'fix'}
          onClick={onFix}
        >
          {rv('fix')}
        </button>
      </footer>
    </article>
  );
}

// ---- the box a note is written in ----
function Composer({
  composer,
  existing,
  onSave,
  onCancel,
  onDelete,
}: {
  composer: { item: ReviewItem; evidence: Evidence; anchor: Anchor; editing?: number };
  existing: string | undefined;
  onSave: (text: string) => void;
  onCancel: () => void;
  onDelete: (() => void) | undefined;
}) {
  const [text, setText] = useState(existing ?? '');
  const area = useRef<HTMLTextAreaElement>(null);
  // The box takes the keyboard before anything is painted, so no first letter is a key of the review.
  useLayoutEffect(() => {
    area.current?.focus({ preventScroll: true });
  }, []);
  const quote =
    composer.anchor.t === 'lines' || composer.anchor.t === 'text'
      ? composer.anchor.quote
      : undefined;
  return (
    <form
      className="rv-composer vw-ui"
      aria-label={rv('note.on')}
      onSubmit={(e) => {
        e.preventDefault();
        onSave(text);
      }}
    >
      <p className="rv-where">
        <span>{rv('note.on')}</span> <b>{composer.item.title}</b> · {anchorWord(composer.anchor)}
      </p>
      {quote ? <blockquote>{quote.slice(0, 140)}</blockquote> : null}
      <textarea
        ref={area}
        rows={3}
        value={text}
        placeholder={rv('note.placeholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            onSave(text);
          }
        }}
      />
      <div className="rv-composer-acts">
        {onDelete ? (
          <button type="button" className="btn quiet sm" onClick={onDelete}>
            {rv('notes.delete')}
          </button>
        ) : null}
        <span className="rv-grow" />
        <button type="button" className="btn quiet sm" onClick={onCancel}>
          {rv('note.cancel')}
        </button>
        <button type="submit" className="btn primary sm" disabled={!text.trim()}>
          {rv('note.save')}
        </button>
      </div>
    </form>
  );
}
