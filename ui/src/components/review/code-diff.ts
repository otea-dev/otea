import { type DiffHunk, type DiffLine, parseDiff } from '../../../../src/core/diff.ts';
import { type DiffFileJson, entryOf } from '../../../../src/core/diff-index.ts';
import { diffSeq } from './seq-diff.ts';

// A code diff read the way a reviewer reads one: the words that changed inside a changed line, the
// blocks that only moved, the spans between hunks said in a line, the files nobody writes by hand
// folded, and, from the second round on, what is new since the diff the person already read. It is
// read a file at a time, so a diff of any size is never whole in memory.

export type Piece = { op: 'same' | 'del' | 'ins'; text: string };

export type CodeLine = {
  kind: 'ctx' | 'add' | 'del' | 'note';
  old?: number;
  new?: number;
  text: string;
  // The words that changed, on a changed line paired with its other side.
  words?: Piece[];
  // The block it moved with, when it only moved.
  moved?: number;
};

export type CodeHunk = {
  header: string;
  lines: CodeLine[];
  // Unchanged lines between the end of the hunk before it and its start.
  gap: number;
  // This round only: the hunk is new or different from what the person read in the round before.
  fresh: boolean;
};

export type CodeFile = {
  path: string;
  from?: string;
  status: DiffFileJson['status'];
  adds: number;
  dels: number;
  hunks: CodeHunk[];
  // Why nobody writes it by hand, when nobody does.
  generated?: string;
  // Against the diff of the round before: not in it, changed, or as it was.
  since: 'new' | 'changed' | 'same' | 'none';
  moved: number;
};

export type CodeDiff = {
  files: CodeFile[];
  adds: number;
  dels: number;
  // Files with something new since the round before (every one, when there is no round before).
  fresh: number;
};

// ---- words ----
const TOKEN = /\s+|[A-Za-z0-9_$]+|[^\sA-Za-z0-9_$]/g;
const MAX_TOKENS = 400;

// The words (and signs and spaces) of two lines that changed, as the common run and what went and
// what came. Null when the line is too long to be worth marking (a minified file's).
export function wordPieces(before: string, after: string): Piece[] | null {
  const a = before.match(TOKEN) ?? [];
  const b = after.match(TOKEN) ?? [];
  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) return null;
  const n = a.length;
  const m = b.length;
  const table = new Uint16Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      table[at(i, j)] =
        a[i] === b[j]
          ? (table[at(i + 1, j + 1)] ?? 0) + 1
          : Math.max(table[at(i + 1, j)] ?? 0, table[at(i, j + 1)] ?? 0);
  const out: Piece[] = [];
  const push = (op: Piece['op'], text: string) => {
    const last = out.at(-1);
    if (last?.op === op) last.text += text;
    else out.push({ op, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      push('same', a[i] ?? '');
      i++;
      j++;
    } else if ((table[at(i + 1, j)] ?? 0) >= (table[at(i, j + 1)] ?? 0)) push('del', a[i++] ?? '');
    else push('ins', b[j++] ?? '');
  }
  while (i < n) push('del', a[i++] ?? '');
  while (j < m) push('ins', b[j++] ?? '');
  // Two lines with almost nothing in common are not «the same line edited».
  const kept = out.filter((p) => p.op === 'same').reduce((s, p) => s + p.text.trim().length, 0);
  const total = Math.max(before.trim().length, after.trim().length, 1);
  return kept / total < 0.3 ? null : out;
}

// ---- moved blocks ----
const SIGNIFICANT = /[A-Za-z0-9]/g;
const significant = (text: string) => (text.match(SIGNIFICANT) ?? []).length;
const movable = (text: string) => significant(text) >= 6;

