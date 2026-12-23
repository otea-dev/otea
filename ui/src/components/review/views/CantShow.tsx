import { type ReactNode, useContext, useEffect } from 'react';
import { useFileUrl } from '../../../evidence-files.ts';
import { Icon, type IconName } from '../../../kit/Icon.tsx';
import type { Evidence } from '../../../types.ts';
import { ReviewContext, useReview } from '../context.tsx';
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
  broke,
}: {
  // The file that is not shown; none where there is no file to name.
  file?: number | undefined;
  icon?: IconName;
  title: string;
  why: string;
  action?: ReactNode;
  // Said over what can still be drawn, not in its place.
  banner?: boolean;
  kind?: 'failed' | 'freed' | 'other';
  // Its view threw (ViewBoundary): the mark the checks look for. `stale`: the server moved on.
  broke?: 'broke' | 'stale' | undefined;
}) {
  // None where the file is read outside a review.
  const cannot = useContext(ReviewContext)?.cannot;
  useEffect(() => {
    if (file !== undefined) cannot?.(file);
  }, [cannot, file]);
  return (
    <div
      className="rv-cant"
      // A failure is said at once; a freed file is only a fact of it.
      role={kind === 'failed' ? 'alert' : 'status'}
      data-kind={kind}
      data-banner={banner ? 'true' : undefined}
      data-view-failed={broke}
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

// A file too large to draw here: said, with the whole of it to open, and the earlier one's too.
export function TooLarge({
  after,
  before,
  onGet,
}: {
  after: Evidence;
  before?: Evidence | undefined;
  // A download is counted as having the file, and the card says so.
  onGet?: ((evidence: number) => void) | undefined;
}) {
  const fileUrl = useFileUrl();
  const link = (file: Evidence, word: string) => (
    <a
      className="btn quiet sm"
      href={fileUrl(file)}
      download={file.filename}
      onClick={() => onGet?.(file.id)}
    >
      {word}
    </a>
  );
  return (
    // The phone's card reads this as «too large», with the first link in it.
    <div className="ev-offer">
      <CantShow
        file={after.id}
        kind="other"
        icon="attach"
        title={rv('cant.large.title')}
        why={rv(onGet ? 'cant.large.diff.why' : 'cant.large.why', {
          name: after.filename,
          mb: megabytes(after, before),
        })}
        action={
          <div className="rv-cant-acts">
            {link(after, rv('cant.large.open'))}
            {before ? link(before, rv('cant.large.earlier')) : null}
          </div>
        }
      />
    </div>
  );
}

// The larger of the two: the one that is past the limit.
const megabytes = (after: Evidence, before: Evidence | undefined): string =>
  (Math.max(after.size, before?.size ?? 0) / (1024 * 1024)).toFixed(1);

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
