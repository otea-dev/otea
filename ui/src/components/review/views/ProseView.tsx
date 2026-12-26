import { createElement, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { readDiff, unifiedOf } from '../code-diff.ts';
import { useReview } from '../context.tsx';
import { earlierKey, type ReviewItem } from '../model.ts';
import type { Anchor, ReviewNote } from '../notes.ts';
import { type MdNode, type ProseBlock, redline } from '../redline.ts';
import { textPlace } from '../stale.ts';
import { useTexts } from '../use-text.ts';
import { Lazy } from '../window-list.tsx';
import { rv } from '../words.ts';
import { cw } from '../words-code.ts';
import { TooLarge, Unreadable } from './CantShow.tsx';
import { FileNotes, NoteRow } from './Notes.tsx';
import { Said } from './Said.tsx';

// Prose at its best: the document as it reads, with what changed marked inside its own headings,
// lists, tables, code and links, a clean final one tap away, and the source. A note goes on a
// paragraph, one that was removed too, or on the phrase that is selected.

type Way = 'redline' | 'clean' | 'source';
type TextAnchor = Extract<Anchor, { t: 'text' }>;
// Where a phrase or a paragraph stands: a block of the new document, or one that was removed (by
// its place in the redline).
type Spot = { block: number; removed?: number; stale: boolean };
type Placed = Spot & { note: ReviewNote; earlier: boolean };
const CHUNK = 30;
const QUOTE = 200;

// Boxes a screen reader's word can stand in; a list or a row hands it to what it holds.
const SAYS = /^(ins|del|li|td|th|p|h\d|pre|blockquote|#inline)$/;
const HANDS_ON = /^(ul|ol|table|thead|tbody|tr)$/;

// The tree drawn as elements of its own: nothing of the document is ever set as HTML. In the clean
// view what left is not drawn and what came carries no mark.
function draw(node: MdNode | string, clean: boolean, key: number): ReactNode {
  if (typeof node === 'string') return node;
  const mark = node.attrs['data-mark'];
  if (clean && (node.tag === 'del' || mark === 'del')) return null;
  const own = node.tag === 'ins' || node.tag === 'del' ? node.tag : undefined;
  const say = own ?? mark ?? node.attrs['data-say'];
  const handed = say !== undefined && HANDS_ON.test(node.tag);
  const kids = node.kids.map((kid, i) =>
    draw(
      handed && typeof kid !== 'string'
        ? { ...kid, attrs: { ...kid.attrs, 'data-say': say } }
        : kid,
      clean,
      i,
    ),
  );
  if (!clean && say && SAYS.test(node.tag))
    kids.unshift(<Said key="said" what={say === 'ins' ? 'added' : 'removed'} />);
  if (node.tag === '#inline' || (clean && node.tag === 'ins')) return <span key={key}>{kids}</span>;
  if (node.tag === 'img')
    return (
      <span key={key} className="rv-img">
        ▢ {kids}
      </span>
    );
  if (node.tag === 'br' || node.tag === 'hr') return createElement(node.tag, { key });
  const { href, start, align, class: cls } = node.attrs;
  const element = createElement(
    node.tag,
    {
      key,
      ...(href ? { href, target: '_blank', rel: 'noopener noreferrer', title: href } : {}),
      ...(start ? { start: Number(start) } : {}),
      ...(align ? { style: { textAlign: align } } : {}),
      ...(cls ? { className: cls } : {}),
      ...(mark && !clean ? { 'data-mark': mark } : {}),
    },
    ...kids,
  );
  return node.tag === 'table' ? (
    <div key={key} className="md-table">
      {element}
    </div>
  ) : (
    element
  );
}

// What is selected, without what left the document and without what Otea wrote around it.
function selected(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? '';
  const element = node.nodeType === 1 ? (node as Element) : undefined;
  if (element?.matches('del, [data-mark="del"], .visually-hidden, button, .rv-noterow, .rv-tag'))
    return '';
  const inner = [...node.childNodes].map(selected).join('');
  return element && /^(P|LI|TR|TD|TH|H\d|PRE|BLOCKQUOTE|DIV)$/.test(element.tagName)
    ? ` ${inner} `
    : inner;
}

export function ProseView({ item }: { item: ReviewItem }) {
  const review = useReview();
  const texts = useTexts(item.after, item.before);
  const [way, setWay] = useState<Way>('redline');
  const [floating, setFloating] = useState<{
    x: number;
    y: number;
    block: number;
    quote: string;
    removed: boolean;
  } | null>(null);
  const [target, setTarget] = useState<Spot | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const ready = texts.status === 'ready' ? texts : undefined;
  const hasBefore = ready?.before !== undefined;
  const diff = useMemo(() => (ready ? redline(ready.before, ready.after) : null), [ready]);
  const notes = review.notesOf(item);
  const prior = item.priorRound ?? item.round - 1;

  // The plain text of each block of the new document, by its place.
  const now = useMemo(
    () => (diff ? diff.blocks.filter((b) => b.kind !== 'removed').map((b) => b.text) : []),
    [diff],
  );
  const changed = diff ? diff.blocks.filter((b) => b.kind !== 'same').length : 0;
  // Something the view cannot mark (an address of a reference) can change with every block as was.
  const differs = !!ready && ready.before !== undefined && ready.before !== ready.after;
  const rounded = diff ? Math.round(diff.changedShare * 100) : 0;
  const share = rounded === 0 && differs ? '<1' : String(rounded);
  // With nothing to set it against: freed or changed, it is not new.
  const alone = rv(earlierKey(item));
  // One idea for the rail; «sin cambios» only of the same bytes' words, never of what is not drawn.
  const label = !diff
    ? ''
    : !hasBefore
      ? alone
      : changed === 0 && !differs
        ? rv('state.same')
        : rounded < 1
          ? rv('prose.little')
          : rv('diff.share', { share: rounded });
  useEffect(() => {
    // Also an empty one: it takes back what was said before the hand-in was read.
    if (diff) review.size(item, label);
  }, [diff, label, item, review]);
  // Drawn: the file counts as seen if it stands.
  const { showing } = review;
  const drawn = texts.status === 'ready' && !!diff;
  useEffect(() => (drawn ? showing(item.after.id) : undefined), [drawn, showing, item.after.id]);

  // A quote the new document no longer holds may be of a paragraph that left: it stands there.
  const where = (anchor: TextAnchor, earlier: boolean): Spot => {
    // Written on a paragraph already gone, in a round before: unchanged while it stays gone.
    if (anchor.removed && earlier) return textPlace(now, anchor);
    const { removed: _was, ...quoted } = anchor;
    const at = textPlace(now, quoted, earlier ? diff?.was : undefined);
    if (!at.stale && !anchor.removed) return at;
    const removed =
      diff?.blocks.findIndex(
        (b) => b.kind === 'removed' && !textPlace([b.text], { ...quoted, block: 0 }).stale,
      ) ?? -1;
    return removed < 0
      ? { block: at.block, stale: earlier }
      : { block: at.block, removed, stale: earlier };
  };
  const placed: Placed[] = notes.flatMap((note) => {
    if (note.anchor.t !== 'text') return [];
    const earlier = note.evidence !== item.after.id;
    return [{ note, earlier, ...where(note.anchor, earlier) }];
  });
  const selector = (spot: Spot) =>
    spot.removed === undefined
      ? `[data-block="${spot.block}"]`
      : `[data-removed="${spot.removed}"]`;

  const show = (spot: Spot) => {
    setWay((was) =>
      was === 'source' || (was === 'clean' && spot.removed !== undefined) ? 'redline' : was,
    );
    setTarget(spot);
  };
  // A note asked for from the list, or a place cited on the page, is brought into sight.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new ask moves the view
  useEffect(() => {
    const found = placed.find((p) => p.note.id === review.focus?.note);
    if (found) return show(found);
    const asked = review.focus?.anchor;
    if (asked?.t === 'text' && diff) show(where(asked, false));
  }, [review.focus, diff]);
  useEffect(() => {
    if (!target) return;
    const frame = requestAnimationFrame(() =>
      root.current?.querySelector(selector(target))?.scrollIntoView?.({ block: 'center' }),
    );
    return () => cancelAnimationFrame(frame);
  });

  if (texts.status === 'large')
    return (
      <>
        <FileNotes item={item} failed />
        <TooLarge after={item.after} before={item.before} />
      </>
    );
  if (texts.status === 'failed')
    return (
      <>
        <FileNotes item={item} failed />
        <Unreadable file={item.after.id} name={item.after.filename} onRetry={texts.retry} />
      </>
    );
  if (!ready || !diff)
    return (
      <p className="rv-wait" role="status">
        {rv('opening')}
      </p>
    );

  // `removed`: the paragraph is one this round took out, and whoever reads the note is told so.
  const noteBlock = (block: number, text: string, removed: boolean) =>
    review.pin(item, item.after, {
      t: 'text',
      block,
      quote: text.replace(/\s+/g, ' ').trim().slice(0, QUOTE),
      ...(removed ? { removed: true as const } : {}),
    });

  const onSelect = () => {
    const s = window.getSelection();
    if (!s || s.rangeCount === 0 || s.isCollapsed) return setFloating(null);
    const range = s.getRangeAt(0);
    const from = range.commonAncestorContainer;
    const element = from instanceof Element ? from : from.parentElement;
    const start = s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement;
    const el = start?.closest<HTMLElement>('[data-block], [data-removed]');
    if (!el) return setFloating(null);
    const gone = el.dataset.removed;
    // Inside words that left a paragraph that stayed, there is nothing of the document to note.
    const inside = gone === undefined && element?.closest('del, [data-mark="del"]');
    const text = inside ? '' : selected(range.cloneContents()).replace(/\s+/g, ' ').trim();
    if (text.length < 3) return setFloating(null);
    const r = range.getBoundingClientRect?.();
    setFloating({
      x: r ? r.left + r.width / 2 : 0,
      y: r?.top ?? 0,
      block: Number(el.dataset.block ?? diff.blocks[Number(gone)]?.at),
      quote: text.slice(0, QUOTE),
      removed: gone !== undefined,
    });
  };

  const clean = way === 'clean';
  const blocks = diff.blocks.flatMap((b, i) => (clean && b.kind === 'removed' ? [] : [{ b, i }]));
  const chunks: { b: ProseBlock; i: number }[][] = [];
  for (let i = 0; i < blocks.length; i += CHUNK) chunks.push(blocks.slice(i, i + CHUNK));
  const draft =
    review.draft?.item === item.key && review.draft.anchor.t === 'text'
      ? where(review.draft.anchor, false)
      : undefined;
  const holds = (spot: Spot, b: ProseBlock, i: number) =>
    b.kind === 'removed' ? spot.removed === i : spot.removed === undefined && spot.block === b.at;

  const block = ({ b, i }: { b: ProseBlock; i: number }) => {
    const kind = hasBefore ? b.kind : 'same';
    const gone = b.kind === 'removed';
    const mine = placed.filter((p) => holds(p, b, i));
    const drafted = !!draft && holds(draft, b, i);
    return (
      <div
        key={i}
        className="rv-block"
        data-block={gone ? undefined : b.at}
        data-removed={gone ? i : undefined}
        data-kind={kind}
        data-noted={mine.length > 0 || drafted ? 'true' : undefined}
      >
        <button
          type="button"
          className="rv-plus"
          aria-label={gone ? cw('prose.noteRemoved') : cw('prose.note.on', { n: b.at + 1 })}
          title={gone ? cw('prose.noteRemoved') : rv('prose.note')}
          onClick={() => noteBlock(b.at, b.text, gone)}
        >
          +
        </button>
        <div className="rv-md">{draw(b.node, clean || !hasBefore, 0)}</div>
        {!clean && kind === 'added' ? (
          <em className="rv-tag" data-k="add">
            {rv('prose.added')}
          </em>
        ) : null}
        {!clean && kind === 'removed' ? (
          <em className="rv-tag" data-k="del">
            {rv('prose.removed')}
          </em>
        ) : null}
        {mine.map((p) => (
          <NoteRow
            key={p.note.id}
            number={notes.indexOf(p.note) + 1}
            text={p.note.text}
            earlier={p.earlier ? (p.note.round ?? prior) : undefined}
            stale={p.stale}
          />
        ))}
      </div>
    );
  };

  // Every note of an earlier round is said at the top too; in the clean view, so are the ones on a
  // paragraph that view does not draw.
  const apart = placed.filter((p) => p.earlier || (clean && p.removed !== undefined));

  return (
    <div
      className="rv-prose"
      ref={root}
      data-way={way}
      data-phone={review.phone ? 'true' : undefined}
    >
      <div className="rv-bar">
        <span className="rv-sum">
          <b>
            {!hasBefore
              ? alone
              : differs && changed === 0
                ? cw('prose.hidden')
                : cw('prose.changedShare', { share })}
          </b>
        </span>
        <fieldset className="vw-mini rv-seg" aria-label={cw('prose.view')}>
          {(hasBefore
            ? (['redline', 'clean', 'source'] as const)
            : (['clean', 'source'] as const)
          ).map((w) => (
            <button
              key={w}
              type="button"
              aria-pressed={hasBefore ? way === w : (way === 'source') === (w === 'source')}
              onClick={() => {
                setTarget(null);
                setWay(w);
              }}
            >
              {rv(`prose.${w}`)}
            </button>
          ))}
        </fieldset>
      </div>
      <FileNotes item={item} />
      {apart.length > 0 ? (
        <div className="rv-datanotes">
          {apart.map((p) => (
            <NoteRow
              key={p.note.id}
              number={notes.indexOf(p.note) + 1}
              text={p.note.text}
              earlier={p.earlier ? (p.note.round ?? prior) : undefined}
              stale={p.stale}
              onShow={() => show(p)}
            />
          ))}
        </div>
      ) : null}
      {way === 'source' ? (
        <Source name={item.after.filename} before={ready.before} after={ready.after} />
      ) : (
        <article className="rv-doc" onMouseUp={onSelect} onKeyUp={onSelect}>
          {chunks.map((chunk, c) => (
            <Lazy
              // biome-ignore lint/suspicious/noArrayIndexKey: chunks are positions
              key={`${way}:${c}`}
              eager={c === 0 || (!!target && chunk.some(({ b, i }) => holds(target, b, i)))}
              estimate={chunk.length * 70}
            >
              {() => chunk.map(block)}
            </Lazy>
          ))}
        </article>
      )}
      {floating ? (
        <button
          type="button"
          className="btn primary sm rv-float vw-ui"
          style={{ left: floating.x, top: floating.y }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            noteBlock(floating.block, floating.quote, floating.removed);
            window.getSelection()?.removeAllRanges();
            setFloating(null);
          }}
        >
          {rv('prose.noteSelection')}
        </button>
      ) : null}
    </div>
  );
}

// The Markdown itself, its changed lines marked.
function Source({
  name,
  before,
  after,
}: {
  name: string;
  before: string | undefined;
  after: string;
}) {
  const lines = useMemo(() => {
    // A file that did not change has no diff: its lines are all shown as they are.
    const file = before === after ? undefined : readDiff(unifiedOf(name, before, after)).files[0];
    const all = after.replace(/\n$/, '').split('\n');
    const out: { key: string; kind: string; n: number; text: string }[] = [];
    let next = 1;
    const plain = (to: number) => {
      for (; next < to; next++)
        out.push({ key: `n${next}`, kind: 'ctx', n: next, text: all[next - 1] ?? '' });
    };
    for (const hunk of file?.hunks ?? [])
      for (const l of hunk.lines) {
        if (l.kind === 'del')
          out.push({ key: `o${l.old}`, kind: 'del', n: l.old ?? 0, text: l.text });
        else if (l.new !== undefined) {
          plain(l.new);
          out.push({ key: `n${l.new}`, kind: l.kind, n: l.new, text: l.text });
          next = l.new + 1;
        }
      }
    plain(all.length + 1);
    return out;
  }, [name, before, after]);
  const chunks: (typeof lines)[] = [];
  for (let i = 0; i < lines.length; i += 100) chunks.push(lines.slice(i, i + 100));
  return (
    <div className="rv-lines rv-source">
      {chunks.map((chunk, c) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: chunks are positions
        <Lazy key={c} eager={c === 0} estimate={chunk.length * 20}>
          {() =>
            chunk.map((l) => (
              <div key={l.key} className="rv-ln" data-kind={l.kind}>
                <span className="rv-num">{l.n}</span>
                <span className="rv-sign" aria-hidden="true">
                  {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}
                </span>
                <code>
                  {l.kind === 'add' ? <Said what="added" /> : null}
                  {l.kind === 'del' ? <Said what="removed" /> : null}
                  {l.text || ' '}
                </code>
              </div>
            ))
          }
        </Lazy>
      ))}
    </div>
  );
}
