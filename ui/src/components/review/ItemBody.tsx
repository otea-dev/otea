import { type RefObject, Suspense, useContext, useEffect, useRef, useState } from 'react';
import { viewportOf } from '../../evidence.ts';
import { useFileUrl } from '../../evidence-files.ts';
import type { Evidence } from '../../types.ts';
import { freedWords, isFreed, Restore } from '../evidence/Freed.tsx';
import { ItemReview } from '../evidence/item-evidence.ts';
import { findPick, revealUpright } from '../evidence/reader-pick.ts';
import { placeAsked, useReview } from './context.tsx';
import { fileRound, type ReviewItem } from './model.ts';
import { CantShow } from './views/CantShow.tsx';
import { CodeView } from './views/CodeView.tsx';
import { DataReview } from './views/DataView.tsx';
import { DiagramView } from './views/DiagramView.tsx';
import { lazyAgain } from './views/lazy-again.tsx';
import { PictureView, type Src, type Variant } from './views/PictureView.tsx';
import { ProseView } from './views/ProseView.tsx';
import { VideoView } from './views/VideoView.tsx';
import { ViewBoundary } from './views/ViewBoundary.tsx';
import { rv } from './words.ts';

// The view of an item, by its kind: each one is the best way to look at what it is.

// The PDF engine is heavy: it comes when a PDF is first looked at.
const pdfView = lazyAgain(() =>
  import('./views/PdfView.tsx').then((m) => ({ default: m.PdfView })),
);

