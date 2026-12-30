// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { placeBox, type Rect } from './stage.ts';

const rect = (l: number, t: number, r: number, b: number): Rect => ({
  l,
  t,
  r,
  b,
  w: r - l,
  h: b - t,
  cx: (l + r) / 2,
  cy: (t + b) / 2,
});

describe('where the guide’s box stands on a phone', () => {
  it('stays in the window when what it lights leaves no room over it nor under it', () => {
    Object.assign(window, { innerWidth: 390, innerHeight: 844 });
    const box = document.createElement('div');
    Object.defineProperty(box, 'offsetWidth', { value: 360 });
    Object.defineProperty(box, 'offsetHeight', { value: 258 });
    // A card in a short thread: 248 px over it, less than that under it.
    const card = rect(46, 248, 344, 613);

    const place = placeBox(card, [card], true, box);

    expect(place.y).toBeGreaterThanOrEqual(0);
    expect(place.y + place.h).toBeLessThanOrEqual(844);
  });
});
