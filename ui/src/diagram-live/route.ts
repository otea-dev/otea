// Arrows drawn as the lanes are: straight runs and small elbows, out of one side of a box and
// into one side of another, passing around the boxes in between.

import { INDENT, stackedUnder } from './box-size.ts';
import { type Hand, handPoints, pointAt } from './hand.ts';
import type { Rect } from './layout.ts';
import type { Point } from './model.ts';
import type { EdgeFn, Side } from './shapes.ts';

type Link = { id: string; from: string; to: string };
// A box, where its outline is on each side, and how far its shape passes the box.
export type Shaped = Rect & {
  edge?: EdgeFn | undefined;
  bleed?: { x: number; y: number } | undefined;
};

const flush: EdgeFn = (_side, off) => ({ off, in: 0 });
// The ground a box's shape takes: what arrows and words go around.
export const groundOf = (r: Shaped): Rect =>
  r.bleed
    ? {
        x: r.x - r.bleed.x,
        y: r.y - r.bleed.y,
        w: r.w + 2 * r.bleed.x,
        h: r.h + 2 * r.bleed.y,
      }
    : r;

export type Route = {
  points: Point[];
  d: string;
  // The arrowhead's strokes, at the far end.
  head: string;
  // Where the words go; `fixed` when the person put them there.
  label: Point & { vertical: boolean; fixed?: true };
  // Where it leaves and where it comes in.
  ports: readonly [Port, Port];
  // Its path is the person's.
  hand?: true;
  // Words written on several lines, centred on the label's place or starting at it (a sequence).
  lines?: string[];
  lineHeight?: number;
  anchor?: 'start';
};

const NO_HANDS: ReadonlyMap<string, Hand> = new Map();

// A side of a box, and the arrow's turn among those along it.
type Port = { side: Side; rank: number };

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
  // Side by side and close: still from one to the other, never round the far side of the second.
  if (b.x - (a.x + a.w) >= 16) return ['r', 'l'];
  if (a.x - (b.x + b.w) >= 16) return ['l', 'r'];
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

// What an arrow goes around, and what running through it costs: a box far more than a zone's name,
// so that no name is ever kept clear by going through a box.
type Obstacle = Rect & { cost: number };
const NAME_COST = 10_000;
const BOX_COST = 100_000;

// What a way costs; given up as soon as it is no better than `enough`, so most are never looked at
// against every box.
function score(points: Point[], obstacles: readonly Obstacle[], enough = Number.POSITIVE_INFINITY) {
  let cost = points.length * 24;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1] as Point;
    const q = points[i] as Point;
    cost += Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
  }
  for (let i = 1; i < points.length && cost < enough; i++) {
    const p = points[i - 1] as Point;
    const q = points[i] as Point;
    for (const r of obstacles) if (hits(p, q, r)) cost += r.cost;
  }
  return cost;
}

