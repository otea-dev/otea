import {
  Component,
  lazy,
  type ReactNode,
  Suspense,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { readDiagramDoc } from '../../../../../src/core/diagram.ts';
import { sinceFacts } from '../../../../../src/core/diagram-since.ts';
import { useFileUrl } from '../../../evidence-files.ts';
import { t } from '../../../i18n/i18n.ts';
import { ItemReview } from '../../evidence/item-evidence.ts';
import { useReview } from '../context.tsx';
import { type ChangeLine, changeLines } from '../diagram-changes.ts';
import { addedNow, proposalSay } from '../diagram-say.ts';
import { earlierKey, fileRound, type ReviewItem } from '../model.ts';
import { useTexts } from '../use-text.ts';
import { rv } from '../words.ts';
import { mv } from '../words-media.ts';
import { CantShow, TooLarge, Unreadable } from './CantShow.tsx';
import { FileNotes, NoteRow } from './Notes.tsx';
import { PictureView, type Src } from './PictureView.tsx';

// A diagram at its best: drawn, never read as code, beside a short list of what changed in its
// structure. What Otea reads (its own JSON and Mermaid flowcharts) is the canvas, or its still
// picture on a card; an SVG is the picture it is. A note goes on a node, by its label, or on a zone.

// The canvas, its layout library and its styles: fetched only when there is one to draw.
const DiagramLive = lazy(() => import('./DiagramLive.tsx'));
const Still = lazy(() => import('../../../diagram-live/Still.tsx'));

// What the card leaves a picture: the screen less the bar, the card's head and actions, the line
// that says only a part shows and the buttons under it.
const cardRoom = () => Math.max(260, Math.min(640, window.innerHeight - 420));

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

  const read = useMemo(() => {
    if (isSvg || texts.status !== 'ready') return undefined;
    const now = readDiagramDoc(texts.after, item.after.filename);
    // Read by its own name: the earlier file may have been in the other format.
    const named = item.before?.filename ?? item.after.filename;
    const was = texts.before === undefined ? undefined : readDiagramDoc(texts.before, named);
    return { now, was };
  }, [isSvg, texts, item.after.filename, item.before?.filename]);
  const doc = read?.now.ok ? read.now.doc : undefined;
  const before = read?.was?.ok ? read.was.doc : undefined;

  // A card, and a page whose canvas could not be fetched, draw its still picture.
  const [noCanvas, setNoCanvas] = useState(false);
  const [noStill, setNoStill] = useState(false);
  const live = !compact && !noCanvas ? doc : undefined;

  const changed = useMemo(() => {
    // A box that only got another id is the same one, as `otea show` and the canvas say.
    const lines = before && doc ? changeLines(sinceFacts(before, doc).was, doc) : [];
    // An earlier diagram that cannot be read says nothing of what changed: never «no change».
    return { lines, lost: !!read?.was && !read.was.ok };
  }, [read, before, doc]);

  // The size, for the rail; the canvas says its own.
  useEffect(() => {
    if (!doc || live || changed.lost) return;
    const count = changed.lines.length;
    review.size(
      item,
      !item.before
        ? rv(earlierKey(item))
        : count === 0
          ? rv('diagram.same')
          : t('live.changes', { count }),
    );
  }, [doc, live, changed, item, review]);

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
  const cantShow = (why: string) => (
    <>
      <FileNotes item={item} failed />
      <CantShow kind="other" file={item.after.id} title={rv('diagram.unreadable')} why={why} />
    </>
  );
  if (!doc) return cantShow(read?.now.ok === false ? read.now.why : '');

  const boxOf = (node: string) =>
    doc.nodes.find((n) => n.id === node) ?? doc.nodes.find((n) => n.label === node);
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
      ) : changed.lost ? (
        <p className="rv-dim">{rv('diagram.beforeUnreadable')}</p>
      ) : changed.lines.length === 0 ? (
        <p className="rv-dim">{rv('diagram.same')}</p>
      ) : (
        <ul>
          {changed.lines.map((l) => {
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
        const moved = box === undefined ? item.change === 'changed' : !boxOf(box);
        // An addition is judged by whether it is there now.
        const added = earlier && proposal ? addedNow(proposal, doc) : undefined;
        return (
          <NoteRow
            key={n.id}
            number={i + 1}
            // A proposal with no words of the person's says what it asks for.
            text={n.text || (proposal ? proposalSay(proposal) : '')}
            earlier={earlier ? (n.round ?? item.priorRound ?? item.round - 1) : undefined}
            stale={earlier && added === undefined && moved}
            there={!!added}
          />
        );
      })}
    </aside>
  );

  // A card's picture plays nothing: it says there is a story, and opens it.
  const steps = compact ? (doc.story?.length ?? 0) : 0;
  return (
    <div className="rv-diagram" data-phone={review.phone ? 'true' : undefined}>
      {noCanvas || noStill ? (
        <p className="rv-dim" role="status">
          {rv(noStill ? 'diagram.noDrawing' : 'diagram.noCanvas')}
        </p>
      ) : null}
      <div className="rv-diagram-pic">
        <div className="rv-card-pic">
          {/* A tap on the picture opens it too; «Abrir» is the control. */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: the button below does the same */}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: as above */}
          <div className="rv-card-form" onClick={() => review.openFull?.(item)}>
            <Fallback onFail={() => setNoStill(true)}>
              <Suspense fallback={<span className="rv-wait">{rv('opening')}</span>}>
                <Still
                  item={item.after.itemId}
                  file={item.after.filename}
                  doc={doc}
                  before={before}
                  tall={cardRoom()}
                  onMore={() => review.openFull?.(item)}
                />
              </Suspense>
            </Fallback>
          </div>
          {/* In a row of their own under the drawing, so both are whole above the actions. */}
          <div className="rv-card-float">
            {steps ? (
              <button
                type="button"
                className="rv-card-open"
                onClick={() => review.openFull?.(item)}
              >
                {t('live.story.play')}
              </button>
            ) : null}
            <button type="button" className="rv-card-open" onClick={() => review.openFull?.(item)}>
              {mv('phone.open')}
            </button>
          </div>
        </div>
      </div>
      {list}
    </div>
  );
}
