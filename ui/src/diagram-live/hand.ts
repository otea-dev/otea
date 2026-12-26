// An arrow shaped by hand. It is layout, the person's, like where a box stands: it says nothing of
// the diagram. A path is kept as the two places it leaves and reaches its boxes, and where each
// stretch between runs (x for an upright one, y for a level one, in turn). So when a box moves only
// the stretches next to it adapt, at right angles by construction.
//
// The rule when what is left makes no sense: the turns stay; a stretch next to a box leaves it
// outwards; a stretch that would cross one of the arrow's own boxes is put just outside it; if that
// does not save the path (a loop back), the arrow is drawn around the two the short way until it
// fits again. Nothing of the person's shape is forgotten by being drawn around.

import {
  type Hand,
  type HandPath,
  type KeptHand,
  MAX_VIA,
  type Made,
  type MadeFor,
  madeFor,
  type Port,
  sameArrow,
} from '../../../src/core/diagram-hand.ts';
import { type Positions, type Rect, spotOf } from './layout.ts';
import type { Point } from './model.ts';
import type { Shaped } from './route.ts';
import type { Side } from './shapes.ts';

export type { Hand, HandPath, Made, Port };
export { MAX_VIA, madeFor, sameArrow };

// The least a stretch runs out of a box before it may turn (the automatic router's own least).
const STUB = 10;
// The room left when a stretch is put outside a box it would cross.
const AIR = 14;
// Where a new turn next to a box is made.
const REACH = 22;
// How close to a corner of a side an end may go.
const CORNER = 8;

const level = (side: Side) => side === 'l' || side === 'r';
const outward = (side: Side) => (side === 'r' || side === 'b' ? 1 : -1);
type Axis = 'x' | 'y';
const axisOf = (side: Side): Axis => (level(side) ? 'x' : 'y');
const other = (axis: Axis): Axis => (axis === 'x' ? 'y' : 'x');
const middle = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const same = (a: number, b: number) => Math.abs(a - b) < 0.5;
// As a number is kept: to the hundredth, so a captured route draws the same.
const fine = (v: number) => Math.round(v * 100) / 100;

// The farthest from the middle of a side an end may stand.
const span = (box: Rect, side: Side) => (level(side) ? box.h : box.w) / 2 - CORNER;
const within = (v: number, most: number) => Math.max(-most, Math.min(most, v));

// On the outline of its shape, not on the box around it.
export function portPoint(box: Shaped, port: Port): Point {
  const at = within(port.at, span(box, port.side));
  const on = box.edge ? box.edge(port.side, at) : { off: at, in: 0 };
  const m = middle(box);
  if (port.side === 'l') return { x: box.x + on.in, y: m.y + on.off };
  if (port.side === 'r') return { x: box.x + box.w - on.in, y: m.y + on.off };
  if (port.side === 't') return { x: m.x + on.off, y: box.y + on.in };
  return { x: m.x + on.off, y: box.y + box.h - on.in };
}

const offsetOf = (box: Rect, side: Side, p: Point) =>
  level(side) ? p.y - middle(box).y : p.x - middle(box).x;

// No point twice and no turn that is not one: three in a line, going on or back, are two.
export function tidy(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const q = out[out.length - 1];
    if (q && same(p.x, q.x) && same(p.y, q.y)) continue;
    const before = out[out.length - 2];
    if (q && before) {
      if ((same(before.x, q.x) && same(q.x, p.x)) || (same(before.y, q.y) && same(q.y, p.y))) {
        out.pop();
        // Gone back to where it came from: that point is not to be written twice.
        const last = out[out.length - 1] as Point;
        if (same(last.x, p.x) && same(last.y, p.y)) continue;
      }
    }
    out.push({ x: p.x, y: p.y });
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (out.length < 2 && first && last) return [first, last];
  return out;
}

function crosses(p: Point, q: Point, r: Rect): boolean {
  return (
    Math.max(p.x, q.x) > r.x + 2 &&
    Math.min(p.x, q.x) < r.x + r.w - 2 &&
    Math.max(p.y, q.y) > r.y + 2 &&
    Math.min(p.y, q.y) < r.y + r.h - 2
  );
}

// Does the path leave its first box outwards, reach the second from outside and cross neither?
function sound(points: readonly Point[], from: Side, to: Side, a: Rect, b: Rect): boolean {
  const s = points[0] as Point;
  const s1 = points[1] as Point;
  const t = points[points.length - 1] as Point;
  const t1 = points[points.length - 2] as Point;
  const goes = (port: Point, next: Point, side: Side) => {
    const axis = axisOf(side);
    return (
      same(port[other(axis)], next[other(axis)]) && (next[axis] - port[axis]) * outward(side) > 6
    );
  };
  if (!goes(s, s1, from) || !goes(t, t1, to)) return false;
  const last = points.length - 2;
  for (let i = 0; i <= last; i++) {
    const p = points[i] as Point;
    const q = points[i + 1] as Point;
    if (i > 0 && crosses(p, q, a)) return false;
    if (i < last && crosses(p, q, b)) return false;
  }
  return true;
}

