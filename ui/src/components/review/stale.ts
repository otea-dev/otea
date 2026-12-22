import { NODE_MAX, QUOTE_MAX } from '../../../../src/core/note-place.ts';
import type { CodeFile } from './code-diff.ts';
import { type JsonDiff, pathsOf, type Table, valueAt } from './data-diff.ts';
import type { Anchor } from './notes.ts';

// A note written on an earlier round, against what this round delivers: where its place is now, and
// whether what it was about changed («este lugar cambió»). The note is kept either way. What a note
// quotes comes back from the server trimmed and cut short, so both sides are compared that way.

type Of<T> = Extract<Anchor, { t: T }>;

const clip = (text: string, max = QUOTE_MAX) => text.trim().slice(0, max).trim();

export type NumberedLine = { n: number; text: string };

// Every line of a text handed in whole: its note is looked for in all of it, not only near changes.
export const textLines = (text: string): NumberedLine[] =>
  text
    .replace(/\n$/, '')
    .split('\n')
    .map((line, i) => ({ n: i + 1, text: line }));

export function linesPlace(
  file: CodeFile | undefined,
  anchor: Of<'lines'>,
): { line: number; end: number; stale: boolean } {
  const lines: NumberedLine[] = [];
  for (const h of file?.hunks ?? [])
    for (const l of h.lines) {
      const side = l.kind === 'del' ? 'old' : 'new';
      const n = side === 'old' ? l.old : l.new;
      if (n !== undefined && side === anchor.side) lines.push({ n, text: l.text });
    }
  return placeAmong(lines, anchor);
}

// Where a note on lines stands among the lines of its side.
export function placeAmong(
  lines: readonly NumberedLine[],
  anchor: Of<'lines'>,
): { line: number; end: number; stale: boolean } {
  const end = anchor.end ?? anchor.line;
  const stale = { line: anchor.line, end, stale: true };
  const count = end - anchor.line + 1;
  const quoted = clip(anchor.quote);
  // `count` lines in a row from here that read as quoted.
  const matches = (at: number) => {
    if (lines[at + count - 1]?.n !== (lines[at]?.n ?? 0) + count - 1) return false;
    const text = lines
      .slice(at, at + count)
      .map((l) => l.text)
      .join('\n');
    // Trimmed then cut, as it is sent now; or cut first and trimmed by the server, as older notes
    // were kept.
    return clip(text) === quoted || clip(text.slice(0, QUOTE_MAX)) === quoted;
  };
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
  // A paragraph that was removed when it was noted is as it was while the document lacks it.
  if (anchor.removed) {
    const back = blocks.findIndex((b) => flat(b).includes(quote));
    return back < 0
      ? { block: Math.max(0, Math.min(anchor.block, blocks.length - 1)), stale: false }
      : { block: back, stale: true };
  }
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

// The server cuts a path at this length (src/core/note-place.ts).
const PATH_MAX = 300;

// The paths a note's path names: itself, or, when it may have been cut, every one that is cut to it.
function namedBy(json: JsonDiff, path: string): string[] {
  if (path.length < PATH_MAX - 1 || valueAt(json.after, path) !== undefined) return [path];
  const cut = clip(path, PATH_MAX);
  return [...pathsOf(json.after)].filter((p) => clip(p, PATH_MAX) === cut);
}

// `path` is the one the note is on, when one alone is meant.
export function pathPlace(json: JsonDiff, anchor: Of<'path'>): { stale: boolean; path?: string } {
  const all = namedBy(json, anchor.path);
  // A note with a value is on a value, never on the branch that holds it.
  const values = all.filter((p) => !/^[[{]/.test(valueAt(json.after, p) ?? ''));
  const paths = anchor.value !== undefined && values.length > 0 ? values : all;
  const asNoted = (p: string) => {
    const now = valueAt(json.after, p);
    if (now === undefined) return false;
    if (anchor.value !== undefined) return clip(now) === clip(anchor.value);
    return !json.hasBefore || valueAt(json.before, p) === now;
  };
  const stale = paths.length === 0 || !paths.every(asNoted);
  return paths.length === 1 ? { stale, path: paths[0] as string } : { stale };
}
