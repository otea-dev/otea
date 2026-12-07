import { describe, expect, it } from 'vitest';
import { logoFactor, type Mark, ringSpin } from './orb-draw.ts';

// The ring turns slowly (one turn in 23 s) and slows to a stop while the logo forms. The turn is
// accumulated frame by frame, so how long the page has been open never shows in a gather or release.

const TAU = Math.PI * 2;
const FREE = TAU / 23; // rad per second of the loop's clock
const mark = (): Mark => ({ ctx: {} as CanvasRenderingContext2D, size: 100, small: false });

// Plays 60 fps frames from `from` to `to` (loop seconds) and returns the largest angle moved in one frame.
function play(m: Mark, from: number, to: number) {
  let prev = ringSpin(m, from, logoFactor(from));
  let worst = 0;
  let total = 0;
  for (let t = from + 1 / 60; t <= to; t += 1 / 60) {
    const a = ringSpin(m, t, logoFactor(t));
    worst = Math.max(worst, Math.abs(a - prev));
    total += a - prev;
    prev = a;
  }
  return { worst, total };
}

describe('ring spin', () => {
  it('never turns faster than the free spin, however long the page has been open', () => {
    const m = mark();
    const open = 120 - (120 % 14.2); // a clock whole cycles in, the page open for two minutes
    play(m, 0, open + 8); // the free part of every cycle so far
    const gather = play(m, open + 8, open + 10.4);
    const release = play(m, open + 12, open + 14.2);
    expect(gather.worst).toBeLessThanOrEqual((FREE / 60) * 1.5);
    expect(release.worst).toBeLessThanOrEqual((FREE / 60) * 1.5);
    expect(gather.total).toBeLessThanOrEqual(FREE * 2.4 * 1.5);
    expect(release.total).toBeLessThanOrEqual(FREE * 2.2 * 1.5);
  });

  it('stands still while the logo is formed', () => {
    const m = mark();
    play(m, 0, 10.4);
    expect(play(m, 10.4, 12).total).toBeCloseTo(0, 6);
  });

  it('a long gap between frames (a hidden tab) moves it by one frame at most', () => {
    const m = mark();
    play(m, 0, 3);
    const before = ringSpin(m, 3, 0);
    const after = ringSpin(m, 3 + 600, 0);
    expect(Math.abs(after - before)).toBeLessThanOrEqual(0.05 * FREE * 1.5);
  });
});
