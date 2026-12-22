import { lazy, Suspense, useEffect, useMemo } from 'react';
import { readDiagramDoc } from '../../../../../src/core/diagram.ts';
import { useFileUrl } from '../../../evidence-files.ts';
import { t } from '../../../i18n/i18n.ts';
import type { Rect } from '../../viewer/camera-math.ts';
import { useReview } from '../context.tsx';
import { proposalSay } from '../diagram-say.ts';
import {
  blobOf,
  type ChangeLine,
  changeLines,
  changesOf,
  readDiagram,
  svgOf,
} from '../diagram-svg.ts';
import type { ReviewItem } from '../model.ts';
import type { Anchor } from '../notes.ts';
import { useTexts } from '../use-text.ts';
import { rv } from '../words.ts';
import { CantShow, Unreadable } from './CantShow.tsx';
import { FileNotes, NoteRow } from './Notes.tsx';
import { PictureView, type Src } from './PictureView.tsx';

// A diagram at its best: drawn, never read as code, and looked at with the tools of a capture
// (zoom, side by side, slider, overlay, difference) beside a short list of what changed in its
// structure. A Mermaid flowchart is drawn here (the parser and layout are the product's); an SVG is
// the picture it is. A note goes on a node, by its label, or on a zone.

// The canvas, its layout library and its styles: fetched only when there is one to draw.
const DiagramLive = lazy(() => import('./DiagramLive.tsx'));

