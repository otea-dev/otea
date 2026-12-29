// Where the eye is: a world point w is drawn at w * k + (x, y).

import type { Rect } from './layout.ts';
import type { Point } from './model.ts';

export type View = { x: number; y: number; k: number };
export type Size = { w: number; h: number };
export type Inset = { top: number; right: number; bottom: number; left: number };

export const MIN_K = 0.06;
export const MAX_K = 2.2;

export const clampK = (k: number, least = MIN_K) => Math.max(least, Math.min(MAX_K, k));

export const toWorld = (v: View, p: Point): Point => ({
  x: (p.x - v.x) / v.k,
  y: (p.y - v.y) / v.k,
});

export function zoomAt(v: View, at: Point, factor: number): View {
  const k = clampK(v.k * factor);
  const w = toWorld(v, at);
  return { k, x: at.x - w.x * k, y: at.y - w.y * k };
}

// The whole of `r` in sight, inside what the floating controls leave free. `most` keeps a small
// diagram from being blown up.
export function fitView(r: Rect, size: Size, inset: Inset, most = 1.15): View {
  const w = Math.max(80, size.w - inset.left - inset.right);
  const h = Math.max(80, size.h - inset.top - inset.bottom);
  const k = clampK(Math.min(w / r.w, h / r.h, most));
  return {
    k,
    x: inset.left + (w - r.w * k) / 2 - r.x * k,
    y: inset.top + (h - r.h * k) / 2 - r.y * k,
  };
}

const crosses = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// Fitted so that no box ends under a floating control: `covers` are the controls, in the window's
// own measures. Only the room a control really takes from a box is given up: the strip over or
// under the drawing, or the column beside it, whichever leaves it largest.
export function fitClear(
  r: Rect,
  size: Size,
  base: Inset,
  boxes: readonly Rect[],
  covers: readonly Rect[],
): View {
  if (!covers.length) return fitView(r, size, base);
  const high = covers.filter((c) => c.y + c.h / 2 < size.h / 2);
  const low = covers.filter((c) => c.y + c.h / 2 >= size.h / 2);
  const top = Math.max(base.top, ...high.map((c) => c.y + c.h + 8));
  const bottom = Math.max(base.bottom, ...low.map((c) => size.h - c.y + 8));
  const right = Math.max(
    base.right,
    ...high.filter((c) => c.x > size.w / 2).map((c) => size.w - c.x + 8),
  );
  const clear = (v: View) =>
    boxes.every((b) => {
      const seen = { x: b.x * v.k + v.x, y: b.y * v.k + v.y, w: b.w * v.k, h: b.h * v.k };
      return !covers.some((c) => crosses(seen, c));
    });
  let best: View | undefined;
  for (const inset of [
    base,
    { ...base, top },
    { ...base, bottom },
    { ...base, right },
    { ...base, right, bottom },
    { ...base, top, bottom },
  ]) {
    const v = fitView(r, size, inset);
    if ((!best || v.k > best.k + 0.001) && clear(v)) best = v;
  }
  return best ?? fitView(r, size, { ...base, top, bottom });
}

// The zoom at `k` on `at`, a part of the drawing `all`: an axis the drawing fits is centred; on one
// it does not, `at` is centred as far as that leaves no side of the window empty.
export function viewOn(all: Rect, at: Rect, size: Size, inset: Inset, k: number): View {
  const PAD = 24;
  const along = (from: number, long: number, on: number, lo: number, hi: number): number => {
    if (long * k + 2 * PAD <= hi - lo) return (lo + hi - long * k) / 2 - from * k;
    const centred = (lo + hi) / 2 - on * k;
    return Math.min(lo + PAD - from * k, Math.max(hi - PAD - (from + long) * k, centred));
  };
  return {
    k,
    x: along(all.x, all.w, at.x + at.w / 2, inset.left, size.w - inset.right),
    y: along(all.y, all.h, at.y + at.h / 2, inset.top, size.h - inset.bottom),
  };
}

// A first view never leaves the drawing's heading half under the bar at the top: it comes down to
// stand under it, or, where that would take what was to be shown (`keep`) out of sight, it leaves
// by the top, whole.
export function clearHeading(
  v: View,
  heading: Rect | undefined,
  keep: Rect | undefined,
  size: Size,
  inset: Inset,
): View {
  if (!heading) return v;
  const top = heading.y * v.k + v.y;
  const bottom = top + heading.h * v.k;
  if (top >= inset.top || bottom <= 0) return v;
  const down = inset.top - heading.y * v.k;
  // A line of it is enough to know it is there.
  const seen = !keep || keep.y * v.k + down + Math.min(keep.h * v.k, 40) <= size.h - inset.bottom;
  return { ...v, y: seen ? down : v.y - bottom };
}

// What the eye tells apart at this distance.
export type Level = 'near' | 'mid' | 'far';
// Where a box says all of itself.
export const READABLE = 0.62;
// The least a diagram opens at, or is shrunk to for a list or a card: a box's name (16.5px) at about
// 11px on the screen. «Fit» alone goes further out.
export const OPENS = 0.67;
// The most a phone's one column is enlarged to fill the width.
export const COLUMN_MOST = 1.45;
export const levelOf = (k: number): Level => (k >= READABLE ? 'near' : k >= 0.3 ? 'mid' : 'far');
