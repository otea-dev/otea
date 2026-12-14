// The light's plan: where a light is for a scroll, and nothing else. Pure: no page, no clock, so a test can build it and walk it.
//
// ONE model. The drawn lines are the only geometry: a Road is a line of the page as it is drawn, in arc length (the agents' lane, yours,
// each with the trunk it joins, and the loop of the trunk; where a line forks it is two Roads). The stops are places on a Road (the
// nodes, measured from the page after layout and fonts). A light is a list of Keys, one for each stop it visits, and its place is a
// function of the scroll alone:
//
//   - at a stop it has a plateau: it is ON the node, as long as the scroll says the reader is there (`tIn` to the next key's `tripFrom`);
//     a node of a block that holds is where the block has it, so the light goes with it;
//   - between two stops of one Road it makes an eased trip along that Road (arc length, so never off the line), taking the scroll
//     between the one plateau and the next;
//   - between two stops of different Roads that do not meet (the page's two lanes, side by side) it never crosses the space between
//     them: the plan gives where it would be on each (`cross`), and light.ts, which has the clock, changes lane in a short handover in
//     time (out on the one, in on the other), so that at rest there is one light, whole, on one lane.
//
// The light does not know about lanes, scenes or the page's markup; scripts/spine/light.ts builds the plan from them.
import { clamp, lerp } from '../../../../ui/src/motion/curves.ts';
import type { Trace } from './trace.ts';

export type Tint = { b: number; g: number }; // how blue and how grey (none of either is the agents' ink)
export type Sample = { x: number; y: number; b: number; g: number };

export const ss = (t: number) => {
  const k = clamp(t);
  return k * k * k * (k * (6 * k - 15) + 10);
};
const smooth = (t: number) => {
  const k = clamp(t);
  return k * k * (3 - 2 * k);
};

type Part = {
  tr: Trace;
  s0: number;
  s1: number;
  tint: (s: number, x: number) => Tint;
  cum: number;
};

// A line of the page, as drawn, from where a light first stands on it to where it ends. `pin` says how much of it a held block carries
// (the join of the lanes into the trunk, the loop: they are drawn in the block's own layer and move with it), `carry` how far the block
// has carried it at a scroll.
export class Road {
  readonly len: number;
  private parts: Part[] = [];
  pin: (y: number) => number = () => 0;
  carry: (scroll: number) => number = () => 0;
  constructor(
    readonly id: string,
    parts: Omit<Part, 'cum'>[],
  ) {
    let cum = 0;
    for (const p of parts) {
      this.parts.push({ ...p, cum });
      cum += Math.max(0, p.s1 - p.s0);
    }
    this.len = cum;
  }
  at(s: number): Sample {
    const t = clamp(s, 0, this.len);
    let p = this.parts[0] as Part;
    for (const q of this.parts) {
      p = q;
      if (t <= q.cum + (q.s1 - q.s0)) break;
    }
    const local = clamp(p.s0 + t - p.cum, p.s0, p.s1);
    const pt = p.tr.at(local);
    return { ...pt, ...p.tint(local, pt.x) };
  }
  // whether the road runs level (it goes across the page, not down it) somewhere between two lengths: a light cannot be placed on it by
  // its height
  private levels = new Map<string, boolean>();
  level(a: number, b: number): boolean {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = `${Math.round(lo)}:${Math.round(hi)}`;
    const have = this.levels.get(key);
    if (have !== undefined) return have;
    let run = 0;
    let found = false;
    let prev = this.at(lo);
    for (let s = lo + 3; s <= hi + 3 && !found; s += 3) {
      const q = this.at(Math.min(s, hi));
      if (q.y - prev.y < 0.5 && Math.abs(q.x - prev.x) > 1.5) {
        run += 3;
        if (run >= 12) found = true;
      } else run = 0;
      prev = q;
    }
    if (this.levels.size > 400) this.levels.clear();
    this.levels.set(key, found);
    return found;
  }
  // whether the road runs level at a length (it cannot be told from a height there)
  flatAt(s: number): boolean {
    const a = this.at(s - 8);
    const b = this.at(s + 8);
    return b.y - a.y < 2 && Math.abs(b.x - a.x) > 4;
  }
  // the length at which the road first reaches a height
  sOfY(y: number): number {
    let last = 0;
    for (const p of this.parts) {
      const bottom = p.tr.at(p.s1).y;
      last = p.cum + Math.max(0, p.s1 - p.s0);
      if (y <= bottom) return p.cum + clamp(p.tr.sOfY(y), p.s0, p.s1) - p.s0;
    }
    return last;
  }
}

