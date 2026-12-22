import { createElement, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { readDiff, unifiedOf } from '../code-diff.ts';
import { useReview } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import type { ReviewNote } from '../notes.ts';
import { type MdNode, type ProseBlock, redline } from '../redline.ts';
import { textPlace } from '../stale.ts';
import { useTexts } from '../use-text.ts';
import { Lazy } from '../window-list.tsx';
import { rv } from '../words.ts';
import { cw } from '../words-code.ts';
import { NoteRow } from './Notes.tsx';

// Prose at its best: the document as it reads, with what changed marked inside its own headings,
// lists, tables, code and links, a clean final one tap away, and the source. A note goes on a
// paragraph, or on the phrase that is selected.

type Way = 'redline' | 'clean' | 'source';
const CHUNK = 30;
const QUOTE = 200;

// The tree drawn as elements of its own: nothing of the document is ever set as HTML. In the clean
// view what left is not drawn and what came carries no mark.
function draw(node: MdNode | string, clean: boolean, key: number): ReactNode {
  if (typeof node === 'string') return node;
  const mark = node.attrs['data-mark'];
  if (clean && (node.tag === 'del' || mark === 'del')) return null;
  const kids = node.kids.map((kid, i) => draw(kid, clean, i));
  if (node.tag === '#inline' || (clean && node.tag === 'ins')) return <span key={key}>{kids}</span>;
  if (node.tag === 'img')
    return (
      <span key={key} className="rv-img">
        {node.kids.length > 0 ? kids : '▢'}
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

export function ProseView({ item }: { item: ReviewItem }) {
  const review = useReview();
  const texts = useTexts(item.after, item.before);
  const [way, setWay] = useState<Way>('redline');
  const [floating, setFloating] = useState<{
    x: number;
    y: number;
    block: number;
    quote: string;
  } | null>(null);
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
  const share = diff ? Math.round(diff.changedShare * 100) : 0;
  const changed = diff ? diff.blocks.filter((b) => b.kind !== 'same').length : 0;
  const label = !diff ? '' : hasBefore ? `${share} % · ${changed}` : rv('state.new');
  useEffect(() => {
    if (label) review.size(item, label);
  }, [label, item, review]);

  const placed: { note: ReviewNote; block: number; earlier: boolean; stale: boolean }[] =
    notes.flatMap((note) => {
      if (note.anchor.t !== 'text') return [];
      const earlier = note.evidence !== item.after.id;
      const at = earlier ? textPlace(now, note.anchor) : { block: note.anchor.block, stale: false };
      return [{ note, earlier, ...at }];
    });

  // A note asked for from the list is brought into sight.
  const asked = review.focus?.note;
  const askedBlock = placed.find((p) => p.note.id === asked)?.block;
  useEffect(() => {
    if (askedBlock === undefined) return;
    setWay((was) => (was === 'source' ? 'redline' : was));
    const frame = requestAnimationFrame(() =>
      root.current
        ?.querySelector(`[data-block="${askedBlock}"]`)
        ?.scrollIntoView?.({ block: 'center' }),
    );
    return () => cancelAnimationFrame(frame);
  }, [askedBlock]);

  if (texts.status === 'failed')
    return (
      <p className="rv-wait">
        {rv('failed')}{' '}
        <button type="button" className="btn quiet sm" onClick={texts.retry}>
          {rv('retry')}
        </button>
      </p>
    );
  if (!ready || !diff)
    return (
      <p className="rv-wait" role="status">
        {rv('opening')}
      </p>
    );

  const noteBlock = (block: number, text: string, quote?: string) =>
    review.pin(item, item.after, {
      t: 'text',
      block,
      quote: (quote ?? text.replace(/\s+/g, ' ').trim()).slice(0, QUOTE),
    });

  const onSelect = () => {
    const s = window.getSelection();
    const text = s?.toString().trim() ?? '';
    if (!s || text.length < 3 || s.rangeCount === 0) return setFloating(null);
    const el = (
      s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode?.parentElement
    )?.closest<HTMLElement>('[data-block]');
    if (!el) return setFloating(null);
    const r = s.getRangeAt(0).getBoundingClientRect();
    setFloating({
      x: r.left + r.width / 2,
      y: r.top,
      block: Number(el.dataset.block),
      quote: text.slice(0, QUOTE),
    });
  };

  const clean = way === 'clean';
  const blocks = clean ? diff.blocks.filter((b) => b.kind !== 'removed') : diff.blocks;
  const chunks: ProseBlock[][] = [];
  for (let i = 0; i < blocks.length; i += CHUNK) chunks.push(blocks.slice(i, i + CHUNK));

  const block = (b: ProseBlock, key: string) => {
    const kind = hasBefore ? b.kind : 'same';
    const gone = b.kind === 'removed';
    const mine = gone ? [] : placed.filter((p) => p.block === b.at);
    const drafted =
      !gone &&
      review.draft?.item === item.key &&
      review.draft.anchor.t === 'text' &&
      review.draft.anchor.block === b.at;
    return (
      <div
        key={key}
        className="rv-block"
        data-block={b.at}
        data-kind={kind}
        data-noted={mine.length > 0 || drafted ? 'true' : undefined}
      >
        <button
          type="button"
          className="rv-plus"
          aria-label={cw('prose.note.on', { n: b.at + 1 })}
          title={rv('prose.note')}
          onClick={() => noteBlock(b.at, b.text)}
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
            earlier={p.earlier ? prior : undefined}
            stale={p.stale}
          />
        ))}
      </div>
    );
  };

  return (
    <div
      className="rv-prose"
      ref={root}
      data-way={way}
      data-phone={review.phone ? 'true' : undefined}
    >
      <div className="rv-bar">
        <span className="rv-sum">
          {hasBefore ? <b>{cw('prose.changedShare', { share })}</b> : <b>{rv('state.new')}</b>}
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
              onClick={() => setWay(w)}
            >
              {rv(`prose.${w}`)}
            </button>
          ))}
        </fieldset>
      </div>
      {way === 'source' ? (
        <Source name={item.after.filename} before={ready.before} after={ready.after} />
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: a selection of the text is what is noted
        <article className="rv-doc" onMouseUp={onSelect} onKeyUp={onSelect}>
          {chunks.map((chunk, c) => (
            <Lazy
              // biome-ignore lint/suspicious/noArrayIndexKey: chunks are positions
              key={`${way}:${c}`}
              eager={c === 0 || chunk.some((b) => b.at === askedBlock)}
              estimate={chunk.length * 70}
            >
              {() => chunk.map((b, i) => block(b, `${c}:${i}`))}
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
            noteBlock(floating.block, floating.quote, floating.quote);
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
                <code>{l.text || ' '}</code>
              </div>
            ))
          }
        </Lazy>
      ))}
    </div>
  );
}
