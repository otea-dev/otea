import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { progressOf as filesProgress, type HandInItem } from '../../../../../src/core/hand-in.ts';
import { useEscape } from '../../../kit/escape.ts';
import { Icon, type IconName } from '../../../kit/Icon.tsx';
import { captureId } from '../../../offline/capture-queue.ts';
import { discard, flushQueue, useQueue } from '../../../offline/queue-store.ts';
import { holdBackOnPhone } from '../../../phone/back.ts';
import { useKeyboardInset } from '../../../phone/CaptureSheet.tsx';
import type { Evidence } from '../../../types.ts';
import type { ReaderDecide, ReaderNote } from '../../evidence/EvidenceViewer.tsx';
import { type ReviewApi, ReviewContext } from '../context.tsx';
import { ItemBody } from '../ItemBody.tsx';
import { handInOf, type Kind, progressOf, type ReviewItem, type Status, walk } from '../model.ts';
import { type Anchor, anchorWord, newNoteId, type ReviewNote } from '../notes.ts';
import { noteInput } from '../views/anchors.ts';
import { useHandInFiles } from '../views/use-hand-in.ts';
import { rv } from '../words.ts';
import { mv } from '../words-media.ts';
import { approveWarning } from './approve.ts';
import { leaveReviewNote } from './note-queue.ts';
import { filesOf, useMarks } from './use-marks.ts';

// The review of a hand-in on a phone: one file at a time, its view filling the screen (pinch, pan and
// double-tap), with the verdicts, the notes and the decision under the thumb. A note is left as it is
// saved; with no connection it waits in the phone's queue and says so. Approving and sending back are
// the page's own moves (`decide`), and are not offered with no connection, as the page does not.