// where a stop stands, for a scroll: on a road, at a length of it, and how far its block has carried it (`off`)
export type Place = { road: Road; s: number; off: number; veil: number };
export type PStop = {
  id: string;
  place(scroll: number): Place;
  // a resting place level with a title that is no node of the page: the light is not merged into it
  rest?: boolean;
  // the node there is not the page's own (the app's, in a demo's frame) and takes no glow from the light: it keeps its halo round it
  halo?: boolean;
  // a demo that has not said its last word: the light waits with it (while it is there to be seen) rather than set off for the next
  holds?: (scroll: number) => boolean;
};

// A visit of a light to a stop. `tIn`: the scroll at which it is there; `tripFrom`: at which it sets off to get here from the key
// before; `engage`: the scrolls between which this light is the one the reader is following (the other lights of a fork are quieter).
export type Key = {
  stop: PStop;
  tIn: number;
  tripFrom: number;
  engage?: [number, number];
  // how much scroll it has to come to this stop from the reading line: a demo's is as long as it takes the node to come in from the foot of
  // the screen, so the light is with the scene as it arrives
  arrive?: number;
};
export type Light = {
  id: string;
  keys: Key[];
  // a light that comes out of another where a road forks and goes into it again where it joins is there only in between: it comes
  // out of it at `from`, and goes into it between the scrolls of `to` (a light that goes on to the end has no `to`)
  lives?: { from: number; to?: [number, number] }[];
};

export const PLATEAU = 56; // the most scroll a light stays with a node for, each side of the moment the node is at the reading line
export const PLATEAU_SHARE = 0.3; // and no more than this share of the scroll between two nodes
export const MERGE = 24; // it shrinks into a node within this many px
const DEVIATION = 0.2; // a trip never takes the light further from where the page puts it than this share of the screen
const LET_GO = 150; // the scroll it takes to let go of a stop and come down to the reading line
const ARRIVE = 110; // and to come from the reading line onto the next one
const CROSS = 90; // the scroll, each side of the middle of a trip between lanes, in which the plan leans from the one to the other
const QUIET = 0.4; // how bright a light is while the reader follows the other one of a fork

// how much of the glide a trip of `len` px can have: as much as keeps the light within DEVIATION of a screen from the line it
// would keep if it went along with the page
export const glideFor = (len: number, vh: number) =>
  len < 1 ? 1 : Math.min(1, (DEVIATION * vh) / (0.0962 * len));
const eased = (t: number, a: number) => t + a * (smooth(t) - t);

// where a light stands, on its road: the length, and what is added to the road's own height there (what a held block carries it by)
export type Spot = {
  x: number;
  y: number;
  b: number;
  g: number;
  veil: number;
  road: Road;
  s: number;
  dy: number;
};
export type Pose = Spot & {
  near: number; // how far it is from the nearest stop, along its road
  at: PStop | null; // the stop it is merged into, if it is near one
  // going from one lane to the other: where the light is on each of the two lanes at this scroll (`w`: 0 where the scroll has it on the
  // lane it leaves, 1 on the one it goes to). The pose itself is the one the scroll leans to; which of the two the light is on, and the
  // handover between them, are light.ts's (a clock, and a few px of hysteresis)
  cross?: { from: Spot; to: Spot; w: number };
  // a light on a road that runs level for a while is followed in length along it; on one that goes down the page, by its height
  bySpace?: boolean;
};

export const point = (road: Road, s: number, off: number, scroll: number) => {
  const p = road.at(s);
  const pin = road.pin(p.y);
  return { ...p, y: p.y + off * (1 - pin) + road.carry(scroll) * pin };
};
const spot = (road: Road, s: number, off: number, scroll: number, veil: number): Spot => {
  const p = point(road, s, off, scroll);
  return { x: p.x, y: p.y, b: p.b, g: p.g, veil, road, s, dy: p.y - road.at(s).y };
};