// The path between two ports. `lane` sets apart runs that would lie on each other. `quick`, for an
// arrow that is being dragged, looks only at what stands close by.
function between(
  a: Point,
  as: Side,
  b: Point,
  bs: Side,
  obstacles: readonly Obstacle[],
  lane: number,
  quick = false,
): Point[] {
  const h = horizontal(as);
  // In the frame where the run leaves along `u`: horizontal sides as they are, vertical mirrored.
  const to = (p: Point) => (h ? p : { x: p.y, y: p.x });
  const boxes = h ? obstacles : obstacles.map((r) => ({ ...r, x: r.y, y: r.x, w: r.h, h: r.w }));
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
    const v = score(pts, quick ? near : boxes, least - extra) + extra;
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
  }
  const corner = ds > 0 ? Math.max(x1, x2) : Math.min(x1, x2);
  if (ds === dt) offer([s, { x: corner, y: s.y }, { x: corner, y: t.y }, t]);
  // Something is in the way: go around it, by ways past the boxes close by and, where all of those
  // are taken, past any box.
  for (const past of quick ? [near] : [near, boxes]) {
    if (least < NAME_COST) break;
    if (ds === dt)
      for (const r of past) {
        const x = ds > 0 ? r.x + r.w + 16 : r.x - 16;
        if ((x - corner) * ds > 0) offer([s, { x, y: s.y }, { x, y: t.y }, t]);
      }
    // A free run above or below.
    const ys = new Set<number>([(s.y + t.y) / 2]);
    for (const r of past) {
      ys.add(r.y - 16 + lane * 0.4);
      ys.add(r.y + r.h + 16 + lane * 0.4);
    }
    // With boxes close together the turn is taken nearer the port, so it stays in the gap.
    for (const reach of [OUT, 10]) {
      if (least < NAME_COST) break;
      const out1 = s.x + ds * reach;
      const out2 = t.x + dt * reach;
      for (const y of ys)
        offer(
          [s, { x: out1, y: s.y }, { x: out1, y }, { x: out2, y }, { x: out2, y: t.y }, t],
          Math.abs(y - (s.y + t.y) / 2) * 0.3,
        );
    }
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

// Whether a zone's name lies over the middle of a box's top, where an arrow would come through it.
const under = (box: Rect, names: readonly Rect[]) =>
  names.some(
    (n) => cx(box) > n.x - 7 && cx(box) < n.x + n.w + 7 && n.y < box.y && box.y - (n.y + n.h) < OUT,
  );

// A port on a side, `off` along it from its middle: on the outline of the box's shape, not on the box
// around it.
function portAt(r: Shaped, side: Side, off: number): Point {
  const at = (r.edge ?? flush)(side, off);
  if (side === 'l') return { x: r.x + at.in, y: cy(r) + at.off };
  if (side === 'r') return { x: r.x + r.w - at.in, y: cy(r) + at.off };
  if (side === 't') return { x: cx(r) + at.off, y: r.y + at.in };
  return { x: cx(r) + at.off, y: r.y + r.h - at.in };
}

// Both ends on the right, or else on the left, for a box whose top a name covers: the better of the
// two ways that run through no box, or neither.
function beside(a: Shaped, b: Shaped, obstacles: readonly Obstacle[]): [Side, Side] | undefined {
  let best: [Side, Side] | undefined;
  let least = Number.POSITIVE_INFINITY;
  for (const side of ['r', 'l'] as const) {
    const points = between(portAt(a, side, 0), side, portAt(b, side, 0), side, obstacles, 0);
    const through = obstacles.some(
      (o) => o.cost === BOX_COST && points.slice(1).some((q, i) => hits(points[i] as Point, q, o)),
    );
    const v = score(points, obstacles);
    if (through || v >= least) continue;
    best = [side, side];
    least = v;
  }
  return best;
}

// One arrow at a side of a box: its start or its end, and where the box at the other end lies.
type End = { id: string; end: 0 | 1; other: number; rank?: number | undefined };
// The arrows of each side, in the order their ports stand along it.
type Order = ReadonlyMap<string, readonly End[]>;

const sideOf = (key: string) => key.slice(-1) as Side;

// Which way an arrow goes once out of its port (or before it comes into it), toward the start of
// the side (-1), straight (0) or toward its end (1), and how far from the box it turns there.
function turn(points: readonly Point[], end: 0 | 1, side: Side) {
  const [along, out] = horizontal(side) ? (['y', 'x'] as const) : (['x', 'y'] as const);
  const walk = end === 0 ? points : [...points].reverse();
  const port = walk[0] as Point;
  const i = walk.findIndex((p) => Math.abs(p[along] - port[along]) > 0.5);
  if (i < 0) return { way: 0, depth: 0 };
  return {
    way: Math.sign((walk[i] as Point)[along] - port[along]),
    depth: Math.abs((walk[i - 1] as Point)[out] - port[out]),
  };
}

// The order the routes ask for: those that turn toward the start of a side come first, the nearest
// turn outermost, and the same at its end. None where every side already stands so.
function reordered(order: Order, paths: ReadonlyMap<string, Path>): Order | undefined {
  const next = new Map(order);
  let changed = false;
  for (const [key, list] of order) {
    if (list.length < 2 || !list.every((e) => paths.has(e.id))) continue;
    const at = new Map(
      list.map((e) => [e, turn((paths.get(e.id) as Path).points, e.end, sideOf(key))]),
    );
    const sorted = [...list].sort((p, q) => {
      const a = at.get(p) as { way: number; depth: number };
      const b = at.get(q) as { way: number; depth: number };
      return a.way - b.way || (a.depth - b.depth) * -a.way;
    });
    if (sorted.every((e, i) => e === list[i])) continue;
    next.set(key, sorted);
    changed = true;
  }
  return changed ? next : undefined;
}

// Whether a level run of one path passes through an upright run of the other.
function crosses(a: readonly Point[], b: readonly Point[]): boolean {
  for (let i = 1; i < a.length; i++)
    for (let j = 1; j < b.length; j++) {
      const [p, q, r, s] = [a[i - 1], a[i], b[j - 1], b[j]] as [Point, Point, Point, Point];
      const level = Math.abs(q.y - p.y) < 0.5;
      if (level === Math.abs(s.y - r.y) < 0.5) continue;
      const [h1, h2, v1, v2] = level ? [p, q, r, s] : [r, s, p, q];
      if (
        v1.x > Math.min(h1.x, h2.x) &&
        v1.x < Math.max(h1.x, h2.x) &&
        h1.y > Math.min(v1.y, v2.y) &&
        h1.y < Math.max(v1.y, v2.y)
      )
        return true;
    }
  return false;
}

// How many pairs of arrows that share a side of a box cross.
function tangles(order: Order, paths: ReadonlyMap<string, Path>): number {
  let count = 0;
  for (const list of order.values())
    list.forEach((e, i) => {
      for (const o of list.slice(i + 1)) {
        const a = paths.get(e.id);
        const b = paths.get(o.id);
        if (a && b && crosses(a.points, b.points)) count++;
      }
    });
  return count;
}

// Every link's route. The ports of one side are spread along it in the order of where the arrows go
// once routed, so two of them do not cross on their way out of a box or into it. `names` are the
// zones' names, which no arrow runs through. While a box is held only its own arrows (`only`) are
// routed, so that a move costs what they cost: each keeps the place it had in `before`, and the
// order is looked at again when the box is let go. `hands` are the arrows the person shaped
// (hand.ts): each keeps its place among the ports, so the others stay where they were.
export function routeAll(
  boxes: ReadonlyMap<string, Shaped>,
  links: readonly Link[],
  only?: ReadonlySet<string>,
  names: readonly Rect[] = [],
  before?: ReadonlyMap<string, Route>,
  hands: ReadonlyMap<string, Hand> = NO_HANDS,
  // The person placed boxes of this drawing: its arrows stay as they were found for them.
  arranged = false,
): Map<string, Route> {
  const ends = new Map<string, End[]>();
  const chosen = new Map<string, [Side, Side]>();
  const all = [...boxes];
  const inTheWay = (l: Link): Obstacle[] => [
    ...names.map((n) => ({ ...n, cost: NAME_COST })),
    ...all
      .filter(([id]) => id !== l.from && id !== l.to)
      .map(([, r]) => ({ ...groundOf(r), cost: BOX_COST })),
  ];
  // A box hanging under another is joined by a stem down that one's left and into its side: it takes
  // no port, and crosses none of the others hanging there.
  const stems = new Map<string, Point[]>();
  for (const l of links) {
    const a = boxes.get(l.from);
    const b = boxes.get(l.to);
    if (!a || !b) continue;
    if (!hands.get(l.id)?.path && stackedUnder(b, a)) {
      const x = a.x + INDENT / 2;
      stems.set(l.id, [
        { x, y: a.y + a.h },
        { x, y: cy(b) },
        { x: b.x, y: cy(b) },
      ]);
      continue;
    }
    const was = only && before?.get(l.id);
    let s: [Side, Side];
    // What is not held stands where it was found.
    if (was && !only.has(l.id)) s = [was.ports[0].side, was.ports[1].side];
    else {
      s = sides(a, b);
      // The name stands at a frame's top left: the box under it is joined at a side, unless that
      // way runs through a box, which is worse than through a name.
      // While it is held it keeps the way it had there, not searched for again at every move.
      if ((s[0] === 't' && under(a, names)) || (s[1] === 't' && under(b, names)))
        s = was ? [was.ports[0].side, was.ports[1].side] : (beside(a, b, inTheWay(l)) ?? s);
    }
    chosen.set(l.id, s);
    const put = (node: string, side: Side, end: 0 | 1, other: Rect) => {
      const key = `${node}|${side}`;
      const list = ends.get(key) ?? [];
      const rank = was && was.ports[end].side === side ? was.ports[end].rank : undefined;
      list.push({ id: l.id, end, other: horizontal(side) ? cy(other) : cx(other), rank });
      ends.set(key, list);
    };
    put(l.from, s[0], 0, b);
    put(l.to, s[1], 1, a);
  }
  for (const list of ends.values()) {
    // One new to the side takes its turn by where its other end lies.
    const standing = list.filter((e) => e.rank !== undefined);
    for (const e of list) e.rank ??= standing.filter((o) => o.other < e.other).length - 0.5;
    list.sort(
      (p, q) =>
        (p.rank as number) - (q.rank as number) || p.other - q.other || p.id.localeCompare(q.id),
    );
  }
  const draw = (order: Order, wanted: ReadonlySet<string> | undefined) => {
    const ports = new Map<string, { p: Point; slot: number }>();
    for (const [key, list] of order) {
      const side = sideOf(key);
      const r = boxes.get(key.slice(0, key.lastIndexOf('|'))) as Shaped;
      const span = horizontal(side) ? r.h : r.w;
      const step = Math.min(horizontal(side) ? 13 : 28, (span - 16) / Math.max(1, list.length - 1));
      list.forEach((e, i) => {
        const slot = i - (list.length - 1) / 2;
        ports.set(`${e.id}|${e.end}`, { p: portAt(r, side, slot * step), slot });
      });
    }
    const drawn = new Map<string, Path>();
    for (const l of links) {
      if (wanted && !wanted.has(l.id)) continue;
      const s = chosen.get(l.id);
      const a = ports.get(`${l.id}|0`);
      const b = ports.get(`${l.id}|1`);
      if (!s || !a || !b) continue;
      const obstacles = inTheWay(l);
      const lane = (a.slot + b.slot) * 7;
      // While held, a shaped arrow needs no way of its own: its shape is put on it below.
      const points =
        only && hands.get(l.id)?.path
          ? [a.p, b.p]
          : between(a.p, s[0], b.p, s[1], obstacles, lane, !!only);
      drawn.set(l.id, { id: l.id, points, obstacles });
    }
    return drawn;
  };
  let order: Order = ends;
  let drawn = draw(order, only);
  const better = only ? undefined : reordered(order, drawn);
  if (better) {
    // Only the arrows of a side that changed are drawn again.
    const moved = new Set(
      [...better]
        .filter(([key, list]) => list !== order.get(key))
        .flatMap(([, list]) => list.map((e) => e.id)),
    );
    const again = new Map([...drawn, ...draw(better, moved)]);
    if (tangles(better, again) < tangles(order, drawn)) {
      order = better;
      drawn = again;
    }
  }
  // The person's shapes go on once the order is found, so it is the same with and without them.
  const paths = [...drawn.values()].map((path): Path => {
    const shape = hands.get(path.id)?.path;
    const link = shape && links.find((l) => l.id === path.id);
    if (!shape || !link) return path;
    const a = boxes.get(link.from) as Shaped;
    const b = boxes.get(link.to) as Shaped;
    return { ...path, points: handPoints(shape, a, b).points, hand: true };
  });
  // While a box is held only its arrows are drawn again: apart from the rest, they stay as found.
  if (!only) separate(paths, !arranged);
  // Stems are left out of that: those of one box lie on each other on purpose.
  for (const [id, points] of stems) paths.push({ id, points, obstacles: [] });
  const ports = new Map<string, Port>();
  for (const [key, list] of order)
    for (const [rank, e] of list.entries())
      ports.set(`${e.id}|${e.end}`, { side: sideOf(key), rank });
  const out = new Map<string, Route>();
  for (const { id, points, hand } of paths) {
    const along = hands.get(id)?.label;
    out.set(id, {
      points,
      d: rounded(points),
      head: arrowhead(points),
      label: along === undefined ? labelAt(points) : { ...pointAt(points, along), fixed: true },
      ports: [
        ports.get(`${id}|0`) ?? { side: 'b', rank: 0 },
        ports.get(`${id}|1`) ?? { side: 'l', rank: 0 },
      ],
      ...(hand ? { hand } : {}),
    });
  }
  return out;
}

// One arrow under the pointer, with the shape it is being given: drawn from what it stood as, so no
// other arrow is looked at. What `routeAll` draws of the same shape.
export function reshapedRoute(route: Route, hand: Hand, a: Shaped, b: Shaped): Route {
  const points = hand.path ? handPoints(hand.path, a, b).points : route.points;
  const along = hand.label;
  return {
    ...route,
    ...(hand.path
      ? { points, d: rounded(points), head: arrowhead(points), hand: true as const }
      : {}),
    label: along === undefined ? labelAt(points) : { ...pointAt(points, along), fixed: true },
  };
}

type Path = { id: string; points: Point[]; obstacles: readonly Obstacle[]; hand?: true };
// One straight run: at `c` across, from `lo` to `hi` along.
type Run = { id: string; c: number; lo: number; hi: number };

const CELL = 64;

// What is near a run or a word, found without looking at all of them.
function grid<T>() {
  const cells = new Map<string, T[]>();
  const each = (r: Rect, visit: (key: string) => void) => {
    for (let x = Math.floor(r.x / CELL); x <= Math.floor((r.x + r.w) / CELL); x++)
      for (let y = Math.floor(r.y / CELL); y <= Math.floor((r.y + r.h) / CELL); y++)
        visit(`${x},${y}`);
  };
  return {
    add(r: Rect, item: T) {
      each(r, (key) => {
        const list = cells.get(key);
        if (list) list.push(item);
        else cells.set(key, [item]);
      });
    },
    near(r: Rect): Set<T> {
      const found = new Set<T>();
      each(r, (key) => {
        for (const item of cells.get(key) ?? []) found.add(item);
      });
      return found;
    },
  };
}

// Runs of different arrows that would be drawn on top of each other are set side by side. The
// stubs at the two ends stay where their ports are; only what runs between them moves.
function separate(paths: readonly Path[], stubsToo: boolean): void {
  const taken = { level: grid<Run>(), upright: grid<Run>() };
  const runOf = (id: string, p: Point, q: Point) => {
    const level = Math.abs(q.y - p.y) < 0.5;
    const run: Run = level
      ? { id, c: p.y, lo: Math.min(p.x, q.x), hi: Math.max(p.x, q.x) }
      : { id, c: p.x, lo: Math.min(p.y, q.y), hi: Math.max(p.y, q.y) };
    return { level, run };
  };
  const bounds = (level: boolean, r: Run): Rect =>
    level
      ? { x: r.lo, y: r.c - 8, w: r.hi - r.lo, h: 16 }
      : { x: r.c - 8, y: r.lo, w: 16, h: r.hi - r.lo };
  const keep = (id: string, p: Point, q: Point) => {
    const { level, run } = runOf(id, p, q);
    (level ? taken.level : taken.upright).add(bounds(level, run), run);
  };
  const lies = (level: boolean, r: Run) => {
    for (const o of (level ? taken.level : taken.upright).near(bounds(level, r)))
      if (
        o.id !== r.id &&
        Math.abs(o.c - r.c) < 8 &&
        Math.min(o.hi, r.hi) - Math.max(o.lo, r.lo) > 6
      )
        return true;
    return false;
  };
  for (const { id, points, hand } of paths) {
    keep(id, points[0] as Point, points[1] as Point);
    keep(id, points[points.length - 2] as Point, points[points.length - 1] as Point);
    // A path drawn by hand stays as it is: all of it is taken before the others look for room.
    if (hand)
      for (let i = 1; i < points.length - 2; i++)
        keep(id, points[i] as Point, points[i + 1] as Point);
  }
  for (const { id, points, obstacles, hand } of paths) {
    if (hand) continue;
    for (let i = 1; i < points.length - 2; i++) {
      const before = points[i - 1] as Point;
      const p = points[i] as Point;
      const q = points[i + 1] as Point;
      const after = points[i + 2] as Point;
      const { level } = runOf(id, p, q);
      const across = level ? 'y' : 'x';
      // Where the turn is taken also says how far the runs beside it go: one that goes down the
      // same track as another arrow's reads as one with it. A turn that leaves both clear is taken
      // first; else one that only stands apart itself.
      const shared = (a: Point, b: Point) =>
        [
          [before, a],
          [b, after],
        ].some(([from, to]) => {
          const beside = runOf(id, from as Point, to as Point);
          return lies(beside.level, beside.run);
        });
      const offs = [0, -11, 11, -22, 22, -33, 33];
      const tries = stubsToo ? [...offs.map((off) => ({ off, clear: true }))] : [];
      tries.push(...offs.map((off) => ({ off, clear: false })));
      for (const { off, clear } of tries) {
        const a = { ...p, [across]: p[across] + off };
        const b = { ...q, [across]: q[across] + off };
        if (lies(level, runOf(id, a, b).run)) continue;
        if (clear && shared(a, b)) continue;
        if (off) {
          // The runs on both sides must keep their way, and nothing new may be crossed.
          const turns =
            (a[across] - before[across]) * (p[across] - before[across]) < 0 ||
            (after[across] - b[across]) * (after[across] - q[across]) < 0 ||
            (i === 1 && Math.abs(a[across] - before[across]) < 8) ||
            (i === points.length - 3 && Math.abs(after[across] - b[across]) < 8);
          if (turns) continue;
          if (obstacles.some((r) => hits(a, b, r) || hits(before, a, r) || hits(b, after, r)))
            continue;
        }
        points[i] = a;
        points[i + 1] = b;
        break;
      }
      keep(id, points[i] as Point, points[i + 1] as Point);
    }
  }
}

const ALONG = [0.5, 0.36, 0.64, 0.22, 0.78, 0.1, 0.9];
// A long run has room in more places than those.
const along = (length: number) =>
  length < 200
    ? ALONG
    : [
        ...ALONG,
        ...Array.from({ length: Math.floor(length / 30) }, (_, i) => ((i + 1) * 30) / length),
      ];

// The places where an arrow's words may sit, the best first: on its own line, a long level run
// before a short or upright one; then beside it, above or below, left or right.
function seats(points: readonly Point[], wide: number): Point[] {
  const runs = points.slice(1).map((q, i) => {
    const p = points[i] as Point;
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    const level = Math.abs(q.y - p.y) < 0.5;
    const worth = level ? (length >= wide + 12 ? 1000 + length : length * 0.6) : length * 0.5;
    return { p, q, level, worth };
  });
  runs.sort((a, b) => b.worth - a.worth);
  const on: Point[] = [];
  const beside: Point[] = [];
  for (const { p, q, level } of runs)
    for (const f of along(Math.hypot(q.x - p.x, q.y - p.y))) {
      const x = p.x + (q.x - p.x) * f;
      const y = p.y + (q.y - p.y) * f;
      on.push({ x, y });
      const off = level ? { x: 0, y: 11 } : { x: wide / 2 + 6, y: 0 };
      beside.push({ x: x - off.x, y: y - off.y }, { x: x + off.x, y: y + off.y });
    }
  return [...on, ...beside];
}

const covered = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

// The ground an arrow's words take across: the letters and what is painted around them (4px a side),
// which closes the line behind them.
export const wordsWidth = (text: string): number => text.length * 5.6 + 12;

// Words take a place of their own: over no box, no other words and no other arrow's line. With no
// such place, the one that covers least.
export function spreadLabels(
  routes: ReadonlyMap<string, Route>,
  words: ReadonlyMap<string, string>,
  written: readonly Rect[],
  // How many numbers stand over an arrow's words.
  pinned: ReadonlyMap<string, number> = new Map(),
) {
  const taken = grid<Rect>();
  for (const r of written) taken.add(r, r);
  const lines = grid<{ id: string; r: Rect }>();
  for (const [id, { points }] of routes)
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1] as Point;
      const q = points[i] as Point;
      const r = {
        x: Math.min(p.x, q.x) - 1,
        y: Math.min(p.y, q.y) - 1,
        w: Math.abs(q.x - p.x) + 2,
        h: Math.abs(q.y - p.y) + 2,
      };
      lines.add(r, { id, r });
    }
  const out = new Map<string, Point>();
  // Words the person placed stay there, and the others keep off them.
  for (const [id, { label }] of routes) {
    if (!label.fixed) continue;
    const text = words.get(id) ?? '';
    const w = text ? wordsWidth(text) : 22;
    const box = { x: label.x - w / 2, y: label.y - 8, w, h: 15 };
    taken.add(box, box);
    out.set(id, { x: label.x, y: label.y });
  }
  for (const [id, route] of routes) {
    if (route.label.fixed) continue;
    const text = words.get(id) ?? '';
    const pins = pinned.get(id) ?? 0;
    if (!text && !pins) continue;
    const w = text ? wordsWidth(text) : 0;
    // The first number is centred over the words, the rest to its right.
    const around = (p: Point) => {
      if (!pins) return { x: p.x - w / 2, y: p.y - 8, w, h: 15 };
      const x = p.x - Math.max(w / 2, 11);
      const end = p.x + Math.max(w / 2, pins * 22 - 11);
      return { x, y: p.y - 31, w: end - x, h: 38 };
    };
    let p: Point = route.label;
    let least = Number.POSITIVE_INFINITY;
    for (const q of seats(route.points, w)) {
      const box = around(q);
      let cost = 0;
      // Over anything written, by however little, is worse than over a line or two.
      for (const t of taken.near(box)) {
        const over = covered(box, t);
        if (over > 0) cost += 1000 + over;
      }
      // Another arrow under the words reads as theirs, or as struck through.
      for (const l of lines.near(box)) if (l.id !== id && covered(box, l.r) > 0) cost += 400;
      if (cost >= least) continue;
      p = q;
      least = cost;
      if (!cost) break;
    }
    const box = around(p);
    taken.add(box, box);
    out.set(id, { x: p.x, y: p.y });
  }
  return out;
}