const lengthOf = (points: readonly Point[]) =>
  points.reduce((sum, p, i) => {
    const q = points[i + 1];
    return q ? sum + Math.abs(q.x - p.x) + Math.abs(q.y - p.y) : sum;
  }, 0);

// The short way between two ports that leaves both boxes alone.
export function around(from: Port, to: Port, a: Shaped, b: Shaped): Point[] {
  const s = portPoint(a, from);
  const t = portPoint(b, to);
  const step = (p: Point, side: Side): Point => ({
    ...p,
    [axisOf(side)]: p[axisOf(side)] + outward(side) * REACH,
  });
  const s1 = step(s, from.side);
  const t1 = step(t, to.side);
  const xs = [
    Math.min(a.x, b.x) - REACH,
    Math.max(a.x + a.w, b.x + b.w) + REACH,
    (s1.x + t1.x) / 2,
  ];
  const ys = [
    Math.min(a.y, b.y) - REACH,
    Math.max(a.y + a.h, b.y + b.h) + REACH,
    (s1.y + t1.y) / 2,
    (a.y + a.h + b.y) / 2,
    (b.y + b.h + a.y) / 2,
  ];
  const ways: Point[][] = [
    [s, { x: t.x, y: s.y }, t],
    [s, { x: s.x, y: t.y }, t],
    [s, s1, { x: s1.x, y: t1.y }, t1, t],
    [s, s1, { x: t1.x, y: s1.y }, t1, t],
    ...xs.map((x) => [s, { x, y: s.y }, { x, y: t.y }, t]),
    ...ys.map((y) => [s, { x: s.x, y }, { x: t.x, y }, t]),
    ...xs.map((x) => [s, s1, { x, y: s1.y }, { x, y: t1.y }, t1, t]),
    ...ys.map((y) => [s, s1, { x: s1.x, y }, { x: t1.x, y }, t1, t]),
    ...xs.flatMap((x) => ys.map((y) => [s, s1, { x, y: s1.y }, { x, y }, { x: t1.x, y }, t1, t])),
  ];
  let best: Point[] | undefined;
  let least = Number.POSITIVE_INFINITY;
  for (const way of ways) {
    const square = way.every((p, i) => {
      const q = way[i + 1];
      return !q || same(p.x, q.x) || same(p.y, q.y);
    });
    if (!square) continue;
    const points = tidy(way);
    if (!sound(points, from.side, to.side, a, b)) continue;
    const cost = lengthOf(points) + points.length * 24;
    if (cost < least) {
      best = points;
      least = cost;
    }
  }
  // Boxes on top of one another: any square way will do.
  return best ?? tidy([s, s1, { x: s1.x, y: t1.y }, t1, t]);
}

function drawn(s: Point, t: Point, from: Side, via: readonly number[]): Point[] {
  let axis = axisOf(from);
  let cur = s;
  const out = [s];
  for (const v of via) {
    cur = { ...cur, [axis]: v };
    out.push(cur);
    axis = other(axis);
  }
  out.push({ ...cur, [axis]: t[axis] }, t);
  return out;
}

// The path as it is drawn between these two boxes now. `fits` is false while it is drawn around.
export function handPoints(
  path: HandPath,
  a: Shaped,
  b: Shaped,
): { points: Point[]; fits: boolean } {
  const s = portPoint(a, path.from);
  const t = portPoint(b, path.to);
  const n = path.via.length;
  const parity = level(path.from.side) === level(path.to.side) ? 1 : 0;
  const giveUp = () => ({ points: around(path.from, path.to, a, b), fits: false });
  if (n % 2 !== parity || n > MAX_VIA) return giveUp();
  const via = [...path.via];
  const out = (port: Point, side: Side, v: number) =>
    outward(side) > 0
      ? Math.max(v, port[axisOf(side)] + STUB)
      : Math.min(v, port[axisOf(side)] - STUB);
  const stubs = () => {
    if (!n) return;
    via[0] = out(s, path.from.side, via[0] as number);
    via[n - 1] = out(t, path.to.side, via[n - 1] as number);
  };
  stubs();
  // An upright or level stretch that runs through one of the two boxes steps to its near side.
  for (let round = 0; round < 2; round++) {
    const points = drawn(s, t, path.from.side, via);
    for (let i = 0; i < n; i++) {
      const p = points[i + 1] as Point;
      const q = points[i + 2] as Point;
      for (const r of [a, b]) {
        if (!crosses(p, q, r)) continue;
        const axis: Axis = same(p.x, q.x) ? 'x' : 'y';
        const lo = axis === 'x' ? r.x : r.y;
        const size = axis === 'x' ? r.w : r.h;
        via[i] = (via[i] as number) < lo + size / 2 ? lo - AIR : lo + size + AIR;
      }
    }
    stubs();
  }
  const points = tidy(drawn(s, t, path.from.side, via));
  // Straight from one to the other: two points, and nothing to leave or reach around.
  return sound(points, path.from.side, path.to.side, a, b) ? { points, fits: true } : giveUp();
}

