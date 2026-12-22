import { describe, expect, it } from 'vitest';
import { extend, hop, pathBetween } from './route.ts';
import { frameAt, type Plan, restingAt, timingOf } from './timeline.ts';

const edges = [
  { id: '1', from: 'a', to: 'b' },
  { id: '2', from: 'b', to: 'c' },
  { id: '3', from: 'd', to: 'c' },
  { id: '4', from: 'a', to: 'e' },
  { id: '5', from: 'e', to: 'f' },
  { id: '6', from: 'f', to: 'c' },
];

describe('the way of a route', () => {
  it('follows an arrow, either way round', () => {
    expect(hop(edges, 'a', 'b')).toEqual({ edge: '1', back: false });
    expect(hop(edges, 'b', 'a')).toEqual({ edge: '1', back: true });
    expect(hop(edges, 'a', 'c')).toBeUndefined();
  });

  it('finds the shortest way between two boxes, with the arrows first', () => {
    expect(pathBetween(edges, 'a', 'c')).toEqual(['a', 'b', 'c']);
    expect(pathBetween(edges, 'c', 'd')).toEqual(['c', 'd']);
    expect(pathBetween(edges, 'a', 'z')).toBeUndefined();
    expect(extend(edges, ['a'], 'c')).toEqual({ ok: true, steps: ['a', 'b', 'c'], between: 1 });
    expect(extend(edges, ['a'], 'z')).toEqual({ ok: false });
  });
});

const plan = (mode: Plan['mode'], reduced = false, speed = 1): Plan => ({
  steps: [{ words: 'uno' }, { words: '' }, { words: 'tres' }],
  legs: [{ length: 400 }, { length: 90 }],
  mode,
  reduced,
  speed,
});

const moments = (p: Plan) => {
  const timing = timingOf(p);
  const n = Math.ceil(timing.total * 100);
  return Array.from({ length: n + 1 }, (_, i) => frameAt(p, (i / n) * timing.total, timing));
};

describe('a route in time', () => {
  it('starts and ends on the same quiet moment, so a loop joins', () => {
    for (const p of [plan('icon'), plan('pulse'), plan('icon', false, 2)]) {
      const timing = timingOf(p);
      const seen = (t: number) => {
        const f = frameAt(p, t, timing);
        return [f.lit, f.trail, f.wordsSeen, f.icon?.seen ?? 0, f.pulse];
      };
      expect(seen(timing.total)).toEqual(seen(0));
    }
  });

  it('keeps the traveller on an arrow and moves it without a jump', () => {
    const frames = moments(plan('icon'));
    let before: { leg: number; p: number; size: number } | undefined;
    for (const { icon } of frames) {
      if (!icon) throw new Error('no traveller');
      expect(icon.p).toBeGreaterThanOrEqual(0);
      expect(icon.p).toBeLessThanOrEqual(1);
      if (before && icon.leg === before.leg) expect(Math.abs(icon.p - before.p)).toBeLessThan(0.05);
      // It changes arrows only where the two meet, closed or at the joint.
      else if (before) expect([before.p, icon.p]).toEqual([1, 0]);
      before = icon;
    }
  });

  it('moves one thing at a time', () => {
    const p = plan('icon');
    const half = (v: number) => v > 0 && v < 1;
    // Until everything fades back together: one arrow being travelled, and no box lighting then.
    for (const frame of moments(p).slice(0, Math.floor(timingOf(p).end * 100) - 1)) {
      const travelled = frame.trail.filter(half).length;
      expect(travelled).toBeLessThanOrEqual(1);
      if (travelled) expect(frame.lit.filter(half)).toEqual([]);
    }
  });

  it('goes step by step with no travel when motion is reduced', () => {
    for (const { icon } of moments(plan('icon', true)))
      if (icon && icon.size > 0) expect([0, 1]).toContain(icon.p);
  });

  it('rests on a step lit, with its words', () => {
    const p = plan('icon');
    const f = frameAt(p, restingAt(p, 2), timingOf(p));
    expect(f.step).toBe(2);
    expect(f.lit[2]).toBe(1);
    expect(f.words).toBe('tres');
  });
});
