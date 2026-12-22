import { useEffect, useRef, useState } from 'react';
import { useFileUrl } from '../../../evidence-files.ts';
import { type OpenPdf, openPdf } from '../../evidence/pdf-engine.ts';
import { diffSync } from '../../viewer/diff.ts';
import { composing, useReview } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import { fetchBytes } from '../use-text.ts';
import { rv } from '../words.ts';
import { PictureView, type Src } from './PictureView.tsx';

// A PDF at its best: the pages as pictures, the same zoom and the same ways of comparing as a
// capture, and a list of the pages that changed, so a forty-page document is not scrolled through
// to find the three that did. A note goes on a point or a zone of a page.

type Docs = { after: OpenPdf; before: OpenPdf | undefined };

const SCALE = 1.4;

async function render(doc: OpenPdf, page: number, scale: number): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  await doc.draw(page, canvas, scale);
  return canvas;
}

const urlOf = (canvas: HTMLCanvasElement): Promise<string> =>
  new Promise((done, fail) =>
    canvas.toBlob(
      (blob) => (blob ? done(URL.createObjectURL(blob)) : fail(new Error('no page'))),
      'image/png',
    ),
  );

export function PdfView({ item }: { item: ReviewItem }) {
  const review = useReview();
  const fileUrl = useFileUrl();
  const [docs, setDocs] = useState<Docs | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(0);
  const [onlyChanged, setOnlyChanged] = useState(!!item.before);
  const [changed, setChanged] = useState<Record<number, boolean>>({});
  const [images, setImages] = useState<{ page: number; before?: string; after: string } | null>(
    null,
  );
  const urls = useRef<string[]>([]);

  useEffect(() => {
    let live = true;
    const open: OpenPdf[] = [];
    (async () => {
      try {
        const after = await openPdf(await fetchBytes(fileUrl(item.after)));
        open.push(after);
        const before = item.before
          ? await openPdf(await fetchBytes(fileUrl(item.before)))
          : undefined;
        if (before) open.push(before);
        if (live) setDocs({ after, before });
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
      for (const d of open) d.close();
    };
  }, [fileUrl, item.after, item.before]);

  const pages = docs?.after.pages.length ?? 0;

  // Which pages changed: each pair drawn small and compared.
  useEffect(() => {
    if (!docs?.before) return;
    let live = true;
    (async () => {
      const out: Record<number, boolean> = {};
      for (let i = 0; i < docs.after.pages.length; i++) {
        if (!live) return;
        if (i >= (docs.before?.pages.length ?? 0)) {
          out[i] = true;
          continue;
        }
        const [a, b] = await Promise.all([
          render(docs.after, i, 0.5),
          render(docs.before as OpenPdf, i, 0.5),
        ]);
        if (a.width !== b.width || a.height !== b.height) {
          out[i] = true;
          continue;
        }
        const data = (c: HTMLCanvasElement) =>
          c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data ?? new Uint8ClampedArray();
        const diff = diffSync({ a: data(b), b: data(a), w: a.width, h: a.height });
        out[i] = diff.changed / diff.total > 0.0008;
      }
      if (live) setChanged(out);
    })();
    return () => {
      live = false;
    };
  }, [docs]);

  const changedCount = Object.values(changed).filter(Boolean).length;
  useEffect(() => {
    if (!docs) return;
    review.size(
      item,
      docs.before
        ? Object.keys(changed).length
          ? `${rv('pdf.changedPages', { count: changedCount })} · ${pages}`
          : rv('pdf.pages', { count: pages })
        : rv('pdf.pages', { count: pages }),
    );
  }, [docs, changed, changedCount, pages, item, review]);

  // The first page that changed is the one it opens on.
  const opened = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the changes are known
  useEffect(() => {
    if (opened.current || Object.keys(changed).length === 0) return;
    opened.current = true;
    const first = Object.keys(changed)
      .map(Number)
      .find((i) => changed[i]);
    if (first !== undefined) setPage(first);
  }, [changed]);

  // The two pictures of the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a page at a time
  useEffect(() => {
    if (!docs) return;
    let live = true;
    (async () => {
      const a = await render(docs.after, page, SCALE);
      const b =
        docs.before && page < docs.before.pages.length
          ? await render(docs.before, page, SCALE)
          : undefined;
      const [after, before] = await Promise.all([
        urlOf(a),
        b ? urlOf(b) : Promise.resolve(undefined),
      ]);
      urls.current.push(after, ...(before ? [before] : []));
      if (live) setImages({ page, after, ...(before ? { before } : {}) });
    })().catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [docs, page]);
  useEffect(
    () => () => {
      for (const u of urls.current) URL.revokeObjectURL(u);
    },
    [],
  );

  // Page Up and Page Down.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea') || composing()) return;
      if (e.key === 'PageDown' || e.key === 'PageUp') {
        e.preventDefault();
        e.stopPropagation();
        setPage((p) => Math.min(pages - 1, Math.max(0, p + (e.key === 'PageDown' ? 1 : -1))));
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [pages]);

  if (failed) return <p className="rv-wait">{rv('failed')}</p>;
  if (!docs) return <p className="rv-wait">{rv('pdf.loading')}</p>;
  const list = Array.from({ length: pages }, (_, i) => i).filter(
    (i) => !onlyChanged || changed[i] !== false,
  );
  const mk = (e: ReviewItem['after'], url: string, round: number): Src => ({
    src: url,
    name: `${e.filename} · ${rv('pdf.page', { n: page + 1 })}`,
    evidence: e,
    round,
    page: page + 1,
  });
  const strip = (
    <nav className="rv-pages" aria-label={rv('pdf.pages', { count: pages })}>
      {item.before ? (
        <label className="rv-check">
          <input
            type="checkbox"
            checked={onlyChanged}
            onChange={(e) => setOnlyChanged(e.target.checked)}
          />
          {rv('pdf.onlyChanged')}
        </label>
      ) : null}
      <ul>
        {list.map((i) => (
          <li key={i}>
            <button
              type="button"
              aria-current={i === page ? 'true' : undefined}
              data-changed={changed[i] ? 'true' : undefined}
              onClick={() => setPage(i)}
            >
              <b>{i + 1}</b>
              <span>{rv('pdf.page', { n: i + 1 })}</span>
              {changed[i] ? (
                <i className="rv-dot" role="img" aria-label={rv('state.changed')} />
              ) : null}
              {docs.before && i >= docs.before.pages.length ? (
                <em className="rv-tag" data-k="add">
                  {rv('pdf.newPage')}
                </em>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
  return (
    <div className="rv-pdf" data-phone={review.phone ? 'true' : undefined}>
      {strip}
      <div className="rv-pdf-page">
        {images ? (
          <PictureView
            key={images.page}
            item={item}
            quiet
            variants={[
              {
                key: `p${images.page}`,
                label: rv('pdf.page', { n: images.page + 1 }),
                ...(images.before && item.before
                  ? { before: mk(item.before, images.before, item.priorRound ?? 0) }
                  : {}),
                after: mk(item.after, images.after, item.round),
              },
            ]}
          />
        ) : (
          <p className="rv-wait">{rv('opening')}</p>
        )}
      </div>
    </div>
  );
}
