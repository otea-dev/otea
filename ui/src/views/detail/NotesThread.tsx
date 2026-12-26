import { useEffect, useId, useState } from 'react';
import { moment, type NoteAnchor } from '../../../../src/core/board/notes.ts';
import { placeOf } from '../../../../src/core/note-place.ts';
import { isFreed } from '../../components/evidence/Freed.tsx';
import { notePick, pickWords, READ_AT } from '../../components/evidence/reader-pick.ts';
import { seekVideo } from '../../components/evidence/video-moment.ts';
import { NoteText } from '../../components/NoteText.tsx';
import { noteSaid } from '../../components/review/diagram-say.ts';
import { useFileUrl } from '../../evidence-files.ts';
import { t, tx } from '../../i18n/i18n.ts';
import { AgentMark, Icon } from '../../kit/index.ts';
import { C } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import type { Evidence } from '../../types.ts';
import {
  type ItemNote,
  noteContext,
  noteSigner,
  notesCount,
  noteTime,
  profileWords,
} from './notes.ts';

// The thread of notes (the notes mock, part 2): each note with the moment it was left in, between
// rules; yours on the right in your blue, the agent's answer on the left with its mark and profile;
// a note still unanswered marked with the blue dot, the agent's side a dashed gap, as an empty
// required part is. A note on a piece of evidence cites it: the thumbnail leads to the piece.

// The piece of evidence a note is on, by the very file seen: the page finds it by its id.
const pieceSelector = (evidence: number) => `[data-ev-ids~="${evidence}"]`;

// After a note is left, its "todavía no contestó" box is scrolled into sight; its scroll margin
// (notes.css) keeps it above the toast that says the note went, so the toast never covers it.
export function clearOfToast(root: ParentNode, still = reduced()): void {
  const waits = [...root.querySelectorAll<HTMLElement>('.nt-msg.wait')];
  waits.at(-1)?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'nearest' });
}

// The cited piece scrolled to and lit, as the mock's flash: a ring of your blue that fades.
export function showPiece(evidence: number): void {
  const el = document.querySelector<HTMLElement>(pieceSelector(evidence));
  if (!el) return;
  const still = reduced();
  el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' });
  const lit = el.querySelector<HTMLElement>('[data-ev-stage]') ?? el;
  lit.animate(
    still
      ? [{ outlineColor: 'var(--you)' }, { outlineColor: 'transparent' }]
      : [
          { boxShadow: '0 0 0 0 transparent' },
          { boxShadow: '0 0 0 3px var(--you)', offset: 0.2 },
          { boxShadow: '0 0 0 0 transparent' },
        ],
    { duration: still ? 600 : 1400, easing: C.settle },
  );
}

// A piece of evidence as a small thumbnail: the image itself, a recording's first frame, or a
// file drawn as lines of text.
export function Thumb({
  evidence,
  filename,
}: {
  evidence: Evidence | undefined;
  filename: string;
}) {
  const url = useFileUrl();
  // A freed file, or a picture that did not load (files are not kept for offline), is drawn as the
  // lines of text of any file, never a broken picture.
  const kept = evidence && !isFreed(evidence) ? evidence : undefined;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!failed) return undefined;
    const again = () => setFailed(false);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [failed]);
  if (kept?.kind === 'image' && !failed)
    return (
      <span className="nt-tb">
        <img src={url(kept)} alt="" loading="lazy" onError={() => setFailed(true)} />
      </span>
    );
  if (kept?.kind === 'video')
    return (
      <span className="nt-tb" aria-hidden="true">
        <video src={url(kept)} muted preload="metadata" tabIndex={-1} />
      </span>
    );
  return (
    <span className="nt-tb file" aria-hidden="true" title={filename}>
      <i style={{ width: '70%' }} />
      <i className="m" style={{ width: '55%' }} />
      <i className="p" style={{ width: '80%' }} />
      <i className="p" style={{ width: '60%' }} />
      <i style={{ width: '45%' }} />
    </span>
  );
}