// `compact`: the still drawing alone, for a card among others.
export function DiagramView({ item, compact = false }: { item: ReviewItem; compact?: boolean }) {
  const review = useReview();
  const fileUrl = useFileUrl();
  const isSvg = /\.svg$/i.test(item.after.filename) || item.after.kind === 'image';
  const texts = useTexts(item.after, isSvg ? undefined : item.before);

  // What Otea reads is looked at on the canvas; the rest stays the still drawing.
  const live = useMemo(() => {
    if (isSvg || compact || texts.status !== 'ready') return undefined;
    const read = readDiagramDoc(texts.after, item.after.filename);
    return read.ok ? read.doc : undefined;
  }, [isSvg, compact, texts, item.after.filename]);

  const drawn = useMemo(() => {
    if (isSvg || live || texts.status !== 'ready') return null;
    const now = readDiagram(texts.after);
    const was = texts.before === undefined ? undefined : readDiagram(texts.before);
    if ('error' in now) return { error: now.error } as const;
    const wasOk = was && !('error' in was) ? was : undefined;
    const changes = changesOf(wasOk?.diagram, now.diagram);
    const added = new Set(
      now.diagram.nodes.filter((n) => changes.nodesAdded.includes(n.title)).map((n) => n.id),
    );
    const gone = new Set(
      wasOk?.diagram.nodes.filter((n) => changes.nodesRemoved.includes(n.title)).map((n) => n.id),
    );
    const edgeKey = (e: { from: string; to: string }) => `${e.from}->${e.to}`;
    const wasEdges = new Set(wasOk?.diagram.edges.map(edgeKey));
    const nowEdges = new Set(now.diagram.edges.map(edgeKey));
    const afterSvg = svgOf(now.drawing, {
      added,
      edgesAdded: new Set([...nowEdges].filter((k) => wasOk && !wasEdges.has(k))),
    });
    const beforeSvg = wasOk
      ? svgOf(wasOk.drawing, {
          gone,
          edgesGone: new Set([...wasEdges].filter((k) => !nowEdges.has(k))),
        })
      : undefined;
    // An earlier diagram that cannot be read says nothing of what changed: never «no change».
    const lost = !!was && 'error' in was;
    const then = wasOk ? readDiagramDoc(texts.before as string, item.after.filename) : undefined;
    const doc = then?.ok ? readDiagramDoc(texts.after, item.after.filename) : undefined;
    const lines = then?.ok && doc?.ok ? changeLines(then.doc, doc.doc) : [];
    return { now, lines, afterSvg, beforeSvg, lost } as const;
  }, [isSvg, texts, live, item.after.filename]);

  // The pictures, as addresses that live as long as the view.
  const urls = useMemo(() => {
    if (!drawn || 'error' in drawn) return null;
    return {
      after: blobOf(drawn.afterSvg),
      before: drawn.beforeSvg ? blobOf(drawn.beforeSvg) : undefined,
    };
  }, [drawn]);
  useEffect(
    () => () => {
      if (urls) {
        URL.revokeObjectURL(urls.after);
        if (urls.before) URL.revokeObjectURL(urls.before);
      }
    },
    [urls],
  );

  // The size, for the rail.
  useEffect(() => {
    if (!drawn || 'error' in drawn || drawn.lost) return;
    const count = drawn.lines.length;
    review.size(
      item,
      !item.before
        ? rv(item.beforeFreed ? 'earlier.freed' : 'state.new')
        : count === 0
          ? rv('diagram.same')
          : t('live.changes', { count }),
    );
  }, [drawn, item, review]);

  if (isSvg) {
    const src = (e: ReviewItem['after'] | undefined, round: number | undefined): Src | undefined =>
      e
        ? { src: fileUrl(e), name: e.filename, evidence: e, ...(round ? { round } : {}) }
        : undefined;
    return (
      <PictureView
        item={item}
        compact={compact}
        variants={[
          {
            key: 'svg',
            label: item.title,
            ...(item.before ? { before: src(item.before, item.priorRound) as Src } : {}),
            after: src(item.after, item.priorRound ? item.round : undefined) as Src,
          },
        ]}
      />
    );
  }
  if (texts.status === 'loading') return <p className="rv-wait">{rv('opening')}</p>;
  if (texts.status === 'failed')
    return (
      <>
        <FileNotes item={item} failed />
        <Unreadable file={item.after.id} name={item.after.filename} onRetry={texts.retry} />
      </>
    );
  if (live)
    return (
      <Suspense fallback={<p className="rv-wait">{rv('opening')}</p>}>
        <DiagramLive item={item} doc={live} />
      </Suspense>
    );
  if (!drawn || 'error' in drawn || !urls)
    return (
      <>
        <FileNotes item={item} failed />
        {!drawn ? (
          <p className="rv-wait">{rv('opening')}</p>
        ) : (
          <CantShow
            kind="other"
            file={item.after.id}
            title={rv('diagram.unreadable')}
            why={'error' in drawn ? drawn.error : ''}
          />
        )}
      </>
    );

  const nodes = drawn.now.drawing.nodes;
  const anchorOf = (rect: Rect): Anchor | undefined => {
    const hit = nodes.find(
      (n) =>
        rect.x >= n.x - 6 &&
        rect.x <= n.x + n.w + 6 &&
        rect.y >= n.y - 6 &&
        rect.y <= n.y + n.h + 6,
    );
    return hit ? { t: 'node', node: hit.title } : undefined;
  };
  // A note names its box by the id, or by the title one was pinned on.
  const boxOf = (node: string) =>
    nodes.find((n) => n.id === node) ?? nodes.find((n) => n.title === node);
  const anchorRect = (a: Anchor): Rect | undefined => {
    if (a.t !== 'node') return undefined;
    const n = boxOf(a.node);
    return n ? { x: n.x, y: n.y, w: n.w, h: n.h } : undefined;
  };
  const signs = { add: '+', remove: '−', change: '~' } as const;
  const said = (l: ChangeLine) => (
    <>
      <span className="rv-sign" aria-hidden="true">
        {signs[l.status]}
      </span>
      {l.word ? <span>{l.word}</span> : null}
      {l.from === undefined ? (
        <b>{l.name}</b>
      ) : (
        <>
          <del>{l.from}</del> <ins>{l.name}</ins>
        </>
      )}
      {l.sub ? <span className="rv-dim">{l.sub}</span> : null}
    </>
  );
  const list = (
    <aside className="rv-changes rv-diag-changes" aria-label={rv('diagram.changes')}>
      <h4>{rv('diagram.changes')}</h4>
      {!item.before ? (
        <p className="rv-dim">{rv(item.beforeFreed ? 'earlier.freed' : 'state.new')}</p>
      ) : drawn.lost ? (
        <p className="rv-dim">{rv('diagram.beforeUnreadable')}</p>
      ) : drawn.lines.length === 0 ? (
        <p className="rv-dim">{rv('diagram.same')}</p>
      ) : (
        <ul>
          {drawn.lines.map((l) => {
            const { pin } = l;
            return (
              <li key={l.key} data-status={l.status}>
                {pin === undefined ? (
                  said(l)
                ) : (
                  <button
                    type="button"
                    onClick={() => review.pin(item, item.after, { t: 'node', node: pin })}
                    title={rv('diagram.node')}
                  >
                    {said(l)}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {review.notesOf(item).map((n, i) => {
        const earlier = n.evidence !== item.after.id;
        const { anchor } = n;
        // A node's place is the node, and so is that of a change proposed to one; anything else is
        // on the diagram as a whole.
        const proposal = anchor.t === 'proposal' ? anchor.proposal : undefined;
        const box =
          anchor.t === 'node'
            ? anchor.node
            : proposal && 'node' in proposal
              ? proposal.node
              : undefined;
        const changed = box === undefined ? item.change === 'changed' : !boxOf(box);
        return (
          <NoteRow
            key={n.id}
            number={i + 1}
            // A proposal with no words of the person's says what it asks for.
            text={n.text || (proposal ? proposalSay(proposal) : '')}
            earlier={earlier ? (n.round ?? item.priorRound ?? item.round - 1) : undefined}
            stale={earlier && changed}
          />
        );
      })}
    </aside>
  );

  const mk = (e: ReviewItem['after'], url: string, round: number): Src => ({
    src: url,
    name: e.filename,
    evidence: e,
    round,
  });
  return (
    <div className="rv-diagram" data-phone={review.phone ? 'true' : undefined}>
      <div className="rv-diagram-pic">
        <PictureView
          item={item}
          variants={[
            {
              key: 'mmd',
              label: item.title,
              // By its rounds; by «before» and «now» only when both came in the same one.
              ...(item.before && urls.before
                ? { before: mk(item.before, urls.before, item.priorRound ?? 0) }
                : {}),
              after: mk(item.after, urls.after, item.priorRound ? item.round : 0),
            },
          ]}
          anchorOf={anchorOf}
          anchorRect={anchorRect}
          quiet
          marksOwn
          start="one"
          compact={compact}
          // What is new or gone is already drawn so on the diagram.
        />
      </div>
      {list}
    </div>
  );
}
