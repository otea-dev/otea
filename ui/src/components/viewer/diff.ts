import type { Rect } from './camera-math.ts';

// What changed between two captures, pixel by pixel, for the viewer's difference view: a layer that
// marks the pixels that differ (the colour grows with how much) and the zones they gather in, so the
// person can go from one change to the next instead of hunting a page for them. Pure: it takes two
// RGBA buffers of the same size and gives back a buffer and a list; the viewer draws them.

export type DiffResult = {
  // RGBA of the marks, same size as the inputs: transparent where nothing changed.
  marks: Uint8ClampedArray;
  // How many pixels changed, of how many.
  changed: number;
  total: number;
  // The zones the changes gather in, top to bottom, in the buffers' pixels.
  zones: Rect[];
  // Some pixel differs outside every zone: under the noise level, or too few to make one.
  faint: boolean;
};

// At or below this (of 255, in the channel that differs most) a difference is resampling and
// compression, not a change; a page's background turning a shade darker is above it.
export const NOISE = 8;
// A zone is built on cells of this many pixels; a cell with fewer changed pixels than this is dust.
const CELL = 16;
const DUST = 3;

// The marks' colour: a warm magenta no page of the product uses, so it never reads as part of one.
const MARK = [255, 38, 120] as const;

type Job = { a: Uint8ClampedArray; b: Uint8ClampedArray; w: number; h: number };

export function newDiff({ w, h }: { w: number; h: number }): {
  marks: Uint8ClampedArray;
  cells: Uint16Array;
  // The cells that hold a difference under the noise level.
  under: Uint8Array;
  cols: number;
  rows: number;
} {
  const cols = Math.ceil(w / CELL);
  const rows = Math.ceil(h / CELL);
  return {
    marks: new Uint8ClampedArray(w * h * 4),
    cells: new Uint16Array(cols * rows),
    under: new Uint8Array(cols * rows),
    cols,
    rows,
  };
}

// The pixels of rows [from, to): marks them and counts them in their cell. Returns how many changed.
export function diffRows(
  job: Job,
  out: ReturnType<typeof newDiff>,
  from: number,
  to: number,
): number {
  const { a, b, w } = job;
  let changed = 0;
  for (let y = from; y < to; y++) {
    const row = Math.floor(y / CELL) * out.cols;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dr = Math.abs((a[i] ?? 0) - (b[i] ?? 0));
      const dg = Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0));
      const db = Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0));
      const d = Math.max(dr, dg, db);
      if (d === 0) continue;
      const k = row + Math.floor(x / CELL);
      if (d <= NOISE) {
        out.under[k] = 1;
        continue;
      }
      changed++;
      out.cells[k] = (out.cells[k] ?? 0) + 1;
      out.marks[i] = MARK[0];
      out.marks[i + 1] = MARK[1];
      out.marks[i + 2] = MARK[2];
      // Faint changes show faintly, a real one fully.
      out.marks[i + 3] = Math.min(255, 110 + d);
    }
  }
  return changed;
}

// The zones: the cells that hold changes, grown by one cell so a headline's letters make one zone
// and not forty, joined where they touch, each as the rectangle that holds them.
export function zonesOf(
  cells: Uint16Array,
  cols: number,
  rows: number,
  w: number,
  h: number,
): Rect[] {
  const live = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if ((cells[r * cols + c] ?? 0) < DUST) continue;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols) live[rr * cols + cc] = 1;
        }
      }
    }
  }
  const seen = new Uint8Array(cols * rows);
  const zones: Rect[] = [];
  for (let start = 0; start < live.length; start++) {
    if (!live[start] || seen[start]) continue;
    let [c0, r0, c1, r1] = [cols, rows, 0, 0];
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const at = stack.pop() ?? 0;
      const r = Math.floor(at / cols);
      const c = at % cols;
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
        if (cc < 0 || cc >= cols || rr < 0 || rr >= rows) continue;
        const to = rr * cols + cc;
        if (live[to] && !seen[to]) {
          seen[to] = 1;
          stack.push(to);
        }
      }
    }
    // Only zones that hold a real change (the grown ring alone is no zone).
    let real = 0;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) real += cells[r * cols + c] ?? 0;
    if (real < DUST) continue;
    zones.push({
      x: c0 * CELL,
      y: r0 * CELL,
      w: Math.min(w, (c1 + 1) * CELL) - c0 * CELL,
      h: Math.min(h, (r1 + 1) * CELL) - r0 * CELL,
    });
  }
  return zones.sort((p, q) => p.y - q.y || p.x - q.x);
}

function resultOf(job: Job, out: ReturnType<typeof newDiff>, changed: number): DiffResult {
  const zones = zonesOf(out.cells, out.cols, out.rows, job.w, job.h);
  // A zone is made of whole cells, so a cell stands inside one or outside them all.
  const faint = out.cells.some((n, k) => {
    if (n === 0 && !out.under[k]) return false;
    const x = (k % out.cols) * CELL;
    const y = Math.floor(k / out.cols) * CELL;
    return !zones.some((z) => x >= z.x && x < z.x + z.w && y >= z.y && y < z.y + z.h);
  });
  return { marks: out.marks, changed, total: job.w * job.h, zones, faint };
}

export function diffSync(job: Job): DiffResult {
  const out = newDiff(job);
  return resultOf(job, out, diffRows(job, out, 0, job.h));
}

// The same, in slices of about `budget` pixels with a breath between them, so a page of twenty
// million pixels never stops the one that is being dragged. Cancelled by `signal`.
export async function diffAsync(
  job: Job,
  signal: { cancelled: boolean },
  budget = 1_500_000,
): Promise<DiffResult | null> {
  const out = newDiff(job);
  const rows = Math.max(1, Math.floor(budget / job.w));
  let changed = 0;
  for (let y = 0; y < job.h; y += rows) {
    if (signal.cancelled) return null;
    changed += diffRows(job, out, y, Math.min(job.h, y + rows));
    await new Promise<void>((done) => setTimeout(done, 0));
  }
  if (signal.cancelled) return null;
  return resultOf(job, out, changed);
}

// «3,2 %»: how much of the capture changed, at one decimal and never rounded to nothing.
export function shareWord(changed: number, total: number, decimal: string): string {
  if (changed === 0) return '0';
  const share = (changed / total) * 100;
  const text = share < 0.1 ? '<0.1' : share < 10 ? share.toFixed(1) : String(Math.round(share));
  return text.replace('.', decimal);
}