// The cite of the piece a note is on: its thumbnail, its name, its part, and on a recording the
// moment the note was left at; it leads to the piece, and to that moment in its player.
function Cite({ anchor, evidence }: { anchor: NoteAnchor; evidence: Evidence | undefined }) {
  const { seconds } = anchor;
  const time = seconds === undefined ? null : moment(seconds);
  // A line, a diagram node or a spot of an image the note is on, in a few words.
  const inside = notePick(anchor, evidence);
  const where = inside ? pickWords(inside) : null;
  const at =
    seconds === undefined
      ? null
      : tx('notes.at', {
          time: (
            <time className="nt-at" dateTime={`PT${seconds}S`}>
              {time}
            </time>
          ),
        });
  return (
    <button
      type="button"
      className="nt-cite"
      title={
        time
          ? t('notes.citeAt', { file: anchor.filename, time })
          : t('notes.cite', { file: anchor.filename })
      }
      onClick={() => {
        // The typed place too: a cell or a path says where only there.
        // An arrow or a proposed change has no pin of its own: the box it is about, else the file.
        const drawn = anchor.place?.kind === 'edge' || anchor.place?.kind === 'proposal';
        const at = drawn ? placeOf(anchor) : anchor.place;
        const cited = at && !['item', 'time'].includes(at.kind) ? at : undefined;
        if (inside || cited) {
          const pick = { ...inside, ...(cited ? { cited } : {}) };
          window.dispatchEvent(
            new CustomEvent(READ_AT, { detail: { evidence: anchor.evidence, pick } }),
          );
          return;
        }
        showPiece(anchor.evidence);
        if (seconds !== undefined) seekVideo(anchor.evidence, seconds);
      }}
    >
      <Thumb evidence={evidence} filename={anchor.filename} />
      <span className="tx">
        <b>{anchor.filename}</b>
        {anchor.partName || at || where ? (
          <small>
            {anchor.partName}
            {anchor.partName && at ? ' · ' : null}
            {at}
            {(anchor.partName || at) && where ? ' · ' : null}
            {where}
          </small>
        ) : null}
      </span>
    </button>
  );
}

