// The motion of one step: which labels there are, where each is at each moment and where it rests.
// Pure geometry over the step's frame. With less motion only the last moment is drawn, so what is
// shown still is what the motion ends on.

import type { Rect } from '../layout.ts';
import type { Point } from '../model.ts';
import type { Beat, StoryFrame, Via } from './frame.ts';

// What stands where a label may not: the words of an arrow, or a box.
export type Taken = Rect & { box?: true };

export type Geometry = {
  box: (id: string) => Rect | undefined;
  // The arrow's own stroke as points close enough to ride, from its start to its end.
  stroke: (edge: string) => readonly Point[] | undefined;
  sequence: boolean;
  // Where a label rests by its box when something is written over it: on its right corner (a
  // map's or a comparison's titles), or on its bottom edge (a timeline's dates).
  rest?: 'corner' | 'below';
  // Whether the arrow has words written on it.
  worded?: (edge: string) => boolean;
  // What no label may cover when it rests by a box: the words of the arrows and the other boxes.
  taken?: (box: string) => readonly Taken[];
};

const meets = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// The place a label would rest, or, where it would cover something there, the nearest one by its
// box that covers nothing: beside the words, beside the box, under it. With every place taken, the one
// that covers the arrows’ words least, a box before them.
function clearOf(
  first: Point,
  r: Rect,
  size: { w: number; h: number },
  taken: readonly Taken[],
): Point {
  const rect = (p: Point) => ({ x: p.x - size.w / 2, y: p.y - size.h / 2, ...size });
  const hits = (p: Point) => taken.filter((t) => meets(rect(p), t));
  const over = hits(first);
  if (!over.length) return first;
  const left = Math.min(...over.map((t) => t.x)) - GAP - size.w / 2;
  const right = Math.max(...over.map((t) => t.x + t.w)) + GAP + size.w / 2;
  const middle = r.y + r.h / 2;
  const places = [
    { x: right, y: first.y },
    { x: left, y: first.y },
    { x: r.x + r.w + GAP + size.w / 2, y: middle },
    { x: r.x - GAP - size.w / 2, y: middle },
    { x: r.x + r.w / 2, y: r.y + r.h - BITE + size.h / 2 },
  ];
  const free = places.find((p) => !hits(p).length);
  if (free) return free;
  // How much of each kind a place covers: words first, then boxes.
  const covered = (p: Point): [number, number] => {
    const out: [number, number] = [0, 0];
    const mine = rect(p);
    for (const t of hits(p)) {
      const w = Math.min(mine.x + mine.w, t.x + t.w) - Math.max(mine.x, t.x);
      const h = Math.min(mine.y + mine.h, t.y + t.h) - Math.max(mine.y, t.y);
      out[t.box ? 1 : 0] += w * h;
    }
    return out;
  };
  const [best] = [first, ...places]
    .map((p) => ({ p, over: covered(p) }))
    .sort((a, b) => a.over[0] - b.over[0] || a.over[1] - b.over[1]);
  return best?.p ?? first;
}

// How far before the box's right corner a label there starts.
const TUCK = 30;

export type Chip = { key: string; kind: 'one' | 'pair'; name: string; before?: string };

export type Key = { t: number; x: number; y: number; o: number };

export type Actor = Chip & {
  keys: Key[];
  // When a change happens on it, for its new name to come in.
  appears?: number;
};

// The size a label is taken to have before the page has measured it.
export type Size = (chip: Chip) => { w: number; h: number };

export const TIMES = {
  lead: 450,
  fade: 260,
  lift: 320,
  // Between two arrows, at the box.
  turn: 300,
  // The old name is left to be read before it changes.
  before: 700,
  change: 800,
  after: 500,
} as const;

// A leg's time grows with its length, never a flash nor a crawl.
export const legTime = (length: number): number =>
  Math.round(Math.min(2400, Math.max(1100, 800 + length * 1.6)));

const ease = (t: number): number => 0.25 * t + 0.75 * t * t * (3 - 2 * t);
const SAMPLES = 24;
const GAP = 6;
// How far down into a box its label sits.
const BITE = 4;
// A label of one line (chipSize), and how far under the box's top edge its middle then sits.
// One line is 30 high, up to half as much again where it is drawn bigger; two lines are 52 or more.
const LINE_TALL = 45;
const ASTRIDE = -1;
// In a sequence the label rides a little under the line, never over the message's words.
const UNDER = 8;

export function lengthOf(points: readonly Point[]): number {
  let out = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point;
    const b = points[i] as Point;
    out += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return out;
}

export function pointAt(points: readonly Point[], share: number): Point {
  let left = lengthOf(points) * Math.max(0, Math.min(1, share));
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point;
    const b = points[i] as Point;
    const long = Math.hypot(b.x - a.x, b.y - a.y);
    if (long >= left && long > 0) {
      const f = left / long;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    left -= long;
  }
  return points.at(-1) ?? { x: 0, y: 0 };
}

function fromAbove(geo: Geometry, via: Via): boolean {
  const stroke = geo.stroke(via.edge);
  if (!stroke?.length) return false;
  const [end, next] = via.end === 'to' ? [stroke.at(-1), stroke.at(-2)] : [stroke[0], stroke[1]];
  return !!end && !!next && next.y < end.y - 1;
}

