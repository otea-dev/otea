import { cw } from '../words-code.ts';

// A note on the place it was written on. One of an earlier round says so, and one whose place is no
// longer what it was says «Este lugar cambió»: it is kept either way.
export function NoteRow({
  number,
  text,
  earlier,
  stale = false,
  where,
  onShow,
}: {
  number: number;
  text: string;
  // The round it was written on, when not this one.
  earlier?: number | undefined;
  stale?: boolean;
  where?: string;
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