// `limit`: the furthest a road is drawn (the pen's tip), in length: the light is never past it
export function pose(
  light: Light,
  sc: number,
  scroll: number,
  vh: number,
  lineAt: (scroll: number) => number,
  limit: (road: Road, off?: number) => number = () => Number.POSITIVE_INFINITY,
): Pose {
  const keys = light.keys;
  let i = 0;
  for (let k = 1; k < keys.length; k++) if ((keys[k] as Key).tripFrom <= sc) i = k;
  const B = keys[i] as Key;
  // a demo that is not done: the light stays with it, rather than set off for the next stop
  const before = i > 0 ? (keys[i - 1] as Key) : null;
  if (before?.stop.holds?.(scroll)) {
    const pl = before.stop.place(scroll);
    const s = Math.min(pl.s, limit(pl.road, pl.off));
    return {
      ...spot(pl.road, s, pl.off, scroll, pl.veil),
      near: Math.abs(s - pl.s),
      at: before.stop,
    };
  }
  // on a stop: it is where the stop is
  if (i === 0 || sc >= B.tIn) {
    const pl = B.stop.place(scroll);
    const s = Math.min(pl.s, limit(pl.road, pl.off));
    const out: Pose = {
      ...spot(pl.road, s, pl.off, scroll, pl.veil),
      near: B.stop.rest ? 1e6 : Math.abs(s - pl.s),
      at: B.stop.rest ? null : B.stop,
    };
    return out;
  }
  const A = keys[i - 1] as Key;
  const T = Math.max(1, B.tIn - B.tripFrom);
  const t = clamp((sc - B.tripFrom) / T);
  const pa = A.stop.place(scroll);
  const pb = B.stop.place(scroll);
  const same = pa.road === pb.road;
  if (same && pa.road.level(pa.s, pb.s)) {
    // a road that runs level for a while (the bend out of the conversation, the loop's runs): an eased trip along it, in length
    const road = pa.road;
    const e = eased(t, glideFor(Math.abs(pb.s - pa.s), vh));
    const off = lerp(pa.off, pb.off, e);
    const s = Math.min(lerp(pa.s, pb.s, e), limit(road, off));
    const dA = Math.abs(s - pa.s);
    const dB = Math.abs(pb.s - s);
    const near = Math.min(A.stop.rest ? 1e6 : dA, B.stop.rest ? 1e6 : dB);
    return {
      ...spot(road, s, off, scroll, lerp(pa.veil, pb.veil, e)),
      near,
      at: near >= MERGE ? null : dA <= dB ? A.stop : B.stop,
      bySpace: true,
    };
  }
  // A road that goes down the page: the light lets go of the stop it is on, glides down to the reading line, goes along the road with
  // the reader (the page goes up under it, so on the screen it is where the reader looks) and comes to the next stop as it nears the
  // line, so it is never late and never early, and it never goes back up the road.
  const yA = pa.road.at(pa.s).y + pa.off;
  const yB = pb.road.at(pb.s).y + pb.off;
  const gB = Math.min(B.arrive ?? ARRIVE, 0.62 * T);
  const gA = Math.min(LET_GO, T - gB, 0.45 * T);
  const w1 = smooth((sc - B.tripFrom) / gA);
  const w2 = smooth((sc - (B.tIn - gB)) / gB);
  const hover = clamp(lineAt(sc), Math.min(yA, yB), Math.max(yA, yB));
  const y = lerp(lerp(yA, hover, w1), yB, w2);
  // The light is at the drawn height `y`: where the road is at that height (what a held block carries is taken out of it first, for
  // the parts of the road it draws: the join of the lanes, the loop) is where it stands, so it is on the line, whatever the block.
  const on = (road: Road, veil: number): Spot => {
    const carried = (h: number) => road.carry(scroll) * road.pin(h);
    const sWant = road.sOfY(y - carried(y - carried(y)));
    const s = Math.min(sWant, limit(road));
    const q = road.at(s);
    const yDrawn = s < sWant ? q.y + carried(q.y) : y;
    return { x: q.x, y: yDrawn, b: q.b, g: q.g, veil, road, s, dy: yDrawn - q.y };
  };
  if (!same) {
    // Across the lanes: the light is on one of them (the one the scroll leans to) and is never between them; where it is on each is given.
    const half = Math.min(0.5 * T, CROSS);
    const w = ss(clamp((t * T - (0.5 * T - half)) / (2 * half)));
    const veil = lerp(pa.veil, pb.veil, t);
    const from = on(pa.road, veil);
    const to = on(pb.road, veil);
    return { ...(w < 0.5 ? from : to), near: 1e6, at: null, cross: { from, to, w } };
  }
  const q = on(pa.road, lerp(pa.veil, pb.veil, smooth(t)));
  const dA = Math.abs(q.s - pa.s);
  const dB = Math.abs(pb.s - q.s);
  const near = Math.min(A.stop.rest ? 1e6 : dA, B.stop.rest ? 1e6 : dB);
  return { ...q, near, at: near >= MERGE ? null : dA <= dB ? A.stop : B.stop };
}

