// Arrows drawn as the lanes are: straight runs and small elbows, out of one side of a box and
// into one side of another, passing around the boxes in between.

import type { Rect } from './layout.ts';
import type { Point } from './model.ts';

type Side = 'l' | 'r' | 't' | 'b';
type Link = { id: string; from: string; to: string };

export type Route = {
  points: Point[];
  d: string;
  // The arrowhead's strokes, at the far end.
  head: string;
  label: Point & { vertical: boolean };
};

const OUT = 22;
const R = 9;

const cx = (r: Rect) => r.x + r.w / 2;
const cy = (r: Rect) => r.y + r.h / 2;

function sides(a: Rect, b: Rect): [Side, Side] {
  // Boxes mostly above one another join top to bottom, even with room at their sides.
  const rise = Math.abs(cy(b) - cy(a));
  if (rise > Math.abs(cx(b) - cx(a)) * 0.75) {
    if (b.y - (a.y + a.h) >= 30) return ['b', 't'];
    if (a.y - (b.y + b.h) >= 30) return ['t', 'b'];
  }
  if (b.x - (a.x + a.w) >= 2 * OUT) return ['r', 'l'];
  if (a.x - (b.x + b.w) >= 2 * OUT) return ['l', 'r'];
  if (b.y >= a.y + a.h) return ['b', 't'];
  if (a.y >= b.y + b.h) return ['t', 'b'];
  return ['r', 'r'];
}

const horizontal = (s: Side) => s === 'l' || s === 'r';
const away = (s: Side) => (s === 'r' || s === 'b' ? 1 : -1);

// Does an axis-aligned run cross a box?
function hits(p: Point, q: Point, r: Rect): boolean {
  return (
    Math.max(p.x, q.x) > r.x - 7 &&
    Math.min(p.x, q.x) < r.x + r.w + 7 &&
    Math.max(p.y, q.y) > r.y - 7 &&
    Math.min(p.y, q.y) < r.y + r.h + 7
  );
}

function score(points: Point[], obstacles: readonly Rect[]): number {
  let crossings = 0;
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1] as Point;
    const q = points[i] as Point;
    length += Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
    for (const r of obstacles) if (hits(p, q, r)) crossings++;
  }
  return crossings * 100_000 + length + points.length * 24;
}

// The path between two ports. `lane` sets apart runs that would lie on each other.
function between(
  a: Point,
  as: Side,
  b: Point,
  bs: Side,
  obstacles: readonly Rect[],
  lane: number,
): Point[] {
  const h = horizontal(as);
  // In the frame where the run leaves along `u`: horizontal sides as they are, vertical mirrored.
  const to = (p: Point) => (h ? p : { x: p.y, y: p.x });
  const boxes = h ? obstacles : obstacles.map((r) => ({ x: r.y, y: r.x, w: r.h, h: r.w }));
  const s = to(a);
  const t = to(b);
  const ds = away(as);
  const dt = away(bs);
  const x1 = s.x + ds * OUT;
  const x2 = t.x + dt * OUT;
  const near = boxes.filter(
    (r) =>
      r.x < Math.max(x1, x2) + 260 &&
      r.x + r.w > Math.min(x1, x2) - 260 &&
      r.y < Math.max(s.y, t.y) + 260 &&
      r.y + r.h > Math.min(s.y, t.y) - 260,
  );
  let best: Point[] | undefined;
  let least = Number.POSITIVE_INFINITY;
  const offer = (pts: Point[], extra = 0) => {
    const v = score(pts, near) + extra;
    if (v < least) {
      least = v;
      best = pts;
    }
  };
  if (ds !== dt) {
    if (Math.abs(s.y - t.y) < 0.5) offer([s, t]);
    const mid = (x1 + x2) / 2 + lane;
    for (const x of [mid, x1 + Math.abs(lane), x2 - Math.abs(lane), mid - 40 * ds, mid + 40 * ds]) {
      if ((x - s.x) * ds < 8 || (t.x - x) * ds < 8) continue;
      offer([s, { x, y: s.y }, { x, y: t.y }, t], Math.abs(x - mid) * 0.2);
    }
  } else {
    const x = ds > 0 ? Math.max(x1, x2) : Math.min(x1, x2);
    offer([s, { x, y: s.y }, { x, y: t.y }, t]);
  }
  // Something is in the way: go around it, by a free run above or below.
  if (least >= 100_000) {
    const ys = new Set<number>([(s.y + t.y) / 2]);
    for (const r of near) {
      ys.add(r.y - 16 + lane * 0.4);
      ys.add(r.y + r.h + 16 + lane * 0.4);
    }
    for (const y of ys)
      offer(
        [s, { x: x1, y: s.y }, { x: x1, y }, { x: x2, y }, { x: x2, y: t.y }, t],
        Math.abs(y - (s.y + t.y) / 2) * 0.3,
      );
  }
  return (best ?? [s, t]).map(to);
}