// A polyline as it is kept. One that does not leave or reach its side squarely is given the stub.
export function pathOf(
  points: readonly Point[],
  from: Side,
  to: Side,
  a: Shaped,
  b: Shaped,
): HandPath {
  let pts = tidy(points);
  const stubbed = (list: Point[], side: Side): Point[] => {
    const [s, s1] = list as [Point, Point];
    const axis = axisOf(side);
    if (same(s[other(axis)], s1[other(axis)]) && (s1[axis] - s[axis]) * outward(side) > 0)
      return list;
    const out = { ...s, [axis]: s[axis] + outward(side) * REACH };
    return [s, out, { ...out, [other(axis)]: s1[other(axis)] }, ...list.slice(1)];
  };
  pts = tidy(stubbed(pts, from));
  pts = tidy(stubbed([...pts].reverse(), to).reverse());
  const s = pts[0] as Point;
  const t = pts[pts.length - 1] as Point;
  const via: number[] = [];
  for (let i = 1; i < pts.length - 2; i++) {
    const p = pts[i] as Point;
    const q = pts[i + 1] as Point;
    via.push(fine(same(p.x, q.x) ? p.x : p.y));
  }
  // A straight line between two facing sides still has its one stretch to move.
  if (pts.length === 2 && level(from) === level(to))
    via.push(fine((s[axisOf(from)] + t[axisOf(from)]) / 2));
  return {
    from: { side: from, at: fine(offsetOf(a, from, s)) },
    to: { side: to, at: fine(offsetOf(b, to, t)) },
    via: via.slice(0, MAX_VIA),
  };
}

// A path being shaped: its points, the sides it holds to and its two boxes.
export type Trace = { points: Point[]; from: Side; to: Side; a: Shaped; b: Shaped };

export const traceOf = (path: HandPath, a: Shaped, b: Shaped): Trace => ({
  points: handPoints(path, a, b).points,
  from: path.from.side,
  to: path.to.side,
  a,
  b,
});

const levelRun = (p: Point, q: Point) => same(p.y, q.y);

// May the end at this box move to `value` along its side?
const onSide = (box: Rect, side: Side, value: number) =>
  Math.abs(value - middle(box)[other(axisOf(side))]) <= span(box, side) + 0.5;

// Stretch `i` goes to `value`: a level one up or down, an upright one sideways.
function moved(t: Trace, i: number, value: number): Point[] {
  const points = t.points.map((p) => ({ ...p }));
  const p = points[i] as Point;
  const q = points[i + 1] as Point;
  if (!p || !q) return points;
  const axis: Axis = levelRun(p, q) ? 'y' : 'x';
  const last = points.length - 2;
  const before: Point[] = [];
  const after: Point[] = [];
  // An end slides along its side; past the side it stays and the stretch leaves it by a stub.
  const end = (point: Point, box: Shaped, side: Side, list: Point[]) => {
    if (onSide(box, side, value)) {
      point[axis] = value;
      return;
    }
    const along = axisOf(side);
    const stub = { ...point, [along]: point[along] + outward(side) * REACH };
    list.push({ ...point }, stub);
    point[along] = stub[along];
    point[axis] = value;
  };
  if (i === 0) end(p, t.a, t.from, before);
  else p[axis] = value;
  if (i === last) end(q, t.b, t.to, after);
  else q[axis] = value;
  return [...points.slice(0, i), ...before, p, q, ...after.reverse(), ...points.slice(i + 2)];
}

export const moveRun = (t: Trace, i: number, value: number): Trace => ({
  ...t,
  points: tidy(moved(t, i, value)),
});

