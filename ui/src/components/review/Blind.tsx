import { type ReactNode, useEffect, useRef, useState } from 'react';
import { pairIn } from '../../evidence.ts';
import { t } from '../../i18n/i18n.ts';
import { useBlind, useSideWord } from '../../preset-words.ts';
import type { Evidence } from '../../types.ts';
import { BlindPick, type ReaderNote } from '../evidence/EvidenceViewer.tsx';
import { isFreed } from '../evidence/Freed.tsx';
import { ImageCompare } from '../evidence/ImageViews.tsx';
import { useReview } from './context.tsx';
import { useDrawn } from './ItemBody.tsx';
import type { ReviewItem } from './model.ts';
import { ViewBoundary } from './views/ViewBoundary.tsx';

// A file of a compare judged blind, in the review: named A or B and never before or after, the pick
// of one of them as a comment of the review, and the two side by side.

function Compared({ pair }: { pair: { before: Evidence; after: Evidence } }) {
  const { showing } = useReview();
  const box = useRef<HTMLDivElement>(null);
  const drawn = useDrawn(box);
  const [first, second] = [pair.before.id, pair.after.id];
  useEffect(() => (drawn ? showing(first) : undefined), [drawn, showing, first]);
  useEffect(() => (drawn ? showing(second) : undefined), [drawn, showing, second]);
  return (
    <div className="rv-blind-both" ref={box}>
      <ViewBoundary after={[pair.after]} before={pair.before}>
        <ImageCompare evidence={[pair.before, pair.after]} blind />
      </ViewBoundary>
    </div>
  );
}

export function Blind({
  item,
  files,
  note,
  children,
}: {
  item: ReviewItem;
  files: readonly Evidence[];
  // How a comment is left; none where a pick cannot be made now.
  note: ReaderNote | undefined;
  children: ReactNode;
}) {
  const blindOf = useBlind();
  const sideWord = useSideWord();
  const [comparing, setComparing] = useState(false);
  const file = item.after;
  if (!blindOf(file)) return <>{children}</>;
  const pair =
    file.kind === 'image'
      ? pairIn(
          files.filter((e) => !isFreed(e)),
          file,
        )
      : null;
  const side = (sideWord(file) ?? 'A') as 'A' | 'B';
  return (
    <div className="rv-blind">
      <div className="rv-blindbar">
        <span>{t('evidence.reader.sideBlind', { side })}</span>
        {pair && note ? (
          <BlindPick ids={[pair.before.id, pair.after.id]} shown={file} side={side} note={note} />
        ) : null}
        {pair ? (
          <button
            type="button"
            className="btn quiet sm"
            aria-pressed={comparing}
            onClick={() => setComparing((c) => !c)}
          >
            {t('evidence.reader.compareBlind')}
          </button>
        ) : null}
      </div>
      <div className="rv-blindbody">{comparing && pair ? <Compared pair={pair} /> : children}</div>
    </div>
  );
}
