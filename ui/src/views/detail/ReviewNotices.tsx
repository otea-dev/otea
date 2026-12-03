import { type ReactNode, useEffect, useRef, useState } from 'react';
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

// What the person should know before Aprobar, said beside it in plain words (review-notices.ts): the
// attached diff is not what lands (the warn outline, with the technical sentences folded one tap
// away) and what the assistant or the delivering agent advised (the neutral outline: advice, never a
// block). Drawn the same on the desk's page, the phone's page and the Triage card.
export function ReviewNotices({
  item,
  notices,
  className,
}: {
  item: string;
  notices: readonly ReviewNotice[];
  className?: string;
}) {
  if (notices.length === 0) return null;
  return (
    <div className={className ? `rvn ${className}` : 'rvn'} data-c>
      {notices.map((notice) => (
        <Strip
          key={notice.id}
          id={noticeIdOf(item, notice)}
          className={notice.key === 'diff' ? 'bstrip drift' : 'bstrip note'}
          notice={notice}
        >
          <Icon name={notice.key === 'diff' ? 'warn' : 'note'} />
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
