import { useState } from 'react';
import { Icon, type IconName } from '../../kit/Icon.tsx';
import type { Kind, Review, ReviewItem, Status } from './model.ts';
import { rv } from './words.ts';

// The checklist of everything the round delivered: what changed, then, folded, what came back as it
// was and the item's other files. One row each, with what the person judged and left on it.

export const ICON: Record<Kind, IconName> = {
  picture: 'image',
  code: 'code',
  prose: 'list',
  diagram: 'diagram',
  data: 'grid',
  video: 'video',
  pdf: 'log',
  other: 'attach',
};

export function stateWord(review: Review, item: ReviewItem): string {
  if (!review.loaded || review.others.includes(item)) return '';
  if (item.change === 'same') return rv('state.same');
  if (review.prior === undefined) return '';
  return rv(item.change === 'new' ? 'state.new' : 'state.changed');
}

export function Glyph({ status }: { status: Status }) {
  if (status.verdict === 'ok')
    return (
      <span className="rv-g ok" role="img" aria-label={rv('ok.done')}>
        <Icon name="check" />
      </span>
    );
  if (status.verdict === 'fix')
    return (
      <span className="rv-g fix" role="img" aria-label={rv('fix.done')}>
        !
      </span>
    );
  return status.seen ? <span className="rv-g seen" role="img" aria-label={rv('seen')} /> : null;
}

export function Rail({
  review,
  head,
  current,
  status,
  sizes,
  noted,
  onGo,
}: {
  review: Review;
  // The round, and how much of it is left to see.
  head: { title: string; left: string };
  current: string | undefined;
  status: (item: ReviewItem) => Status;
  sizes: Readonly<Record<string, string>>;
  // How many notes each item holds, by its key.
  noted: ReadonlyMap<string, number>;
  onGo: (item: ReviewItem) => void;
}) {
  const [same, setSame] = useState(false);
  const [others, setOthers] = useState(false);
  // A fold that holds the item on the screen stands open.
  const holds = (list: readonly ReviewItem[]) => list.some((i) => i.key === current);
  const row = (item: ReviewItem) => {
    const word = stateWord(review, item);
    const notes = noted.get(item.key) ?? 0;
    const size = sizes[item.key];
    return (
      <li key={item.key}>
        <button
          type="button"
          className="rv-row"
          aria-current={item.key === current ? 'true' : undefined}
          data-change={item.change}
          onClick={() => onGo(item)}
        >
          <span className="rv-kind" aria-hidden="true">
            <Icon name={ICON[item.kind]} />
          </span>
          <span className="rv-rowtext">
            <b title={item.title}>{item.title}</b>
            <small>
              {rv(`kind.${item.kind}`)}
              {item.pairs && item.pairs.length > 1
                ? ` · ${item.pairs.length} ${rv('sizes').toLowerCase()}`
                : ''}
              {size ? ` · ${size}` : word ? ` · ${word}` : ''}
            </small>
          </span>
          {notes > 0 ? (
            <span
              className="rv-count"
              role="img"
              aria-label={rv('left.notesCount', { count: notes })}
            >
              {notes}
            </span>
          ) : null}
          <Glyph status={status(item)} />
        </button>
      </li>
    );
  };
  const fold = (label: string, list: readonly ReviewItem[], open: boolean, toggle: () => void) => (
    <>
      <button type="button" className="rv-foldbtn" aria-expanded={open} onClick={toggle}>
        <Icon name="chevron" />
        {label}
      </button>
      {open ? <ul className="rv-folded">{list.map(row)}</ul> : null}
    </>
  );
  return (
    <nav className="rv-rail" aria-label={rv('rail.label')}>
      <div className="rv-rail-head">
        <b>{head.title}</b>
        <span>{head.left}</span>
      </div>
      {review.changed.length > 0 ? (
        <>
          <h4>
            {!review.loaded
              ? rv('rail.all')
              : review.prior === undefined
                ? rv('rail.first')
                : rv('rail.changed', { n: review.round })}
          </h4>
          <ul>{review.changed.map(row)}</ul>
        </>
      ) : null}
      {review.folded.length > 0
        ? fold(
            rv('rail.same', { count: review.folded.length, prior: review.prior ?? 0 }),
            review.folded,
            same || holds(review.folded),
            () => setSame((o) => !o),
          )
        : null}
      {review.others.length > 0
        ? fold(
            rv('rail.others', { count: review.others.length }),
            review.others,
            others || holds(review.others),
            () => setOthers((o) => !o),
          )
        : null}
    </nav>
  );
}
