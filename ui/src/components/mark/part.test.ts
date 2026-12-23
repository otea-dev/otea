import { describe, expect, it } from 'vitest';
import type { PictureMarks } from '../../../../src/core/marks.ts';
import { partOf } from './part.ts';

const marked = (h: number, ...tops: number[]): PictureMarks => ({
  w: 780,
  h,
  marks: tops.map((y, i) => ({ n: i + 1, x: 40, y, w: 600, h: 100, text: `note ${i + 1}` })),
});

// The stretch of the picture a 96 by 150 thumbnail shows, in the picture's pixels.
const SHAPE = 150 / 96;
const seen = (marks: PictureMarks) => {
  const part = partOf(marks, SHAPE);
  if (!part) return null;
  const tall = marks.w * SHAPE;
  const top = (part.position / 100) * (marks.h - tall);
  return marks.marks.filter((m) => m.y >= top && m.y + m.h <= top + tall).map((m) => m.n);
};

describe('the part of a long picture a thumbnail shows', () => {
  it('leaves a picture close to the thumbnail’s shape whole', () => {
    expect(partOf(marked(1560, 1400), SHAPE)).toBeNull();
  });

  it('shows the first mark, however far down it is', () => {
    expect(seen(marked(7960, 5118))).toEqual([1]);
    expect(seen(marked(7960, 7850))).toEqual([1]);
    expect(partOf(marked(7960, 5118), SHAPE)).toMatchObject({ above: true, below: true });
    expect(partOf(marked(7960, 20), SHAPE)).toMatchObject({ above: false, below: true });
  });

  it('takes as many of the other marks as fit with the first', () => {
    // The third and fourth are near the first; the second is far from all of them.
    expect(seen(marked(7960, 4000, 100, 4600, 4900))).toEqual([1, 3, 4]);
  });

  it('starts at the first mark when it is taller than what is shown', () => {
    const marks = marked(7960, 3000);
    const [first] = marks.marks;
    if (first) first.h = 2500;
    const part = partOf(marks, SHAPE);
    const top = ((part?.position ?? 0) / 100) * (marks.h - marks.w * SHAPE);
    expect(top).toBeLessThanOrEqual(3000);
    expect(top).toBeGreaterThan(2800);
  });
});
