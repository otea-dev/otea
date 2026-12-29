import { describe, expect, it } from 'vitest';
import { creatures } from '../../../../src/core/board/testing.ts';
import { definitionRoute } from '../../board-studio/preview/route.ts';
import { officialType } from '../../derive/fixtures.ts';
import {
  dipsOf,
  futureD,
  labelsShown,
  labelWidth,
  laneD,
  nameCurrent,
  type RouteStep,
  routeGeom,
  routeIndex,
  routeSteps,
  trunkD,
  walkedD,
} from './route.ts';

const bug = officialType('bug-triage');
const steps: RouteStep[] = routeSteps(bug);

describe("the route's steps", () => {
  it('lays the main path on the lanes by whose turn each step is', () => {
    expect(steps).toEqual([
      { name: 'reported', lane: 'you' },
      { name: 'accepted', lane: 'ag' },
      { name: 'fixing', lane: 'ag' },
      { name: 'verify', lane: 'you' },
      { name: 'fixed', lane: 'none' },
    ]);
  });

  it('places an off-path state at the step it belongs to', () => {
    expect(routeIndex(bug, 'verify', [])).toBe(3);
    // needs_info is the agents' and is entered from reported: it sits before it, at step 0.
    expect(routeIndex(bug, 'needs_info', ['reported'])).toBe(0);
  });
});

describe('the route geometry (mock:2615-2629)', () => {
  const g = routeGeom(steps, 3, 'you', 1000);

  it('spreads the steps between 44 and W - 31', () => {
    expect(g.xs).toEqual([44, 275, 507, 738, 969]);
    expect(g.xh).toBe(969);
  });

  it('walks the steps reached, the current one on the lane of who holds it now', () => {
    expect(g.pts).toEqual([
      [44, 64.5],
      [275, 32.5],
      [507, 32.5],
      [738, 64.5],
    ]);
    expect(g.node).toEqual([738, 64.5]);
  });

  it('draws the walked line through every step reached', () => {
    expect(walkedD(g)).toBe(
      'M44 64.5H129.5C154.5 64.5 164.5 32.5 189.5 32.5H275H507H592.5C617.5 32.5 627.5 64.5 652.5 64.5H738',
    );
  });

  it('dashes the future from the node to the end, none once the item is at the end', () => {
    expect(futureD(g)).toBe('M738 64.5H901C931 64.5 939 48.5 969 48.5');
    expect(futureD(routeGeom(steps, 4, 'none', 1000))).toBeNull();
  });

  it('draws the lanes flat into the trunk', () => {
    expect(laneD(969, 32.5)).toBe('M24 32.5H901C931 32.5 939 48.5 969 48.5');
    expect(trunkD(969, 1000)).toBe('M969 48.5H1000');
  });

  it('holds a single step at the start', () => {
    const one = routeGeom([{ name: 'open', lane: 'you' }], 0, 'you', 600);
    expect(one.xs).toEqual([44]);
    expect(walkedD(one)).toBe('M44 64.5');
  });
});

