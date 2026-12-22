import type { Rect } from '../viewer/camera-math.ts';
import { NOISE } from '../viewer/diff.ts';

// A visual difference that reads a page the way a person does: first it lines the rows of the two
// captures up (so a band that came in the middle moves everything under it down and marks none of
// it), then it compares what lines up. The band itself is said once, as a band. The way is a
// patience diff over the rows: rows that are unique in both captures (text, an image's edge) anchor
// the alignment, and the stretches between anchors are filled by what they hold in common.

export type Band = { y: number; h: number };

// A place that changed. `gone`: the newer capture shows nothing there, the older one did.
export type ChangedZone = Rect & { gone?: true };

export type AlignedDiff = {
  changed: number;
  // Rows the newer capture has that the older did not, and rows the older had that are gone (at the
  // row of the newer capture where they were).
  inserted: Band[];
  removed: Band[];
  zones: ChangedZone[];
  // Row of the newer capture → row of the older, or -1.
  rows: Int32Array;
};

const CELL = 16;
const DUST = 3;
// How tall the mark of the seam left by removed rows is.
const SEAM = 4;

// Places closer than this, in the picture's pixels, are one to a person looking, when one box around
// them holds little that is neither.
const NEAR = 12;
const SPARE = 1.2;

// The places that changed as a person counts them: those that overlap or stand close are one. It is
// said as gone only when nothing came anywhere in it.
export function mergeZones(zones: readonly ChangedZone[], near = NEAR): ChangedZone[] {
  const out = zones.map((z) => ({ ...z }));
  const close = (a: Rect, b: Rect) =>
    a.x <= b.x + b.w + near &&
    b.x <= a.x + a.w + near &&
    a.y <= b.y + b.h + near &&
    b.y <= a.y + a.h + near;
  // A flat place counts as the seam it is drawn as.
  const area = (r: Rect) => r.w * Math.max(r.h, SEAM);
  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      const a = out[i] as ChangedZone;
      const b = out[j] as ChangedZone;
      if (!close(a, b)) continue;
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      const joined = {
        x,
        y,
        w: Math.max(a.x + a.w, b.x + b.w) - x,
        h: Math.max(a.y + a.h, b.y + b.h) - y,
      };
      if (area(joined) > SPARE * (area(a) + area(b))) continue;
      out[i] = { ...joined, ...(a.gone && b.gone ? { gone: true as const } : {}) };
      out.splice(j, 1);
      // Grown, it may now reach one passed over.
      j = i;
    }
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

// One number for each row, the same for rows that look the same: its pixels with the low bits
// dropped (so a hair of anti-aliasing is nothing), every second pixel.
export function rowHashes(data: Uint8ClampedArray, w: number, h: number): Uint32Array {
  const out = new Uint32Array(h);
  for (let y = 0; y < h; y++) {
    let hash = 2166136261;
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      hash = Math.imul(
        hash ^
          (((data[i] ?? 0) >> 4) |
            (((data[i + 1] ?? 0) >> 4) << 4) |
            (((data[i + 2] ?? 0) >> 4) << 8)),
        16777619,
      );
    }
    out[y] = hash >>> 0;
  }
  return out;
}

// The longest increasing run of `values` (their indexes), for patience's anchors.
function increasing(values: readonly number[]): number[] {
  const tails: number[] = [];
  const prev = new Array<number>(values.length).fill(-1);
  for (let i = 0; i < values.length; i++) {
    const v = values[i] as number;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((values[tails[mid] as number] as number) < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1] as number;
    tails[lo] = i;
  }
  const out: number[] = [];
  for (let at = tails.at(-1) ?? -1; at >= 0; at = prev[at] as number) out.push(at);
  return out.reverse();
}

