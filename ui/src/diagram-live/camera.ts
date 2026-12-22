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

// What the eye tells apart at this distance.
export type Level = 'near' | 'mid' | 'far';
export const levelOf = (k: number): Level => (k >= 0.62 ? 'near' : k >= 0.3 ? 'mid' : 'far');
