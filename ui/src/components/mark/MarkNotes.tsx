import { useEffect, useRef } from 'react';
import type { MarksSource, PictureMarks } from '../../../../src/core/marks.ts';
import { t } from '../../i18n/i18n.ts';
import { hablarHash } from '../../selection.ts';
import { useMarkLink } from './link.tsx';

// What the person marked on a picture, to read: their notes by the numbers drawn on it, as they
// typed them, with no coordinates. Marks copied from another file say where they were made.

function From({ from }: { from: MarksSource }) {
  if ('message' in from)
    return (
      <p className="zm-from">
        <a href={hablarHash({ turn: from.message })}>{t('markup.from.message')}</a>
      </p>
    );
  return (
    <p className="zm-from">
      {'note' in from
        ? t('markup.from.note', { ref: `B-${from.note}` })
        : t('markup.from.item', { ref: from.item })}
    </p>
  );
}

export function MarkNotes({ marks, name }: { marks: PictureMarks; name: string }) {
  const link = useMarkLink();
  const list = useRef<HTMLOListElement>(null);
  // A number tapped on the picture brings its note into sight.
  useEffect(() => {
    if (link?.picked?.from !== 'picture') return;
    list.current
      ?.querySelector(`li[value="${link.picked.n}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [link?.picked]);
  return (
    <div className="zm-notes">
      <ol ref={list} aria-label={t('markup.notes.label', { name })}>
        {marks.marks.map(({ n, text }) => {
          const said = (
            <>
              <span className="zm-n">{n}</span>
              <span className="zm-t">{text}</span>
            </>
          );
          return (
            <li key={n} value={n} data-lit={link?.picked?.n === n ? '' : undefined}>
              {link ? (
                <button
                  type="button"
                  className="zm-go"
                  title={t('markup.goMark', { n })}
                  onClick={() => link.pick(n, 'list')}
                >
                  {said}
                </button>
              ) : (
                said
              )}
            </li>
          );
        })}
      </ol>
      {marks.from ? <From from={marks.from} /> : null}
    </div>
  );
}