describe('the dips under your lane (mock:2645-2654)', () => {
  const g = routeGeom(steps, 3, 'you', 1000);

  it('draws one dip per round you sent back, 50 px before its step, the next ones 40 px further', () => {
    const dips = dipsOf(g, [
      { at: 3, label: 'round 1 · sent back on Monday' },
      { at: 3, label: 'round 2 · sent back today' },
    ]);
    expect(dips.map((d) => d.x)).toEqual([688, 648]);
    expect(dips[0]?.d).toBe('M674 64.5C674 84 702 84 702 64.5');
    // One label for the dips of a step, the latest send-back's: in round 3 «round 1 · sent back»
    // stayed under the strip as if it were the news (P5-R2-7).
    expect(dips.map((d) => d.label)).toEqual(['round 2 · sent back today', undefined]);
  });

  it('dips after the first step, which has no room before it', () => {
    const [dip] = dipsOf(g, [{ at: 0, label: 'x' }]);
    expect(dip?.x).toBe((g.xs[0] ?? 0) + 50);
  });

  // PIEZ-1 on a phone: at three returns the loops ran off the left edge, over the lane's name.
  it.each([1, 3, 6, 10])('keeps %i loops of one step on the lane, apart from each other', (n) => {
    const narrow = routeGeom(steps, 1, 'you', 328);
    const sent = Array.from({ length: n }, (_, i) => ({ at: 1, label: `round ${i + 1}` }));
    // Each loop's left and right end, read from where its drawn path starts.
    const loops = dipsOf(narrow, sent)
      .map((d) => {
        const half = d.x - Number(/^M(\S+)/.exec(d.d)?.[1]);
        return [d.x - half, d.x + half] as const;
      })
      .sort((a, b) => a[0] - b[0]);
    expect(loops).toHaveLength(n);
    // The lane's name ends before 24 and the step's stop is at xs[1].
    expect(loops[0]?.[0]).toBeGreaterThanOrEqual(24);
    expect(loops.at(-1)?.[1]).toBeLessThanOrEqual(narrow.xs[1] ?? 0);
    for (let i = 1; i < loops.length; i++)
      expect(loops[i]?.[0]).toBeGreaterThan(loops[i - 1]?.[1] ?? 0);
  });

  // «devuelta 2 veces · la última hoy» under loops near the lane's name lost its first letters.
  it.each([1, 2, 3, 11])('keeps the words under %i loops inside the route', (n) => {
    const words = 'devuelta 11 veces · la última hoy';
    for (const W of [328, 358, 438]) {
      for (const at of [0, 1, 3]) {
        const g = routeGeom(steps, at, 'you', W);
        const sent = Array.from({ length: n }, () => ({ at, label: words }));
        const [named] = dipsOf(g, sent);
        const wide = labelWidth(named?.label ?? '');
        const { x, anchor } = named?.text ?? { x: Number.NaN, anchor: 'middle' };
        const left = anchor === 'start' ? x : anchor === 'end' ? x - wide : x - wide / 2;
        expect(left).toBeGreaterThanOrEqual(0);
        expect(left + wide).toBeLessThanOrEqual(W);
      }
    }
  });

  it('skips a dip off the path', () => {
    expect(dipsOf(g, [{ at: -1, label: 'x' }])).toEqual([]);
  });

  // Field study s-real (D-5cb337): at 360 px two rounds sent back from different steps were named
  // over each other, and neither could be read. The newest keeps its words, an older one gives way.
  describe('the round named under each dip', () => {
    const three: RouteStep[] = [
      { name: 'aclarar', lane: 'ag' },
      { name: 'hacer', lane: 'you' },
      { name: 'hecho', lane: 'none' },
    ];
    const sent = [
      { at: 0, label: 'ronda 1 · devuelta hoy' },
      { at: 1, label: 'ronda 2 · devuelta hoy' },
    ];
    const spans = (w: number) =>
      dipsOf(routeGeom(three, 1, 'you', w), sent).flatMap((d) =>
        d.label
          ? [{ label: d.label, a: d.x - labelWidth(d.label) / 2, b: d.x + labelWidth(d.label) / 2 }]
          : [],
      );
    const touch = (list: ReturnType<typeof spans>) =>
      list.some((p, i) => list.slice(i + 1).some((q) => p.a < q.b && q.a < p.b));

    it('never lets two names overlap on a narrow route, and the newest keeps its words', () => {
      const narrow = spans(328);
      expect(touch(narrow)).toBe(false);
      expect(narrow.map((p) => p.label)).toContain('ronda 2 · devuelta hoy');
    });

    it('keeps every name where there is room for them', () => {
      expect(spans(1000).map((p) => p.label)).toEqual([
        'ronda 1 · devuelta hoy',
        'ronda 2 · devuelta hoy',
      ]);
    });
  });
});

describe('the step names over the route', () => {
  const words = ['REPORTADO', 'ACEPTADO', 'EN ARREGLO', 'A VERIFICAR', 'ARREGLADO'];

  it('names the current step when the item stands at its review, which has no name', () => {
    // The stops as the board's route makes them, not names written here.
    const route = definitionRoute(creatures(), { step: 'sconcept', phase: 'review' }, [], {
      done: 'Hecho',
      dip: () => '',
    });
    const named = nameCurrent(route.steps, route.words, route.ci);
    // Said once, at the stop where the item is, and drawn on a 328 px route.
    expect(named).toEqual(['', 'Concepto', 'Animar', 'Pulir', 'Hecho']);
    const xs = routeGeom(route.steps, route.ci, route.lane, 328).xs;
    expect(labelsShown(xs, named, route.ci, 8.4)[route.ci]).toBe(true);
  });

  it('shows every name when they fit', () => {
    expect(labelsShown([44, 300, 560, 820, 1080], words, 3, 7.9)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
  });

  it('gives way when two would touch, keeping the current step, then the ends', () => {
    // A 440 px wide route beside a narrow sheet: A VERIFICAR (current) and ARREGLADO collide.
    expect(labelsShown([44, 140, 236, 332, 409], words, 3, 6.6)).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(labelsShown([44, 140, 236, 332, 409], words, 1, 6.6)).toEqual([
      true,
      true,
      true,
      false,
      true,
    ]);
  });
});
