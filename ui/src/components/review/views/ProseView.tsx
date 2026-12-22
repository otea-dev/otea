import { Fragment, useEffect, useMemo, useState } from 'react';
import { renderMarkdown } from '../../../markdown.ts';
import { diffText, type TextBlock, type WordPiece } from '../../../text-diff.ts';
import { readDiff, unifiedOf } from '../code-diff.ts';
import { useReview } from '../context.tsx';
import type { ReviewItem } from '../model.ts';
import { useTexts } from '../use-text.ts';
import { rv } from '../words.ts';

// Prose at its best: the document as it reads, with what changed marked inside the words, a clean
// final one click away, and the source on demand. A note goes on a paragraph, or on the phrase
// that is selected.

type Way = 'redline' | 'clean' | 'source';

// A changed paragraph, drawn from its words: a heading keeps its size, a list its marks.
type Piece = WordPiece;

const marked = (pieces: readonly Piece[]) =>
  pieces.map((p, i) =>
    p.op === 'same' ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: pieces never reorder
      <Fragment key={i}>{p.text}</Fragment>
    ) : p.op === 'ins' ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: pieces never reorder
      <ins key={i}>{p.text}</ins>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: pieces never reorder
      <del key={i}>{p.text}</del>
    ),
  );

// Pieces cut where `sep` falls, each part keeping what happened to it.
function cut(pieces: readonly Piece[], sep: string): Piece[][] {
  const out: Piece[][] = [[]];
  for (const p of pieces)
    p.text.split(sep).forEach((part, k) => {
      if (k > 0) out.push([]);
      if (part !== '') out.at(-1)?.push({ op: p.op, text: part });
    });
  return out;
}

const plain = (line: readonly Piece[]) => line.map((p) => (p.op === 'del' ? '' : p.text)).join('');

