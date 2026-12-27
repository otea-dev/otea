import {
  Component,
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { readDiagramDoc } from '../../../../../src/core/diagram.ts';
import { sinceFacts } from '../../../../../src/core/diagram-since.ts';
import { useFileUrl } from '../../../evidence-files.ts';
import { t } from '../../../i18n/i18n.ts';
import { ItemReview } from '../../evidence/item-evidence.ts';
import type { Rect } from '../../viewer/camera-math.ts';
import { useReview } from '../context.tsx';
import { addedNow, proposalSay } from '../diagram-say.ts';
import {
  blobOf,
  type ChangeLine,
  changeLines,
  changesOf,
  partOf,
  readDiagram,
  svgOf,
} from '../diagram-svg.ts';
import { earlierKey, fileRound, type ReviewItem } from '../model.ts';
import type { Anchor } from '../notes.ts';
import { useTexts } from '../use-text.ts';
import { rv } from '../words.ts';
import { mv } from '../words-media.ts';
import { CantShow, TooLarge, Unreadable } from './CantShow.tsx';
import { FileNotes, NoteRow } from './Notes.tsx';
import { PictureView, type Src } from './PictureView.tsx';

// A diagram at its best: drawn, never read as code, and looked at with the tools of a capture
// (zoom, side by side, slider, overlay, difference) beside a short list of what changed in its
// structure. A Mermaid flowchart is drawn here (the parser and layout are the product's); an SVG is
// the picture it is. A note goes on a node, by its label, or on a zone.

// The canvas, its layout library and its styles: fetched only when there is one to draw.
const DiagramLive = lazy(() => import('./DiagramLive.tsx'));
const Still = lazy(() => import('../../../diagram-live/Still.tsx'));

class Fallback extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onFail();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

// The same diagram under another name (src/core/pairing.ts paired them): said plainly.
export function Formerly({ item }: { item: ReviewItem }) {
  const was = item.before?.filename;
  return was === undefined || was === item.after.filename ? null : (
    <p className="rv-dim">{rv('diagram.formerly', { name: was })}</p>
  );
}

// `compact`: the still drawing alone, for a card among others.
export function DiagramView({ item, compact = false }: { item: ReviewItem; compact?: boolean }) {
  const review = useReview();
  const fileUrl = useFileUrl();
  const { roundOf } = useContext(ItemReview);
  // The new side's round, said when there are two to tell apart or the file is not this round's.
  const afterRound = item.outside || item.priorRound ? fileRound(item, roundOf) : undefined;
  const isSvg = /\.svg$/i.test(item.after.filename) || item.after.kind === 'image';
  const texts = useTexts(item.after, isSvg ? undefined : item.before);

  // What Otea reads is looked at on the canvas; the rest stays the still drawing, and so does
  // everything when the canvas could not be fetched.
  const [noCanvas, setNoCanvas] = useState(false);
  const live = useMemo(() => {
    if (isSvg || compact || noCanvas || texts.status !== 'ready') return undefined;
    const read = readDiagramDoc(texts.after, item.after.filename);
    return read.ok ? read.doc : undefined;
  }, [isSvg, compact, noCanvas, texts, item.after.filename]);

  // A card draws a flow itself; a sequence, a timeline and a comparison are no flow, so theirs is
  // the canvas's own still picture.
  const form = useMemo(() => {
    if (isSvg || !compact || texts.status !== 'ready') return undefined;
    const now = readDiagramDoc(texts.after, item.after.filename);
    if (!now.ok || !now.doc.view) return undefined;
    const named = item.before?.filename ?? item.after.filename;
    const was = texts.before === undefined ? undefined : readDiagramDoc(texts.before, named);
    return { doc: now.doc, before: was?.ok ? was.doc : undefined };
  }, [isSvg, compact, texts, item.after.filename, item.before?.filename]);

  // A card's picture plays nothing: it says there is a story, and opens it.
  const steps = useMemo(() => {
    if (isSvg || !compact || texts.status !== 'ready') return 0;
    const now = readDiagramDoc(texts.after, item.after.filename);
    return now.ok ? (now.doc.story?.length ?? 0) : 0;
  }, [isSvg, compact, texts, item.after.filename]);

  // Whether the card's room cuts it, across or down: said, as for a flow drawn in part.
  const [room, setRoom] = useState<HTMLElement | null>(null);
  const [cut, setCut] = useState(false);
  useEffect(() => {
    if (!room) return;
    const measure = () =>
      setCut(room.scrollWidth > room.clientWidth + 1 || room.scrollHeight > room.clientHeight + 1);
    const watch = new ResizeObserver(measure);
    watch.observe(room);
    return () => watch.disconnect();
  }, [room]);

  const drawn = useMemo(() => {
    if (isSvg || live || texts.status !== 'ready') return null;
    const now = readDiagram(texts.after);
    const was = texts.before === undefined ? undefined : readDiagram(texts.before);
    if ('error' in now) return { error: now.error } as const;
    const wasOk = was && !('error' in was) ? was : undefined;
    // Read by its own name: the earlier file may have been in the other format.
    const named = item.before?.filename ?? item.after.filename;
    const then = wasOk ? readDiagramDoc(texts.before as string, named) : undefined;
    const read = readDiagramDoc(texts.after, item.after.filename);
    const doc = read.ok ? read.doc : undefined;
    // A box that only got another id is the same one, as `otea show` and the canvas say: the
    // earlier round is read with it under the new id.
    const since = then?.ok && doc ? sinceFacts(then.doc, doc) : undefined;
    const renamed = new Map(since?.followed.map(({ from, to }) => [from, to]));
    const newId = (id: string) => renamed.get(id) ?? id;
    const changes = changesOf(
      wasOk && {
        ...wasOk.diagram,
        nodes: wasOk.diagram.nodes.map((n) => ({ ...n, id: newId(n.id) })),
        edges: wasOk.diagram.edges.map((e) => ({ ...e, from: newId(e.from), to: newId(e.to) })),
      },
      now.diagram,
    );
    const added = new Set(
      now.diagram.nodes.filter((n) => changes.nodesAdded.includes(n.title)).map((n) => n.id),
    );
    const gone = new Set(
      wasOk?.diagram.nodes.filter((n) => changes.nodesRemoved.includes(n.title)).map((n) => n.id),
    );
    const edgeKey = (e: { from: string; to: string }) => `${e.from}->${e.to}`;
    // The earlier picture is drawn with its own ids, compared by the new ones.
    const wasKey = (e: { from: string; to: string }) => `${newId(e.from)}->${newId(e.to)}`;
    const wasEdges = new Set(wasOk?.diagram.edges.map(wasKey));
    const nowEdges = new Set(now.diagram.edges.map(edgeKey));
    const edgesGone = wasOk?.diagram.edges.filter((e) => !nowEdges.has(wasKey(e))).map(edgeKey);
    const marks = {
      after: {
        added,
        edgesAdded: new Set([...nowEdges].filter((k) => wasOk && !wasEdges.has(k))),
      },
      before: { gone, edgesGone: new Set(edgesGone) },
    };
    // An earlier diagram that cannot be read says nothing of what changed: never «no change».
    const lost = !!was && 'error' in was;
    const lines = since && doc ? changeLines(since.was, doc) : [];
    // The boxes of the lines as the earlier picture calls them.
    const oldId = new Map([...renamed].map(([from, to]) => [to, from]));
    return { now, was: wasOk, doc, marks, lines, lost, oldId } as const;
  }, [isSvg, texts, live, item.after.filename, item.before?.filename]);

  // How wide a card draws it: what does not read whole there is shown in part.
  const [box, setBox] = useState<HTMLElement | null>(null);
  const [wide, setWide] = useState<number>();
  useLayoutEffect(() => {
    if (!box) return;
    // The picture's padding is not its own; where nothing is laid out, a phone's card.
    const measure = () => setWide(box.clientWidth > 16 ? box.clientWidth - 16 : 356);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [box]);

  // The pictures, as addresses that live as long as the view.
  const urls = useMemo(() => {
    if (!drawn || 'error' in drawn || (compact && wide === undefined)) return null;
    const at = drawn.lines.flatMap((l) => l.at ?? []);
    const picture = (read: typeof drawn.now, marks: Parameters<typeof svgOf>[1], ids = at) => {
      const part = compact ? partOf(read.drawing, ids, wide as number) : undefined;
      const total = read.drawing.nodes.length;
      return {
        src: blobOf(svgOf(read.drawing, marks, part)),
        part,
        ...(part ? { said: rv('diagram.part', { count: total }) } : {}),
      };
    };
    return {
      after: picture(drawn.now, drawn.marks.after),
      before: drawn.was
        ? picture(
            drawn.was,
            drawn.marks.before,
            at.map((id) => drawn.oldId.get(id) ?? id),
          )
        : undefined,
    };
  }, [drawn, compact, wide]);
  useEffect(
    () => () => {
      if (urls) {
        URL.revokeObjectURL(urls.after.src);
        if (urls.before) URL.revokeObjectURL(urls.before.src);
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
        ? rv(earlierKey(item))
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
            after: src(item.after, afterRound) as Src,
          },
        ]}
      />
    );
  }
  if (texts.status === 'large')
    return (
      <>
        <FileNotes item={item} failed />
        <TooLarge after={item.after} before={item.before} />
      </>
    );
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
      <Fallback onFail={() => setNoCanvas(true)}>
        <Suspense fallback={<p className="rv-wait">{rv('opening')}</p>}>
          <DiagramLive item={item} doc={live} />
        </Suspense>
      </Fallback>
    );
  if (!drawn || 'error' in drawn)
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
  // Where the picture starts, when it is a part.
  const from = urls?.after.part ?? { x: 0, y: 0 };
  const anchorOf = (rect: Rect): Anchor | undefined => {
    const x = rect.x + from.x;
    const y = rect.y + from.y;
    const hit = nodes.find(
      (n) => x >= n.x - 6 && x <= n.x + n.w + 6 && y >= n.y - 6 && y <= n.y + n.h + 6,
    );
    return hit ? { t: 'node', node: hit.title } : undefined;
  };
  // A note names its box by the id, or by the title one was pinned on.
  const boxOf = (node: string) =>
    nodes.find((n) => n.id === node) ?? nodes.find((n) => n.title === node);
  const anchorRect = (a: Anchor): Rect | undefined => {
    if (a.t !== 'node') return undefined;
    const n = boxOf(a.node);
    if (!n) return undefined;
    // A box outside the part drawn has its note in the list alone.
    const part = urls?.after.part;
    const inside = (v: number, at: number, long: number) => v >= at && v <= at + long;
    if (part && !(inside(n.x + n.w / 2, part.x, part.w) && inside(n.y + n.h / 2, part.y, part.h)))
      return undefined;
    return { x: n.x - from.x, y: n.y - from.y, w: n.w, h: n.h };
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
      <Formerly item={item} />
      {!item.before ? (
        <p className="rv-dim">{rv(earlierKey(item))}</p>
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
        // An addition is judged by whether it is there now, once the diagram is read.
        const added =
          earlier && proposal && drawn && !('error' in drawn) && drawn.doc
            ? addedNow(proposal, drawn.doc)
            : undefined;
        return (
          <NoteRow
            key={n.id}
            number={i + 1}
            // A proposal with no words of the person's says what it asks for.
            text={n.text || (proposal ? proposalSay(proposal) : '')}
            earlier={earlier ? (n.round ?? item.priorRound ?? item.round - 1) : undefined}
            stale={earlier && added === undefined && changed}
            there={!!added}
          />
        );
      })}
    </aside>
  );

  const mk = (
    e: ReviewItem['after'],
    { src, said }: { src: string; said?: string },
    round: number,
  ): Src => ({ src, name: e.filename, evidence: e, round, ...(said ? { said } : {}) });
  return (
    <div className="rv-diagram" data-phone={review.phone ? 'true' : undefined}>
      {noCanvas ? (
        <p className="rv-dim" role="status">
          {rv('diagram.noCanvas')}
        </p>
      ) : null}
      <div ref={setBox} className="rv-diagram-pic">
        {form ? (
          <div className="rv-card-pic">
            {cut ? (
              <p className="rv-card-said">{rv('diagram.part', { count: form.doc.nodes.length })}</p>
            ) : null}
            {/* A tap on the picture opens it too; «Abrir» is the control. */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: the button below does the same */}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: as above */}
            <div className="rv-card-form" ref={setRoom} onClick={() => review.openFull?.(item)}>
              <Suspense fallback={<span className="rv-wait">{rv('opening')}</span>}>
                <Still
                  item={item.after.itemId}
                  file={item.after.filename}
                  doc={form.doc}
                  before={form.before}
                  // Read as a part, as a flow's card is, rather than whole and unreadable.
                  readable
                />
              </Suspense>
            </div>
            <div className="rv-card-float">
              <button
                type="button"
                className="rv-card-open"
                onClick={() => review.openFull?.(item)}
              >
                {mv('phone.open')}
              </button>
            </div>
          </div>
        ) : urls ? (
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
                after: mk(item.after, urls.after, afterRound ?? 0),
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
        ) : null}
      </div>
      {steps ? (
        <button type="button" className="dg-story t-cap" onClick={() => review.openFull?.(item)}>
          {t('live.story.has', { count: steps })}
        </button>
      ) : null}
      {list}
    </div>
  );
}
