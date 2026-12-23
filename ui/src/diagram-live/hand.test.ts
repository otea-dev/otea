// An arrow shaped by hand: the person's turns stay, the stretches next to the boxes adapt, every
// stretch is level or upright, and none runs through the arrow's own boxes.

import { describe, expect, it } from 'vitest';
import {
  addBreak,
  fractionAt,
  type Hand,
  type HandPath,
  handPoints,
  moveEnd,
  moveRun,
  moveTurn,
  pathOf,
  pointAt,
  removeTurn,
  reversed,
  shifted,
  snapTo,
  type Trace,
  traceOf,
} from './hand.ts';
import type { Point } from './model.ts';
import { routeAll, type Shaped } from './route.ts';

const box = (x: number, y: number): Shaped => ({ x, y, w: 216, h: 64 });
const A = box(0, 0);
const B = box(500, 200);

const Z: HandPath = { from: { side: 'r', at: 0 }, to: { side: 'l', at: 0 }, via: [300] };

const square = (points: readonly Point[]) =>
  points.every((p, i) => {
    const q = points[i + 1];
    return !q || Math.abs(p.x - q.x) < 0.01 || Math.abs(p.y - q.y) < 0.01;
  });

// No stretch passes through the inside of a box it does not leave or reach there.
function clear(points: readonly Point[], a: Shaped, b: Shaped): boolean {
  return points.every((p, i) => {
    const q = points[i + 1];
    if (!q) return true;
    return [a, b].every((r) => {
      if ((r === a && i === 0) || (r === b && i === points.length - 2)) return true;
      return !(
        Math.max(p.x, q.x) > r.x + 2 &&
        Math.min(p.x, q.x) < r.x + r.w - 2 &&
        Math.max(p.y, q.y) > r.y + 2 &&
        Math.min(p.y, q.y) < r.y + r.h - 2
      );
    });
  });
}

const trace = (path: HandPath, a = A, b = B): Trace => traceOf(path, a, b);

describe('a hand-made path', () => {
  it('leaves and reaches its boxes at its ports, with its turns where they were put', () => {
    expect(handPoints(Z, A, B).points).toEqual([
      { x: 216, y: 32 },
      { x: 300, y: 32 },
      { x: 300, y: 232 },
      { x: 500, y: 232 },
    ]);
  });

  it('captured from an automatic route draws that same route', () => {
    for (const to of [B, box(500, 0), box(20, 300), box(-500, -40), box(60, 90)]) {
      const route = routeAll(
        new Map([
          ['a', A],
          ['b', to],
        ]),
        [{ id: 'e', from: 'a', to: 'b' }],
      ).get('e');
      if (!route) throw new Error('no route');
      const path = pathOf(route.points, route.ports[0].side, route.ports[1].side, A, to);
      expect(handPoints(path, A, to).points).toEqual(route.points);
    }
  });

  it('keeps the turns when a box moves and adapts only the stretches next to it', () => {
    const path: HandPath = { ...Z, via: [260, 140, 420] };
    const moved = box(560, 300);
    expect(handPoints(path, A, moved).points).toEqual([
      { x: 216, y: 32 },
      { x: 260, y: 32 },
      { x: 260, y: 140 },
      { x: 420, y: 140 },
      { x: 420, y: 332 },
      { x: 560, y: 332 },
    ]);
  });

  it('stays at right angles and out of its own boxes wherever they go', () => {
    const path: HandPath = { ...Z, via: [300, 140, 420] };
    for (let x = -700; x <= 900; x += 67)
      for (let y = -300; y <= 500; y += 41) {
        const to = box(x, y);
        // Boxes on top of one another have no path that means anything.
        if (Math.abs(x - A.x) < 250 && Math.abs(y - A.y) < 100) continue;
        const { points } = handPoints(path, A, to);
        expect(square(points), `right angles at ${x},${y}`).toBe(true);
        expect(clear(points, A, to), `clear at ${x},${y}: ${JSON.stringify(points)}`).toBe(true);
      }
  });

  it('is drawn around while a box makes it a loop, and comes back when the box does', () => {
    const behind = box(-500, 0);
    const around = handPoints(Z, A, behind);
    expect(around.fits).toBe(false);
    expect(clear(around.points, A, behind)).toBe(true);
    expect(handPoints(Z, A, B).points[1]).toEqual({ x: 300, y: 32 });
  });
});

