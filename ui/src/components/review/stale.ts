import type { CodeFile } from './code-diff.ts';
import { type JsonDiff, type Table, valueAt } from './data-diff.ts';
import type { Anchor } from './notes.ts';

// A note written on an earlier round, against what this round delivers: where its place is now, and
// whether what it was about changed («este lugar cambió»). The note is kept either way.

type Of<T> = Extract<Anchor, { t: T }>;

const QUOTE = 200;

export function linesPlace(
  file: CodeFile | undefined,
  anchor: Of<'lines'>,
): { line: number; end: number; stale: boolean } {
  const end = anchor.end ?? anchor.line;
  const stale = { line: anchor.line, end, stale: true };
  if (!file) return stale;
  const lines: { n: number; text: string }[] = [];
  for (const h of file.hunks)
    for (const l of h.lines) {
      const side = l.kind === 'del' ? 'old' : 'new';
      const n = side === 'old' ? l.old : l.new;
      if (n !== undefined && side === anchor.side) lines.push({ n, text: l.text });
    }
  const count = end - anchor.line + 1;
  const quoted = anchor.quote.trimEnd();
  const matches = (at: number) =>
    lines
      .slice(at, at + count)
      .map((l) => l.text)
      .join('\n')
      .slice(0, QUOTE)
      .trimEnd() === quoted;
  const here = lines.findIndex((l) => l.n === anchor.line);
  if (here >= 0 && matches(here)) return { line: anchor.line, end, stale: false };
  const at = quoted === '' ? -1 : lines.findIndex((_, i) => matches(i));
  const found = lines[at];
  return found ? { line: found.n, end: found.n + count - 1, stale: false } : stale;
}

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

// `blocks` is the plain text of each block of the document as it is now.
export function textPlace(
  blocks: readonly string[],
  anchor: Of<'text'>,
): { block: number; stale: boolean } {
  const quote = flat(anchor.quote.replace(/…$/, ''));
  const holds = (i: number) => flat(blocks[i] ?? '').includes(quote);
  if (holds(anchor.block)) return { block: anchor.block, stale: false };
  const at = blocks.findIndex((_, i) => holds(i));
  if (at >= 0) return { block: at, stale: false };
  return { block: Math.max(0, Math.min(anchor.block, blocks.length - 1)), stale: true };
}

export function cellPlace(table: Table, anchor: Of<'cell'>): { row?: number; stale: boolean } {
  const row = table.indexOf(anchor.row);
  if (row === undefined) return { stale: true };
  const cell = table.row(row).cells.find((c) => c.col === anchor.col);
  const gone = !cell || cell.after === undefined;
  return { row, stale: gone || (anchor.value !== undefined && cell.after !== anchor.value) };
}

export function pathPlace(json: JsonDiff, anchor: Of<'path'>): { stale: boolean } {
  const now = valueAt(json.after, anchor.path);
  if (now === undefined) return { stale: true };
  if (anchor.value !== undefined) return { stale: now !== anchor.value };
  return { stale: json.hasBefore && valueAt(json.before, anchor.path) !== now };
}
