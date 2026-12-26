import { useState } from 'react';
import { viewportOf } from '../../evidence.ts';
import { t } from '../../i18n/i18n.ts';
import { Icon, type IconName } from '../../kit/Icon.tsx';
import { distinctFiles } from '../../views/detail/phone-review.ts';
import { useRoundWords } from '../evidence/item-evidence.ts';
import { type Kind, othersOf, type Review, type ReviewItem, type Status } from './model.ts';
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
  // Said before what changed: it is why this row carries no dot of its own.
  if (item.sameAs) return rv('state.sameAs', { name: item.sameAs });
  if (item.change === 'same') return rv('state.same');
  if (review.prior === undefined) return '';
  return rv(item.change === 'new' ? 'state.new' : 'state.changed');
}

// What a view says of its file beside the state word, unless it is that same word: a diagram or a
// document with nothing before it says «new», which is said already.
export function besideState(review: Review, item: ReviewItem, said: string | undefined) {
  return said === stateWord(review, item) ? undefined : said;
}

// The round of a file that is not of this one (an earlier round's, another step's): said, since it
// may carry the same name as one of this round.
export function useOlderRound(review: Review): (item: ReviewItem) => string | undefined {
  const word = useRoundWords(review.items.map((i) => i.after));
  return (item) => (review.others.includes(item) ? word(item.after) : undefined);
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
  // A blue dot is what is not seen yet, everywhere; a seen one stays quiet.
  return status.unseen.length > 0 ? (
    <span className="rv-g new" role="img" aria-label={rv('unseen')} />
  ) : null;
}

// Of an item with several sizes, the ones still to be looked at, when some already were.
function missingSizes(item: ReviewItem, unopened: readonly number[]): string {
  const pairs = item.pairs ?? [];
  const names = pairs.flatMap(({ after }) => {
    if (!after || !unopened.includes(after.id)) return [];
    const viewport = viewportOf(after.filename);
    return [viewport ? rv(`vp.${viewport}`) : after.filename];
  });
  return names.length > 0 && names.length < pairs.length
    ? rv('rail.missing', { sizes: names.join(', ') })
    : '';
}

export function Rail({
  review,
  current,
  status,
  sizes,
  noted,
  onGo,
}: {
  review: Review;
  current: string | undefined;
  status: (item: ReviewItem) => Status;
  sizes: Readonly<Record<string, string>>;
  // How many notes each item holds, by its key.
  noted: ReadonlyMap<string, number>;
  onGo: (item: ReviewItem) => void;
}) {
  const [same, setSame] = useState(false);
  const [others, setOthers] = useState(false);
  const [yours, setYours] = useState(false);
  const apart = othersOf(review);
  const olderRound = useOlderRound(review);
  // A fold that holds the item on the screen stands open.
  const holds = (list: readonly ReviewItem[]) => list.some((i) => i.key === current);
  const row = (item: ReviewItem) => {
    const word = stateWord(review, item);
    const notes = noted.get(item.key) ?? 0;
    const size = sizes[item.key];
    // One idea after the kind, in words; the whole line is in the tooltip.
    const several = item.pairs && item.pairs.length > 1;
    const idea = item.sameAs
      ? word
      : missingSizes(item, status(item).unopened) ||
        size ||
        (several ? `${item.pairs?.length} ${rv('sizes').toLowerCase()}` : word);
    const older = olderRound(item);
    const line = [rv(`kind.${item.kind}`), older, idea].filter(Boolean).join(' · ');
    return (
      <li key={item.key}>
        <button
          type="button"
          className="rv-row"
          aria-current={item.key === current ? 'true' : undefined}
          data-change={item.change}
          title={`${item.title}\n${line}`}
          onClick={() => onGo(item)}
        >
          <span className="rv-kind" aria-hidden="true">
            <Icon name={ICON[item.kind]} />
          </span>
          <span className="rv-rowtext">
            <b>{item.title}</b>
            <small>{line}</small>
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
  // What the person said to change and came back the same is never folded out of sight: it was
  // asked for and not done, and it goes back with the next send-back.
  const flagged = review.folded.filter((i) => status(i).verdict === 'fix');
  const folded = review.folded.filter((i) => !flagged.includes(i));
  // What is not of this round, counted as the item's page counts it: the other files, and the
  // earlier versions drawn beside the round's own, which no row above opens by themselves.
  const ofRound = [...review.changed, ...review.folded];
  const roundFiles = ofRound.flatMap((i) => i.files);
  const roundIds = new Set([
    ...roundFiles.map((f) => f.id),
    ...review.others.map((i) => i.after.id),
  ]);
  const beside = [
    ...new Map(
      ofRound.flatMap((item) =>
        [item.before, ...(item.pairs ?? []).map((p) => p.before)].flatMap((file) =>
          file && !roundIds.has(file.id) ? [[file.id, { file, item }] as const] : [],
        ),
      ),
    ).values(),
  ];
  // One list is the fold's number and its rows: a copy of one of the round's files has a row of
  // its own and is counted in it, or the fold could hide the only way to it.
  const extra = [...apart.others.map((i) => i.after), ...beside.map((b) => b.file)];
  const here = new Set(roundFiles.map((f) => f.sha256));
  const copies = extra.some((f) => here.has(f.sha256));
  const othersOpen = others || holds(apart.others);
  const besideRound = useRoundWords([
    ...apart.others.map((i) => i.after),
    ...beside.map((b) => b.file),
  ]);
  const besideRow = ({ file, item }: (typeof beside)[number]) => {
    const line = [besideRound(file), rv('rail.beside', { title: item.title })]
      .filter(Boolean)
      .join(' · ');
    return (
      <li key={`b${file.id}`}>
        <button
          type="button"
          className="rv-row"
          title={`${file.filename}\n${line}`}
          onClick={() => onGo(item)}
        >
          <span className="rv-kind" aria-hidden="true">
            <Icon name={ICON[item.kind]} />
          </span>
          <span className="rv-rowtext">
            <b>{file.filename}</b>
            <small>{line}</small>
          </span>
        </button>
      </li>
    );
  };
  return (
    <nav className="rv-rail" aria-label={rv('rail.label')}>
      {extra.length > 0 ? (
        <p className="rv-counts">
          {t('sheet.files.round', {
            count: distinctFiles(roundFiles),
            all: distinctFiles([...roundFiles, ...extra]),
          })}
        </p>
      ) : null}
      {flagged.length > 0 ? (
        <>
          <h4>{rv('rail.flagged')}</h4>
          <ul>{flagged.map(row)}</ul>
        </>
      ) : null}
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
      {folded.length > 0
        ? fold(
            rv('rail.same', { count: folded.length, prior: review.prior ?? 0 }),
            folded,
            same || holds(folded),
            () => setSame((o) => !o),
          )
        : null}
      {apart.yours.length > 0
        ? fold(
            t('iv2.yours', { count: apart.yours.length }),
            apart.yours,
            yours || holds(apart.yours),
            () => setYours((o) => !o),
          )
        : null}
      {extra.length > 0 ? (
        <>
          <button
            type="button"
            className="rv-foldbtn"
            aria-expanded={othersOpen}
            onClick={() => setOthers((o) => !o)}
          >
            <Icon name="chevron" />
            {/* The page's words, unless a copy of a file of the round stands among them. */}
            {copies
              ? rv('rail.earlier', { count: extra.length })
              : t('evidence.earlier', { count: extra.length })}
          </button>
          {othersOpen ? (
            <ul className="rv-folded">
              {apart.others.map(row)}
              {beside.map(besideRow)}
            </ul>
          ) : null}
        </>
      ) : null}
    </nav>
  );
}
