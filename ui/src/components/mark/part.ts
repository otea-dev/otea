import type { PictureMarks } from '../../../../src/core/marks.ts';

// A picture much taller than its thumbnail is not shown whole there: the thumbnail shows the
// stretch with its first mark and as many of the others as fit with it, and says it is a part.

// How many times taller than the thumbnail's shape a picture is before only a part of it is shown.
const MUCH = 1.5;

// `position` is the CSS object-position of that stretch, in percent of what is left out.
export type Part = { position: number; above: boolean; below: boolean };

// `shape` is the thumbnail's height over its width.
export function partOf({ w, h, marks }: PictureMarks, shape: number): Part | null {
  const [first] = marks;
  if (!first || w <= 0 || h / w <= shape * MUCH) return null;
  const tall = w * shape;
  const left = h - tall;
  const clamp = (top: number) => Math.min(left, Math.max(0, top));
  // Room over and under a mark, for its number.
  const pad = tall * 0.06;
  const inside = (top: number) => marks.filter((m) => m.y >= top && m.y + m.h <= top + tall);
  // Every stretch with a mark at one of its edges, of those that show the first one.
  const [most] = marks
    .flatMap((m) => [clamp(m.y - pad), clamp(m.y + m.h + pad - tall)])
    .map(inside)
    .filter((shown) => shown.includes(first))
    .sort((a, b) => b.length - a.length);
  // What it shows sits in the middle; a mark taller than the stretch shows from its start.
  const top = most
    ? clamp(
        (Math.min(...most.map((m) => m.y)) + Math.max(...most.map((m) => m.y + m.h))) / 2 -
          tall / 2,
      )
    : clamp(first.y - pad);
  return { position: (top / left) * 100, above: top > 1, below: top < left - 1 };
}
