import { NOISE } from '../viewer/diff.ts';
import {
  type AlignedDiff,
  alignedDiff,
  blankIn,
  type ChangedZone,
  mergeZones,
} from './align-diff.ts';

// The places that changed between two captures, found as a person sees a page: things on a ground,
// parted by the ground's own space, or where one plain colour meets another. A thing found as it was
// in the older capture, wherever it now stands in its column, only moved. One that is not found
// changed, and its outline runs through the space around it, so it never crosses anything. What
// nothing parts cannot be outlined well, and then no line is drawn at all.

type Box = { x: number; y: number; w: number; h: number };
type Shot = { data: Uint8ClampedArray; w: number; h: number };

export type Places = AlignedDiff & {
  // Every place the rows' own comparison found: tinted, never outlined, when nothing better can be.
  loose: ChangedZone[];
  // Something changed that could not be bounded.
  unbounded: boolean;
  // Pixels differ by their position, and everything there is was there before.
  moved: boolean;
  // Almost nothing of either capture is in the other: the two may not have been taken alike.
  most: boolean;
};

// The space that parts two things, one above the other and side by side (wider than a word's).
const GAP_Y = 5;
const GAP_X = 14;
// Pixels that may differ in a thing that is the same.
const DUST = 3;
// A thing this much of the picture is the picture: an outline of it says nothing.
const WHOLE = 0.6;
// The room a line needs where something went and nothing stands now.
const ROOM = 4;
// The spread of the pixels around one above which it is on an edge, and how far past what they hold
// a pixel on an edge may stand and still be the same edge drawn again.
const EDGE = 40;
const SOFT = 24;
// Fewer pixels than this that really differ are dust.
const FEW = 2;
// The differing parts of a thing are outlined alone when they are at most FEW_PARTS and this share
// of it, each with this room around it; pixels within a cell of CLUSTER are one part.
const SMALL = 0.35;
const FEW_PARTS = 4;
const PAD = 4;
const CLUSTER = 8;
// «Almost everything»: this share of the things of each capture is not in the other, of enough things
// that a share says something.
const MOST = 0.85;
const ENOUGH = 8;

const differs = (a: Uint8ClampedArray, i: number, b: Uint8ClampedArray, j: number): boolean =>
  Math.abs((a[i] ?? 0) - (b[j] ?? 0)) > NOISE ||
  Math.abs((a[i + 1] ?? 0) - (b[j + 1] ?? 0)) > NOISE ||
  Math.abs((a[i + 2] ?? 0) - (b[j + 2] ?? 0)) > NOISE;

// The colour there is most of, as the place of one pixel of it.
function groundOf({ data }: Shot): number {
  const seen = new Map<number, { n: number; at: number }>();
  let best = { n: 0, at: 0 };
  for (let at = 0; at < data.length; at += 12) {
    const key =
      (((data[at] ?? 0) >> 3) << 10) |
      (((data[at + 1] ?? 0) >> 3) << 5) |
      ((data[at + 2] ?? 0) >> 3);
    let found = seen.get(key);
    if (!found) {
      found = { n: 0, at };
      seen.set(key, found);
    }
    found.n++;
    if (found.n > best.n) best = found;
  }
  return best.at;
}

