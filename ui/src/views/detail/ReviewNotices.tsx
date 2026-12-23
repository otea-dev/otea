import { type ReactNode, useEffect, useRef, useState } from 'react';
import { showsChanged } from '../../api.ts';
import { t } from '../../i18n/i18n.ts';
import { Icon } from '../../kit/index.ts';
import { noticeIdOf, type ReviewNotice } from './review-notices.ts';

// Whether a scrolling box has more under what it shows: a notice held to a few lines by the phone's
// dock ends mid-sentence otherwise, with nothing to say there is more (D-d3a77c).
export function moreBelow(box: {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}): boolean {
  return box.scrollHeight - box.scrollTop - box.clientHeight > 2;
}

// Whether a box the style sheet holds to a height has more under what it shows, kept as it is
// scrolled and as it is resized.
function useMore() {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => setMore(moreBelow(el));
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    if (typeof ResizeObserver === 'undefined') {
      return () => el.removeEventListener('scroll', measure);
    }
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => {
      el.removeEventListener('scroll', measure);
      watch.disconnect();
    };
  }, []);
  return { box, more };
}

// One notice strip. When the style sheet holds it to a height and its words run past, its foot fades
// out (`data-more`) until it is scrolled to the end.
function Strip({
  id,
  className,
  notice,
  children,
}: {
  id: string;
  className: string;
  notice: ReviewNotice;
  children: ReactNode;
}) {
  const { box, more } = useMore();
  return (
    <div
      ref={box}
      id={id}
      className={className}
      data-notice={notice.key}
      data-kind={notice.kind}
      data-more={more || undefined}
      role="status"
    >
      {children}
    </div>
  );
}

const warns = (notice: ReviewNotice) => notice.key === 'diff' || notice.key === 'altered';

// What the person should know before Aprobar, said beside it in plain words (review-notices.ts): the
// attached diff is not what lands (the warn outline, with the technical sentences folded one tap
// away) and what the assistant or the delivering agent advised (the neutral outline: advice, never a
// block). Drawn the same on the desk's page, the phone's page and the Triage card.
export function ReviewNotices({
  item,
  notices,
  className,
  holds = false,
  covered = false,
}: {
  item: string;
  notices: readonly ReviewNotice[];
  className?: string;
  // The style sheet holds the whole set to one height (the phone's dock, where every notice shares
  // a third of the screen however many there are): the set scrolls, its foot fading while there is
  // more under it, instead of each strip taking a height of its own (D-080650).
  holds?: boolean;
  // A sheet lies over it: what it names is not on screen.
  covered?: boolean;
}) {
  if (notices.length === 0) return null;
  return (
    <NoticeSet
      item={item}
      notices={notices}
      className={className}
      holds={holds}
      covered={covered}
    />
  );
}

// While a notice that names changed files stands on the screen, a move of that item says the person
// was told of them (api.ts moveItem): the server approves it no other way.
function useShows(notices: readonly ReviewNotice[], covered: boolean) {
  const shows = covered ? undefined : notices.find((notice) => notice.shows)?.shows;
  const key = shows ? `${shows.item} ${shows.files.join(' ')}` : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: the item and its files, by value
  useEffect(() => (shows ? showsChanged(shows.item, shows.files) : undefined), [key]);
}

function NoticeSet({
  item,
  notices,
  className,
  holds,
  covered,
}: {
  item: string;
  notices: readonly ReviewNotice[];
  className: string | undefined;
  holds: boolean;
  covered: boolean;
}) {
  const { box, more } = useMore();
  useShows(notices, covered);
  return (
    <div
      ref={holds ? box : undefined}
      className={className ? `rvn ${className}` : 'rvn'}
      data-c
      data-more={holds && more ? true : undefined}
    >
      {notices.map((notice) => (
        <Strip
          key={notice.id}
          id={noticeIdOf(item, notice)}
          className={warns(notice) ? 'bstrip drift' : 'bstrip note'}
          notice={notice}
        >
          <Icon name={warns(notice) ? 'warn' : 'note'} />
          <span>{notice.text}</span>
          {notice.detail.length > 0 ? (
            <details>
              <summary>{t('tech.title')}</summary>
              {notice.detail.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </details>
          ) : null}
        </Strip>
      ))}
    </div>
  );
}