// A polyline with its corners rounded, the elbow of the lanes' branches.
export function rounded(points: readonly Point[], radius = R): string {
  const first = points[0];
  if (!first) return '';
  let d = `M${first.x} ${first.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i - 1] as Point;
    const q = points[i] as Point;
    const n = points[i + 1] as Point;
    const inLen = Math.hypot(q.x - p.x, q.y - p.y);
    const outLen = Math.hypot(n.x - q.x, n.y - q.y);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    if (r < 0.5) {
      d += `L${q.x} ${q.y}`;
      continue;
    }
    const a = { x: q.x - ((q.x - p.x) / inLen) * r, y: q.y - ((q.y - p.y) / inLen) * r };
    const b = { x: q.x + ((n.x - q.x) / outLen) * r, y: q.y + ((n.y - q.y) / outLen) * r };
    d += `L${a.x} ${a.y}Q${q.x} ${q.y} ${b.x} ${b.y}`;
  }
  const last = points[points.length - 1] as Point;
  return `${d}L${last.x} ${last.y}`;
}

function arrowhead(points: readonly Point[]): string {
  const q = points[points.length - 1] as Point;
  const p = points[points.length - 2] as Point;
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const ux = (q.x - p.x) / len;
  const uy = (q.y - p.y) / len;
  const back = { x: q.x - ux * 7, y: q.y - uy * 7 };
  return `M${back.x - uy * 4} ${back.y + ux * 4}L${q.x} ${q.y}L${back.x + uy * 4} ${back.y - ux * 4}`;
}

// Where the words go: the middle of the longest run, and a horizontal one when there is one.
function labelAt(points: readonly Point[]): Point & { vertical: boolean } {
  let best = { x: 0, y: 0, vertical: false };
  let longest = -1;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1] as Point;
    const q = points[i] as Point;
    const vertical = Math.abs(q.x - p.x) < 0.5;
    const len = Math.hypot(q.x - p.x, q.y - p.y) * (vertical ? 0.55 : 1);
    if (len > longest) {
      longest = len;
      best = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, vertical };
    }
  }
  return best;
}

// Every link's route. The ports of one side are spread along it in the order of where they go, so
// two arrows out of a box do not cross at its edge.
export function routeAll(
  boxes: ReadonlyMap<string, Rect>,
  links: readonly Link[],
  only?: ReadonlySet<string>,
): Map<string, Route> {
  const ends = new Map<string, { id: string; end: 0 | 1; other: number }[]>();
  const chosen = new Map<string, [Side, Side]>();
  for (const l of links) {
    const a = boxes.get(l.from);
    const b = boxes.get(l.to);
    if (!a || !b) continue;
    const s = sides(a, b);
    chosen.set(l.id, s);
    const put = (node: string, side: Side, end: 0 | 1, other: Rect) => {
      const key = `${node}|${side}`;
      const list = ends.get(key) ?? [];
      list.push({ id: l.id, end, other: horizontal(side) ? cy(other) : cx(other) });
      ends.set(key, list);
    };
    put(l.from, s[0], 0, b);
    put(l.to, s[1], 1, a);
  }
  const ports = new Map<string, { p: Point; slot: number }>();
  for (const [key, list] of ends) {
    const [node, side] = [key.slice(0, key.lastIndexOf('|')), key.slice(-1) as Side];
    const r = boxes.get(node) as Rect;
    list.sort((p, q) => p.other - q.other || p.id.localeCompare(q.id));
    const span = horizontal(side) ? r.h : r.w;
    const step = Math.min(horizontal(side) ? 13 : 28, (span - 16) / Math.max(1, list.length - 1));
    list.forEach((e, i) => {
      const off = (i - (list.length - 1) / 2) * step;
      const p =
        side === 'l'
          ? { x: r.x, y: cy(r) + off }
          : side === 'r'
            ? { x: r.x + r.w, y: cy(r) + off }
            : side === 't'
              ? { x: cx(r) + off, y: r.y }
              : { x: cx(r) + off, y: r.y + r.h };
      ports.set(`${e.id}|${e.end}`, { p, slot: i - (list.length - 1) / 2 });
    });
  }
  const all = [...boxes];
  const out = new Map<string, Route>();
  for (const l of links) {
    if (only && !only.has(l.id)) continue;
    const s = chosen.get(l.id);
    const a = ports.get(`${l.id}|0`);
    const b = ports.get(`${l.id}|1`);
    if (!s || !a || !b) continue;
    const obstacles: Rect[] = [];
    for (const [id, r] of all) if (id !== l.from && id !== l.to) obstacles.push(r);
    const points = between(a.p, s[0], b.p, s[1], obstacles, (a.slot + b.slot) * 7);
    out.set(l.id, { points, d: rounded(points), head: arrowhead(points), label: labelAt(points) });
  }
  return out;
}

// The places along a route where words may sit, the best first: always on its own line, a long
// level run before a short or upright one.
function seats(points: readonly Point[], wide: number): Point[] {
  const runs = points.slice(1).map((q, i) => {
    const p = points[i] as Point;
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    const level = Math.abs(q.y - p.y) < 0.5;
    const worth = level ? (length >= wide + 12 ? 1000 + length : length * 0.6) : length * 0.5;
    return { p, q, worth };
  });
  runs.sort((a, b) => b.worth - a.worth);
  return runs.flatMap(({ p, q }) =>
    [0.5, 0.3, 0.7, 0.16, 0.84].map((f) => ({
      x: p.x + (q.x - p.x) * f,
      y: p.y + (q.y - p.y) * f,
    })),
  );
}

const covered = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

// Words that would land on something written or on each other take another seat of their own line,
// and with no free seat the one that covers least.
export function spreadLabels(
  routes: ReadonlyMap<string, Route>,
  words: ReadonlyMap<string, string>,
  written: readonly Rect[],
) {
  const taken: Rect[] = [...written];
  const out = new Map<string, Point>();
  for (const [id, route] of routes) {
    const text = words.get(id);
    if (!text) continue;
    const w = text.length * 5.6 + 4;
    const around = (p: Point) => ({ x: p.x - w / 2, y: p.y - 8, w, h: 15 });
    let p: Point = route.label;
    let least = Number.POSITIVE_INFINITY;
    for (const q of seats(route.points, w)) {
      const cost = taken.reduce((sum, t) => sum + covered(around(q), t), 0);
      if (cost >= least) continue;
      p = q;
      least = cost;
      if (!cost) break;
    }
    taken.push(around(p));
    out.set(id, { x: p.x, y: p.y });
  }
  return out;
}
