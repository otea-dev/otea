import { describe, expect, it } from 'vitest';
import { clearHeading } from './camera.ts';

// A phone on its side: the bar takes the top 64 px of a window 844 by 333, the pill 66 below.
const size = { w: 844, h: 333 };
const inset = { top: 64, right: 10, bottom: 66, left: 10 };
const heading = { x: 0, y: -40, w: 400, h: 25 };
const box = { x: 0, y: 0, w: 216, h: 64 };
const on = (y: number) => ({ x: 100, y, k: 0.67 });
const span = (v: { y: number; k: number }) => [
  heading.y * v.k + v.y,
  (heading.y + heading.h) * v.k + v.y,
];

describe('the heading of a drawing at first sight', () => {
  it('is never half under the bar', () => {
    for (let y = -20; y <= 160; y++) {
      const [top, bottom] = span(clearHeading(on(y), heading, box, size, inset));
      expect([y, (top as number) >= inset.top - 0.01 || (bottom as number) <= 0.01]).toEqual([
        y,
        true,
      ]);
    }
  });

  it('comes under the bar where what was to be shown stays in sight', () => {
    const v = clearHeading(on(80), heading, box, size, inset);
    expect(span(v)[0]).toBeCloseTo(inset.top);
  });

  it('leaves by the top where bringing it down would take what changed out of sight', () => {
    const far = { x: 0, y: 260, w: 216, h: 64 };
    const v = clearHeading(on(60), heading, far, size, inset);
    expect(span(v)[1]).toBeCloseTo(0);
  });

  it('is left alone where it is clear, or there is none', () => {
    expect(clearHeading(on(200), heading, box, size, inset)).toEqual(on(200));
    expect(clearHeading(on(60), undefined, box, size, inset)).toEqual(on(60));
  });
});
