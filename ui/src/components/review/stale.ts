import { NODE_MAX, QUOTE_MAX } from '../../../../src/core/note-place.ts';
import type { CodeFile } from './code-diff.ts';
import { type JsonDiff, type Table, valueAt } from './data-diff.ts';
import type { Anchor } from './notes.ts';

// A note written on an earlier round, against what this round delivers: where its place is now, and
// whether what it was about changed («este lugar cambió»). The note is kept either way. What a note
// quotes comes back from the server trimmed and cut short, so both sides are compared that way.

type Of<T> = Extract<Anchor, { t: T }>;

const clip = (text: string, max = QUOTE_MAX) => text.trim().slice(0, max).trim();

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
  const quoted = clip(anchor.quote);
  // `count` lines in a row from here that read as quoted.
  const matches = (at: number) =>
    lines[at + count - 1]?.n === (lines[at]?.n ?? 0) + count - 1 &&
    clip(
      lines
        .slice(at, at + count)
        .map((l) => l.text)
        .join('\n'),
    ) === quoted;
  const here = lines.findIndex((l) => l.n === anchor.line);
  if (here >= 0 && matches(here)) return { line: anchor.line, end, stale: false };
  // Moved only when one place alone holds it: with two, which one it was cannot be told.
  const all = quoted === '' ? [] : lines.flatMap((_, i) => (matches(i) ? [i] : []));
  const found = all.length === 1 ? lines[all[0] as number] : undefined;
  return found ? { line: found.n, end: found.n + count - 1, stale: false } : stale;
}

const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

// `blocks` is the plain text of each block of the document as it is now, and `before` of the one the
// note was written on: what tells a note on a whole paragraph, which changed when any of it did,
// from one on a phrase, which is there as long as the phrase is.
export function textPlace(
  blocks: readonly string[],
  anchor: Of<'text'>,
  before?: readonly string[],
): { block: number; stale: boolean } {
  const quote = clip(flat(anchor.quote.replace(/…$/, '')));
  const whole = (before ?? []).map(flat).filter((b) => clip(b) === quote);
  const holds = (i: number) => {
    const block = flat(blocks[i] ?? '');
    return whole.length > 0 ? whole.includes(block) : block.includes(quote);
  };
  if (holds(anchor.block)) return { block: anchor.block, stale: false };
  const all = blocks.flatMap((_, i) => (holds(i) ? [i] : []));
  if (all.length === 1) return { block: all[0] as number, stale: false };
  return { block: Math.max(0, Math.min(anchor.block, blocks.length - 1)), stale: true };
}

// A row by its key as the server keeps it: trimmed and cut short.
function rowOf(table: Table, key: string): number | undefined {
  const exact = table.indexOf(key);
  if (exact !== undefined) return exact;
  const short = clip(key, NODE_MAX);
  const all: number[] = [];
  for (let i = 0; i < table.length && all.length < 2; i++)
    if (clip(table.key(i), NODE_MAX) === short) all.push(i);
  return all.length === 1 ? all[0] : undefined;
}

export function cellPlace(table: Table, anchor: Of<'cell'>): { row?: number; stale: boolean } {
  const row = rowOf(table, String(anchor.row));
  if (row === undefined) return { stale: true };
  const col = clip(String(anchor.col), NODE_MAX);
  const cell = table.row(row).cells.find((c) => clip(c.col, NODE_MAX) === col);
  if (!cell || cell.after === undefined) return { row, stale: true };
  // The server keeps no value for an empty cell: what it held then is what the round before had.
  const was = anchor.value ?? cell.before ?? '';
  return { row, stale: clip(cell.after) !== clip(was) };
}

export function pathPlace(json: JsonDiff, anchor: Of<'path'>): { stale: boolean } {
  const now = valueAt(json.after, anchor.path);
  if (now === undefined) return { stale: true };
  if (anchor.value !== undefined) return { stale: clip(now) !== clip(anchor.value) };
  return { stale: json.hasBefore && valueAt(json.before, anchor.path) !== now };
}