function PictureItem({ item, compact }: { item: ReviewItem; compact: boolean }) {
  const fileUrl = useFileUrl();
  const { roundOf } = useContext(ItemReview);
  // The two sides are named by their rounds when they are of two; else «Antes» and «Ahora».
  const src = (e: ReviewItem['after'] | undefined, round: number | undefined): Src | undefined =>
    e ? { src: fileUrl(e), name: e.filename, evidence: e, ...(round ? { round } : {}) } : undefined;
  const pairs = item.pairs ?? [
    { ...(item.before ? { before: item.before } : {}), after: item.after },
  ];
  const variants: Variant[] = pairs.map((p) => {
    const vp = p.after ? viewportOf(p.after.filename) : null;
    const before = src(p.before, item.priorRound);
    const after = src(
      p.after,
      item.outside || item.priorRound ? fileRound(item, roundOf) : undefined,
    );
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

// What the product's own reader shows while it has not drawn the file: loading, failed, too large,
// or only the file offered to download.
const NOT_DRAWN = '.ev-code-state, .ev-offer, .ev-missing-note, [aria-busy="true"], [role="alert"]';
// Of those, what will not be drawn however long it waits.
const NOT_SHOWN = '.ev-offer, .ev-missing-note';

const isDrawn = (box: HTMLElement): boolean =>
  box.childElementCount > 0 &&
  !box.querySelector(NOT_DRAWN) &&
  [...box.querySelectorAll('img')].every((img) => img.complete && img.naturalWidth > 0) &&
  [...box.querySelectorAll('video, audio')].every((m) => (m as HTMLMediaElement).readyState >= 2);

// Whether the reader inside the box has drawn its file, watched as it changes.
export function useDrawn(box: RefObject<HTMLDivElement | null>): boolean {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const look = () => setDrawn(isDrawn(node));
    look();
    const watch = new MutationObserver(look);
    watch.observe(node, { childList: true, subtree: true, attributes: true });
    // Pictures and media say they arrived without changing the page.
    node.addEventListener('load', look, true);
    node.addEventListener('loadeddata', look, true);
    return () => {
      watch.disconnect();
      node.removeEventListener('load', look, true);
      node.removeEventListener('loadeddata', look, true);
    };
  }, [box]);
  return drawn;
}

function OtherView({ item }: { item: ReviewItem }) {
  const review = useReview();
  const box = useRef<HTMLDivElement>(null);
  const drawn = useDrawn(box);
  const { showing, cannot } = review;
  useEffect(() => (drawn ? showing(item.after.id) : undefined), [drawn, showing, item.after.id]);
  // Only offered to download, or not readable: not seen, and the review counts it so.
  useEffect(() => {
    const node = box.current;
    if (!node || !cannot) return;
    const look = () => {
      if (node.querySelector(NOT_SHOWN)) cannot(item.after.id);
    };
    look();
    const watch = new MutationObserver(look);
    watch.observe(node, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [cannot, item.after.id]);
  // A line or a phrase cited on the page is lit once the reader has drawn it.
  const asked = placeAsked(review.focus, review.notesOf(item));
  const line = asked?.t === 'lines' ? asked.line : undefined;
  const quote = asked?.t === 'lines' || asked?.t === 'text' ? asked.quote : undefined;
  useEffect(() => {
    const node = box.current;
    if (!node || !drawn || (line === undefined && !quote)) return;
    let tries = 0;
    let frame = 0;
    const light = () => {
      const el = findPick(node, {
        ...(line === undefined ? {} : { line }),
        ...(quote ? { quote } : {}),
      });
      if (el) {
        el.setAttribute('data-picked', 'true');
        revealUpright(el);
      } else if (tries++ < 90) frame = requestAnimationFrame(light);
    };
    light();
    return () => cancelAnimationFrame(frame);
  }, [drawn, line, quote]);
  return (
    <div className="rv-other">
      <div className="rv-other-in" ref={box}>
        {review.renderFile(item.after)}
      </div>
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

// What the drawn file's views are told of an earlier version that is not drawn.
function beforeGone(
  gone: readonly Evidence[],
  id: number | undefined,
): Pick<ReviewItem, 'beforeFreed' | 'beforeChanged'> {
  const before = gone.find((file) => file.id === id);
  if (!before) return {};
  return before.changed ? { beforeChanged: true } : { beforeFreed: true };
}

// A file freed to save disk space has no contents to draw: it says so, as everywhere, and no view
// asks for it (which would read as «cannot be read»). What is still there is compared and drawn. A
// file that is no longer the one handed in is said in the same place.
export function ItemBody({ item, compact }: { item: ReviewItem; compact: boolean }) {
  const { roundOf } = useContext(ItemReview);
  const sides = item.pairs ?? [
    { after: item.after, ...(item.before ? { before: item.before } : {}) },
  ];
  const gone = [
    ...new Map(
      sides
        .flatMap((p) => [p.after, p.before])
        .flatMap((f) => (f && isFreed(f) ? [[f.id, f] as const] : [])),
    ).values(),
  ];
  if (gone.length === 0) return <Drawn item={item} compact={compact} />;
  const pairs = sides.flatMap((p) => {
    if (!p.after || isFreed(p.after)) return [];
    return [p.before && !isFreed(p.before) ? p : { after: p.after }];
  });
  const [first] = pairs;
  const { before: _before, pairs: _pairs, ...rest } = item;
  // A notice names the round its file is of.
  const roundOfFile = (file: Evidence) =>
    sides.some((p) => p.after?.id === file.id) ? fileRound(item, roundOf) : item.priorRound;
  return (
    <>
      {gone.map((file) => {
        const round = roundOfFile(file);
        return (
          <CantShow
            key={file.id}
            file={file.id}
            kind={file.changed ? 'failed' : 'freed'}
            icon={file.changed ? 'warn' : 'attach'}
            title={rv(file.changed ? 'cant.changed.title' : 'cant.freed.title')}
            why={[
              // Some of those words end their own sentence.
              `${file.filename}: ${freedWords(file).replace(/\.$/, '')}.`,
              round ? rv('cant.round', { n: round }) : '',
            ]
              .filter(Boolean)
              .join(' ')}
            action={<Restore evidence={file} />}
            banner={!!first?.after}
          />
        );
      })}
      {first?.after ? (
        <Drawn
          item={{
            ...rest,
            after: first.after,
            // With its earlier version freed or changed it is not new, and no view says so.
            ...('before' in first && first.before
              ? { before: first.before }
              : beforeGone(gone, item.before?.id)),
            ...(item.pairs ? { pairs } : {}),
          }}
          compact={compact}
        />
      ) : null}
    </>
  );
}

// The view of one item, contained: should it throw, only this item says it could not be shown.
function Drawn({ item, compact }: { item: ReviewItem; compact: boolean }) {
  const after = item.pairs?.flatMap((p) => (p.after ? [p.after] : [])) ?? [item.after];
  return (
    <ViewBoundary after={after} before={item.before}>
      <ViewOf item={item} compact={compact} />
    </ViewBoundary>
  );
}

function ViewOf({ item, compact }: { item: ReviewItem; compact: boolean }) {
  switch (item.kind) {
    case 'picture':
      return <PictureItem item={item} compact={compact} />;
    case 'code':
      return <CodeView item={item} />;
    case 'prose':
      return <ProseView item={item} />;
    case 'diagram':
      return <DiagramView item={item} compact={compact} />;
    case 'data':
      return <DataReview item={item} />;
    case 'video':
      return <VideoView item={item} compact={compact} />;
    case 'pdf': {
      const PdfView = pdfView();
      return (
        <Suspense fallback={<p className="rv-wait">{rv('opening')}</p>}>
          <PdfView item={item} compact={compact} />
        </Suspense>
      );
    }
    default:
      return <OtherView item={item} />;
  }
}