// The stretches of a box along one way: what stands between the ground's gaps, parted also where two
// plain lines of different colours touch.
function cut(shot: Shot, ground: number, box: Box, across: boolean): Box[] {
  const { data, w } = shot;
  const length = across ? box.h : box.w;
  const span = across ? box.w : box.h;
  const at = (i: number, k: number) =>
    (across ? (box.y + i) * w + box.x + k : (box.y + k) * w + box.x + i) * 4;
  // Where each line starts when it is all one colour, or -1.
  const plain = new Int32Array(length);
  const empty = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    const first = at(i, 0);
    let one = true;
    for (let k = 1; k < span && one; k++) one = !differs(data, at(i, k), data, first);
    plain[i] = one ? first : -1;
    empty[i] = one && !differs(data, first, data, ground) ? 1 : 0;
  }
  const out: Box[] = [];
  const take = (from: number, to: number) =>
    out.push(
      across
        ? { x: box.x, y: box.y + from, w: box.w, h: to - from }
        : { x: box.x + from, y: box.y, w: to - from, h: box.h },
    );
  const gap = across ? GAP_Y : GAP_X;
  let start = -1;
  for (let i = 0; i < length; i++) {
    if (start < 0) {
      if (!empty[i]) start = i;
      continue;
    }
    if (empty[i]) {
      let end = i;
      while (end < length && empty[end]) end++;
      if (end === length || end - i >= gap) {
        take(start, i);
        start = -1;
      }
      i = end - 1;
      continue;
    }
    const [was, now] = [plain[i - 1] as number, plain[i] as number];
    if (was >= 0 && now >= 0 && differs(data, was, data, now)) {
      take(start, i);
      start = i;
    }
  }
  if (start >= 0) take(start, length);
  return out;
}