// A changed paragraph, drawn from its words: a heading keeps its size, a list its items and a table
// its cells, with the words that changed marked inside them.
function Redline({ block }: { block: Extract<TextBlock, { kind: 'changed' }> }) {
  const head = /^(#{1,6})\s/.exec(block.after);
  const lines = cut(block.words, '\n').filter((l) => l.length > 0);
  if (head) {
    const Tag = `h${head[1]?.length ?? 2}` as 'h2';
    const first = block.words.map((p, i) =>
      i === 0 ? { ...p, text: p.text.replace(/^#{1,6}\s/, '') } : p,
    );
    return <Tag>{marked(first)}</Tag>;
  }
  if (/^\s*\|/.test(block.after)) {
    const rows = lines
      .filter((l) => !/^[\s:|-]+$/.test(plain(l)))
      .map((l) => {
        const cells = cut(l, '|');
        if (cells[0]?.length === 0 || (cells[0]?.length === 1 && cells[0][0]?.text.trim() === ''))
          cells.shift();
        if (
          cells.at(-1)?.length === 0 ||
          (cells.at(-1)?.length === 1 && cells.at(-1)?.[0]?.text.trim() === '')
        )
          cells.pop();
        return cells;
      });
    return (
      <table className="rv-redtable">
        <tbody>
          {rows.map((cells, r) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are positions
            <tr key={r}>
              {cells.map((cell, c) =>
                r === 0 ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: cells are positions
                  <th key={c}>{marked(cell)}</th>
                ) : (
                  // biome-ignore lint/suspicious/noArrayIndexKey: cells are positions
                  <td key={c}>{marked(cell)}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (
    lines.length > 0 &&
    lines.every((l) => /^\s*([-*]|\d+[.)])\s/.test(plain(l) || l.map((p) => p.text).join('')))
  ) {
    const strip = (line: Piece[]) =>
      line.map((p, i) =>
        i === 0 ? { ...p, text: p.text.replace(/^\s*([-*]|\d+[.)])\s+/, '') } : p,
      );
    return (
      <ul className="rv-redlist">
        {lines.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: items are positions
          <li key={i}>{marked(strip(l))}</li>
        ))}
      </ul>
    );
  }
  return <p className="rv-redline">{marked(block.words)}</p>;
}

const quoteOf = (text: string) =>
  text
    .replace(/^#{1,6}\s+/, '')
    .replace(/[*_`>|-]/g, '')
    .trim()
    .slice(0, 120);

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
  const diff = useMemo(
    () =>
      texts.status === 'ready' ? diffText(texts.before ?? texts.after, texts.after, 'words') : null,
    [texts],
  );
  const notes = review.notesOf(item);
  // Drawn: the file counts as seen if it stands.
  const { showing } = review;
  const drawn = texts.status === 'ready' && !!diff;
  useEffect(() => (drawn ? showing(item.after.id) : undefined), [drawn, showing, item.after.id]);

  // The size, for the rail.
  useEffect(() => {
    if (!diff || texts.status !== 'ready') return;
    if (!texts.before)
      return review.size(item, rv(item.beforeFreed ? 'earlier.freed' : 'state.new'));
    const share = Math.round(diff.changedShare * 100);
    if (diff.blocks.every((b) => b.kind === 'same')) return review.size(item, rv('state.same'));
    review.size(item, share < 1 ? rv('prose.little') : rv('diff.share', { share }));
  }, [diff, texts, item, review]);

  if (texts.status === 'loading' || !diff) return <p className="rv-wait">{rv('opening')}</p>;
  if (texts.status === 'failed') return <p className="rv-wait">{rv('failed')}</p>;
  const hasBefore = texts.before !== undefined;

  const noteBlock = (index: number, text: string, quote?: string) =>
    review.pin(item, item.after, { t: 'text', block: index, quote: quote ?? quoteOf(text) });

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
      quote: text.slice(0, 160),
    });
  };

  const source = readDiff(unifiedOf(item.after.filename, texts.before, texts.after));
  return (
    <div className="rv-prose" data-way={way} data-phone={review.phone ? 'true' : undefined}>
      <div className="rv-bar">
        <span className="rv-sum">
          {hasBefore ? (
            <>
              <b>{Math.round(diff.changedShare * 100)} %</b>{' '}
              <span className="rv-dim">{rv('state.changed')}</span>
            </>
          ) : (
            <b>{rv(item.beforeFreed ? 'earlier.freed' : 'state.new')}</b>
          )}
        </span>
        <fieldset className="vw-mini rv-seg" aria-label="Vista">
          {(['redline', 'clean', 'source'] as const).map((w) => (
            <button key={w} type="button" aria-pressed={way === w} onClick={() => setWay(w)}>
              {rv(`prose.${w}`)}
            </button>
          ))}
        </fieldset>
      </div>
      {way === 'source' ? (
        <div className="rv-lines rv-source">
          {source.files[0]?.hunks.map((h, hi) =>
            h.lines.map((l, li) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines never reorder
              <div key={`${hi}:${li}`} className="rv-ln" data-kind={l.kind}>
                <span className="rv-num">{l.new ?? l.old ?? ''}</span>
                <span className="rv-sign" aria-hidden="true">
                  {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}
                </span>
                <code>{l.text || ' '}</code>
              </div>
            )),
          )}
        </div>
      ) : (
        // biome-ignore lint/a11y/noStaticElementInteractions: a selection of the text is what is noted
        <article className="rv-doc" onMouseUp={onSelect} onKeyUp={onSelect}>
          {diff.blocks.map((block, i) => {
            const text = block.kind === 'changed' ? block.after : block.text;
            const mine = notes.filter((n) => n.anchor.t === 'text' && n.anchor.block === i);
            if (block.kind === 'removed' && way === 'clean') return null;
            return (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: blocks are positions
                key={i}
                className="rv-block"
                data-block={i}
                data-kind={hasBefore ? block.kind : 'same'}
                data-noted={mine.length > 0 ? 'true' : undefined}
              >
                <button
                  type="button"
                  className="rv-plus"
                  aria-label={rv('prose.note')}
                  title={rv('prose.note')}
                  onClick={() => noteBlock(i, text)}
                >
                  +
                </button>
                {block.kind === 'changed' && way === 'redline' && hasBefore ? (
                  <Redline block={block} />
                ) : block.kind === 'removed' ? (
                  <p className="rv-removed">
                    <del>{block.text}</del>
                    <em className="rv-tag" data-k="del">
                      {rv('prose.removed')}
                    </em>
                  </p>
                ) : (
                  <>
                    <div
                      className="rv-md"
                      // The document's own Markdown, drawn safe by the product's renderer.
                      // biome-ignore lint/security/noDangerouslySetInnerHtml: renderMarkdown escapes raw HTML
                      dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }}
                    />
                    {block.kind === 'added' && hasBefore ? (
                      <em className="rv-tag" data-k="add">
                        {rv('prose.added')}
                      </em>
                    ) : null}
                  </>
                )}
                {mine.map((n) => (
                  <div key={n.id} className="rv-noterow">
                    <b>{notes.indexOf(n) + 1}</b>
                    <span>{n.text}</span>
                  </div>
                ))}
              </div>
            );
          })}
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