// how bright the light is for a scroll: 1 while the reader follows it (or it is alone), quieter while the reader follows another light
// of a fork; a light that comes out of another comes in as it parts from it, and goes into it again
export function brightness(light: Light, sc: number): number {
  let v = 1;
  const engaged = light.keys.filter((k) => k.engage);
  if (engaged.length) {
    // (before the stretch where the reader follows one of them at a time, they are all as bright as can be)
    const lo = Math.min(...engaged.map((k) => (k.engage as [number, number])[0])) - 60;
    if (sc >= lo) {
      let m = 0;
      for (const k of engaged) {
        const [a, b] = k.engage as [number, number];
        m = Math.max(m, ss((sc - (a - 60)) / 60) * (1 - ss((sc - b) / 60)));
      }
      v = QUIET + (1 - QUIET) * m;
    }
  }
  if (light.lives) {
    let live = 0;
    for (const { from, to } of light.lives) {
      const out = to ? 1 - ss((sc - to[0]) / Math.max(1, to[1] - to[0])) : 1;
      live = Math.max(live, ss((sc - (from - 24)) / 48) * out);
    }
    v *= live;
  }
  return v;
}

// ── scheduling ──────────────────────────────────────────────────────────────────────────────────────
// A visit as it is first drawn up: the stop, the scroll at which the node is at the reading line, and (for the last visit to a block
// that holds) the scroll before which the light cannot go on, the block's own end.
export type Draft = {
  stop: PStop;
  t: number;
  hold?: number;
  pred?: Draft; // the visit the reader comes from (the light that has it may be another)
  succ?: Draft;
  engage?: boolean;
  tIn?: number;
  out?: number; // the scroll at which the light that has this visit lets go of it
};

// each visit gets its window: the light is there from `t - in` to `out`, and the next visit's trip is between this one's `out` and
// its own `tIn`
export function windows(drafts: Draft[]) {
  for (const d of drafts) {
    const pIn = d.pred ? Math.min(PLATEAU, PLATEAU_SHARE * Math.max(0, d.t - d.pred.t)) : 0;
    const pOut = d.succ ? Math.min(PLATEAU, PLATEAU_SHARE * Math.max(0, d.succ.t - d.t)) : 0;
    d.tIn = d.t - pIn;
    d.out = Math.max(d.t + pOut, d.hold ?? Number.NEGATIVE_INFINITY);
  }
}

export function keysOf(chain: Draft[]): Key[] {
  const keys: Key[] = [];
  for (const d of chain) {
    const before = keys.at(-1);
    const tIn = d.tIn as number;
    let tripFrom = d.pred ? (d.pred.out as number) : Number.NEGATIVE_INFINITY;
    if (before) tripFrom = Math.max(tripFrom, before.tIn);
    if (tripFrom > tIn - 1) tripFrom = tIn - 1;
    keys.push({ stop: d.stop, tIn, tripFrom });
  }
  return keys;
}