// The things of a capture: it is cut one way and the other until nothing parts it.
function things(shot: Shot, ground: number): Box[] {
  const out: Box[] = [];
  const split = (box: Box) => {
    for (const across of [true, false]) {
      const parts = cut(shot, ground, box, across);
      const [only] = parts;
      if (parts.length === 1 && only && only.w === box.w && only.h === box.h) continue;
      for (const part of parts) split(part);
      return;
    }
    out.push(box);
  };
  split({ x: 0, y: 0, w: shot.w, h: shot.h });
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

const overlapX = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w;

// Where a thing of one capture stands in the other, in its own column: the nearest such row to where
// it was, that no other thing has taken; null when it is not there.
function find(from: Shot, box: Box, to: Shot, taken: readonly Box[]): number | null {
  if (box.x + box.w > to.w || box.h > to.h) return null;
  // The rows with most in them first: a wrong place is told at once.
  const busy = Array.from({ length: box.h }, (_, dy) => {
    let turns = 0;
    const row = ((box.y + dy) * from.w + box.x) * 4;
    for (let x = 1; x < box.w; x++)
      if (differs(from.data, row + x * 4, from.data, row + x * 4 - 4)) turns++;
    return { dy, turns };
  })
    .sort((a, b) => b.turns - a.turns)
    .map((r) => r.dy);
  const same = (y: number) => {
    let off = 0;
    for (const dy of busy) {
      const i = ((box.y + dy) * from.w + box.x) * 4;
      const j = ((y + dy) * to.w + box.x) * 4;
      for (let x = 0; x < box.w; x++)
        if (differs(from.data, i + x * 4, to.data, j + x * 4) && ++off > DUST) return false;
    }
    return true;
  };
  const last = to.h - box.h;
  for (let far = 0; far <= Math.max(box.y, last - box.y); far++)
    for (const y of far === 0 ? [box.y] : [box.y - far, box.y + far]) {
      if (y < 0 || y > last) continue;
      const claimed = taken.some((t) => overlapX(t, box) && y < t.y + t.h && t.y < y + box.h);
      if (!claimed && same(y)) return y;
    }
  return null;
}

// Each thing of `from` with its row in `to`, and those that are not there.
function match(from: Shot, list: readonly Box[], to: Shot) {
  const taken: Box[] = [];
  const found: { box: Box; y: number }[] = [];
  const not: Box[] = [];
  for (const box of list) {
    const y = find(from, box, to, taken);
    if (y === null) not.push(box);
    else {
      taken.push({ ...box, y });
      found.push({ box, y });
    }
  }
  return { found, not };
}

// The rows each of a thing's rows lined up with, and the pixels of it that really differ there; null
// when a row of it lined up with nothing. A difference on an edge that the pixels around it already
// hold is the same edge drawn again (another build of the browser, a hair of anti-aliasing), not a
// change; on a plain ground, however faint, it is one.
function realIn(box: Box, now: Shot, old: Shot, rows: Int32Array): Uint8Array | null {
  const out = new Uint8Array(box.w * box.h);
  const { w } = now;
  // The least and the most of one channel in the nine pixels around (x, y).
  const around = (shot: Shot, x: number, y: number, c: number): [number, number] => {
    let lo = 255;
    let hi = 0;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const xx = Math.min(w - 1, Math.max(0, x + dx));
        const yy = Math.min(shot.h - 1, Math.max(0, y + dy));
        const v = shot.data[(yy * w + xx) * 4 + c] ?? 0;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    return [lo, hi];
  };
  for (let y = box.y; y < box.y + box.h; y++) {
    const b = rows[y] ?? -1;
    if (b < 0) return null;
    for (let x = box.x; x < box.x + box.w; x++) {
      const i = (y * w + x) * 4;
      const j = (b * w + x) * 4;
      if (!differs(now.data, i, old.data, j)) continue;
      let edge = false;
      let past = 0;
      for (let c = 0; c < 3; c++) {
        const [nlo, nhi] = around(now, x, y, c);
        const [olo, ohi] = around(old, x, b, c);
        if (nhi - nlo > EDGE || ohi - olo > EDGE) edge = true;
        const is = now.data[i + c] ?? 0;
        const was = old.data[j + c] ?? 0;
        past = Math.max(past, olo - is, is - ohi, nlo - was, was - nhi);
      }
      if (!edge || past > SOFT) out[(y - box.y) * box.w + (x - box.x)] = 1;
    }
  }
  return out;
}

// The boxes that hold the marked pixels of a box, those that stand close as one.
function clusters(mask: Uint8Array, box: Box): Box[] {
  const cols = Math.ceil(box.w / CLUSTER);
  const rows = Math.ceil(box.h / CLUSTER);
  const bounds = new Map<number, [number, number, number, number]>();
  for (let y = 0; y < box.h; y++)
    for (let x = 0; x < box.w; x++) {
      if (!mask[y * box.w + x]) continue;
      const cell = Math.floor(y / CLUSTER) * cols + Math.floor(x / CLUSTER);
      const at = bounds.get(cell);
      if (!at) bounds.set(cell, [x, y, x, y]);
      else {
        at[0] = Math.min(at[0], x);
        at[2] = Math.max(at[2], x);
        at[3] = y;
      }
    }
  const out: Box[] = [];
  const seen = new Set<number>();
  for (const start of bounds.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    let [x0, y0, x1, y1] = [box.w, box.h, 0, 0];
    const stack = [start];
    while (stack.length > 0) {
      const at = stack.pop() as number;
      const found = bounds.get(at) as [number, number, number, number];
      x0 = Math.min(x0, found[0]);
      y0 = Math.min(y0, found[1]);
      x1 = Math.max(x1, found[2]);
      y1 = Math.max(y1, found[3]);
      const c = at % cols;
      const r = Math.floor(at / cols);
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          if (c + dc < 0 || c + dc >= cols || r + dr < 0 || r + dr >= rows) continue;
          const to = (r + dr) * cols + c + dc;
          if (bounds.has(to) && !seen.has(to)) {
            seen.add(to);
            stack.push(to);
          }
        }
    }
    const left = Math.max(0, x0 - PAD);
    const top = Math.max(0, y0 - PAD);
    out.push({
      x: box.x + left,
      y: box.y + top,
      w: Math.min(box.w, x1 + 1 + PAD) - left,
      h: Math.min(box.h, y1 + 1 + PAD) - top,
    });
  }
  return out;
}

