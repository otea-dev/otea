import { type DiffHunk, type DiffLine, parseDiff } from '../../../../src/core/diff.ts';
import { type DiffEntry, type DiffFileJson, entryOf } from '../../../../src/core/diff-index.ts';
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
  since: 'new' | 'changed' | 'same' | 'unchecked' | 'none';
  // Changes of the round before that this one no longer makes.
  gone: CodeHunk[];
  moved: number;
};

// The file as it was in the round before: `undefined` when there is no round before, `null` when it
// was not in it.
export type Earlier = DiffFileJson | null | undefined;

export type CodeDiff = {
  files: CodeFile[];
  adds: number;
  dels: number;
  // Files with something new since the round before (every one, when there is no round before).
  fresh: number;
  // Paths the round before changed that this one does not.
  gone: string[];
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
      const list = adds.get(key);
      if (list) list.push(l);
      else adds.set(key, [l]);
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

// A hunk by what it holds, the lines around its change too: the same words put somewhere else are
// another change.
export const hunkKey = (h: { lines: readonly { kind: string; text: string }[] }): string =>
  hashOf(h.lines.map((l) => `${l.kind.charAt(1)}${l.text}`).join('\n'));

// Where it starts in the old file.
const startOf = (h: { header: string }): string => /^@@ -(\d+)/.exec(h.header)?.[1] ?? '';

// git shortens an id to as many characters as tell it apart, which can differ between two diffs.
const sameBlob = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

// Against the same old file a hunk is the same only where it was: two places of a file can read
// alike, lines around them too. When the old file is known to be another, its lines moved under the
// hunk, and only what it holds can tell.
const atItsPlace = (now: string | undefined, was: string | undefined) =>
  now === undefined || was === undefined || sameBlob(now, was);

// What of a file says whether it is as it was in the round before.
export type Signature = {
  status: string;
  oldPath?: string | undefined;
  keys: string[];
  // Where each of those starts in the old file.
  starts: string[];
  oldBlob?: string | undefined;
  newBlob?: string | undefined;
  oldMode?: string | undefined;
  newMode?: string | undefined;
};

export const signatureOf = (file: DiffFileJson): Signature => ({
  status: file.status,
  oldPath: file.oldPath,
  keys: file.patch.map(hunkKey),
  starts: file.patch.map(startOf),
  oldBlob: file.oldBlob,
  newBlob: file.newBlob,
  oldMode: file.oldMode,
  newMode: file.newMode,
});

// Two entries of one path read as one: which side's ids each had cannot be told apart.
export const bothOf = (a: Signature, b: Signature): Signature => ({
  status: a.status,
  oldPath: a.oldPath,
  keys: a.keys.concat(b.keys),
  starts: a.starts.concat(b.starts),
});

const differs = (a: string | undefined, b: string | undefined) =>
  a !== undefined && b !== undefined && a !== b;

// Against the round before: `undefined` when there is none, `null` when the file was not in it.
// The blob ids of both sides are the proof: the same ids are the same file, others are a change.
// Without them the lines are compared, and a file with no lines (binary, a change of mode) cannot be
// told either way.
export function sinceOf(now: Signature, was: Signature | null | undefined): CodeFile['since'] {
  if (was === undefined) return 'none';
  if (was === null) return 'new';
  if (now.status !== was.status || now.oldPath !== was.oldPath) return 'changed';
  if (differs(now.oldMode, was.oldMode) || differs(now.newMode, was.newMode)) return 'changed';
  if (now.oldBlob && now.newBlob && was.oldBlob && was.newBlob)
    return sameBlob(now.oldBlob, was.oldBlob) && sameBlob(now.newBlob, was.newBlob)
      ? 'same'
      : 'changed';
  if (now.keys.length === 0 || was.keys.length === 0) return 'unchecked';
  // The same only when nothing is new and nothing the person read is gone, copy for copy.
  const placed = atItsPlace(now.oldBlob, was.oldBlob);
  const read = (s: Signature) =>
    s.keys.map((key, i) => (placed ? `${key}@${s.starts[i]}` : key)).sort();
  const a = read(was);
  const b = read(now);
  return a.length === b.length && a.every((key, i) => key === b[i]) ? 'same' : 'changed';
}

// The places of the old file a hunk changes, as a first and a last line.
function spanOf(h: DiffHunk): [number, number] {
  const start = /^@@ -(\d+)(?:,(\d+))?/.exec(h.header);
  let next = start ? Number(start[1]) + (start[2] === '0' ? 1 : 0) : 1;
  let first = Number.POSITIVE_INFINITY;
  let last = 0;
  for (const l of h.lines) {
    if (l.kind === 'ctx') next = l.old + 1;
    else if (l.kind === 'del' || l.kind === 'add') {
      const at = l.kind === 'del' ? l.old : next;
      if (l.kind === 'del') next = l.old + 1;
      first = Math.min(first, at);
      last = Math.max(last, at);
    }
  }
  return [first, last];
}

// Which hunks of this round the person has not read, and which of those they read are gone: not
// here as they were, and no hunk here changes the same lines. Each copy counts once.
function compare(now: readonly DiffHunk[], was: readonly DiffHunk[], placed: boolean) {
  const keyOf = (h: DiffHunk) => (placed ? `${hunkKey(h)}@${startOf(h)}` : hunkKey(h));
  const unmatched = new Map<string, DiffHunk[]>();
  for (const h of was) {
    const key = keyOf(h);
    const list = unmatched.get(key);
    if (list) list.push(h);
    else unmatched.set(key, [h]);
  }
  const fresh = now.map((h) => !unmatched.get(keyOf(h))?.shift());
  const spans = now.map(spanOf);
  const gone = [...unmatched.values()].flat().filter((h) => {
    const [first, last] = spanOf(h);
    return !spans.some(([from, to]) => first <= to && from <= last);
  });
  return { fresh, gone };
}

// A line this long added to a file is not read as code.
const LONG_LINE = 1000;

export function readFile(file: DiffFileJson, earlier: Earlier, elsewhere?: Elsewhere): CodeFile {
  const since = sinceOf(signatureOf(file), earlier && signatureOf(earlier));
  // A file proved the same has nothing new and nothing gone, however each diff cut its hunks.
  const { fresh, gone } =
    since === 'same'
      ? { fresh: file.patch.map(() => false), gone: [] }
      : compare(file.patch, earlier?.patch ?? [], atItsPlace(file.oldBlob, earlier?.oldBlob));
  let lastEnd = 0;
  const hunks: CodeHunk[] = file.patch.map((h, at) => {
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
    return { header: h.header, lines, gap, fresh: fresh[at] as boolean };
  });
  const long = hunks.some((h) =>
    h.lines.some((l) => l.kind === 'add' && l.text.length > LONG_LINE),
  );
  const generated = file.why ?? (long ? 'long-lines' : undefined);
  return {
    path: file.path,
    ...(file.oldPath ? { from: file.oldPath } : {}),
    status: file.status,
    adds: file.additions,
    dels: file.deletions,
    hunks,
    ...(generated ? { generated } : {}),
    since,
    gone: gone.map((h) => ({ header: h.header, lines: h.lines.map(lineOf), gap: 0, fresh: false })),
    moved: generated ? 0 : markMoved(hunks, elsewhere),
  };
}

// Two entries of one path as one file: what git writes of a file that left and came back as another
// kind (a link) is a change of it. Which one's blob ids stand for the file cannot be told.
export function mergedEntry(a: DiffEntry, b: DiffEntry): DiffEntry {
  const { oldBlob, newBlob, ...rest } = a;
  const statuses = [a.status, b.status];
  return {
    ...rest,
    status: statuses.includes('deleted') && statuses.includes('added') ? 'modified' : a.status,
    additions: a.additions + b.additions,
    deletions: a.deletions + b.deletions,
    hunks: a.hunks + b.hunks,
    size: a.size + b.size,
    ...(b.newMode ? { newMode: b.newMode } : {}),
    ...(a.binary || b.binary ? { binary: true as const } : {}),
  };
}

// The files by path, two entries of one path read as one.
export function byPath(files: readonly DiffFileJson[]): Map<string, DiffFileJson> {
  const out = new Map<string, DiffFileJson>();
  for (const f of files) {
    const had = out.get(f.path);
    out.set(f.path, had ? { ...mergedEntry(had, f), patch: had.patch.concat(f.patch) } : f);
  }
  return out;
}

// The files of the round before that this one no longer changes.
export function leftOut<T extends { path: string }>(
  earlier: readonly T[],
  now: readonly { path: string; oldPath?: string }[],
): T[] {
  const here = new Set(now.flatMap((f) => (f.oldPath ? [f.path, f.oldPath] : [f.path])));
  return earlier.filter((f) => !here.has(f.path));
}

// A whole diff's text at once, for what is small enough to hold (a source view, the tests).
export function readDiff(text: string, earlier?: string): CodeDiff {
  const jsonOf = (text: string): DiffFileJson[] =>
    parseDiff(text).map((f) => ({ ...entryOf(f), patch: f.hunks }));
  const before = earlier === undefined ? undefined : byPath(jsonOf(earlier));
  const parsed = jsonOf(text);
  const elsewhere = noElsewhere();
  for (const f of parsed) countLines(elsewhere, f.patch);
  const files = parsed.map((f) =>
    readFile(f, before && (before.get(f.path) ?? before.get(f.oldPath ?? '') ?? null), elsewhere),
  );
  return {
    files,
    gone: before ? leftOut([...before.values()], parsed).map((f) => f.path) : [],
    adds: files.reduce((s, f) => s + (f.generated ? 0 : f.adds), 0),
    dels: files.reduce((s, f) => s + (f.generated ? 0 : f.dels), 0),
    fresh: files.filter((f) => f.since !== 'same' && !f.generated).length,
  };
}

// Lines of one side that are drawn whatever changed around them (those a note stands on).
export type Kept = { side: 'old' | 'new'; from: number; to: number };

// A unified diff of two texts, for a file handed in whole and not as a diff: the lines in common are
// found, three lines of context kept around each change and around each line asked for.
export function unifiedOf(
  path: string,
  before: string | undefined,
  after: string,
  noted: readonly Kept[] = [],
): string {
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
  const asked = (op: Op) =>
    noted.some((range) => {
      const n = range.side === 'new' ? (op.t === '-' ? 0 : op.neu) : op.t === '+' ? 0 : op.old;
      return n >= range.from && n <= range.to;
    });
  ops.forEach((op, k) => {
    if (op.t === ' ' && !(noted.length > 0 && asked(op))) return;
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