export type PhoneReviewProps = {
  open: boolean;
  onClose: () => void;
  files: readonly Evidence[];
  roundOf: ReadonlyMap<number, number>;
  // The file it opens on, its place in `files`.
  at: number;
  onAt?: ((at: number) => void) | undefined;
  decide?: ReaderDecide | undefined;
  // The person's notes already left, and how one of the review still open is taken back.
  note?: Pick<ReaderNote, 'left' | 'pending' | 'onWithdraw'> | undefined;
  // Whether a note can be left (when offline, into the queue).
  canNote: boolean;
  offline?: boolean | undefined;
  // The project's identity, so a queued note goes where it was written.
  project?: string | undefined;
  // A file of no kind the review draws.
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

type Said = { id: string; state: 'sent' | 'queued' };
type Composer = { item: ReviewItem; evidence: Evidence; anchor: Anchor };

export function PhoneReview(props: PhoneReviewProps) {
  if (!props.open) return null;
  return createPortal(<Body {...props} />, document.body);
}

function Body({
  onClose,
  files,
  roundOf,
  at,
  onAt,
  decide,
  note,
  canNote,
  offline = false,
  project,
  renderFile,
}: PhoneReviewProps) {
  const hand = useMemo(() => handInOf(files, roundOf), [files, roundOf]);
  const list = useMemo(() => [...hand.changed, ...hand.folded], [hand]);
  const task = files[0]?.itemId ?? '';
  const startFile = useRef(files[at]?.id).current;
  const [key, setKey] = useState(
    () =>
      list.find(
        (i) =>
          filesOf(i).includes(startFile ?? -1) ||
          i.before?.id === startFile ||
          i.after.id === startFile,
      )?.key ?? list[0]?.key,
  );
  const current = list.find((i) => i.key === key) ?? list[0];
  const index = current ? list.indexOf(current) : -1;

  const server = useHandInFiles(task, [hand.round]);
  const { statusOf, mark } = useMarks(task, server, offline);
  const status = new Map<string, Status>(list.map((i) => [i.key, statusOf(i)]));
  // The one count of every surface (core/hand-in.ts), over the server's files with what is judged
  // here; before it is read, the review's own items.
  const counted = list.flatMap((i) =>
    filesOf(i).flatMap((id): HandInItem[] => {
      const file = server?.get(id);
      const mine = status.get(i.key);
      return file && mine
        ? [{ ...file, mark: { ...file.mark, seen: mine.seen, verdict: mine.verdict } }]
        : [];
    }),
  );
  const local = progressOf(hand, status);
  const count = counted.length
    ? filesProgress(counted)
    : { unseen: local.left, total: local.total, fix: local.flagged };

  const [notes, setNotes] = useState<ReviewNote[]>([]);
  // How each note written here went, by its id.
  const [went, setWent] = useState<ReadonlyMap<number, Said>>(new Map());
  const [composer, setComposer] = useState<Composer | null>(null);
  const [sheet, setSheet] = useState<'list' | 'notes' | null>(null);
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const [focus, setFocus] = useState<{ note: number } | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyboard = useKeyboardInset(true);
  const { captures } = useQueue();
  const queuedOf = (noteId: number) => {
    const said = went.get(noteId);
    return said?.state === 'queued' ? captures.find((c) => c.id === said.id) : undefined;
  };
  // What of this item still waits in the phone's queue, a reload between or not.
  const inQueue = captures.filter((c) => c.review?.item === task);
  const waiting = inQueue.filter((c) => c.refused === undefined);
  // The ones written before this page was opened.
  const earlierQueued = inQueue.filter((c) => ![...went.values()].some((s) => s.id === c.id));

  const go = useCallback((to: ReviewItem | null | undefined) => {
    if (!to) return;
    setKey(to.key);
    setSheet(null);
    setWarning(null);
    setRefusal(null);
  }, []);

  // A file is seen once it has been on the screen a moment.
  // biome-ignore lint/correctness/useExhaustiveDependencies: on each file shown
  useEffect(() => {
    if (!current) return;
    onAt?.(files.indexOf(current.after));
    const timer = window.setTimeout(() => mark(current, { seen: true }), 600);
    return () => window.clearTimeout(timer);
  }, [current?.key]);

  const close = useCallback(() => onClose(), [onClose]);
  useEscape(true, 'dialog', () => {
    if (composer) setComposer(null);
    else if (sheet) setSheet(null);
    else close();
  });
  useEffect(() => holdBackOnPhone(close), [close]);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);

  const ok = () => {
    if (!current) return;
    const on = status.get(current.key)?.verdict === 'ok';
    mark(current, { seen: true, verdict: on ? null : 'ok' });
    if (on) return;
    const after = new Map(status).set(current.key, { seen: true, verdict: 'ok' });
    const next = progressOf(hand, after).left > 0 ? walk(hand, after, current.key, 1) : null;
    if (next) window.setTimeout(() => go(next), 380);
  };
  const fix = () => {
    if (!current) return;
    const on = status.get(current.key)?.verdict === 'fix';
    mark(current, { seen: true, verdict: on ? null : 'fix' });
    if (!on && !notes.some((n) => n.item === current.key)) {
      api.pin(current, current.after, { t: 'item' });
    }
  };

  // ---- notes ----
  const save = async (text: string): Promise<string | null> => {
    if (!composer) return null;
    const { item, evidence, anchor } = composer;
    const id = captureId();
    const left = await leaveReviewNote(
      {
        item: task,
        text,
        anchor: noteInput(
          { evidence: evidence.id, anchor },
          { after: item.round, before: item.priorRound },
        ),
      },
      { id, project, offline },
    );
    if (left.kind === 'refused') return mv('phone.refused', { message: left.message });
    if (left.kind === 'failed') {
      return mv(left.why === 'full' ? 'phone.queueFull' : 'phone.noQueue');
    }
    const noteId = newNoteId();
    setNotes((was) => [
      ...was,
      { id: noteId, item: item.key, evidence: evidence.id, anchor, text },
    ]);
    setWent((was) => new Map(was).set(noteId, { id, state: left.kind }));
    mark(item, { seen: true });
    setComposer(null);
    return null;
  };

  const api: ReviewApi = {
    phone: true,
    pin: (item, evidence, anchor) => {
      if (canNote) setComposer({ item, evidence, anchor });
      else setRefusal(mv('phone.cannotNote'));
    },
    notesOf: (item) => notes.filter((n) => n.item === item.key),
    draft: composer ? { item: composer.item.key, anchor: composer.anchor } : null,
    size: (item, label) =>
      setSizes((was) => (was[item.key] === label ? was : { ...was, [item.key]: label })),
    renderFile,
    focus,
    startFile,
  };

  // ---- the decision ----
  const sentHere = [...went.values()].filter((n) => n.state === 'sent').length;
  // The comments the send-back takes: the page's own count, or what was sent from here if it has
  // not read the item again yet.
  const comments = Math.max(decide?.back?.comments ?? 0, sentHere);
  const sendBack = async () => {
    const move = decide?.back;
    if (!move) return;
    setRefusal(null);
    setBusy(true);
    try {
      // A send-back would leave behind a note still in the queue: it goes first, or nothing does.
      let going = sentHere;
      if (waiting.length > 0) {
        const out = await flushQueue();
        const gone = new Set(out?.made.map((m) => m.capture.id));
        const left = waiting.filter((c) => !gone.has(c.id));
        if (left.length > 0) return setRefusal(mv('phone.waitQueue', { count: left.length }));
        going += waiting.length;
      }
      if (move.direct) {
        const no = await move.onClick(going);
        if (typeof no === 'string') setRefusal(no);
        else close();
      } else {
        close();
        void move.onClick(going);
      }
    } finally {
      setBusy(false);
    }
  };
  const approve = () => {
    const move = decide?.approve;
    if (!move) return;
    const said = approveWarning({
      unseen: count.unseen,
      total: count.total,
      flagged: count.fix,
      notes: notesCount,
    });
    if (said && warning !== said) return setWarning(said);
    // The page holds it for a second press of its own: its line shows here.
    if (move.hold?.()) return;
    move.onClick();
    close();
  };

  const stateWord = (i: ReviewItem) =>
    i.change === 'same'
      ? rv('state.same')
      : i.change === 'changed'
        ? rv('state.changed')
        : hand.prior !== undefined
          ? rv('state.new')
          : '';
  const mine = current ? (status.get(current.key) ?? { seen: false, verdict: null }) : null;
  const left = count.unseen
    ? mv('phone.left', { count: count.unseen, total: count.total })
    : mv('phone.seenAll');
  const pending = note?.left?.filter(
    (n) => (note.pending?.(n) ?? true) && !notes.some((here) => here.text === n.text),
  );
  const notesCount = notes.length + earlierQueued.length + (pending?.length ?? 0);
  const says: { text: string; warn?: true }[] = [
    ...(waiting.length > 0 ? [{ text: mv('phone.queuedNow', { count: waiting.length }) }] : []),
    ...(inQueue.length > waiting.length
      ? [
          {
            text: mv('phone.refusedNotes', { count: inQueue.length - waiting.length }),
            warn: true as const,
          },
        ]
      : []),
    ...(decide?.notices ?? []).map((text) => ({ text })),
    ...(decide?.notice ? [{ text: decide.notice }] : []),
    ...(decide?.warn ? [{ text: decide.warn, warn: true as const }] : []),
    ...(warning ? [{ text: `${warning} ${mv('phone.again')}`, warn: true as const }] : []),
    ...(refusal ? [{ text: refusal, warn: true as const }] : []),
  ];

  return (
    <ReviewContext.Provider value={api}>
      <div
        ref={root}
        className="rv rv-phone rvp"
        role="dialog"
        aria-modal="true"
        aria-label={rv('title')}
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
            onClick={close}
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
            <span aria-live="polite">{left}</span>
            <span className="rv-progress" aria-hidden="true">
              <i
                style={{
                  width: `${count.total ? ((count.total - count.unseen) / count.total) * 100 : 100}%`,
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
                  {stateWord(current) ? <em>{stateWord(current)}</em> : null}
                  {sizes[current.key] ? <span>{sizes[current.key]}</span> : null}
                </p>
              </div>
              <span className="rvp-at">
                {mv('phone.item', { n: index + 1, total: list.length })}
              </span>
            </div>
            <section
              className="rvp-view"
              data-kind={current.kind}
              key={current.key}
              aria-label={current.title}
            >
              <ItemBody item={current} compact={false} />
            </section>
          </>
        ) : null}
        <footer className="rvp-dock">
          {says.length > 0 ? (
            <ul className="rvp-says" aria-live="polite">
              {says.map((line) => (
                <li key={line.text} data-warn={line.warn ? 'true' : undefined}>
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
              onClick={() => go(list[index - 1])}
            >
              <Icon name="left" />
            </button>
            <button
              type="button"
              className="btn quiet"
              aria-pressed={mine?.verdict === 'ok'}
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
              onClick={fix}
            >
              {rv('fix')}
            </button>
            <button
              type="button"
              className="btn quiet rvp-step"
              aria-label={mv('phone.next')}
              disabled={index >= list.length - 1}
              onClick={() => go(list[index + 1])}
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
            {decide?.back ? (
              <button
                type="button"
                className="btn quiet"
                disabled={offline || busy}
                onClick={() => void sendBack()}
              >
                {comments > 0 && decide.back.labelWith
                  ? decide.back.labelWith(comments)
                  : decide.back.label}
              </button>
            ) : null}
            {decide?.approve ? (
              <button type="button" className="btn primary" disabled={offline} onClick={approve}>
                {warning ? mv('phone.approveAnyway') : decide.approve.label}
              </button>
            ) : null}
          </div>
        </footer>

        {sheet ? (
          <>
            <button
              type="button"
              className="rvp-scrim"
              aria-label={rv('close')}
              onClick={() => setSheet(null)}
            />
            <div
              className="rvp-sheet"
              role="dialog"
              aria-label={sheet === 'list' ? mv('phone.list') : rv('notes')}
            >
              {sheet === 'list' ? (
                <>
                  <h3>{mv('phone.list')}</h3>
                  <ul>
                    {list.map((i) => (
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
                              stateWord(i),
                              status.get(i.key)?.verdict === 'ok'
                                ? rv('ok.done')
                                : status.get(i.key)?.verdict === 'fix'
                                  ? rv('fix.done')
                                  : status.get(i.key)?.seen
                                    ? rv('seen')
                                    : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </small>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <>
                  <h3>{rv('notes')}</h3>
                  {notesCount === 0 ? <p className="rv-dim">{rv('notes.empty')}</p> : null}
                  <ul>
                    {notes.map((n) => {
                      const capture = queuedOf(n.id);
                      const state = !capture
                        ? 'sent'
                        : capture.refused === undefined
                          ? 'queued'
                          : 'refused';
                      const on = list.find((i) => i.key === n.item);
                      return (
                        <li key={n.id}>
                          <button
                            type="button"
                            className="rvp-entry"
                            onClick={() => {
                              go(on);
                              setFocus({ note: n.id });
                            }}
                          >
                            {n.text}
                            <small>
                              {on?.title} · {anchorWord(n.anchor)}
                            </small>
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
                                setNotes((was) => was.filter((x) => x.id !== n.id));
                              }}
                            >
                              {mv('phone.discard')}
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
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
                      </li>
                    ))}
                    {pending?.map((n) => (
                      <li key={`left${n.note}`}>
                        <span className="rvp-entry">{n.text}</span>
                        <span className="rvp-state">{mv('phone.sent')}</span>
                        {note?.onWithdraw && !offline ? (
                          <button
                            type="button"
                            className="btn quiet sm"
                            onClick={() => void note.onWithdraw?.(n.note)}
                          >
                            {mv('phone.withdraw')}
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {canNote && current ? (
                    <button
                      type="button"
                      className="btn quiet"
                      onClick={() => {
                        setSheet(null);
                        setComposer({
                          item: current,
                          evidence: current.after,
                          anchor: { t: 'item' },
                        });
                      }}
                    >
                      <Icon name="plus" />
                      {rv('other.whole')}
                    </button>
                  ) : null}
                </>
              )}
            </div>
          </>
        ) : null}
        {composer ? (
          <NoteBox
            key={`${composer.item.key}:${anchorWord(composer.anchor)}`}
            composer={composer}
            offline={offline}
            onSave={save}
            onCancel={() => setComposer(null)}
          />
        ) : null}
      </div>
    </ReviewContext.Provider>
  );
}

// The sheet a note is written in, standing on the keyboard.
function NoteBox({
  composer,
  offline,
  onSave,
  onCancel,
}: {
  composer: Composer;
  offline: boolean;
  onSave: (text: string) => Promise<string | null>;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => area.current?.focus({ preventScroll: true }), []);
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
        onChange={(e) => setText(e.target.value)}
      />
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