// What of a thing not found is outlined: nothing when none of it really differs from what stood in
// its place, only the parts that differ when they are few and a small share of it (one cell of a
// table, a clock in a header, a caret), else the whole thing: differences all over it (a layout a few
// pixels narrower) are one change of it, not dozens. `alone`: a thing that is the picture, parted
// from nothing, is never cut up: no line is drawn for it.
function narrowed(box: Box, now: Shot, old: Shot, rows: Int32Array, alone: boolean): Box[] {
  const mask = realIn(box, now, old, rows);
  if (!mask) return [box];
  let n = 0;
  for (const marked of mask) n += marked;
  if (n < FEW) return [];
  if (alone) return [box];
  const parts = mergeZones(clusters(mask, box));
  const held = parts.reduce((sum, p) => sum + p.w * p.h, 0);
  return parts.length <= FEW_PARTS && held <= SMALL * box.w * box.h ? parts : [box];
}

// Both captures as RGBA at one width (`w`), heights `hb` and `ha`; the places are the newer one's.
export function changedPlaces(
  before: Uint8ClampedArray,
  hb: number,
  after: Uint8ClampedArray,
  ha: number,
  w: number,
): Places {
  const rows = alignedDiff(before, hb, after, ha, w);
  const none = {
    ...rows,
    zones: [],
    loose: rows.zones,
    unbounded: false,
    moved: false,
    most: false,
  };
  // Every row is where it was, and alike.
  if (rows.changed === 0 && rows.inserted.length === 0 && rows.removed.length === 0) return none;
  const old: Shot = { data: before, w, h: hb };
  const now: Shot = { data: after, w, h: ha };
  const ground = groundOf(now);
  const big = (b: Box) => b.w * b.h > WHOLE * w * ha;
  // A page that changed its ground changed everywhere.
  let unbounded = differs(after, ground, before, groundOf(old));
  const here = things(now, ground);
  const fresh = match(now, here, old).not;
  const parts = fresh.map((box) => narrowed(box, now, old, rows.rows, big(box)));
  const told = parts.flat();
  unbounded ||= told.some(big);
  const zones: ChangedZone[] = told.filter((b) => !big(b));
  // A thing drawn again with nothing of it changed is no move either.
  const redrawn = parts.some((p) => p.length === 0);

  // What went: where its column has it now, unless something else came there.
  const there = things(old, groundOf(old));
  const older = match(old, there, now);
  // Nearly nothing of either is in the other: said as such, never outlined.
  const whole = parts.filter((p, i) => p.length === 1 && p[0] === fresh[i]).length;
  const most =
    here.length + there.length >= ENOUGH &&
    whole >= MOST * here.length &&
    older.not.length >= MOST * there.length;
  for (const lost of older.not) {
    const column = older.found.filter((m) => overlapX(m.box, lost));
    const above = column.filter((m) => m.box.y + m.box.h <= lost.y);
    const below = column.filter((m) => m.box.y >= lost.y + lost.h);
    const lo = Math.max(0, ...above.map((m) => m.y + m.box.h));
    const hi = Math.min(ha, ...below.map((m) => m.y));
    if (fresh.some((f) => overlapX(f, lost) && f.y < hi && f.y + f.h > lo)) continue;
    const near = above.at(-1) ?? below[0];
    const y = Math.max(lo, Math.min(lost.y + (near ? near.y - near.box.y : 0), hi - lost.h));
    const spot = { x: lost.x, y, w: lost.w, h: lost.h };
    if (
      lost.x + lost.w <= w &&
      y + lost.h <= Math.min(hi, ha) &&
      blankIn(after, w, spot) &&
      !differs(after, (y * w + lost.x) * 4, after, ground)
    )
      zones.push({ ...spot, gone: true });
    else if (hi - lo >= ROOM)
      zones.push({ x: lost.x, y: Math.floor((lo + hi) / 2), w: lost.w, h: 0, gone: true });
    else unbounded = true;
  }

  // A picture with nothing to part it by is told by its whole rows, when they explain all of it.
  if (unbounded && rows.changed === 0)
    return { ...rows, loose: rows.zones, unbounded: false, moved: false, most: false };
  return {
    ...none,
    zones: mergeZones(zones),
    unbounded,
    moved: !unbounded && !redrawn && zones.length === 0,
    most,
  };
}