// Where a label rests by a box: on its top edge, clear of its words and of the arrow's; in a
// sequence past the end of the message that brought it, or under the head.
export function restAt(
  geo: Geometry,
  box: string,
  via: Via | undefined,
  size: { w: number; h: number },
): Point {
  if (geo.sequence && via) {
    const stroke = geo.stroke(via.edge);
    if (stroke?.length) {
      const [end, next] =
        via.end === 'to'
          ? [stroke.at(-1) as Point, stroke.at(-2) ?? (stroke[0] as Point)]
          : [stroke[0] as Point, stroke[1] ?? (stroke[0] as Point)];
      // On the far side of the lifeline from the message, where its row has nothing written.
      const way = end.x >= next.x ? 1 : -1;
      return { x: end.x + way * (size.w / 2 + GAP), y: end.y };
    }
  }
  const r = geo.box(box) ?? { x: 0, y: 0, w: 0, h: 0 };
  const middle = r.x + r.w / 2;
  if (geo.sequence) return { x: middle, y: r.y + r.h + GAP + size.h / 2 };
  if (geo.rest === 'below') return { x: middle, y: r.y + r.h - BITE + size.h / 2 };
  const x = geo.rest === 'corner' ? Math.max(middle, r.x + r.w - TUCK + size.w / 2) : middle;
  // An arrow that comes down on the box with words of its own has them just over it: a label of one
  // line sits lower, astride the edge, clear of them and of the box's name.
  const low = geo.rest !== 'corner' && via && geo.worded?.(via.edge) && fromAbove(geo, via);
  const first = { x, y: low && size.h <= LINE_TALL ? r.y + ASTRIDE : r.y + BITE - size.h / 2 };
  return clearOf(first, r, size, geo.taken?.(box) ?? []);
}

export function storyScript(
  frame: StoryFrame,
  geo: Geometry,
  size: Size,
): { actors: Actor[]; total: number } {
  const actors: Actor[] = [];
  // The one-name labels standing at each box, for a change to take over.
  const standing = new Map<string, Actor[]>();
  let t: number = TIMES.lead;
  const last = (a: Actor) => a.keys.at(-1) as Key;
  const put = (a: Actor, at: number, p: Point, o = 1) => a.keys.push({ t: at, x: p.x, y: p.y, o });
  const born = (chip: Chip, p: Point, at: number): Actor => {
    const actor: Actor = { ...chip, keys: [{ t: at, x: p.x, y: p.y, o: 0 }] };
    put(actor, at + TIMES.fade, p);
    actors.push(actor);
    return actor;
  };
  const stands = (box: string, actor: Actor) =>
    standing.set(box, [...(standing.get(box) ?? []), actor]);

  const travel = (beat: Extract<Beat, { t: 'travel' }>, n: number) => {
    const chip: Chip = { key: `${n}:${beat.name}`, kind: 'one', name: beat.name };
    const box = size(chip);
    const on = (p: Point): Point => (geo.sequence ? { x: p.x, y: p.y + UNDER } : p);
    // It comes in where its first arrow leaves, never across a box's words.
    const home = geo.stroke(beat.edges[0] as string)?.[0];
    const actor = born(chip, home ? on(home) : restAt(geo, beat.from, undefined, box), t);
    standing.delete(beat.from);
    t += TIMES.fade;
    beat.edges.forEach((edge, i) => {
      const stroke = geo.stroke(edge);
      if (!stroke?.length) return;
      if (i) {
        t += TIMES.turn;
        put(actor, t, on(stroke[0] as Point));
      } else t += TIMES.lift;
      const long = legTime(lengthOf(stroke));
      for (let s = 1; s <= SAMPLES; s++)
        put(actor, t + (long * s) / SAMPLES, on(pointAt(stroke, ease(s / SAMPLES))));
      t += long;
    });
    t += TIMES.lift;
    put(actor, t, restAt(geo, beat.to, { edge: beat.edges.at(-1) as string, end: 'to' }, box));
    stands(beat.to, actor);
  };

  const change = (beat: Extract<Beat, { t: 'change' }>, n: number) => {
    const chip: Chip = {
      key: `${n}:${beat.before ?? ''}>${beat.after}`,
      kind: 'pair',
      name: beat.after,
      ...(beat.before === undefined ? {} : { before: beat.before }),
    };
    const at = restAt(geo, beat.box, beat.via, size(chip));
    let old = standing.get(beat.box) ?? [];
    standing.delete(beat.box);
    if (!old.length && beat.before !== undefined) {
      const was: Chip = { key: `${n}:was:${beat.before}`, kind: 'one', name: beat.before };
      old = [born(was, restAt(geo, beat.box, beat.via, size(was)), t)];
      t += TIMES.fade;
    }
    t += TIMES.before;
    for (const actor of old) {
      const k = last(actor);
      put(actor, t, k);
      put(actor, t + TIMES.change / 2, { x: k.x, y: k.y - 6 }, 0);
    }
    const pair: Actor = { ...chip, keys: [{ t, x: at.x, y: at.y, o: 0 }], appears: t };
    put(pair, t + TIMES.change / 2, at);
    actors.push(pair);
    t += TIMES.change + TIMES.after;
  };

  frame.beats.forEach((beat, n) => {
    if (beat.t === 'travel') travel(beat, n);
    else if (beat.t === 'change') change(beat, n);
    else {
      const chip: Chip = { key: `${n}:${beat.name}`, kind: 'one', name: beat.name };
      born(chip, restAt(geo, beat.box, undefined, size(chip)), t);
      t += TIMES.fade;
    }
  });
  const total = frame.beats.length ? t : 0;
  // Every label holds its last place to the end.
  for (const actor of actors) {
    const k = last(actor);
    if (k.t < total) put(actor, total, k, k.o);
  }
  return { actors, total };
}

// How long a step stays while it plays: its sentence read at an unhurried pace, and never less
// than its motion and a moment to look at what it left.
export function dwellMs(say: string, motion: number): number {
  const reading = Math.min(14000, Math.max(3200, 1600 + say.length * 62));
  return Math.max(reading, motion + 1800);
}
