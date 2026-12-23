import { Component, type ReactNode, useContext, useEffect, useState } from 'react';
import { fetchServerVersion } from '../../../api.ts';
import { useFileUrl } from '../../../evidence-files.ts';
import type { Evidence } from '../../../types.ts';
import { isStale, PAGE_VERSION } from '../../../version.ts';
import { ReviewContext } from '../context.tsx';
import { rv } from '../words.ts';
import { CantShow } from './CantShow.tsx';
import { loadAgain } from './lazy-again.tsx';
import { Reload } from './Reload.tsx';

// What contains a view of a file that throws while it draws or in its effects. Without one React
// takes down the whole page, with the notes being typed and the decision in it. Here only the file's
// own place says it could not be shown, offers it to download or to be drawn again, and it does not
// count as seen. An error in an event handler or in a promise takes nothing down and is not caught.
// A view whose code did not load is loaded anew when drawn again; on a page the server has moved on
// from, drawing it again would not do: the reload is offered instead.

type Broken = (retry: () => void) => ReactNode;

class Boundary extends Component<{ broken: Broken; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  retry = () => this.setState({ failed: false });
  override render() {
    return this.state.failed ? this.props.broken(this.retry) : this.props.children;
  }
}

// `after` are the files the view was drawing, `before` the earlier one it drew beside them.
type Files = { after: readonly Evidence[]; before?: Evidence | undefined };

function BrokenView({ after, before, onRetry }: Files & { onRetry: () => void }) {
  const review = useContext(ReviewContext);
  const cannot = review?.cannot;
  const fileUrl = useFileUrl();
  const [first, ...rest] = after;
  useEffect(() => {
    for (const file of rest) cannot?.(file.id);
    if (before) cannot?.(before.id);
  });
  useEffect(() => loadAgain(), []);
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const gone = new AbortController();
    fetchServerVersion(gone.signal).then(
      (server) => {
        if (!gone.signal.aborted && isStale(PAGE_VERSION, server)) setStale(true);
      },
      () => undefined,
    );
    return () => gone.abort();
  }, []);
  if (!first) return null;
  // Said only of a file that was never seen: one seen before stays seen.
  const unseen = review?.unseen?.(first.id);
  const link = (file: Evidence, word: string) => (
    <a key={file.id} className="btn quiet sm" href={fileUrl(file)} download={file.filename}>
      {word}
    </a>
  );
  return (
    <CantShow
      file={first.id}
      broke={stale ? 'stale' : 'broke'}
      title={rv('cant.failed.title')}
      why={[
        rv('cant.broke.why', { name: first.filename }),
        stale ? rv('cant.stale.why') : '',
        unseen ? rv('cant.unseen') : '',
      ]
        .filter(Boolean)
        .join(' ')}
      action={
        <div className="rv-cant-acts">
          {stale ? (
            <Reload className="btn quiet sm" />
          ) : (
            <button type="button" className="btn quiet sm" onClick={onRetry}>
              {rv('retry')}
            </button>
          )}
          {after.map((file) => link(file, rest.length > 0 ? file.filename : rv('cant.large.open')))}
          {before ? link(before, rv('cant.large.earlier')) : null}
        </div>
      }
    />
  );
}

export function ViewBoundary({ after, before, children }: Files & { children: ReactNode }) {
  return (
    <Boundary broken={(retry) => <BrokenView after={after} before={before} onRetry={retry} />}>
      {children}
    </Boundary>
  );
}
