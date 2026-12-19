import { describe, expect, it } from 'vitest';
import { Cord, clamp, P, sweepDelay } from './sides-cord.ts';

// The lane that is dragged across: the numbers the owner approved, kept as behaviour (it arrives, it
// starts at the top, a turn half way is continuous), not as pixels.

const delayDown = (a0: number, a1: number) => (y: number) => sweepDelay((y - a0) / (a1 - a0));
const run = (cord: Cord, ms: number) => {
  for (let t = 0; t < ms; t += 16) cord.step(16);
};

describe('the cord', () => {
  it('goes to the other side, every height, and rests there', () => {
    const cord = new Cord(0, 800, 0);
    cord.aim(1, delayDown(0, 800));
    run(cord, 2000);
    expect(cord.settled()).toBe(true);
    for (let k = 0; k < cord.length; k++) expect(cord.q[k]).toBeCloseTo(1, 2);
    expect(cord.qAt(400)).toBeCloseTo(1, 2);
  });

  it('starts at the top: the top is ahead of the foot while it crosses', () => {
    const cord = new Cord(0, 800, 0);
    cord.aim(1, delayDown(0, 800));
    run(cord, 300);
    expect(cord.qAt(0)).toBeGreaterThan(cord.qAt(400));
    expect(cord.qAt(400)).toBeGreaterThan(cord.qAt(800));
    expect(cord.qAt(0)).toBeGreaterThan(0.4);
    expect(cord.qAt(800)).toBeLessThan(0.05);
  });

  it('passes the far edge by a little and comes back (a spring, not a ruler)', () => {
    const cord = new Cord(0, 100, 0);
    cord.aim(1, () => 0);
    let top = 0;
    for (let t = 0; t < 1500; t += 4) {
      cord.step(4);
      top = Math.max(top, cord.qAt(50));
    }
    expect(top).toBeGreaterThan(1);
    expect(top).toBeLessThan(1.05);
  });

  it('turns round half way without a jump and goes back to where it came from', () => {
    const cord = new Cord(0, 800, 0);
    cord.aim(1, delayDown(0, 800));
    run(cord, 350);
    const before = Array.from(cord.q);
    cord.aim(0, delayDown(0, 800));
    // nothing moved by turning: the heights stand where they were
    expect(Array.from(cord.q)).toEqual(before);
    cord.step(16);
    for (let k = 0; k < cord.length; k++)
      expect(Math.abs((cord.q[k] ?? 0) - (before[k] ?? 0))).toBeLessThan(0.08);
    run(cord, 3000);
    expect(cord.settled()).toBe(true);
    for (let k = 0; k < cord.length; k++) expect(cord.q[k]).toBeCloseTo(0, 2);
  });

  it('draws a height past the ends as the end', () => {
    const cord = new Cord(100, 300, 1);
    expect(cord.qAt(-50)).toBe(1);
    expect(cord.qAt(900)).toBe(1);
  });

  it('keeps the numbers that were approved', () => {
    expect(P.delay).toBe(250);
    expect(P.ramp).toBe(380);
    expect(P.omega).toBe(16);
    expect(P.zeta).toBe(0.7);
    expect(sweepDelay(0)).toBe(0);
    expect(sweepDelay(1)).toBeCloseTo(250, 5);
    expect(clamp(2)).toBe(1);
  });
});
