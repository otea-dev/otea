import { type ReactNode, useEffect } from 'react';
import { Icon, type IconName } from '../../../kit/Icon.tsx';
import { useReview } from '../context.tsx';
import { rv } from '../words.ts';

// The one state of a file that cannot be shown (freed, not readable): what it is, why, and what can
// be done. The review hears of it and counts it apart: it was not seen.

export function CantShow({
  file,
  icon = 'warn',
  title,
  why,
  action,
  banner = false,
  kind = 'failed',
}: {
  // The file that is not shown.
  file: number;
  icon?: IconName;
  title: string;
  why: string;
  action?: ReactNode;
  // Said over what can still be drawn, not in its place.
  banner?: boolean;
  kind?: 'failed' | 'freed' | 'other';
}) {
  const { cannot } = useReview();
  useEffect(() => cannot?.(file), [cannot, file]);
  return (
    <div
      className="rv-cant"
      // A failure is said at once; a freed file is only a fact of it.
      role={kind === 'failed' ? 'alert' : 'status'}
      data-kind={kind}
      data-banner={banner ? 'true' : undefined}
    >
      <span className="rv-cant-mark" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <div className="rv-cant-words">
        <h3>{title}</h3>
        <p>{why}</p>
      </div>
      {action}
    </div>
  );
}

// A file that could not be read, with the way to ask for it again.
export function Unreadable({
  file,
  name,
  onRetry,
  action,
}: {
  file: number;
  name: string;
  onRetry?: (() => void) | undefined;
  action?: ReactNode;
}) {
  // Said only of a file that was never seen: one seen before stays seen.
  const unseen = useReview().unseen?.(file);
  return (
    <CantShow
      file={file}
      title={rv('cant.failed.title')}
      why={[rv('cant.failed.why', { name }), unseen ? rv('cant.unseen') : '']
        .filter(Boolean)
        .join(' ')}
      action={
        onRetry || action ? (
          <div className="rv-cant-acts">
            {onRetry ? (
              <button type="button" className="btn quiet sm" onClick={onRetry}>
                {rv('retry')}
              </button>
            ) : null}
            {action}
          </div>
        ) : undefined
      }
    />
  );
}
