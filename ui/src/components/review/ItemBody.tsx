import { lazy, Suspense } from 'react';
import { viewportOf } from '../../evidence.ts';
import { useFileUrl } from '../../evidence-files.ts';
import { useReview } from './context.tsx';
import type { ReviewItem } from './model.ts';
import { CodeView } from './views/CodeView.tsx';
import { DataReview } from './views/DataView.tsx';
import { DiagramView } from './views/DiagramView.tsx';
import { PictureView, type Src, type Variant } from './views/PictureView.tsx';
import { ProseView } from './views/ProseView.tsx';
import { VideoView } from './views/VideoView.tsx';
import { rv } from './words.ts';

// The view of an item, by its kind: each one is the best way to look at what it is.

// The PDF engine is heavy: it comes when a PDF is first looked at.
const PdfView = lazy(() => import('./views/PdfView.tsx').then((m) => ({ default: m.PdfView })));

function PictureItem({ item, compact }: { item: ReviewItem; compact: boolean }) {
  const fileUrl = useFileUrl();
  // The two sides are named by their rounds when they are of two; else «Antes» and «Ahora».
  const src = (e: ReviewItem['after'] | undefined, round: number | undefined): Src | undefined =>
    e ? { src: fileUrl(e), name: e.filename, evidence: e, ...(round ? { round } : {}) } : undefined;
  const pairs = item.pairs ?? [
    { ...(item.before ? { before: item.before } : {}), after: item.after },
  ];
  const variants: Variant[] = pairs.map((p) => {
    const vp = p.after ? viewportOf(p.after.filename) : null;
    const before = src(p.before, item.priorRound);
    const after = src(p.after, item.priorRound ? item.round : undefined);
    return {
      key: String(p.after?.id ?? p.before?.id),
      label: vp ? rv(`vp.${vp}`) : (p.after?.filename ?? ''),
      ...(before ? { before } : {}),
      ...(after ? { after } : {}),
    };
  });
  const { startFile } = useReview();
  const startAt = Math.max(
    0,
    pairs.findIndex(
      (p) => startFile !== undefined && (p.after?.id === startFile || p.before?.id === startFile),
    ),
  );
  return <PictureView item={item} variants={variants} compact={compact} startAt={startAt} />;
}

function OtherView({ item }: { item: ReviewItem }) {
  const review = useReview();
  return (
    <div className="rv-other">
      <div className="rv-other-in">{review.renderFile(item.after)}</div>
      <button
        type="button"
        className="btn quiet sm"
        onClick={() => review.pin(item, item.after, { t: 'item' })}
      >
        {rv('other.whole')}
      </button>
    </div>
  );
}

export function ItemBody({ item, compact }: { item: ReviewItem; compact: boolean }) {
  switch (item.kind) {
    case 'picture':
      return <PictureItem item={item} compact={compact} />;
    case 'code':
      return <CodeView item={item} />;
    case 'prose':
      return <ProseView item={item} />;
    case 'diagram':
      return <DiagramView item={item} />;
    case 'data':
      return <DataReview item={item} />;
    case 'video':
      return <VideoView item={item} />;
    case 'pdf':
      return (
        <Suspense fallback={<p className="rv-wait">{rv('opening')}</p>}>
          <PdfView item={item} />
        </Suspense>
      );
    default:
      return <OtherView item={item} />;
  }
}