// The corner at point `k` goes to `to`, with both stretches that meet there.
export function moveTurn(t: Trace, k: number, to: Point): Trace {
  const p = t.points[k - 1];
  const q = t.points[k];
  if (!p || !q || !t.points[k + 1]) return t;
  const first: Axis = levelRun(p, q) ? 'y' : 'x';
  // The later stretch first: what it inserts stands after the earlier one.
  const points = moved(t, k, to[other(first)]);
  return { ...t, points: tidy(moved({ ...t, points }, k - 1, to[first])) };
}

// A new turn at `at` on stretch `i`: what follows it goes to `value`.
export function addBreak(t: Trace, i: number, at: Point, value: number): Trace {
  const p = t.points[i];
  const q = t.points[i + 1];
  if (!p || !q) return t;
  const on = levelRun(p, q) ? { x: at.x, y: p.y } : { x: p.x, y: at.y };
  const points = [...t.points.slice(0, i + 1), on, { ...on }, ...t.points.slice(i + 1)];
  return { ...t, points: tidy(moved({ ...t, points }, i + 2, value)) };
}

// The turn at point `k` goes, with the short stretch beside it: the two around that one are set in
// line. Undefined where the path cannot do without it.
export function removeTurn(t: Trace, k: number): Trace | undefined {
  const last = t.points.length - 2;
  const length = (i: number) => {
    const p = t.points[i] as Point;
    const q = t.points[i + 1] as Point;
    return Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
  };
  const beside = [k - 1, k].filter((i) => i > 0 && i < last).sort((i, j) => length(i) - length(j));
  for (const j of beside) {
    const at = (i: number) => {
      const p = t.points[i] as Point;
      const q = t.points[i + 1] as Point;
      return levelRun(p, q) ? p.y : p.x;
    };
    // The stretch after takes the place of the one before, or the other way round.
    for (const [move, to] of [
      [j + 1, at(j - 1)],
      [j - 1, at(j + 1)],
    ] as const) {
      if (move === 0 && !onSide(t.a, t.from, to)) continue;
      if (move === last && !onSide(t.b, t.to, to)) continue;
      const next = moveRun(t, move, to);
      if (next.points.length >= t.points.length) continue;
      if (sound(next.points, t.from, t.to, t.a, t.b)) return next;
    }
  }
  return undefined;
}

// An end taken to where the pointer is: along its side, or to another side of its box. On a new
// side as many of the turns as still fit are kept, the ones farthest from that end first.
export function moveEnd(
  path: HandPath,
  end: 'from' | 'to',
  pointer: Point,
  a: Shaped,
  b: Shaped,
  // How near the middle of the side, or a straight line, the end is pulled to it.
  reach = 0,
): HandPath {
  if (end === 'to') {
    const back = moveEnd(turned(path), 'from', pointer, b, a, reach);
    return turned(back);
  }
  const m = middle(a);
  const dx = pointer.x - m.x;
  const dy = pointer.y - m.y;
  const side: Side =
    Math.abs(dx) / a.w > Math.abs(dy) / a.h ? (dx > 0 ? 'r' : 'l') : dy > 0 ? 'b' : 't';
  let at = within(offsetOf(a, side, pointer), span(a, side));
  const straight = offsetOf(a, side, portPoint(b, path.to));
  at = snapTo(at, level(side) === level(path.to.side) ? [0, straight] : [0], reach);
  const port = { side, at: fine(at) };
  if (side === path.from.side) return { ...path, from: port };
  const old = handPoints(path, a, b).points;
  const s = portPoint(a, port);
  const axis = axisOf(side);
  const out = { ...s, [axis]: s[axis] + outward(side) * REACH };
  for (let j = 1; j < old.length - 1; j++) {
    const turn = old[j] as Point;
    for (const corner of [
      { x: out.x, y: turn.y },
      { x: turn.x, y: out.y },
    ]) {
      const points = tidy([s, out, corner, ...old.slice(j)]);
      if (sound(points, side, path.to.side, a, b)) return pathOf(points, side, path.to.side, a, b);
    }
  }
  return pathOf(around(port, path.to, a, b), side, path.to.side, a, b);
}

const turned = (path: HandPath): HandPath => ({
  from: path.to,
  to: path.from,
  via: [...path.via].reverse(),
});

// Places are saved to a tenth, so each of two boxes may be a tenth off.
const SLACK = 0.21;
const together = (a: Point, b: Point) =>
  Math.abs(a.x - b.x) <= SLACK && Math.abs(a.y - b.y) <= SLACK;

// How far both boxes are from where a shape was made, when it is the same for the two: the shape
// goes along. Otherwise it fits them no more.
export function carriedBy(was: MadeFor['places'], now: MadeFor['places']): Point | undefined {
  const a = { x: now[0].x - was[0].x, y: now[0].y - was[0].y };
  const b = { x: now[1].x - was[1].x, y: now[1].y - was[1].y };
  if (!together(a, b)) return undefined;
  const still = { x: 0, y: 0 };
  return together(a, still) && together(b, still) ? still : a;
}

