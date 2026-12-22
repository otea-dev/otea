// The edits that turn one list of strings into another (lines of a file, blocks or words of a
// document). Bounded in memory and time whatever the size: what both ends share is taken first, then
// the entries found once on each side hold the two together (patience), and only what is left between
// them is searched for its shortest edit (Myers), up to a limit past which it reads as one replaced by
// the other.

// `a` and `b` are the places in each list; a removed entry has only `a`, an added one only `b`.
export type SeqOp = { op: 'same' | 'del' | 'ins'; a: number; b: number };

// The longest edit searched for: its trace takes the square of this in memory.
const MAX_EDITS = 1500;
const MAX_DEPTH = 40;

export function diffSeq(a: readonly string[], b: readonly string[]): SeqOp[] {
  const out: SeqOp[] = [];
  const same = (x: number, y: number) => out.push({ op: 'same', a: x, b: y });
  const gone = (from: number, to: number) => {
    for (let i = from; i < to; i++) out.push({ op: 'del', a: i, b: -1 });
  };
  const came = (from: number, to: number) => {
    for (let j = from; j < to; j++) out.push({ op: 'ins', a: -1, b: j });
  };

  const walk = (a0: number, a1: number, b0: number, b1: number, depth: number) => {
    let x = a0;
    let y = b0;
    while (x < a1 && y < b1 && a[x] === b[y]) same(x++, y++);
    let tail = 0;
    while (a1 - tail > x && b1 - tail > y && a[a1 - 1 - tail] === b[b1 - 1 - tail]) tail++;
    const endA = a1 - tail;
    const endB = b1 - tail;
    if (x === endA) came(y, endB);
    else if (y === endB) gone(x, endA);
    else {
      const holds = depth < MAX_DEPTH ? anchors(a, x, endA, b, y, endB) : [];
      if (holds.length === 0) shortest(x, endA, y, endB);
      else {
        let fromA = x;
        let fromB = y;
        for (const [i, j] of holds) {
          walk(fromA, i, fromB, j, depth + 1);
          same(i, j);
          fromA = i + 1;
          fromB = j + 1;
        }
        walk(fromA, endA, fromB, endB, depth + 1);
      }
    }
    for (let k = 0; k < tail; k++) same(endA + k, endB + k);
  };

  const shortest = (a0: number, a1: number, b0: number, b1: number) => {
    const n = a1 - a0;
    const m = b1 - b0;
    const limit = Math.min(n + m, MAX_EDITS);
    const v = new Int32Array(2 * limit + 3);
    const mid = limit + 1;
    const trace: Int32Array[] = [];
    let found = -1;
    for (let d = 0; d <= limit && found < 0; d++) {
      for (let k = -d; k <= d; k += 2) {
        const down = k === -d || (k !== d && (v[mid + k - 1] ?? 0) < (v[mid + k + 1] ?? 0));
        let i = down ? (v[mid + k + 1] ?? 0) : (v[mid + k - 1] ?? 0) + 1;
        let j = i - k;
        while (i < n && j < m && a[a0 + i] === b[b0 + j]) {
          i++;
          j++;
        }
        v[mid + k] = i;
        if (i >= n && j >= m) {
          found = d;
          break;
        }
      }
      trace.push(v.slice(mid - d, mid + d + 1));
    }
    if (found < 0) {
      gone(a0, a1);
      came(b0, b1);
      return;
    }
    const back: SeqOp[] = [];
    let i = n;
    let j = m;
    for (let d = found; d > 0; d--) {
      const prev = trace[d - 1] as Int32Array;
      const at = (k: number) => prev[k + d - 1] ?? 0;
      const k = i - j;
      const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
      const pk = down ? k + 1 : k - 1;
      const pi = at(pk);
      const pj = pi - pk;
      // Where the edit landed, before the run of equal entries after it.
      const si = down ? pi : pi + 1;
      while (i > si) back.push({ op: 'same', a: a0 + --i, b: b0 + --j });
      if (down) back.push({ op: 'ins', a: -1, b: b0 + pj });
      else back.push({ op: 'del', a: a0 + pi, b: -1 });
      i = pi;
      j = pj;
    }
    while (i > 0 && j > 0) back.push({ op: 'same', a: a0 + --i, b: b0 + --j });
    for (let k = back.length - 1; k >= 0; k--) out.push(back[k] as SeqOp);
  };

  walk(0, a.length, 0, b.length, 0);
  return ordered(out);
}

// Entries found exactly once on each side, the longest run of them that keeps both orders.
function anchors(
  a: readonly string[],
  a0: number,
  a1: number,
  b: readonly string[],
  b0: number,
  b1: number,
): [number, number][] {
  const seen = new Map<string, { na: number; nb: number; i: number; j: number }>();
  for (let i = a0; i < a1; i++) {
    const key = a[i] as string;
    const hit = seen.get(key);
    if (hit) hit.na++;
    else seen.set(key, { na: 1, nb: 0, i, j: -1 });
  }
  for (let j = b0; j < b1; j++) {
    const hit = seen.get(b[j] as string);
    if (hit) {
      hit.nb++;
      hit.j = j;
    }
  }
  const pairs: [number, number][] = [];
  for (const h of seen.values()) if (h.na === 1 && h.nb === 1) pairs.push([h.i, h.j]);
  pairs.sort((p, q) => p[0] - q[0]);
  // Longest increasing run of the places in b.
  const tops: number[] = [];
  const back: number[] = [];
  pairs.forEach(([, j], index) => {
    let lo = 0;
    let hi = tops.length;
    while (lo < hi) {
      const half = (lo + hi) >> 1;
      if ((pairs[tops[half] as number] as [number, number])[1] < j) lo = half + 1;
      else hi = half;
    }
    back[index] = lo > 0 ? (tops[lo - 1] as number) : -1;
    tops[lo] = index;
  });
  const run: [number, number][] = [];
  for (let at = tops.at(-1) ?? -1; at >= 0; at = back[at] ?? -1)
    run.push(pairs[at] as [number, number]);
  return run.reverse();
}

// At one place, what went is said before what came.
function ordered(ops: SeqOp[]): SeqOp[] {
  const out: SeqOp[] = [];
  let came: SeqOp[] = [];
  for (const op of ops) {
    if (op.op === 'ins') came.push(op);
    else {
      if (op.op === 'same') {
        for (const one of came) out.push(one);
        came = [];
      }
      out.push(op);
    }
  }
  for (const one of came) out.push(one);
  return out;
}