// For each row of `after`, the row of `before` it lines up with, or -1.
export function alignRows(before: Uint32Array, after: Uint32Array): Int32Array {
  const map = new Int32Array(after.length).fill(-1);
  const walk = (b0: number, b1: number, a0: number, a1: number) => {
    // The common start and end first.
    while (b0 < b1 && a0 < a1 && before[b0] === after[a0]) map[a0++] = b0++;
    while (b0 < b1 && a0 < a1 && before[b1 - 1] === after[a1 - 1]) map[--a1] = --b1;
    if (b0 >= b1 || a0 >= a1) return;
    // Rows that are in the middle once on each side.
    const inB = new Map<number, number>();
    const seenB = new Set<number>();
    for (let i = b0; i < b1; i++) {
      const hash = before[i] as number;
      if (seenB.has(hash)) inB.delete(hash);
      else {
        seenB.add(hash);
        inB.set(hash, i);
      }
    }
    const count = new Map<number, number>();
    for (let j = a0; j < a1; j++)
      count.set(after[j] as number, (count.get(after[j] as number) ?? 0) + 1);
    const pairs: { b: number; a: number }[] = [];
    for (let j = a0; j < a1; j++) {
      const hash = after[j] as number;
      const i = inB.get(hash);
      if (i !== undefined && count.get(hash) === 1) pairs.push({ b: i, a: j });
    }
    if (pairs.length === 0) return;
    const keep = increasing(pairs.map((p) => p.b)).map((k) => pairs[k] as { b: number; a: number });
    let pb = b0;
    let pa = a0;
    for (const { b, a } of keep) {
      walk(pb, b, pa, a);
      map[a] = b;
      pb = b + 1;
      pa = a + 1;
    }
    walk(pb, b1, pa, a1);
  };
  walk(0, before.length, 0, after.length);
  return map;
}

// A stretch of the newer capture that lined up with nothing, standing between rows that did, is set
// beside what the older one holds in the same place: as many rows as there are on both sides are the
// same rows changed (a header that turned another colour, a headline reworded), compared row by row;
// only what one side has more of is a band that came or went.
export function fillGaps(map: Int32Array, hb: number): void {
  let y = 0;
  while (y < map.length) {
    if ((map[y] as number) !== -1) {
      y++;
      continue;
    }
    let end = y;
    while (end < map.length && (map[end] as number) === -1) end++;
    const prev = y > 0 ? (map[y - 1] as number) : -1;
    const next = end < map.length ? (map[end] as number) : hb;
    const room = Math.max(0, next - (prev + 1));
    const paired = Math.min(end - y, room);
    for (let k = 0; k < paired; k++) map[y + k] = prev + 1 + k;
    y = end;
  }
}

// Runs of rows with the same answer, as bands.
function bandsOf(flags: (y: number) => boolean, n: number): Band[] {
  const out: Band[] = [];
  let start = -1;
  for (let y = 0; y <= n; y++) {
    const on = y < n && flags(y);
    if (on && start < 0) start = y;
    if (!on && start >= 0) {
      out.push({ y: start, h: y - start });
      start = -1;
    }
  }
  return out;
}

// Nothing is drawn in a rectangle of a capture `w` wide: every pixel of it is as its first. `rowOf`
// says which row of this capture answers a row of the rectangle (-1: none).
export function blankIn(
  data: Uint8ClampedArray,
  w: number,
  rect: Rect,
  rowOf: (y: number) => number = (y) => y,
): boolean {
  let first: number | undefined;
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    const row = rowOf(y);
    if (row < 0) continue;
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      const i = (row * w + x) * 4;
      first ??= i;
      for (let c = 0; c < 3; c++)
        if (Math.abs((data[i + c] ?? 0) - (data[first + c] ?? 0)) > NOISE) return false;
    }
  }
  return true;
}