// The shaped arrows whose two boxes were carried the same way, gone along whole.
export function carried(
  links: readonly { id: string; from: string; to: string }[],
  hands: ReadonlyMap<string, Hand>,
  moved: (node: string) => Point | undefined,
): Map<string, Hand> {
  const out = new Map<string, Hand>();
  for (const { id, from, to } of links) {
    const hand = hands.get(id);
    const a = hand?.path && moved(from);
    const b = hand?.path && moved(to);
    if (hand && a && b && together(a, b) && (a.x || a.y)) out.set(id, shifted(hand, a.x, a.y));
  }
  return out;
}

// What a shape of an arrow is made for, with the boxes standing there; nothing where one of them has no place yet.
export function madeAt(made: Made | undefined, at: Readonly<Positions>): MadeFor | undefined {
  if (!made) return undefined;
  const [a, b] = made.ends.map((node) => spotOf(at, node));
  if (!a || !b) return undefined;
  const tenths = ({ x, y }: Point) => ({
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
  });
  return { ...made, places: [tenths(a), tenths(b)] };
}

// Both its boxes carried together: the whole shape goes with them.
export function shifted(hand: Hand, dx: number, dy: number): Hand {
  if (!hand.path) return hand;
  const first = axisOf(hand.path.from.side);
  return {
    ...hand,
    path: {
      ...hand.path,
      via: hand.path.via.map((v, i) => v + ((i % 2 ? other(first) : first) === 'x' ? dx : dy)),
    },
  };
}

// The point `f` of the way along, and whether the arrow runs upright there.
export function pointAt(points: readonly Point[], f: number): Point & { vertical: boolean } {
  let left = Math.max(0, Math.min(1, f)) * lengthOf(points);
  for (let i = 0; i < points.length - 1; i++) {
    const p = points[i] as Point;
    const q = points[i + 1] as Point;
    const long = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
    if (left <= long || i === points.length - 2) {
      const k = long ? left / long : 0;
      return { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, vertical: same(p.x, q.x) };
    }
    left -= long;
  }
  return { ...(points[0] ?? { x: 0, y: 0 }), vertical: false };
}

// How far along the arrow its nearest point to `at` is.
export function fractionAt(points: readonly Point[], at: Point): number {
  const total = lengthOf(points) || 1;
  let best = 0;
  let near = Number.POSITIVE_INFINITY;
  let gone = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const p = points[i] as Point;
    const q = points[i + 1] as Point;
    const long = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
    const k = long
      ? Math.max(
          0,
          Math.min(1, ((at.x - p.x) * (q.x - p.x) + (at.y - p.y) * (q.y - p.y)) / long ** 2),
        )
      : 0;
    const far = Math.hypot(p.x + (q.x - p.x) * k - at.x, p.y + (q.y - p.y) * k - at.y);
    if (far < near) {
      near = far;
      best = (gone + long * k) / total;
    }
    gone += long;
  }
  return best;
}

// The nearest of the places worth lining up with, when one is within reach.
export function snapTo(value: number, targets: readonly number[], reach: number): number {
  let best = value;
  let near = reach;
  for (const t of targets) {
    const far = Math.abs(t - value);
    if (far <= near) {
      near = far;
      best = t;
    }
  }
  return best;
}

// What is drawn of what is kept, and the arrows whose shape is set aside. A path is drawn for the
// arrow it was made for and only while its two boxes stand where they stood then, or both the same
// distance from there. The place of the words goes with the arrow, along whatever line it has.
export function handsDrawn(
  made: ReadonlyMap<string, Made>,
  kept: ReadonlyMap<string, KeptHand>,
  at: Readonly<Positions>,
): { shapes: Map<string, Hand>; aside: unknown[] } {
  const shapes = new Map<string, Hand>();
  const aside: unknown[] = [];
  for (const [id, arrow] of made) {
    const hand = kept.get(id);
    const now = hand && madeAt(arrow, at);
    if (!hand || !now) continue;
    const same = sameArrow(id, hand, now);
    const by = same && hand.path ? carriedBy(hand.places, now.places) : undefined;
    if (!same || (hand.path && !by)) aside.push([id, hand.places, arrow]);
    const path = by ? shifted(hand, by.x, by.y).path : undefined;
    const label = same ? hand.label : undefined;
    if (path || label !== undefined) shapes.set(id, { path, label });
  }
  return { shapes, aside };
}
