// The words that changed inside a changed line, for every place that draws a diff of code: the
// review's reader and the item's page.

export type Piece = { op: 'same' | 'del' | 'ins'; text: string };

const TOKEN = /\s+|[A-Za-z0-9_$]+|[^\sA-Za-z0-9_$]/gu;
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

// Each line that changed with its own words: a run of removed lines beside the added ones that
// replaced them, line by line.
export function pairWords<Line extends { kind: string; text: string }>(
  lines: readonly Line[],
): Map<Line, Piece[]> {
  const out = new Map<Line, Piece[]>();
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]?.kind !== 'del') continue;
    let d = i;
    while (lines[d]?.kind === 'del') d++;
    let a = d;
    while (lines[a]?.kind === 'add') a++;
    for (let k = 0; k < Math.min(d - i, a - d); k++) {
      const x = lines[i + k] as Line;
      const y = lines[d + k] as Line;
      const words = wordPieces(x.text, y.text);
      if (!words) continue;
      out.set(
        x,
        words.filter((p) => p.op !== 'ins'),
      );
      out.set(
        y,
        words.filter((p) => p.op !== 'del'),
      );
    }
    i = a - 1;
  }
  return out;
}
