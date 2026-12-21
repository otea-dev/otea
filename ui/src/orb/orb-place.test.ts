import { describe, expect, it } from 'vitest';
import {
  type Box,
  boxOf,
  CLEAR,
  DOWN_PX,
  freeSpot,
  liftOver,
  mustSee,
  near,
  REST,
  scrolled,
  UP_PX,
  WHOLE,
} from './orb-place.ts';

const view = { h: 768 };
const button = { left: 1200, right: 1340 };

describe('over a band at the foot', () => {
  it('stands at rest when there is none', () => {
    expect(liftOver([], view, button)).toBe(REST);
  });

  it('puts the button’s bottom edge a clear margin over the band’s top', () => {
    // a band 64 px tall flush with the window's foot
    const band: Box = { left: 0, top: 704, right: 1366, bottom: 768 };
    expect(liftOver([band], view, button)).toBe(64 + CLEAR);
  });

  it('follows the highest of several, and the band’s height as it grows', () => {
    const low: Box = { left: 0, top: 720, right: 1366, bottom: 768 };
    const high: Box = { left: 0, top: 650, right: 1366, bottom: 768 };
    expect(liftOver([low, high], view, button)).toBe(118 + CLEAR);
    expect(liftOver([{ ...high, top: 600 }], view, button)).toBe(168 + CLEAR);
  });

  it('ignores a band that does not lie at the foot, or not over the button’s columns', () => {
    // a form's buttons the page has not scrolled to: page, not band
    expect(liftOver([{ left: 0, top: 300, right: 1366, bottom: 360 }], view, button)).toBe(REST);
    // under the window's foot altogether
    expect(liftOver([{ left: 0, top: 800, right: 1366, bottom: 860 }], view, button)).toBe(REST);
    // a band on the left that stops short of the button
    expect(liftOver([{ left: 0, top: 704, right: 900, bottom: 768 }], view, button)).toBe(REST);
  });
});

describe('out of the way', () => {
  const base = boxOf(1200, 700, 140, 46);
  // Something stands at y 640-720 (a button row): any box over it covers it.
  const stuff: Box = { left: 1100, top: 640, right: 1366, bottom: 720 };
  const covers = (things: Box[]) => (box: Box) =>
    things.filter(
      (t) => box.left < t.right && t.left < box.right && box.top < t.bottom && t.top < box.bottom,
    ).length;

  it('stays where it is when it covers nothing', () => {
    expect(freeSpot({ base, minTop: 68, step: 12, maxTravel: 120, covers: covers([]) })).toEqual({
      dy: 0,
      n: 0,
    });
  });

  it('goes up the edge to the nearest spot that is free, no further', () => {
    const { dy, n } = freeSpot({
      base,
      minTop: 68,
      step: 12,
      maxTravel: 120,
      covers: covers([stuff]),
    });
    expect(n).toBe(0);
    // free once its bottom (746 - dy) is above the thing's top (640)
    expect(746 - dy).toBeLessThanOrEqual(640);
    expect(746 - (dy - 12)).toBeGreaterThan(640);
    expect(dy % 12).toBe(0);
  });

  it('does not go up under the top bar', () => {
    // a wall of things all the way up: nowhere is free, and it stays where it covers least
    const wall: Box = { left: 1100, top: 0, right: 1366, bottom: 768 };
    const { dy } = freeSpot({ base, minTop: 68, step: 12, maxTravel: 700, covers: covers([wall]) });
    expect(700 - dy).toBeGreaterThanOrEqual(68);
    expect(dy).toBe(0);
  });

  it('does not go further up than it may travel', () => {
    // the free spot is 300 px up: out of reach, so it stays where it covers least (here)
    const wall: Box = { left: 1100, top: 400, right: 1366, bottom: 768 };
    const spot = freeSpot({ base, minTop: 68, step: 12, maxTravel: 120, covers: covers([wall]) });
    expect(spot.dy).toBeLessThanOrEqual(120);
    expect(spot.n).toBe(1);
  });

  it('prefers where it covers least when nowhere is free', () => {
    const lines = [
      { left: 1100, top: 690, right: 1366, bottom: 710 },
      { left: 1100, top: 600, right: 1366, bottom: 620 },
      { left: 1100, top: 560, right: 1366, bottom: 580 },
    ];
    // at the base it covers one; going up it meets two at once at best
    expect(
      freeSpot({ base, minTop: 540, step: 12, maxTravel: 120, covers: covers(lines) }).dy,
    ).toBeGreaterThan(0);
  });
});

describe('reading', () => {
  it('shrinks after the person has gone down far enough, not before', () => {
    let look = WHOLE;
    look = scrolled(look, DOWN_PX - 10, false);
    expect(look.small).toBe(false);
    look = scrolled(look, 11, false);
    expect(look.small).toBe(true);
  });

  it('comes back whole at once with a step up, and a little jitter up does not count', () => {
    const small = scrolled(WHOLE, 120, false);
    expect(small.small).toBe(true);
    expect(scrolled(small, -(UP_PX - 1), false).small).toBe(true);
    expect(scrolled(small, -UP_PX, false)).toEqual(WHOLE);
  });

  it('counts the way down since the last way up', () => {
    let look = scrolled(WHOLE, DOWN_PX - 5, false);
    look = scrolled(look, -40, false);
    look = scrolled(look, DOWN_PX - 5, false);
    expect(look.small).toBe(false);
  });

  it('never shrinks while something holds it whole, and opens a small one', () => {
    expect(scrolled(WHOLE, 500, true).small).toBe(false);
    expect(scrolled(scrolled(WHOLE, 500, false), 10, true)).toEqual(WHOLE);
  });

  it('holds on what the person must see: an answer, and «Conectar» before they pressed it', () => {
    expect(mustSee({ asked: 1, connect: false, connectTold: false })).toBe(true);
    expect(mustSee({ asked: 0, connect: true, connectTold: false })).toBe(true);
    expect(mustSee({ asked: 0, connect: true, connectTold: true })).toBe(false);
    expect(mustSee({ asked: 0, connect: false, connectTold: false })).toBe(false);
  });

  it('knows the pointer is near', () => {
    const b = boxOf(1200, 700, 140, 46);
    expect(near(b, 1150, 690)).toBe(true);
    expect(near(b, 600, 300)).toBe(false);
  });
});
