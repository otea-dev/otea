// Arrows drawn as the lanes are: straight runs and small elbows, out of one side of a box and
// into one side of another, passing around the boxes in between.

import { type Hand, handPoints, type Port, pointAt, portPoint } from './hand.ts';
import type { Rect } from './layout.ts';
import type { Point } from './model.ts';
import type { EdgeFn, Side } from './shapes.ts';

type Link = { id: string; from: string; to: string };
// A box, where its outline is on each side, and how far its shape passes the box.
export type Shaped = Rect & {
  edge?: EdgeFn | undefined;
  bleed?: { x: number; y: number } | undefined;
};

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
  // Where it leaves and reaches its boxes.
  from: Port;
  to: Port;
  // Its path is the person's.
  hand?: true;
};

const NO_HANDS: ReadonlyMap<string, Hand> = new Map();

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
    // With boxes close together the turn is taken nearer the port, so it stays in the gap.
    for (const reach of [OUT, 10]) {
      if (least < 100_000) break;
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

// Every link's route. The ports of one side are spread along it in the order of where they go, so
// two arrows out of a box do not cross at its edge.
export function routeAll(
  boxes: ReadonlyMap<string, Shaped>,
  links: readonly Link[],
  only?: ReadonlySet<string>,
  // What the person set on arrows by hand (hand.ts).
  hands: ReadonlyMap<string, Hand> = NO_HANDS,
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
  const ports = new Map<string, { p: Point; slot: number; port: Port }>();
  for (const [key, list] of ends) {
    const [node, side] = [key.slice(0, key.lastIndexOf('|')), key.slice(-1) as Side];
    const r = boxes.get(node) as Shaped;
    list.sort((p, q) => p.other - q.other || p.id.localeCompare(q.id));
    const span = horizontal(side) ? r.h : r.w;
    const step = Math.min(horizontal(side) ? 13 : 28, (span - 16) / Math.max(1, list.length - 1));
    list.forEach((e, i) => {
      const port = { side, at: (i - (list.length - 1) / 2) * step };
      const p = portPoint(r, port);
      ports.set(`${e.id}|${e.end}`, { p, slot: i - (list.length - 1) / 2, port });
    });
  }
  const all = [...boxes];
  const paths: Path[] = [];
  for (const l of links) {
    if (only && !only.has(l.id)) continue;
    const s = chosen.get(l.id);
    const a = ports.get(`${l.id}|0`);
    const b = ports.get(`${l.id}|1`);
    if (!s || !a || !b) continue;
    const obstacles: Rect[] = [];
    for (const [id, r] of all) if (id !== l.from && id !== l.to) obstacles.push(groundOf(r));
    const hand = hands.get(l.id);
    if (hand?.path) {
      // It still counted among the ports of its sides, so the other arrows stay where they were.
      const from = boxes.get(l.from) as Shaped;
      const to = boxes.get(l.to) as Shaped;
      const { points } = handPoints(hand.path, from, to);
      const ends = { from: hand.path.from, to: hand.path.to };
      paths.push({ id: l.id, points, obstacles, ...ends, hand: true, along: hand.label });
      continue;
    }
    const points = between(a.p, s[0], b.p, s[1], obstacles, (a.slot + b.slot) * 7);
    const ends = { from: a.port, to: b.port };
    paths.push({ id: l.id, points, obstacles, ...ends, along: hand?.label });
  }
  // While a box is held only its arrows are drawn again: apart from the rest, they stay as found.
  if (!only) separate(paths);
  const out = new Map<string, Route>();
  for (const { id, points, from, to, hand, along } of paths)
    out.set(id, {
      points,
      d: rounded(points),
      head: arrowhead(points),
      label: along === undefined ? labelAt(points) : { ...pointAt(points, along), fixed: true },
      from,
      to,
      ...(hand ? { hand } : {}),
    });
  return out;
}

type Path = {
  id: string;
  points: Point[];
  obstacles: readonly Rect[];
  from: Port;
  to: Port;
  hand?: true;
  along?: number | undefined;
};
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
function separate(paths: readonly Path[]): void {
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
      for (const off of [0, -11, 11, -22, 22, -33, 33]) {
        const a = { ...p, [across]: p[across] + off };
        const b = { ...q, [across]: q[across] + off };
        if (lies(level, runOf(id, a, b).run)) continue;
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
  const placed = [...routes].filter(([, r]) => r.label.fixed);
  for (const [id, route] of placed) {
    const text = words.get(id) ?? '';
    const w = text ? text.length * 5.6 + 12 : 22;
    const box = { x: route.label.x - w / 2, y: route.label.y - 8, w, h: 15 };
    taken.add(box, box);
    out.set(id, { x: route.label.x, y: route.label.y });
  }
  for (const [id, route] of routes) {
    if (route.label.fixed) continue;
    const text = words.get(id) ?? '';
    const pins = pinned.get(id) ?? 0;
    if (!text && !pins) continue;
    // With the ground painted around the letters (4px a side), which closes the line behind them.
    const w = text ? text.length * 5.6 + 12 : 0;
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
