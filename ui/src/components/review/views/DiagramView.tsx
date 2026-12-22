import { lazy, Suspense, useEffect, useMemo } from 'react';
import { readDiagramDoc } from '../../../../../src/core/diagram.ts';
import { useFileUrl } from '../../../evidence-files.ts';
import type { Rect } from '../../viewer/camera-math.ts';
import { useReview } from '../context.tsx';
import { blobOf, changesOf, readDiagram, svgOf } from '../diagram-svg.ts';
import type { ReviewItem } from '../model.ts';
import type { Anchor } from '../notes.ts';
import { useTexts } from '../use-text.ts';
import { rv } from '../words.ts';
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
    return { now, changes, afterSvg, beforeSvg, lost } as const;
  }, [isSvg, texts, live]);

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
    const c = drawn.changes;
    const n = c.nodesAdded.length + c.nodesRemoved.length + c.nodesRenamed.length;
    const e = c.edgesAdded.length + c.edgesRemoved.length;
    // One idea: the pieces, or the connections when no piece changed.
    const pieces =
      c.nodesAdded.length === n
        ? 'diagram.newPieces'
        : c.nodesRemoved.length === n
          ? 'diagram.gonePieces'
          : 'diagram.pieces';
    review.size(
      item,
      !item.before
        ? rv(item.beforeFreed ? 'earlier.freed' : 'state.new')
        : n + e === 0
          ? rv('diagram.same')
          : n > 0
            ? rv(pieces, { count: n })
            : rv('diagram.links', { count: e }),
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
        variants={[
          {
            key: 'svg',
            label: item.title,
            ...(item.before ? { before: src(item.before, item.priorRound) as Src } : {}),
            after: src(item.after, item.round) as Src,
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
        <p className="rv-wait">{rv('failed')}</p>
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
        <div className="rv-wait">
          <p>{rv('diagram.unreadable')}</p>
          {drawn && 'error' in drawn ? <code>{drawn.error}</code> : null}
        </div>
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
  const c = drawn.changes;
  const nothing =
    !c.nodesAdded.length &&
    !c.nodesRemoved.length &&
    !c.nodesRenamed.length &&
    !c.edgesAdded.length &&
    !c.edgesRemoved.length;
  const list = (
    <aside className="rv-changes rv-diag-changes" aria-label={rv('diagram.changes')}>
      <h4>{rv('diagram.changes')}</h4>
      {!item.before ? (
        <p className="rv-dim">{rv(item.beforeFreed ? 'earlier.freed' : 'state.new')}</p>
      ) : drawn.lost ? (
        <p className="rv-dim">{rv('diagram.beforeUnreadable')}</p>
      ) : nothing ? (
        <p className="rv-dim">{rv('diagram.same')}</p>
      ) : (
        <ul>
          {c.nodesAdded.map((t) => (
            <li key={`na${t}`} data-status="add">
              <button
                type="button"
                onClick={() => review.pin(item, item.after, { t: 'node', node: t })}
                title={rv('diagram.node')}
              >
                <span className="rv-sign" aria-hidden="true">
                  +
                </span>
                <span>{rv('diagram.nodeAdded')}</span> <b>{t}</b>
              </button>
            </li>
          ))}
          {c.nodesRemoved.map((t) => (
            <li key={`nr${t}`} data-status="remove">
              <span className="rv-sign" aria-hidden="true">
                −
              </span>
              <span>{rv('diagram.nodeRemoved')}</span> <b>{t}</b>
            </li>
          ))}
          {c.nodesRenamed.map((r) => (
            <li key={`nn${r.to}`} data-status="change">
              <button
                type="button"
                onClick={() => review.pin(item, item.after, { t: 'node', node: r.to })}
              >
                <span className="rv-sign" aria-hidden="true">
                  ~
                </span>
                <del>{r.from}</del> <ins>{r.to}</ins>
              </button>
            </li>
          ))}
          {c.edgesAdded.map((t) => (
            <li key={`ea${t}`} data-status="add">
              <span className="rv-sign" aria-hidden="true">
                +
              </span>
              <span>{rv('diagram.edgeAdded')}</span> <b>{t}</b>
            </li>
          ))}
          {c.edgesRemoved.map((t) => (
            <li key={`er${t}`} data-status="remove">
              <span className="rv-sign" aria-hidden="true">
                −
              </span>
              <span>{rv('diagram.edgeRemoved')}</span> <b>{t}</b>
            </li>
          ))}
        </ul>
      )}
      {review.notesOf(item).map((n, i) => {
        const earlier = n.evidence !== item.after.id;
        const { anchor } = n;
        // A node's place is the node; anything else is on the diagram as a whole.
        const changed = anchor.t === 'node' ? !boxOf(anchor.node) : item.change === 'changed';
        return (
          <NoteRow
            key={n.id}
            number={i + 1}
            text={n.text}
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
              ...(item.before && urls.before ? { before: mk(item.before, urls.before, 0) } : {}),
              after: mk(item.after, urls.after, 0),
            },
          ]}
          anchorOf={anchorOf}
          anchorRect={anchorRect}
          quiet
          start="one"
        />
      </div>
      {list}
    </div>
  );
}