// A line as a short number, so that what a whole diff holds is kept without its text.
export function hashOf(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x1000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}.${text.length}`;
}

// The lines a diff adds and removes, counted over all its files: what says a line that left one
// file came back in another.
export type Elsewhere = { added: Map<string, number>; removed: Map<string, number> };

export const noElsewhere = (): Elsewhere => ({ added: new Map(), removed: new Map() });

export function countLines(into: Elsewhere, hunks: readonly DiffHunk[]): void {
  for (const h of hunks)
    for (const l of h.lines) {
      if ((l.kind !== 'add' && l.kind !== 'del') || !movable(l.text)) continue;
      const map = l.kind === 'add' ? into.added : into.removed;
      const key = hashOf(l.text.trim());
      map.set(key, (map.get(key) ?? 0) + 1);
    }
}

// Marks the lines of a file that only moved: a removed line whose text came back as an added line, in
// a run that holds enough to be a block and not a brace. A twin in this file counts from a run of one
// long line; one in another file (`elsewhere`) only in a run of three lines or more. Both ends of a
// block moved inside the file get one number.
function markMoved(hunks: CodeHunk[], elsewhere: Elsewhere | undefined): number {
  const flat = hunks.flatMap((h) => h.lines);
  const adds = new Map<string, CodeLine[]>();
  for (const l of flat)
    if (l.kind === 'add' && movable(l.text)) {
      const key = l.text.trim();
      adds.set(key, [...(adds.get(key) ?? []), l]);
    }
  const twin = new Map<CodeLine, CodeLine>();
  const taken = new Map<string, number>();
  for (const l of flat) {
    if (l.kind !== 'del' || !movable(l.text)) continue;
    const key = l.text.trim();
    const candidate = adds.get(key)?.[taken.get(key) ?? 0];
    if (!candidate) continue;
    taken.set(key, (taken.get(key) ?? 0) + 1);
    twin.set(l, candidate);
    twin.set(candidate, l);
  }
  // How many of each line this file itself adds and removes: what is left of the whole diff's is
  // another file's.
  const own = noElsewhere();
  if (elsewhere)
    countLines(
      own,
      hunks.map((h) => ({ header: h.header, lines: h.lines as DiffLine[] })),
    );
  const abroad = (l: CodeLine) => {
    if (!elsewhere || twin.has(l) || (l.kind !== 'add' && l.kind !== 'del') || !movable(l.text))
      return false;
    const key = hashOf(l.text.trim());
    const [other, mine] =
      l.kind === 'del' ? [elsewhere.added, own.added] : [elsewhere.removed, own.removed];
    return (other.get(key) ?? 0) - (mine.get(key) ?? 0) > 0;
  };
  let blocks = 0;
  let run: CodeLine[] = [];
  const close = () => {
    const weight = run.reduce((s, l) => s + significant(l.text), 0);
    const inside = run.some((l) => twin.has(l));
    if (run.length > 0 && weight >= 20 && (inside || run.length >= 3)) {
      // The other end of a block already numbered keeps its number.
      const known = run.find((l) => l.moved !== undefined)?.moved;
      const number = known ?? ++blocks;
      for (const l of run) {
        l.moved = number;
        const other = twin.get(l);
        if (other) other.moved = number;
      }
    }
    run = [];
  };
  for (const l of flat) {
    if (twin.has(l) || abroad(l)) {
      if (run.length > 0 && run[0]?.kind !== l.kind) close();
      run.push(l);
    } else if (
      !(l.kind === 'ctx' && l.text.trim() === '') &&
      !(run.length > 0 && l.kind === run[0]?.kind && significant(l.text) === 0)
    )
      close();
  }
  close();
  return blocks;
}

// ---- reading a file of a diff ----
const lineOf = (l: DiffLine): CodeLine =>
  l.kind === 'ctx'
    ? { kind: 'ctx', old: l.old, new: l.new, text: l.text }
    : l.kind === 'add'
      ? { kind: 'add', new: l.new, text: l.text }
      : l.kind === 'del'
        ? { kind: 'del', old: l.old, text: l.text }
        : { kind: 'note', text: l.text };

// A hunk by what it changes, to tell the one the person read from a new one.
export const hunkKey = (h: { lines: readonly { kind: string; text: string }[] }): string =>
  hashOf(
    h.lines
      .filter((l) => l.kind === 'add' || l.kind === 'del')
      .map((l) => (l.kind === 'add' ? '+' : '-') + l.text)
      .join('\n'),
  );

// Against the earlier diff: `undefined` when there is none, `null` when the file was not in it, else
// the keys of the hunks it had.
export type Earlier = readonly string[] | null | undefined;

export function sinceOf(keys: readonly string[], earlier: Earlier): CodeFile['since'] {
  if (earlier === undefined) return 'none';
  if (earlier === null) return 'new';
  // The same only when nothing is new and nothing the person read is gone.
  const was = [...earlier].sort();
  const now = [...keys].sort();
  return was.length === now.length && was.every((key, i) => key === now[i]) ? 'same' : 'changed';
}

const MINIFIED_LINE = 1000;

export function readFile(file: DiffFileJson, earlier: Earlier, elsewhere?: Elsewhere): CodeFile {
  const seen = new Set(earlier ?? []);
  let lastEnd = 0;
  const hunks: CodeHunk[] = file.patch.map((h) => {
    const lines = h.lines.map(lineOf);
    // Words, on a run of removed lines beside the added ones that replaced them, line by line.
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]?.kind !== 'del') continue;
      let d = i;
      while (lines[d]?.kind === 'del') d++;
      let a = d;
      while (lines[a]?.kind === 'add') a++;
      for (let k = 0; k < Math.min(d - i, a - d); k++) {
        const x = lines[i + k] as CodeLine;
        const y = lines[d + k] as CodeLine;
        const words = wordPieces(x.text, y.text);
        if (words) {
          x.words = words.filter((p) => p.op !== 'ins');
          y.words = words.filter((p) => p.op !== 'del');
        }
      }
      i = a - 1;
    }
    const first = lines.find((l) => l.old !== undefined)?.old ?? 1;
    const gap = Math.max(0, first - lastEnd - 1);
    const last = lines.findLast((l) => l.old !== undefined)?.old;
    lastEnd = last ?? lastEnd;
    return { header: h.header, lines, gap, fresh: !seen.has(hunkKey(h)) };
  });
  const long = hunks.some((h) => h.lines.some((l) => l.text.length > MINIFIED_LINE));
  const generated = file.why ?? (long ? 'long-lines' : undefined);
  return {
    path: file.path,
    ...(file.oldPath ? { from: file.oldPath } : {}),
    status: file.status,
    adds: file.additions,
    dels: file.deletions,
    hunks,
    ...(generated ? { generated } : {}),
    since: sinceOf(file.patch.map(hunkKey), earlier),
    moved: generated ? 0 : markMoved(hunks, elsewhere),
  };
}

// A whole diff's text at once, for what is small enough to hold (a source view, the tests).
export function readDiff(text: string, earlier?: string): CodeDiff {
  const keys = (hunks: readonly DiffHunk[]) => hunks.map(hunkKey);
  const before =
    earlier === undefined
      ? undefined
      : new Map(parseDiff(earlier).map((f) => [f.path, keys(f.hunks)]));
  const parsed = parseDiff(text);
  const elsewhere = noElsewhere();
  for (const f of parsed) countLines(elsewhere, f.hunks);
  const files = parsed.map((f) =>
    readFile(
      { ...entryOf(f), patch: f.hunks },
      before === undefined ? undefined : (before.get(f.path) ?? null),
      elsewhere,
    ),
  );
  return {
    files,
    adds: files.reduce((s, f) => s + (f.generated ? 0 : f.adds), 0),
    dels: files.reduce((s, f) => s + (f.generated ? 0 : f.dels), 0),
    fresh: files.filter((f) => f.since !== 'same' && !f.generated).length,
  };
}

// A unified diff of two texts, for a file handed in whole and not as a diff: the lines in common are
// found, three lines of context kept around each change.
export function unifiedOf(path: string, before: string | undefined, after: string): string {
  const a = before === undefined ? [] : before.replace(/\n$/, '').split('\n');
  const b = after.replace(/\n$/, '').split('\n');
  type Op = { t: ' ' | '-' | '+'; text: string; old: number; neu: number };
  const ops: Op[] = diffSeq(a, b).map((o) =>
    o.op === 'same'
      ? { t: ' ', text: a[o.a] ?? '', old: o.a + 1, neu: o.b + 1 }
      : o.op === 'del'
        ? { t: '-', text: a[o.a] ?? '', old: o.a + 1, neu: 0 }
        : { t: '+', text: b[o.b] ?? '', old: 0, neu: o.b + 1 },
  );
  const keep = new Set<number>();
  ops.forEach((op, k) => {
    if (op.t === ' ') return;
    for (let d = -3; d <= 3; d++) keep.add(k + d);
  });
  const out = [`diff --git a/${path} b/${path}`];
  if (before === undefined) out.push('new file mode 100644');
  out.push(`--- a/${path}`, `+++ b/${path}`);
  let k = 0;
  while (k < ops.length) {
    if (!keep.has(k)) {
      k++;
      continue;
    }
    const start = k;
    while (k < ops.length && keep.has(k)) k++;
    const run = ops.slice(start, k);
    const first = run.find((o) => o.old > 0);
    const firstNew = run.find((o) => o.neu > 0);
    out.push(
      `@@ -${first?.old ?? 0},${run.filter((o) => o.t !== '+').length} +${firstNew?.neu ?? 0},${run.filter((o) => o.t !== '-').length} @@`,
    );
    for (const o of run) out.push(`${o.t}${o.text}`);
  }
  return `${out.join('\n')}\n`;
}

// Split rows of a hunk: a removed run beside the added run that replaced it, context on both sides.
export type SplitRow = { left?: CodeLine; right?: CodeLine };

export function splitRows(lines: readonly CodeLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l) continue;
    if (l.kind === 'ctx') rows.push({ left: l, right: l });
    else if (l.kind === 'note') rows.push({ left: l });
    else if (l.kind === 'del') {
      const dels: CodeLine[] = [];
      while (lines[i]?.kind === 'del') dels.push(lines[i++] as CodeLine);
      const adds: CodeLine[] = [];
      while (lines[i]?.kind === 'add') adds.push(lines[i++] as CodeLine);
      i--;
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
        const left = dels[k];
        const right = adds[k];
        rows.push({ ...(left ? { left } : {}), ...(right ? { right } : {}) });
      }
    } else rows.push({ right: l });
  }
  return rows;
}