// Both captures as RGBA at one width (`w`), heights `hb` and `ha`.
export function alignedDiff(
  before: Uint8ClampedArray,
  hb: number,
  after: Uint8ClampedArray,
  ha: number,
  w: number,
): AlignedDiff {
  const rows = alignRows(rowHashes(before, w, hb), rowHashes(after, w, ha));
  fillGaps(rows, hb);
  const cols = Math.ceil(w / CELL);
  const cellRows = Math.ceil(ha / CELL);
  const cells = new Uint16Array(cols * cellRows);
  let changed = 0;
  // Bands: after rows with no counterpart, and the gaps the older rows left between two that do.
  // Whatever came or went counts, however thin and wherever it was, the top and the foot included.
  const inserted = bandsOf((y) => rows[y] === -1, ha);
  const insertedRows = new Uint8Array(ha);
  for (const b of inserted) for (let y = b.y; y < b.y + b.h; y++) insertedRows[y] = 1;
  const removed: Band[] = [];
  let lastB = -1;
  for (let y = 0; y < ha; y++) {
    const b = rows[y] as number;
    if (b < 0) continue;
    if (b - lastB - 1 > 0) removed.push({ y, h: b - lastB - 1 });
    lastB = b;
  }
  if (hb - lastB - 1 > 0) removed.push({ y: ha, h: hb - lastB - 1 });
  for (let y = 0; y < ha; y++) {
    const row = y * w;
    if (insertedRows[y]) continue;
    const b = rows[y] as number;
    for (let x = 0; x < w; x++) {
      const i = (b * w + x) * 4;
      const o = (row + x) * 4;
      const d = Math.max(
        Math.abs((before[i] ?? 0) - (after[o] ?? 0)),
        Math.abs((before[i + 1] ?? 0) - (after[o + 1] ?? 0)),
        Math.abs((before[i + 2] ?? 0) - (after[o + 2] ?? 0)),
      );
      if (d <= NOISE) continue;
      changed++;
      const cell = Math.floor(y / CELL) * cols + Math.floor(x / CELL);
      cells[cell] = (cells[cell] ?? 0) + 1;
    }
  }
  // Zones: the bands, and the cells of changed pixels grown by one and joined.
  const zones: ChangedZone[] = inserted.map((b) => ({ x: 0, y: b.y, w, h: b.h }));
  const live = new Uint8Array(cols * cellRows);
  for (let r = 0; r < cellRows; r++)
    for (let c = 0; c < cols; c++) {
      if ((cells[r * cols + c] ?? 0) < DUST) continue;
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr >= 0 && rr < cellRows && cc >= 0 && cc < cols) live[rr * cols + cc] = 1;
        }
    }
  const seen = new Uint8Array(live.length);
  for (let s = 0; s < live.length; s++) {
    if (!live[s] || seen[s]) continue;
    let [c0, r0, c1, r1] = [cols, cellRows, 0, 0];
    const stack = [s];
    seen[s] = 1;
    let real = 0;
    while (stack.length > 0) {
      const at = stack.pop() as number;
      const r = Math.floor(at / cols);
      const c = at % cols;
      real += cells[at] ?? 0;
      c0 = Math.min(c0, c);
      c1 = Math.max(c1, c);
      r0 = Math.min(r0, r);
      r1 = Math.max(r1, r);
      for (const [dc, dr] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const cc = c + dc;
        const rr = r + dr;
        if (cc < 0 || cc >= cols || rr < 0 || rr >= cellRows) continue;
        const to = rr * cols + cc;
        if (live[to] && !seen[to]) {
          seen[to] = 1;
          stack.push(to);
        }
      }
    }
    if (real < DUST) continue;
    const zone = {
      x: c0 * CELL,
      y: r0 * CELL,
      w: Math.min(w, (c1 + 1) * CELL) - c0 * CELL,
      h: Math.min(ha, (r1 + 1) * CELL) - r0 * CELL,
    };
    const gone = blankIn(after, w, zone) && !blankIn(before, w, zone, (y) => rows[y] as number);
    zones.push(gone ? { ...zone, gone: true } : zone);
  }
  // What went is a zone too: the seam where it was, so the walk over the zones reaches it.
  for (const lost of removed) {
    const top = Math.max(0, Math.min(ha - SEAM, lost.y - SEAM / 2));
    zones.push({ x: 0, y: top, w, h: Math.min(SEAM, ha), gone: true });
  }
  zones.sort((p, q) => p.y - q.y || p.x - q.x);
  return { changed, inserted, removed, zones, rows };
}
