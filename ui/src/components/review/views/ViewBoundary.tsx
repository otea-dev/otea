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

type Holds = { broken: Broken; files: string; children: ReactNode };

class Boundary extends Component<Holds, { failed: boolean; files: string }> {
  override state = { failed: false, files: this.props.files };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  // Other files are drawn: what failed for those before says nothing of these. Only the failure is
  // cleared; what draws is left as it is, with what the person opened in it.
  static getDerivedStateFromProps({ files }: Holds, state: { files: string }) {
    return files === state.files ? null : { failed: false, files };
  }
  retry = () => this.setState({ failed: false });
  override render() {
    return this.state.failed ? this.props.broken(this.retry) : this.props.children;
  }
}

// `after` are the files the view was drawing, `before` the earlier one it drew beside them. A
// failure holds while they are the same: no `key` is needed for that.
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
  // Said only of a file that was never seen: one seen before stays seen.
  const unseen = first && review?.unseen?.(first.id);
  const link = (file: Evidence, word: string) => (
    <a key={file.id} className="btn quiet sm" href={fileUrl(file)} download={file.filename}>
      {word}
    </a>
  );
  return (
    <CantShow
      file={first?.id}
      broke={stale ? 'stale' : 'broke'}
      title={rv('cant.failed.title')}
      why={[
        first ? rv('cant.broke.why', { name: first.filename }) : rv('cant.broke.none'),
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
    <Boundary
      broken={(retry) => <BrokenView after={after} before={before} onRetry={retry} />}
      files={[...after, ...(before ? [before] : [])].map(({ id }) => id).join(' ')}
    >
      {children}
    </Boundary>
  );
}
