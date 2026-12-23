// A point or a zone marked on a picture or a drawing, whatever draws it: in the thing's own pixels
// while it is being marked, in percent of it to be kept (the `zone` place of core/note-place.ts).
// No width and no height: a point.

export type Spot = { x: number; y: number; w: number; h: number };
export type Size = { w: number; h: number };
export type Pt = { x: number; y: number };

// What a press and its release drew: a point where they met, else the zone between them.
export function spotBetween(from: Pt, to: Pt, slop = 4): Spot {
  if (Math.hypot(to.x - from.x, to.y - from.y) <= slop) return { x: from.x, y: from.y, w: 0, h: 0 };
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    w: Math.abs(to.x - from.x),
    h: Math.abs(to.y - from.y),
  };
}

const within = (n: number, max: number) => Math.min(max, Math.max(0, n));
const tenth = (n: number) => Math.round(n * 10) / 10;

// In percent of the thing, cut to it: a drag that ran past its edge stays on it. A zone with no
// room left is a point.
export function inPercent(spot: Spot, size: Size): Spot {
  const left = within(spot.x, size.w);
  const top = within(spot.y, size.h);
  const x = tenth((left / size.w) * 100);
  const y = tenth((top / size.h) * 100);
  const w = tenth(((within(spot.x + spot.w, size.w) - left) / size.w) * 100);
  const h = tenth(((within(spot.y + spot.h, size.h) - top) / size.h) * 100);
  return w > 0 && h > 0 ? { x, y, w, h } : { x, y, w: 0, h: 0 };
}

export const inPixels = (spot: Spot, size: Size): Spot => ({
  x: (spot.x / 100) * size.w,
  y: (spot.y / 100) * size.h,
  w: (spot.w / 100) * size.w,
  h: (spot.h / 100) * size.h,
});
