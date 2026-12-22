import { t } from '../../../i18n/i18n.ts';
import { useReview } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import { anchorWord } from '../notes.ts';
import { cw } from '../words-code.ts';

// A note on the place it was written on. One of an earlier round says so, and one whose place is no
// longer what it was says «Este lugar cambió»: it is kept either way. One whose place could not be
// looked at, its file not read, says «Sin comprobar» and neither.
export function NoteRow({
  number,
  text,
  earlier,
  stale = false,
  there = false,
  unchecked = false,
  where,
  onShow,
}: {
  number: number;
  text: string;
  // The round it was written on, when not this one.
  earlier?: number | undefined;
  stale?: boolean;
  // What it asked to add to a diagram is in this round.
  there?: boolean | undefined;
  unchecked?: boolean | undefined;
  where?: string | undefined;
  onShow?: (() => void) | undefined;
}) {
  return (
    <div className="rv-noterow" data-stale={stale ? 'true' : undefined}>
      <b>{number}</b>
      <span>
        {stale ? (
          <em className="rv-tag" data-k="stale">
            {cw('note.stale')}
          </em>
        ) : null}
        {there ? <em className="rv-tag">{t('live.there')}</em> : null}
        {unchecked ? <em className="rv-tag">{cw('note.unchecked')}</em> : null}
        {earlier !== undefined ? (
          <em className="rv-tag">{cw('note.earlier', { n: earlier })}</em>
        ) : null}
        {where ? <code className="rv-where">{where}</code> : null}
        {text}
      </span>
      {onShow ? (
        <button type="button" className="btn quiet sm" onClick={onShow}>
          {cw('note.show')}
        </button>
      ) : null}
    </div>
  );
}

// The notes of earlier rounds that have no place of their own in a view, above its content: those on
// the whole file and, when the file could not be read (`failed`), every one.
export function FileNotes({ item, failed = false }: { item: ReviewItem; failed?: boolean }) {
  const review = useReview();
  const notes = review.notesOf(item);
  const list = notes.filter(
    (n) => n.evidence !== item.after.id && (failed || n.anchor.t === 'item'),
  );
  if (list.length === 0) return null;
  return (
    <div className="rv-datanotes">
      {list.map((n) => (
        <NoteRow
          key={n.id}
          number={notes.indexOf(n) + 1}
          text={n.text}
          earlier={n.round ?? item.priorRound ?? item.round - 1}
          // The whole file's place is the file: a new version of it is that place changed.
          stale={!failed && item.change === 'changed'}
          unchecked={failed}
          where={n.anchor.t === 'item' ? undefined : anchorWord(n.anchor)}
        />
      ))}
    </div>
  );
}