function Exchange({
  note,
  evidence,
  now,
  agent,
  at,
}: {
  note: ItemNote;
  evidence: readonly Evidence[];
  now: number;
  agent: string | null;
  at?: { step: string; round: number } | undefined;
}) {
  const open = !note.answer;
  // A comment of your review waits in it until a send-back takes it; once it went, the agent owes
  // its answer as for any note (P5-R2-11). Without `at`, the thread is the review's own.
  const inReview =
    note.review !== undefined && (!at || (note.step === at.step && note.round === at.round));
  const cited = note.anchor ? evidence.find(({ id }) => id === note.anchor?.evidence) : undefined;
  const who = note.answer?.by ?? note.to ?? agent;
  const profile = profileWords(note.answer?.profile);
  return (
    <div className="nt-ex" data-note={note.note}>
      <div className="when">
        <span className="w">{noteContext(note, now)}</span>
      </div>
      <div className={open ? 'nt-msg you open' : 'nt-msg you'}>
        {note.anchor ? <Cite anchor={note.anchor} evidence={cited} /> : null}
        <NoteText className="nt-q" text={noteSaid(note.text, note.anchor?.place)} />
        <div className="by">
          {open ? (
            <>
              <span className="nt-un">{t('notes.open')}</span>
              <span>·</span>
            </>
          ) : null}
          <b>{noteSigner(note)}</b>
          <span>· {noteTime(note.at, now)}</span>
        </div>
      </div>
      {note.answer ? (
        <div className="nt-msg ag">
          <div className="by">
            <AgentMark name={note.answer.by} decorative />
            <span className="nm">{note.answer.by}</span>
            {profile ? <span className="prof">({profile})</span> : null}
            <span>· {noteTime(note.answer.at, now)}</span>
          </div>
          <NoteText className="nt-q" text={note.answer.text} />
        </div>
      ) : (
        <div className="nt-msg wait">
          {inReview ? (
            // A comment left while you reviewed: nobody answers it unless you send the step back.
            <>
              <p>{t('notes.review.waiting')}</p>
              <small>{t('notes.review.goes')}</small>
            </>
          ) : (
            <>
              <p>{who ? t('notes.waiting', { agent: who }) : t('notes.waitingAny')}</p>
              <small>{t('notes.waitingSmall')}</small>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// The thread of a round's notes, oldest first.
// `at`: the round the thread shows in, so a review comment that went with a send-back reads as a
// note the agent owes an answer to.
export function Thread({
  notes,
  evidence,
  now,
  agent,
  at,
}: {
  notes: readonly ItemNote[];
  evidence: readonly Evidence[];
  now: number;
  agent: string | null;
  at?: { step: string; round: number } | undefined;
}) {
  return (
    <div className="nt-thread">
      {notes.map((note) => (
        <Exchange key={note.note} note={note} evidence={evidence} now={now} agent={agent} at={at} />
      ))}
    </div>
  );
}

// "3 notas" and "1 sin respuesta" (or "todas contestadas"), for the section's heading or a phone's.
export function countWords(
  notes: readonly ItemNote[],
  at?: { step: string; round: number },
): { count: string; state: string } {
  const { count, unanswered, waiting } = notesCount(notes, at);
  return {
    count: t('notes.count', { count }),
    state: unanswered
      ? t('notes.unanswered', { count: unanswered })
      : waiting
        ? t('notes.review.withBack', { count: waiting })
        : t('notes.allAnswered', { count }),
  };
}

// The notes section of the body while the agent works: the round's thread under «Notas».
export function NotesSection({
  notes,
  evidence,
  now,
  agent,
  at,
}: {
  notes: readonly ItemNote[];
  evidence: readonly Evidence[];
  now: number;
  agent: string | null;
  // The round being done, where a review comment that went with the send-back now waits.
  at?: { step: string; round: number } | undefined;
}) {
  const words = countWords(notes);
  const open = notesCount(notes).unanswered > 0;
  return (
    <section className="d-sec nt-sec" data-key="notes" id="nt-thread">
      <div className="margin-label">
        {t('notes.title')}
        <span className={open ? 'you' : undefined}>
          {words.count}
          {words.state ? ` · ${words.state}` : null}
        </span>
      </div>
      <Thread notes={notes} evidence={evidence} now={now} agent={agent} at={at} />
    </section>
  );
}

// «Sobre qué»: the pieces attached in the round so far, and «Ninguna» first; one picked.
export function AnchorPicker({
  pieces,
  picked,
  onPick,
  strip = false,
}: {
  pieces: readonly Evidence[];
  picked: number | null;
  onPick: (evidence: number | null) => void;
  strip?: boolean;
}) {
  return (
    <div
      className={strip ? 'nt-apick strip' : 'nt-apick'}
      role="radiogroup"
      aria-label={t('notes.anchor.aria')}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: thumbnails to pick from, as a gallery's */}
      <button
        type="button"
        className="nt-ap"
        role="radio"
        aria-checked={picked === null}
        onClick={() => onPick(null)}
      >
        <span className="nt-tb none" aria-hidden="true">
          {t('notes.anchor.none').toLowerCase()}
        </span>
        <span className="nm">{t('notes.anchor.none')}</span>
      </button>
      {pieces.map((e) => (
        // biome-ignore lint/a11y/useSemanticElements: thumbnails to pick from, as a gallery's
        <button
          key={e.id}
          type="button"
          className="nt-ap"
          role="radio"
          aria-checked={picked === e.id}
          title={e.filename}
          onClick={() => onPick(e.id)}
        >
          {/* the thumbnail is a picture of the file the name already says */}
          <span aria-hidden="true">
            <Thumb evidence={e} filename={e.filename} />
          </span>
          <span className="nm">{e.filename}</span>
        </button>
      ))}
    </div>
  );
}

// A round's notes inside its card in Rondas: while the round is being done, a line that leads to
// the thread; once handed off, the thread itself, folded under «3 notas mientras la hacía».
export function RoundNotesLine({
  notes,
  live,
  evidence,
  now,
  at,
}: {
  notes: readonly ItemNote[];
  live: boolean;
  evidence: readonly Evidence[];
  now: number;
  // The round they show in: a review comment waiting there owes no answer (P5-8).
  at?: { step: string; round: number } | undefined;
}) {
  const [open, setOpen] = useState(false);
  const body = useId();
  const { count, unanswered, waiting } = notesCount(notes, at);
  if (count === 0) return null;
  // Comments of your review that wait in it: none owes an answer yet (P5-8).
  const state = unanswered ? (
    <span className="nt-un">{t('notes.unanswered', { count: unanswered })}</span>
  ) : waiting ? (
    <span className="st">{t('notes.review.withBack', { count: waiting })}</span>
  ) : (
    <span className="st">{t('notes.allAnswered', { count })}</span>
  );
  if (live)
    return (
      <button
        type="button"
        className="rn-notes"
        onClick={() =>
          document
            .getElementById('nt-thread')
            ?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' })
        }
      >
        <b>{t('notes.round.live', { count })}</b>
        {state}
      </button>
    );
  return (
    <div className="rn-fold" data-open={open || undefined}>
      <button
        type="button"
        className="rn-notes"
        aria-expanded={open}
        aria-controls={body}
        onClick={() => setOpen(!open)}
      >
        <Icon name="chevron" />
        <b>
          {notes.every((n) => n.review !== undefined)
            ? t('notes.round.review', { count })
            : t('notes.round.done', { count })}
        </b>
        {state}
      </button>
      <div className="rn-body" id={body}>
        <div className="rn-inner" inert={!open}>
          <Thread notes={notes} evidence={evidence} now={now} agent={null} at={at} />
        </div>
      </div>
    </div>
  );
}