describe('shaping', () => {
  it('moves a stretch and its neighbours follow at right angles', () => {
    const moved = moveRun(trace(Z), 1, 380);
    expect(moved.points[1]).toEqual({ x: 380, y: 32 });
    expect(moved.points[2]).toEqual({ x: 380, y: 232 });
    expect(square(moved.points)).toBe(true);
  });

  it('slides the end along its side, and past the side leaves a stub', () => {
    const within = moveRun(trace(Z), 0, 44);
    expect(within.points[0]).toEqual({ x: 216, y: 44 });
    expect(within.points).toHaveLength(4);
    const past = moveRun(trace(Z), 0, -80);
    expect(past.points[0]).toEqual({ x: 216, y: 32 });
    expect(past.points[2]?.y).toBe(-80);
    expect(square(past.points)).toBe(true);
  });

  it('adds a break and removes it again', () => {
    const broken = addBreak(trace(Z), 1, { x: 300, y: 130 }, 380);
    expect(broken.points).toHaveLength(6);
    expect(broken.points[3]).toEqual({ x: 380, y: 130 });
    expect(square(broken.points)).toBe(true);
    const back = removeTurn(broken, 3);
    expect(back?.points).toHaveLength(4);
    expect(square(back?.points ?? [])).toBe(true);
  });

  it('breaks the stretch into a box with a stub, the end where it was', () => {
    const broken = addBreak(trace(Z), 2, { x: 400, y: 232 }, 170);
    expect(broken.points[broken.points.length - 1]).toEqual({ x: 500, y: 232 });
    expect(square(broken.points)).toBe(true);
    expect(clear(broken.points, A, B)).toBe(true);
  });

  it('lets a turn in line with its neighbours go by itself', () => {
    const broken = addBreak(trace(Z), 1, { x: 300, y: 130 }, 380);
    expect(moveRun(broken, 3, 300).points).toHaveLength(4);
    expect(moveRun(broken, 2, 32).points).toHaveLength(4);
  });

  it('moves a corner with both its stretches', () => {
    const moved = moveTurn(trace({ ...Z, via: [260, 140, 420] }), 2, { x: 280, y: 170 });
    expect(moved.points[2]).toEqual({ x: 280, y: 170 });
    expect(square(moved.points)).toBe(true);
  });

  it('refuses to remove a turn the path cannot do without', () => {
    expect(removeTurn(trace(Z, A, box(500, 400)), 1)).toBeUndefined();
  });

  it('takes an end to another side, keeping the turns that still fit', () => {
    const path: HandPath = { ...Z, via: [260, 140, 420] };
    const moved = moveEnd(path, 'from', { x: 108, y: 90 }, A, B);
    expect(moved.from.side).toBe('b');
    const { points, fits } = handPoints(moved, A, B);
    expect(fits).toBe(true);
    expect(square(points)).toBe(true);
    expect(clear(points, A, B)).toBe(true);
    expect(points.some((p) => p.x === 420 && p.y === 140)).toBe(true);
  });
});

describe('the words, snapping and turning round', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
  ];
  it('places the words along the arrow and reads the place back', () => {
    expect(pointAt(points, 0.75)).toMatchObject({ x: 100, y: 50, vertical: true });
    expect(fractionAt(points, { x: 120, y: 50 })).toBeCloseTo(0.75);
  });
  it('snaps only within reach', () => {
    expect(snapTo(303, [300, 312], 6)).toBe(300);
    expect(snapTo(320, [300, 312], 6)).toBe(320);
  });
  it('turns round with its arrow and goes along with both its boxes', () => {
    const path: HandPath = { ...Z, via: [260, 140, 420] };
    const back = reversed({ path, label: 0.2 });
    expect(back.label).toBeCloseTo(0.8);
    expect(handPoints(back.path as HandPath, B, A).points).toEqual(
      [...handPoints(path, A, B).points].reverse(),
    );
    expect(shifted({ path }, 10, 5).path?.via).toEqual([270, 145, 430]);
  });
});

describe('among the other arrows', () => {
  const boxes = new Map([
    ['a', A],
    ['b', B],
    ['c', box(0, 200)],
    ['d', box(500, 0)],
  ]);
  const links = [
    { id: 'ab', from: 'a', to: 'b' },
    { id: 'cd', from: 'c', to: 'd' },
  ];
  it('leaves the others where they were when one is taken by hand', () => {
    const before = routeAll(boxes, links);
    const route = before.get('ab');
    if (!route) throw new Error('no route');
    const path = pathOf(route.points, route.ports[0].side, route.ports[1].side, A, B);
    const after = drawn(new Map([['ab', { path }]]));
    expect(after.get('ab')?.points).toEqual(route.points);
    expect(after.get('cd')?.points).toEqual(before.get('cd')?.points);
  });
  it('steps an automatic arrow aside from a stretch drawn by hand', () => {
    const x = routeAll(boxes, links).get('cd')?.points[1]?.x as number;
    const after = drawn(new Map([['ab', { path: { ...Z, via: [x] } }]]));
    expect(after.get('ab')?.points[1]?.x).toBe(x);
    expect(Math.abs((after.get('cd')?.points[1]?.x as number) - x)).toBeGreaterThanOrEqual(8);
  });
  it('keeps the shape while one of its boxes is held', () => {
    const hands = new Map([['ab', { path: Z }]]);
    const before = drawn(hands);
    const moved = new Map(boxes).set('b', box(560, 300));
    const held = routeAll(moved, links, new Set(['ab']), [], before, hands);
    expect(held.get('ab')?.points).toEqual(handPoints(Z, A, box(560, 300)).points);
  });
  it('sets the words where the person slid them', () => {
    const route = drawn(new Map([['ab', { path: Z, label: 0 }]])).get('ab');
    expect(route?.label).toMatchObject({ x: 216, y: 32, fixed: true });
  });
  const drawn = (hands: ReadonlyMap<string, Hand>) =>
    routeAll(boxes, links, undefined, [], undefined, hands);
});
