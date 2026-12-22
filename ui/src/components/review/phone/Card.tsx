import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../../../kit/Icon.tsx';
import type { ReviewItem, Status } from '../model.ts';
import { ICON } from '../Rail.tsx';
import { rv } from '../words.ts';
import { mv } from '../words-media.ts';
import { Unshown, type Why } from './Unshown.tsx';

// One card of the column: what the file is, its content at the card's width, and the word on it.
// Far from the screen it keeps its height and draws nothing.

// What a view shows when it could not draw its file, and why that is.
const FAILED =
  '[data-failed], .rv-cant, .vw-wait[role="alert"], .rv-vnote[role="alert"], .ev-missing-note';
const BROKEN = '.ev-offer';

function failureIn(box: HTMLElement): { why: Why; link?: string } | undefined {
  const offer = box.querySelector(BROKEN);
  if (offer) {
    const link = offer.querySelector('a[href]')?.getAttribute('href') ?? undefined;
    return { why: 'large', ...(link ? { link } : {}) };
  }
  return box.querySelector(`${FAILED}, [role="alert"]`) ? { why: 'failed' } : undefined;
}

export function Card({
  item,
  current,
  folded,
  near,
  status,
  meta,
  gone,
  round,
  offline,
  onUnfold,
  onShows,
  children,
  foot,
}: {
  item: ReviewItem;
  // The card the screen is on: the keyboard's, and where a note on the whole file goes.
  current: boolean;
  folded: boolean;
  near: boolean;
  status: Status;
  meta: ReactNode;
  // Why its file is not there to be drawn at all (freed to save space).
  gone?: Why | undefined;
  // The round its file is of, said when the file is gone.
  round?: number | undefined;
  offline: boolean;
  onUnfold: () => void;
  // Whether the card can show its file, said as that changes.
  onShows: (item: string, shows: boolean) => void;
  children: () => ReactNode;
  foot?: ReactNode;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [failure, setFailure] = useState<{ why: Why; link?: string }>();
  const [tries, setTries] = useState(0);
  const drawn = near && !folded && !gone;
  // The height it had when last drawn, kept while it is not.
  const height = useRef<number>(undefined);
  useLayoutEffect(() => {
    const h = body.current?.getBoundingClientRect().height;
    if (drawn && h) height.current = h;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: anew on each try
  useEffect(() => {
    const node = body.current;
    if (!node || !drawn) return;
    const read = () => {
      const next = failureIn(node);
      setFailure((was) => (was?.why === next?.why && was?.link === next?.link ? was : next));
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(node, { childList: true, subtree: true, attributes: true });
    return () => watch.disconnect();
  }, [drawn, tries]);
  const why: Why | undefined = gone ?? (failure && offline ? 'offline' : failure?.why);
  useEffect(() => onShows(item.key, !why), [why, item.key, onShows]);
  const retry = () => {
    setFailure(undefined);
    setTries((n) => n + 1);
  };
  return (
    <section
      className="rvp-card"
      data-card={item.key}
      data-kind={item.kind}
      data-current={current ? 'true' : undefined}
      data-verdict={status.verdict ?? undefined}
      data-folded={folded ? 'true' : undefined}
      aria-label={item.title}
    >
      <header>
        <span className="rv-kind" aria-hidden="true">
          <Icon name={ICON[item.kind]} />
        </span>
        <div className="rvp-title">
          <h2>{item.title}</h2>
          <p>{meta}</p>
        </div>
        {status.verdict === 'ok' ? (
          <span className="rvp-mark" data-mark="ok" role="img" aria-label={rv('ok.done')}>
            <Icon name="check" />
          </span>
        ) : status.verdict === 'fix' ? (
          <span className="rvp-mark" data-mark="fix" role="img" aria-label={rv('fix.done')}>
            !
          </span>
        ) : status.seen ? (
          <span className="rvp-mark" data-mark="seen" role="img" aria-label={rv('seen')} />
        ) : null}
        {folded ? (
          <button type="button" className="btn quiet sm rvp-unfold" onClick={onUnfold}>
            {mv('phone.view')}
          </button>
        ) : null}
      </header>
      {folded ? null : (
        <div
          ref={body}
          className="rvp-body"
          data-body=""
          data-pending={near ? undefined : ''}
          style={near ? undefined : { height: height.current ?? 320 }}
        >
          {gone ? <Unshown why={gone} round={round} /> : null}
          {drawn ? (
            <>
              {why ? (
                <Unshown
                  why={why}
                  link={failure?.link}
                  onRetry={why === 'large' ? undefined : retry}
                />
              ) : null}
              <div className="rvp-content" key={tries} hidden={!!why}>
                {children()}
              </div>
            </>
          ) : null}
        </div>
      )}
      {folded || !foot ? null : <footer>{foot}</footer>}
    </section>
  );
}
