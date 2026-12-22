import { type DiffFile, type DiffLine, parseDiff } from '../../../../src/core/diff.ts';

// A code diff read the way a reviewer reads one: the words that changed inside a changed line, the
// blocks that only moved, the spans between hunks said in a line, the files nobody writes by hand
// folded, and, from the second round on, what is new since the diff the person already read.

export type Piece = { op: 'same' | 'del' | 'ins'; text: string };

export type CodeLine = {
  kind: 'ctx' | 'add' | 'del' | 'note';
  old?: number;
  new?: number;
  text: string;
  // The words that changed, on a changed line paired with its other side.
  words?: Piece[];
  // The block it moved with (the same number on both ends), when it only moved.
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
  status: 'modified' | 'added' | 'deleted' | 'renamed';
  adds: number;
  dels: number;
  hunks: CodeHunk[];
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

// ---- generated files ----
const GENERATED: [RegExp, string][] = [
  [
    /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|go\.sum|composer\.lock)$/,
    'lockfile',
  ],
  [/\.min\.(js|css)$/, 'minified'],
  [/(^|\/)(dist|build|out|\.next|coverage)\//, 'generated'],
  [/\.(snap|map)$/, 'generated'],
];

export function generatedReason(file: {
  path: string;
  hunks: { lines: { text: string }[] }[];
}): string | undefined {
  for (const [re, why] of GENERATED) if (re.test(file.path)) return why;
  const long = file.hunks.some((h) => h.lines.some((l) => l.text.length > 1000));
  return long ? 'minified' : undefined;
}

// ---- moved blocks ----
const SIGNIFICANT = /[A-Za-z0-9]/g;
const significant = (text: string) => (text.match(SIGNIFICANT) ?? []).length;

// Marks the lines of a file that only moved: a removed line whose text came back as an added line
// elsewhere, in a run that holds enough to be a block and not a brace. Both ends get one number.
function markMoved(hunks: CodeHunk[]): number {
  const adds = new Map<string, CodeLine[]>();
  for (const h of hunks)
    for (const l of h.lines)
      if (l.kind === 'add' && significant(l.text) >= 6) {
        const key = l.text.trim();
        adds.set(key, [...(adds.get(key) ?? []), l]);
      }
  let blocks = 0;
  const flat = hunks.flatMap((h) => h.lines);
  const twin = new Map<CodeLine, CodeLine>();
  for (const l of flat) {
    if (l.kind !== 'del' || significant(l.text) < 6) continue;
    const candidate = adds.get(l.text.trim())?.find((a) => !twin.has(a));
    if (candidate) {
      twin.set(l, candidate);
      twin.set(candidate, l);
    }
  }
  // Runs of moved lines on one side, kept when they add up to a block.
  let run: CodeLine[] = [];
  const close = () => {
    const weight = run.reduce((s, l) => s + significant(l.text), 0);
    if (run.length > 0 && weight >= 20) {
      blocks++;
      for (const l of run) {
        l.moved = blocks;
        const other = twin.get(l);
        if (other) other.moved = blocks;
      }
    }
    run = [];
  };
  for (const l of flat) {
    if (twin.has(l) && (l.kind === 'del' || l.kind === 'add')) {
      if (run.length > 0 && run[0]?.kind !== l.kind) close();
      run.push(l);
    } else if (!(l.kind === 'ctx' && l.text.trim() === '')) close();
  }
  close();
  // A twin whose own block did not make it stays plain.
  for (const l of flat) if (l.moved !== undefined && !twin.has(l)) delete l.moved;
  return blocks;
}

// ---- reading a diff ----
const lineOf = (l: DiffLine): CodeLine =>
  l.kind === 'ctx'
    ? { kind: 'ctx', old: l.old, new: l.new, text: l.text }
    : l.kind === 'add'
      ? { kind: 'add', new: l.new, text: l.text }
      : l.kind === 'del'
        ? { kind: 'del', old: l.old, text: l.text }
        : { kind: 'note', text: l.text };

function statusOf(file: DiffFile): { status: CodeFile['status']; from?: string } {
  const meta = file.meta.join('\n');
  const renamed = /rename from (.+)/.exec(meta)?.[1];
  if (renamed) return { status: 'renamed', from: renamed };
  if (/new file mode/.test(meta)) return { status: 'added' };
  if (/deleted file mode/.test(meta)) return { status: 'deleted' };
  return { status: 'modified' };
}

// A hunk by what it holds, to tell the one the person read from a new one.
const hunkKey = (path: string, h: { lines: { kind: string; text: string }[] }) =>
  `${path}\n${h.lines
    .filter((l) => l.kind === 'add' || l.kind === 'del')
    .map((l) => (l.kind === 'add' ? '+' : '-') + l.text)
    .join('\n')}`;

export function readDiff(text: string, earlier?: string): CodeDiff {
  const before = earlier === undefined ? undefined : parseDiff(earlier);
  const seenHunks = new Set(before?.flatMap((f) => f.hunks.map((h) => hunkKey(f.path, h))) ?? []);
  const seenFiles = new Set(before?.map((f) => f.path) ?? []);
  const files: CodeFile[] = parseDiff(text).map((file) => {
    let lastEnd = 0;
    const hunks: CodeHunk[] = file.hunks.map((h) => {
      const lines = h.lines.map(lineOf);
      // Words, on a run of removed lines followed by as many added ones.
      for (let i = 0; i < lines.length; i++) {
        if (lines[i]?.kind !== 'del') continue;
        let d = i;
        while (lines[d]?.kind === 'del') d++;
        let a = d;
        while (lines[a]?.kind === 'add') a++;
        const dels = d - i;
        const adds = a - d;
        if (dels === adds)
          for (let k = 0; k < dels; k++) {
            const x = lines[i + k];
            const y = lines[d + k];
            if (!x || !y) continue;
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
      const last = [...lines].reverse().find((l) => l.old !== undefined)?.old;
      lastEnd = last ?? lastEnd;
      return { header: h.header, lines, gap, fresh: !seenHunks.has(hunkKey(file.path, h)) };
    });
    const { status, from } = statusOf(file);
    const generated = generatedReason({ path: file.path, hunks });
    const moved = markMoved(hunks);
    const since: CodeFile['since'] =
      before === undefined
        ? 'none'
        : !seenFiles.has(file.path)
          ? 'new'
          : hunks.some((h) => h.fresh)
            ? 'changed'
            : 'same';
    return {
      path: file.path,
      ...(from ? { from } : {}),
      status,
      adds: file.additions,
      dels: file.deletions,
      hunks,
      ...(generated ? { generated } : {}),
      since,
      moved,
    };
  });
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
  const n = a.length;
  const m = b.length;
  const table = new Uint32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      table[at(i, j)] =
        a[i] === b[j]
          ? (table[at(i + 1, j + 1)] ?? 0) + 1
          : Math.max(table[at(i + 1, j)] ?? 0, table[at(i, j + 1)] ?? 0);
  type Op = { t: ' ' | '-' | '+'; text: string; old: number; neu: number };
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) ops.push({ t: ' ', text: a[i] ?? '', old: ++i, neu: ++j });
    else if (j >= m || (i < n && (table[at(i + 1, j)] ?? 0) >= (table[at(i, j + 1)] ?? 0)))
      ops.push({ t: '-', text: a[i] ?? '', old: ++i, neu: 0 });
    else ops.push({ t: '+', text: b[j] ?? '', old: 0, neu: ++j });
  }
  const keep = new Set<number>();
  ops.forEach((op, k) => {
    if (op.t === ' ') return;
    for (let d = -3; d <= 3; d++) keep.add(k + d);
  });
  const out = [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`];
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

// «12 files · +340 −310 · 2 new since round 1».
export function summaryOf(diff: CodeDiff): {
  files: number;
  adds: number;
  dels: number;
  fresh: number;
} {
  return {
    files: diff.files.filter((f) => !f.generated).length,
    adds: diff.adds,
    dels: diff.dels,
    fresh: diff.fresh,
  };
}
