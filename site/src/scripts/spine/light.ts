// The light: a point that goes down the lanes with the reader's scroll, and settles on what the reader is looking at.
//
// Its place is a function of the scroll and nothing else (plus a little smoothing, so it is never thrown): it goes slowly when the reader
// goes slowly, stops when the reader stops and runs backwards when the reader goes up. It has no clock of its own, but for the moments the
// page itself decides (a demo's work changing hands, a new message in a thread).
//
// ONE model (light-plan.ts): the lines as drawn are the only geometry (arc length along the real paths, a fork being two roads); the
// stops are measured from the page after layout (the nodes, a thread's message, a list entry); a light is on its stop for as long as the
// scroll says the reader is there, and makes an eased trip along the road to the next, never off the line. This file measures the page
// into that plan (stops, the scroll at which each is at the reading line, where the page forks the road) and draws the lights it says.
//
// Where the road forks the light does: the loop of «when not» is a second road, the lanes' own parting above the story is two; the light
// splits in two where they part, one light on each, and the two go into one again where they join. Where two lanes are side by side with
// no fork between them, a light that changes lane goes out on one and comes in on the other.
//
// The pieces: the lanes' own traces (the road), the nodes (layout), the pen (how far the road is drawn) and the page's tokens. Nothing
// here draws a lane or moves a node. One element for each light, moved by a transform; a frame loop only while one moves; the geometry
// is measured when the page is laid out, never per frame; nothing runs on a hidden tab or with reduced motion.
import { clamp, F, lerp } from '../../../../ui/src/motion/curves.ts';
import { reduced } from '../../../../ui/src/motion/reduced.ts';
import { closeTrace } from './close.ts';
import { loopDrawn } from './layer.ts';
import {
  brightness,
  type Draft,
  type Key,
  keysOf,
  type Light,
  MERGE,
  type Place,
  type Pose,
  type PStop,
  point,
  pose,
  Road,
  type Spot,
  ss,
  type Tint,
  windows,
} from './light-plan.ts';
import { fxLayer, type HoldZone, type Layout, mixOf, mk, type Node } from './model.ts';
import { box, org } from './route.ts';
import { drawTo, lightState, pen } from './work.ts';

const LINE = 0.45; // where on the screen a node is when the light has reached it
const HERO_R = 1.9; // the road from the conversation is taken at this many times the scroll at most
const MIN_D = 30; // the least scroll between two nodes
const STORY_D = 110; // and between the three of the story at the foot
const OMEGA = 32; // the smoothing: critically damped (a step is 95% done in 4.7 / OMEGA seconds, 150 ms)
const OMEGA_END = 16; // and the last stretch, to the last node, as the close of the page begins
const TAIL = 40; // the longest tail
const FLY = 7000; // a page going faster than this (px/s) is a flick: the light goes out, and is all out by FLY_END
const FLY_END = 12000;
const JUMP = 0.6; // it lags the scroll by more than this many screens: a jump
const BEHIND = 2; // never nearer than this to the pen's tip
const CHASE = 36; // a light is never drawn more than this far along its road in a frame (at 60 Hz: 2200 px a second on any screen), besides what the scroll's own step is
const CHASE_SCROLL = 1;
const RELOCATE = 900; // further behind its plan than this (or on another road) it goes out where it is and comes in where it should be
const LOCK_MS = 16;
const OP_STEP = 0.08; // nor does its opacity change by more than this in one frame
const OP_STEP_OUT = 0.15;
const OP_SHOWN = 0.09;
const GLOW_MS = 180; // a node's glow comes and goes in this time // (and the opacity shown, with a handover's share of it, changes by no more than this in a frame)
const OP_RATE_OUT = 12;
const OP_RATE = 6; // (or by more than this in a second)
const HANDOVER_MS = 190; // a light that changes lane: out on the one and in on the other in this time, whatever the scroll does
const FAR = 240; // a light further than this (px) from where its plan puts it is not caught up with: it goes out where it is and comes in there
const HYST = 0.04; // the share of the way between two lanes the scroll has to be past the middle of it for the light to change lane (a few px)
const SWAP_MS = 420; // a node that moves along its lane (a demo's work changing hands, a new message in the thread): the light goes with it
// the seconds in which the point merges into a node of the app's, and comes out of it
const MERGE_S = 0.18;
const near = (a: number, b: number) => Math.abs(a - b) < 0.75;
// where the reader's reading line is on the page (the main's coordinates) at a scroll
const lineAt = (scroll: number) => scroll + LINE * innerHeight - org.y;

// a block that holds: it stands in the flow until the scroll `sStick`, stays on the screen to `sEnd` and goes on with the page
type Zone = { sStick: number; extra: number; sEnd: number };
const shiftOf = (z: Zone | undefined, sc: number) => (z ? clamp(sc - z.sStick, 0, z.extra) : 0);

type Stop = PStop & {
  nodes: Node[]; // a demo's node has one for each of its looks (the lane it is on changes with them)
  y0: number; // where it stands in the flow (the main's coordinates)
  zone?: Zone;
  start?: HTMLElement; // the conversation's last node, which is the app's: its glow is the light layer's
  roads: Road[]; // for each look
  ss: number[]; // the length of its road each stands at
  face: () => number;
};
type Lights = { main: Light; fork: Light | null };

let lights: Lights | null = null;
let stops: Stop[] = [];
let lay: Layout | null = null;
let roads: { a: Road; b: Road; loop: Road | null } | null = null;
const faces = new Map<string, number>();
const swaps = new Map<string, { from: Place; t0: number }>();
let talkNow: { y0: number; lane: 'a' | 'b' | null } = { y0: 0, lane: null };
let talkStopRef: Stop | null = null;
type Run = { path: (u: number) => { x: number; y: number; g: number }; len: number };
let closeRun: Run | null = null;

// ── the lights' own things ──────────────────────────────────────────────────────────────────────────
type View = {
  el: HTMLElement;
  prev: { x: number; y: number } | null;
  pos: { x: number; y: number } | null; // where it is drawn
  road: Road | null; // on which road, at which length of it, and how far above its height (what a held block carries it by)
  s: number;
  dy: number;
  op: number; // and how much
  shown: number; // the opacity it was drawn with
  mix: number; // and how much of the light there is of it: a light that changes lane is two, the one going out and the one coming in
  lockUntil: number; // it comes in again no sooner than this (a light that has gone out to be somewhere else)
  last: Pose | null;
  speed: number;
  dirX: number;
  dirY: number;
  colour: string;
  rest: Stop | null; // the stop whose node it is on (and whose glow it has), for as long as it is near it
  k: number; // how whole the point is: 1 on the line, 0 merged into a node
};
const views: { main: View | null; fork: View | null; ghost: View | null } = {
  main: null,
  fork: null,
  ghost: null,
};
const lit = new Map<Element, number>();
let live = false; // the conversation has been said and the lanes have left it
let closing = false; // the close of the page is playing: its own blue light takes over
let closed = false; // or it has played (or is simply there: a reload at the foot, reduced motion)
let closeAt = 0;
let raf = 0;
let last = 0;
let sc = 0; // the smoothed scroll the light is at
let vel = 0;
let veil = 0; // how much of it is shown (it comes in and goes out, never in a step)
let lastY = 0;
let lastDrawn = 0; // where the page was when the lights were last drawn
let scrollV = 0; // how fast the page goes, px/s
let jumping = false; // the page is going faster than the eye follows (a jump, a flick): the light is out until it settles
let calm = 0;
let wanted = 0;
let toLane = false; // the light that is between two lanes (the plan's) has gone over to the lane it is going to
let began = false;
let probe = 0;

const closeEl = document.querySelector<HTMLElement>('[data-close]');

function viewFor(cls: string, mix = 1): View | null {
  if (!fxLayer) return null;
  const el = document.createElement('i');
  el.className = cls;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<i class="lt-tail"></i><i class="lt-halo"></i><i class="lt-core"></i>';
  el.style.visibility = 'hidden';
  fxLayer.append(el);
  return {
    el,
    prev: null,
    pos: null,
    road: null,
    s: 0,
    dy: 0,
    op: 0,
    shown: 0,
    mix,
    lockUntil: 0,
    last: null,
    speed: 0,
    dirX: 0,
    dirY: 1,
    colour: '',
    rest: null,
    k: 1,
  };
}
function ensure(withFork: boolean) {
  if (!views.main) views.main = viewFor('lt');
  if (!views.ghost) views.ghost = viewFor('lt lt3', 0);
  if (withFork && !views.fork) views.fork = viewFor('lt lt2');
}

// ── laying the plan out ─────────────────────────────────────────────────────────────────────────────
const zones = new Map<HoldZone, Zone>();
function zoneOf(z: HoldZone): Zone {
  const have = zones.get(z);
  if (have) return have;
  const top = Number.parseFloat(getComputedStyle(z.el).top) || 0;
  const sStick = org.y + z.y - top;
  const zone = { sStick, extra: z.extra, sEnd: sStick + z.extra };
  zones.set(z, zone);
  return zone;
}

function buildRoads(l: Layout): { a: Road; b: Road; loop: Road | null } {
  const { ag, you, you2, br } = l.lanes;
  const fuse = l.fused ? ag.marks.get('fuse') : undefined;
  const { xa, xb, xm } = l;
  const unit = (v: number, from: number, to: number) => clamp((v - from) / (to - from || 1));
  const tAg = (s: number, x: number): Tint =>
    fuse !== undefined && s >= fuse ? { b: 0, g: unit(x, xa, xm) } : { b: 0, g: 0 };
  const tYou = (s: number, x: number): Tint =>
    fuse !== undefined && s >= (you.marks.get('fuse') ?? Number.POSITIVE_INFINITY)
      ? { b: 1, g: unit(x, xb, xm) }
      : { b: 1, g: 0 };
  const tYou2 = (_s: number, x: number): Tint => ({ b: 1, g: 1 - unit(x, xm, xb) });
  const a = new Road('a', [{ tr: ag, s0: 0, s1: ag.len, tint: tAg }]);
  let b: Road;
  if (!l.fused) b = new Road('b', [{ tr: you, s0: 0, s1: you.len, tint: tYou }]);
  else {
    const part = you2 ? ag.marks.get('part') : undefined;
    b = new Road('b', [
      { tr: you, s0: 0, s1: you.len, tint: tYou },
      { tr: ag, s0: ag.sOfY(you.end.y), s1: part ?? ag.len, tint: tAg },
      ...(you2 ? [{ tr: you2, s0: 0, s1: you2.len, tint: tYou2 }] : []),
    ]);
  }
  // the join of the lanes into the trunk is drawn by the block that holds it, and goes with it
  const cutZ = l.holds.find((z) => z.cut);
  if (cutZ?.cut) {
    const z = zoneOf(cutZ);
    const { y0, y1 } = cutZ.cut;
    const R = 90;
    const pin = (y: number) =>
      y <= y0 - R || y >= y1 + R
        ? 0
        : y < y0
          ? ss((y - (y0 - R)) / R)
          : y <= y1
            ? 1
            : 1 - ss((y - y1) / R);
    for (const r of [a, b]) {
      r.pin = pin;
      r.carry = (s) => shiftOf(z, s);
    }
  }
  let loop: Road | null = null;
  const brZ = l.holds.find((z) => z.branch);
  if (br) {
    loop = new Road('loop', [{ tr: br, s0: 0, s1: br.len, tint: () => ({ b: 0, g: 1 }) }]);
    const z = brZ ? zoneOf(brZ) : undefined;
    loop.pin = () => 1;
    loop.carry = (s) => shiftOf(z, s);
  }
  return { a, b, loop };
}

// the scroll at which a node that stands at the flow height y0 is at the reading line (a block that holds keeps its node on the screen
// for as long as it holds: one that stands lower than the line when it is held is reached when it is)
const naturalOf = (y0: number, zone: Zone | undefined, line: number) => {
  const abs = y0 + org.y;
  if (!zone) return abs - line;
  return abs - zone.sStick <= line ? abs - line : zone.sStick;
};

function laneOf(l: Layout, x: number): 'a' | 'b' | 'm' {
  return l.fused && near(x, l.xm) ? 'm' : Math.abs(x - l.xb) < Math.abs(x - l.xa) ? 'b' : 'a';
}

// a change of the stop's own place (a demo's work changing hands, a new message in the thread): along the lane when it stays on one; on
// another lane it is simply there (the light's handover between lanes is the light's own, `handOver`)
function moved(id: string, base: Place): Place {
  const sw = swaps.get(id);
  if (!sw) return base;
  const k = (performance.now() - sw.t0) / SWAP_MS;
  if (k >= 1) {
    swaps.delete(id);
    return base;
  }
  if (sw.from.road === base.road)
    return { ...base, s: lerp(sw.from.s, base.s, k * k * (3 - 2 * k)) };
  swaps.delete(id);
  return base;
}

// the node a stop stands on, for the look it has now: the road, the length, and how far its block has carried it
function placeOf(s: Stop, scroll: number): Place {
  const f = clamp(s.face(), 0, s.roads.length - 1);
  return moved(s.id, {
    road: s.roads[f] as Road,
    s: s.ss[f] as number,
    off: shiftOf(s.zone, scroll),
    veil: 1,
  });
}

let builds = 0;
export function lightBuild(l: Layout) {
  builds++;
  lay = l;
  stops = [];
  lights = null;
  talkStopRef = null;
  if (reduced() || !fxLayer) return teardown();
  zones.clear();
  const R = buildRoads(l);
  roads = R;
  const vh = innerHeight;
  const line = LINE * vh;
  const maxScroll = document.documentElement.scrollHeight - vh;

  // ── the stops: the page's nodes, a demo's one node with the looks it takes, and the places the thread of the first demo stands ──
  const byId = new Map<string, Stop>();
  const branch: Stop[] = [];
  const roadFor = (lane: 'a' | 'b' | 'm'): Road | null =>
    lane === 'm' ? null : lane === 'a' ? R.a : R.b;
  for (const n of l.nodes) {
    const have = byId.get(n.id);
    if (have) {
      have.nodes.push(n);
      continue;
    }
    const s: Stop = {
      id: n.id,
      nodes: [n],
      y0: n.y,
      zone: n.zone ? zoneOf(n.zone) : undefined,
      roads: [],
      ss: [],
      face: () => faces.get(n.id) ?? 0,
      place: (scroll) => placeOf(s, scroll),
    };
    byId.set(n.id, s);
    if (n.branch && R.loop) branch.push(s);
    else stops.push(s);
  }
  // each look's road: a lane's own; a look on the trunk takes the road of the stop before it (or the one after)
  const lanesOf = (s: Stop) => s.nodes.map((n) => laneOf(l, n.x));
  stops.sort((p, q) => p.y0 - q.y0);
  const firstRoad = (i: number): Road | null =>
    roadFor(lanesOf(stops[i] as Stop)[0] as 'a' | 'b' | 'm');
  const ctxRoad = (i: number): Road => {
    for (let j = i - 1; j >= 0; j--) {
      const r = firstRoad(j);
      if (r) return r;
    }
    for (let j = i + 1; j < stops.length; j++) {
      const r = firstRoad(j);
      if (r) return r;
    }
    return R.b;
  };
  stops.forEach((s, i) => {
    s.roads = lanesOf(s).map((ln) => roadFor(ln) ?? ctxRoad(i));
    s.ss = s.roads.map((r) => r.sOfY(s.y0));
  });
  for (const s of branch) {
    s.roads = s.nodes.map(() => R.loop as Road);
    s.ss = s.roads.map((r) => r.sOfY(s.y0));
  }
  branch.sort((p, q) => p.y0 - q.y0);
  // A demo whose work changes hands (the looks of its node): the light waits with it until its last look has been shown, for as long as
  // the node is there to be seen (the demo plays on its own clock, and the reader may go on before it has)
  for (const s of stops) {
    if (s.nodes.length < 2 || s.nodes[0]?.scene === undefined) continue;
    // (it lets go once, when the node has left the screen, and does not take hold again unless the reader goes back: a light that is let
    // go of and taken up by turns is the one that flickers)
    let released: number | null = null;
    s.holds = (scroll) => {
      if ((faces.get(s.id) ?? 0) >= s.nodes.length - 1) return false;
      if (released !== null) {
        if (scroll >= released - 160) return false;
        released = null;
      }
      const pl = placeOf(s, scroll);
      const y = pl.road.at(pl.s).y + pl.off + org.y - scroll;
      if (y > 0.01 * innerHeight && y < 0.99 * innerHeight) return true;
      released = scroll;
      return false;
    };
  }
  for (const n of l.nodes) n.el?.prepend(mk('circle', { class: 'lt-glow', r: '9' }));

  const talk = talkStop();
  if (talk) {
    stops.push(talk);
    talkStopRef = talk;
  }
  stops.sort((p, q) => p.y0 - q.y0);
  const head = startStop(l);
  if (head) stops.unshift(head);
  if (!head || stops.length < 2) {
    stops = [];
    return teardown();
  }

  // ── the story at the foot: where the lanes part again, the stops on the agents' lane are another light's ──
  const partEl = document.querySelector('[data-trunk="part"]');
  const forkY = partEl ? box(partEl).y - 4 : Number.POSITIVE_INFINITY;
  const after = stops.filter((s) => !s.start && s.y0 > forkY);
  const second = after.filter((s) => s.roads.every((r) => r === R.a));
  const serial = after.length > 1 && second.length > 0 && second.length < after.length;
  const own = (s: Stop) => !(serial && second.includes(s));

  // ── when each stop is reached ──
  const draft = (s: Stop): Draft => ({ stop: s, t: s.start ? 0 : naturalOf(s.y0, s.zone, line) });
  const mDrafts = stops.filter(own).map(draft);
  const storyB = serial ? second.map(draft) : [];
  const loopB = branch.map(draft);
  // a block that holds with more than one stop in it (the columns of «when not»): the lights walk down their entries in the time the
  // block holds, in step (the first of each at the same scroll, the last at the same scroll)
  const byZone = new Map<Zone, { m: Draft[]; b: Draft[] }>();
  const addZone = (list: Draft[], key: 'm' | 'b') => {
    for (const d of list) {
      const st = d.stop as Stop;
      if (!st.zone) continue;
      const have = byZone.get(st.zone) ?? { m: [], b: [] };
      have[key].push(d);
      byZone.set(st.zone, have);
    }
  };
  addZone(mDrafts, 'm');
  addZone(loopB, 'b');
  for (const [z, { m, b }] of byZone) {
    if (m.length + b.length < 2) {
      for (const d of [...m, ...b]) d.hold = z.sEnd;
      continue;
    }
    const firsts = [m[0], b[0]].filter((d): d is Draft => !!d).map((d) => d.t);
    const a = Math.min(...firsts, z.sStick);
    const n = Math.max(m.length, b.length);
    const z1 = Math.max(a + MIN_D * (n - 1), z.sEnd - 20);
    for (const col of [m, b]) {
      col.forEach((d, j) => {
        d.t = col.length > 1 ? lerp(a, z1, j / (col.length - 1)) : a;
      });
      const d = col.at(-1);
      if (d) d.hold = z.sEnd;
    }
  }
  // never two nodes at one scroll
  const spaced = (list: Draft[]) => {
    for (let i = 1; i < list.length; i++)
      (list[i] as Draft).t = Math.max((list[i] as Draft).t, (list[i - 1] as Draft).t + MIN_D);
  };
  spaced(mDrafts);
  spaced(loopB);
  // (the stops of the story, in the order the reader sees them, whichever light has them)
  const storyOrder = serial
    ? after.map((s) => [...mDrafts, ...storyB].find((d) => d.stop === s) as Draft)
    : [];
  // (the three of the story each have a stay of their own: the reader's light settles on each in its turn)
  for (let i = 1; i < storyOrder.length; i++)
    (storyOrder[i] as Draft).t = Math.max(
      (storyOrder[i] as Draft).t,
      (storyOrder[i - 1] as Draft).t + STORY_D,
    );
  // The page ends before the last stop is at the line: the stops that are lower than the page can bring them are reached in the last
  // stretch of it, in the order they stand
  const all = [...mDrafts, ...loopB, ...storyB];
  const tMax = Math.max(...all.map((d) => d.t));
  const T0 = maxScroll - 0.5 * vh;
  const tEnd = Math.max(maxScroll - 6, T0 + 1);
  if (tMax > tEnd)
    for (const d of all) if (d.t > T0) d.t = T0 + ((d.t - T0) * (tEnd - T0)) / (tMax - T0);

  // ── who comes from whom ──
  const chain = (list: Draft[]) => {
    list.forEach((d, i) => {
      d.pred = list[i - 1];
      d.succ = list[i + 1];
    });
  };
  chain(mDrafts);
  chain(loopB);
  if (serial) {
    const before = mDrafts.filter((d) => !storyOrder.includes(d)).at(-1);
    storyOrder.forEach((d, i) => {
      d.pred = storyOrder[i - 1] ?? before;
      d.succ = storyOrder[i + 1];
    });
    if (before) before.succ = storyOrder[0];
  }
  windows([...mDrafts, ...storyB]);

  // The road from the conversation is longer than the scroll up to the first stop lets it go at a pace worth seeing (the bridge runs the
  // width of the page): the light begins where the rest of the road is as long as the scroll can carry it, and rests there until the
  // reader goes on, rather than rushing the whole road.
  {
    const hs = mDrafts[0]?.stop as Stop;
    const next = mDrafts[1];
    const ns = next?.stop as Stop;
    if (next && hs.roads[0] === ns.roads[0]) {
      const span = Math.max(1, next.tIn as number);
      hs.ss[0] = Math.max(hs.ss[0] as number, (ns.ss[0] as number) - HERO_R * span);
    }
  }

  const main: Light = { id: 'main', keys: keysOf(mDrafts) };
  // The light comes to a demo as the demo comes in: from the foot of the screen, as the node does, not from the reading line
  for (const k of main.keys) {
    const st = k.stop as Stop;
    if (st.nodes?.[0]?.scene === undefined && st.id !== 'talk') continue;
    const pl = st.place(k.tIn);
    const y = pl.road.at(pl.s).y + pl.off + org.y - k.tIn;
    // (as long as the light has to come down: from the reading line to the node, at no more than the scroll's own pace)
    k.arrive = Math.max(110, 0.88 * vh - y, Math.abs(y - line));
  }
  lights = { main, fork: null };
  const draftOf = (s: PStop) => [...mDrafts, ...storyB].find((d) => d.stop === s) as Draft;
  const from = (d: Draft | undefined) =>
    d?.pred ? (d.pred.out as number) : Number.NEGATIVE_INFINITY;

  // ── the second light: it comes out of the first where the road forks and goes into it again where it joins ──
  // the scroll at which the first light is as low as a height of the page
  const scan = (yAt: (scroll: number) => number): number => {
    let prevSc = 0;
    let prevV = pose(main, 0, 0, vh, lineAt).y - yAt(0);
    for (let x = 8; x <= maxScroll + vh; x += 8) {
      const v = pose(main, x, x, vh, lineAt).y - yAt(x);
      if (prevV < 0 && v >= 0) {
        let lo = prevSc;
        let hi = x;
        for (let k = 0; k < 20; k++) {
          const m = (lo + hi) / 2;
          if (pose(main, m, m, vh, lineAt).y - yAt(m) >= 0) hi = m;
          else lo = m;
        }
        return hi;
      }
      prevV = v;
      prevSc = x;
    }
    return maxScroll + vh;
  };
  const spot = (road: Road, s: number): PStop => ({
    id: `${road.id}@${Math.round(s)}`,
    place: () => ({ road, s, off: 0, veil: 1 }),
  });
  const forkChain: Draft[] = [];
  const lives: NonNullable<Light['lives']> = [];
  let loopKeys = 0;
  if (R.loop && loopB.length) {
    // the loop of «when not»: it leaves the trunk where the loop's own line does and ends at the foot of its column, where the line
    // turns back to the trunk: the light does not run back along that (the line there is drawn at once, and the light is not at the
    // pen's pace): it goes out at the foot, as the other light goes by it on the trunk
    const loop = R.loop;
    const y0 = loop.at(0).y;
    const sFoot = (l.lanes.br?.marks.get('foot') ?? loop.len) as number;
    const yEnd = loop.at(sFoot).y;
    const tSplit = scan((scroll) => y0 + loop.carry(scroll));
    const tMerge = scan((scroll) => yEnd + loop.carry(scroll));
    const split: Draft = { stop: spot(loop, 0), t: tSplit, tIn: tSplit, out: tSplit };
    const merge: Draft = { stop: spot(loop, sFoot), t: tMerge };
    (loopB[0] as Draft).pred = split;
    (loopB.at(-1) as Draft).succ = merge;
    windows(loopB);
    merge.tIn = Math.max(tMerge, ((loopB.at(-1) as Draft).out as number) + 1);
    merge.out = merge.tIn;
    merge.pred = loopB.at(-1);
    forkChain.push(split, ...loopB, merge);
    lives.push({ from: tSplit, to: [merge.tIn, merge.tIn + 70] });
    loopKeys = forkChain.length;
  }
  if (serial && storyB.length) {
    // the story at the foot: the lanes part (or, under 600, are two lanes already): the light splits where they do
    const road = R.a;
    const yFork = Number.isFinite(forkY) ? forkY : (second[0] as Stop).y0 - 40;
    const tSplit = scan(() => yFork);
    const split: Draft = {
      stop: spot(road, road.sOfY(yFork)),
      t: tSplit,
      tIn: tSplit,
      out: tSplit,
    };
    // The light that is not being read waits on its own lane, a little above its entry, and goes to it in its turn: it comes down the
    // lane with the first light, which goes to its own side, so the two settle together.
    const firstStory = storyOrder[0] as Draft;
    const ys = (storyB[0] as Draft).stop as Stop;
    const wait: Draft = {
      stop: spot(road, road.sOfY(ys.y0 - 42)),
      t: firstStory.t,
      tIn: firstStory.tIn ?? firstStory.t,
      out: firstStory.tIn ?? firstStory.t,
    };
    forkChain.push(split, wait, ...storyB);
    lives.push({ from: tSplit });
  }
  if (forkChain.length) {
    const keys = keysOf(forkChain);
    if (serial && storyB.length) {
      // the light that is being read is the bright one, the other waits on its own lane
      const split = keys[loopKeys] as Key;
      split.engage = [split.tIn - 30, split.tIn + 80];
      for (const k of keys.slice(loopKeys + 2)) {
        const d = draftOf(k.stop);
        if (d) k.engage = [from(d), d.succ ? from(d.succ) : Number.POSITIVE_INFINITY];
      }
      for (const k of main.keys) {
        const d = draftOf(k.stop);
        if (d && storyOrder.includes(d))
          k.engage = [from(d), d.succ ? from(d.succ) : Number.POSITIVE_INFINITY];
      }
    }
    lights.fork = { id: 'fork', keys, lives };
  }
  ensure(!!lights.fork);

  closeRun = null;
  // the light begins where the scroll is: a page laid out again does not send it anywhere
  if (!began) {
    sc = scrollY;
    lastY = scrollY;
    began = true;
  }
  for (const v of [views.main, views.fork, views.ghost]) if (v) v.prev = null;
  measureTalk();
  wake();
}

// the conversation's last node, which is the app's own: the light begins on it
function startStop(l: Layout): Stop | null {
  const nd = [...document.querySelectorAll<SVGElement>('#content .hb-lanes .hb-row svg.nd')].at(-1);
  const R = roads;
  if (!nd || !R) return null;
  const r = nd.getBoundingClientRect();
  if (!r.width) return null;
  const y = r.top + scrollY - org.y + r.height / 2;
  const x = r.left + scrollX - org.x + r.width / 2;
  const side = Math.abs(x - l.conv.xb) < Math.abs(x - l.conv.xa) ? 'b' : 'a';
  const road = side === 'b' ? R.b : R.a;
  const host = fxLayer as HTMLElement;
  host.querySelector('.lt-pad')?.remove();
  const pad = document.createElement('i');
  pad.className = 'lt-pad';
  pad.setAttribute('aria-hidden', 'true');
  pad.style.cssText = `transform:translate3d(${road.at(road.sOfY(y)).x}px,${y}px,0)${side === 'b' ? ';--lt-pad:var(--you)' : ''}`;
  host.append(pad);
  const s: Stop = {
    id: 'conversation',
    nodes: [],
    y0: y,
    roads: [road],
    ss: [road.sOfY(y)],
    start: pad,
    face: () => 0,
    place: (scroll) => placeOf(s, scroll),
  };
  return s;
}

// The first demo has no node of the route (its thread is the app's, inside its frame): the light rests on the lane level with the demo's
// title until the thread has a message, and then it is ON the message the thread is at, the person's or the assistant's.
function talkStop(): Stop | null {
  const R = roads;
  const sec = document.getElementById('talk');
  const title = sec?.querySelector<HTMLElement>('.scene-title');
  const pin = sec?.querySelector<HTMLElement>('.scene-pin');
  if (!R || !sec || !title || !pin) return null;
  const sticky = getComputedStyle(pin).position === 'sticky';
  const top = sticky ? Number.parseFloat(getComputedStyle(pin).top) || 0 : 0;
  const extra = sticky ? Math.max(0, sec.offsetHeight - pin.offsetHeight) : 0;
  const sStick = org.y + box(sec).y - top;
  const zone: Zone | undefined = extra > 0 ? { sStick, extra, sEnd: sStick + extra } : undefined;
  const t = box(title);
  const lh = Number.parseFloat(getComputedStyle(title).lineHeight) || t.h;
  // (measured where it stands now: the part of its way that the block has taken is taken out)
  const rest = t.y + lh * 0.52 - shiftOf(zone, scrollY);
  const s: Stop = {
    id: 'talk',
    nodes: [],
    y0: rest,
    zone,
    roads: [R.a, R.b],
    ss: [R.a.sOfY(rest), R.b.sOfY(rest)],
    // (an empty thread has no node to merge into: the light is whole on the lane; on a message it keeps its halo, for that node is
    // the app's and has no glow of the page's)
    get rest() {
      return !talkNow.lane;
    },
    halo: true,
    face: () => (talkNow.lane === 'a' ? 0 : 1),
    place: (scroll) => {
      // (before the thread has a message the light is on your lane, as it is level with the demo's title coming from the page's: it
      // goes on lit along the line, and goes to the assistant's lane when the assistant's node is there)
      const road = (talkNow.lane === 'a' ? R.a : R.b) as Road;
      const y = talkNow.lane ? talkNow.y0 : rest;
      return moved('talk', { road, s: road.sOfY(y), off: shiftOf(zone, scroll), veil: 1 });
    },
  };
  return s;
}

// where the thread of the first demo has got to: its last message's node (the frame is the app's own page)
function measureTalk() {
  const R = roads;
  const s = talkStopRef;
  if (!R || !s || !lights) return;
  const sec = document.getElementById('talk');
  const fr = sec?.querySelector<HTMLIFrameElement>('iframe.scene-frame');
  let next: { y0: number; lane: 'a' | 'b' | null } = { y0: 0, lane: null };
  try {
    const d = fr?.contentDocument;
    if (fr && d) {
      const nodes = [...d.querySelectorAll<SVGElement>('svg.nd')].filter(
        (n) => n.getBoundingClientRect().width > 0,
      );
      const n = nodes.at(-1);
      if (n) {
        const fb = fr.getBoundingClientRect();
        const k = d.documentElement.clientWidth ? fb.width / d.documentElement.clientWidth : 1;
        const nb = n.getBoundingClientRect();
        const y =
          fb.top + scrollY + (nb.top + nb.height / 2) * k - org.y - shiftOf(s.zone, scrollY);
        const x = fb.left + scrollX + (nb.left + nb.width / 2) * k - org.x;
        const lane =
          Math.abs(x - R.b.at(R.b.sOfY(y)).x) < Math.abs(x - R.a.at(R.a.sOfY(y)).x) ? 'b' : 'a';
        next = { y0: Math.round(y * 2) / 2, lane };
      }
    }
  } catch {
    // (a frame that is not there yet)
  }
  if (next.lane === talkNow.lane && Math.abs(next.y0 - talkNow.y0) < 1) return;
  const before = s.place(scrollY);
  talkNow = next;
  swaps.set('talk', { from: before, t0: performance.now() });
  wake();
}
// the thread moves on its own clock: it is read while the demo is on the screen
function keepProbing() {
  clearInterval(probe);
  probe = window.setInterval(() => {
    if (document.hidden || !talkStopRef) return;
    const r = document.getElementById('talk')?.getBoundingClientRect();
    if (!r || r.bottom < -innerHeight || r.top > innerHeight * 2) return;
    measureTalk();
  }, 220);
}

// ── the frame ───────────────────────────────────────────────────────────────────────────────────────
// the light is there once the lanes have left the conversation
const armed = () => live && lights !== null && stops.length > 1 && pen.bridge >= 1 && !reduced();

function wake() {
  if (raf || document.hidden || !lights) return;
  last = performance.now();
  raf = requestAnimationFrame(frame);
}

// what the pen has drawn of a road: the light is never past it
const limitOf = (road: Road, off = 0) => {
  const R = roads;
  const L = lay;
  if (!R || !L) return Number.POSITIVE_INFINITY;
  // (what the lines have been painted to, not what the pen has got to since: the light is never past a line that is drawn)
  const tip = pen.painted ?? pen.margin;
  if (road === R.loop) return Math.max(0, loopDrawn(L, { ...pen, margin: tip }) - BEHIND);
  // (a stop that a block carries is drawn lower than it stands in the flow: it is the drawn height that the line has to have reached)
  return road.sOfY(tip - BEHIND - off);
};

function frame(now: number) {
  raf = 0;
  if (!lights) return;
  // (drawn already in this frame, by the scroll's event)
  if (now - last < 1.5) {
    raf = requestAnimationFrame(frame);
    return;
  }
  const dt = clamp((now - last) / 1000, 0.001, 0.05);
  last = now;
  // while the close plays the light goes on to the last node and merges with it (the close's blue light starts from there)
  const lastKey = lights.main.keys.at(-1) as Key;
  const handing = closing;
  const target = handing ? Math.max(scrollY, lastKey.tIn) : scrollY;
  const sv = Math.abs(scrollY - lastY) / dt;
  lastY = scrollY;
  scrollV += (sv - scrollV) * (1 - Math.exp(-dt / 0.08));
  // A reader taken far in one go (a link, the menu, End) or flicking through the page does not see it fly, nor lag: it goes out, and
  // comes back where the scroll says when the page has all but stopped. Nor is it smoothed while it is not shown.
  if (!handing) {
    if (Math.abs(scrollY - sc) > innerHeight * JUMP || scrollV > FLY_END) jumping = true;
    else if (jumping && scrollV < 2500) {
      calm += dt;
      if (calm > 0.12) jumping = false;
    } else calm = 0;
  } else jumping = false;
  if (!handing && (jumping || veil < 0.05)) {
    sc = target;
    vel = 0;
    for (const v of [views.main, views.fork, views.ghost]) if (v) v.prev = null;
    // (a handover is not cut short by the light going out: it goes out with the veil, and one that is not shown is all there is of it)
    if (veil < 0.05) {
      if (views.main) views.main.mix = 1;
      if (views.ghost) views.ghost.mix = 0;
    }
  } else {
    // critically damped: it goes to the scroll and does not pass it
    const w = handing ? OMEGA_END : OMEGA;
    const d = sc - target;
    const e = Math.exp(-w * dt);
    const j = vel + w * d;
    sc = target + (d + j * dt) * e;
    vel = (vel - w * j * dt) * e;
  }
  const settled = Math.abs(sc - target) < 0.3 && Math.abs(vel) < 2;
  if (settled) {
    sc = target;
    vel = 0;
  }
  for (const [id, sw] of swaps) if (now - sw.t0 > SWAP_MS + 60) swaps.delete(id);
  let busy = !settled || jumping || (live && pen.bridge < 1) || swaps.size > 0;
  busy = render(dt, now) || busy;
  busy = busy || Math.abs(veil - wanted) > 0.002;
  if (busy) raf = requestAnimationFrame(frame);
}

// The light changes lane: the lane its plan is on is not the one it is drawn on. It does not slide across (there is no line between the lanes)
// and it is not on both by the scroll's share (a reader who stops there would leave it as two): the light that was drawn goes out where it
// is, and the one on the other lane comes in, in HANDOVER_MS of time, which completes by itself. Turned round half way, the one that was
// going out comes back, from the share it has.
function handOver(pm: Pose, dt: number) {
  const m = views.main;
  const g = views.ghost;
  if (!m || !g) return;
  const road = pm.road;
  const away = (v: View) => (v.pos ? Math.hypot(pm.x - v.pos.x, pm.y - v.pos.y) : 0);
  if (m.road && (m.road !== road || away(m) > FAR) && m.op * m.mix > 0.05) {
    const back = g.mix > 0.05 && g.road === road && away(g) <= FAR;
    if (back || g.mix <= 0.05) {
      // (each element goes on from where it is: the one that was drawn goes out, the other comes in; they change roles)
      views.main = g;
      views.ghost = m;
      if (!back) {
        g.road = null;
        g.pos = null;
        g.prev = null;
        g.last = null;
        g.speed = 0;
        g.colour = '';
        g.rest = null;
        g.op = m.op;
        g.shown = 0;
        g.mix = 0;
      }
    }
  }
  // (a frame after a slow one is one of 18 ms for it: the handover is a little late, never a step)
  const k = Math.min(dt, 0.018) / (HANDOVER_MS / 1000);
  const a = views.main as View;
  const b = views.ghost as View;
  a.mix = Math.min(1, a.mix + k);
  b.mix = Math.max(0, b.mix - k);
}

// writes the lights and the glow of the nodes they rest on, for the scroll they are at; true while something is still on its way
function render(dt: number, now: number): boolean {
  const L = lights as Lights;
  const vh = innerHeight;
  // the line is drawn to where a light needs it (as far as the reader has brought the pen): the plan puts a light on its node, and the
  // pen's smoothing is not what says how near it is to it
  for (const li of [L.main, L.fork]) {
    if (!li) continue;
    const want = pose(li, sc, scrollY, vh, lineAt);
    drawTo(want.y + BEHIND + 1);
  }
  let pm = pose(L.main, sc, scrollY, vh, lineAt, limitOf);
  // Between two lanes the light is on one of them (the one the scroll leans to, with a little hysteresis) and goes over to the other in a
  // moment of time, which completes by itself whatever the scroll does next: the plan gives where it is on each.
  let other: Spot | null = null;
  if (pm.cross) {
    const { from, to, w } = pm.cross;
    toLane = toLane ? w > 0.5 - HYST : w > 0.5 + HYST;
    pm = { ...pm, ...(toLane ? to : from) };
    other = toLane ? from : to;
  } else toLane = false;
  handOver(pm, dt);
  const lastStop = (L.main.keys.at(-1) as Key).stop;
  const reachedEnd = pm.at === lastStop && pm.near <= 3;
  const atEnd = closed && reachedEnd;
  lightState.known = true;
  if (lightState.atEnd !== reachedEnd) {
    lightState.atEnd = reachedEnd;
    // (when, and where on the page, it got to the last node: the close waits for the reader to have stayed with it)
    lightState.since = reachedEnd ? performance.now() : 0;
    lightState.scroll = scrollY;
    if (reachedEnd) dispatchEvent(new Event('light:end'));
  }
  // A light is drawn where the plan puts it, at a pace the eye follows: along its road it is never drawn more than a frame's step (40 px at
  // 60 Hz, and the scroll's own) ahead of where it was, so a plan that asks for more is caught up with, not darted to; where it cannot
  // be caught up with (another road, or far behind) it goes out where it is and comes in where it should be. It never comes in or goes
  // out in a step, nor turns round within a moment.
  // (the page's scroll comes in bursts of a frame or two: the light follows the burst when it comes, and its own pace between)
  const dScroll = Math.abs(scrollY - lastDrawn);
  const draw = (v: View | null, plan: Pose | null, bright: number, hidden: boolean): boolean => {
    if (!v) return false;
    const e = v.el;
    const p = plan ?? v.last;
    if (!p) return false;
    v.last = p;
    const fixed = (p as Pose & { fixed?: boolean }).fixed === true;
    let road = p.road;
    let s = p.s;
    let dy = p.dy;
    let goingOut = plan === null;
    // (a light that is out of the screen is not chased: it comes in where it should be)
    const drawnY = v.pos ? v.pos.y + org.y - scrollY : 0;
    const onScreen = drawnY > 0.03 * vh && drawnY < 0.97 * vh;
    if (!fixed && v.road && v.op > 0.03) {
      if (!onScreen || v.road !== p.road || Math.abs(p.s - v.s) > RELOCATE) {
        goingOut = true;
        road = v.road;
        s = v.s;
        dy = v.dy;
      } else {
        // (a frame of 60 Hz is the unit: a screen that is faster has its share of it, so the light's pace is the same on any)
        // (a frame after a slow one is one of 20 ms for it: the light does not run to make up the time, it is a little behind)
        const frames = Math.min(dt, 0.02) * 60;
        const allowed = CHASE * frames + CHASE_SCROLL * dScroll;
        if (
          p.bySpace ||
          p.road.id === 'loop' ||
          road.flatAt(p.s) ||
          road.flatAt(v.s) ||
          road.level(Math.min(p.s, v.s), Math.max(p.s, v.s))
        ) {
          // along a road that runs level: in length, at the pace and no more (the scroll's step is no licence to run along a bar that goes
          // across the page: what a block carries the light by is its height, which is not chased)
          const along = CHASE * frames;
          const lag = p.s - v.s;
          s = v.s + (Math.abs(lag) <= along ? lag : Math.sign(lag) * along);
          dy = p.dy;
        } else {
          // down the page: by height (what a block carries the light by is in its height)
          const yNow = (v.pos?.y ?? p.y) as number;
          const lag = p.y - yNow;
          const yNext = yNow + (Math.abs(lag) <= allowed ? lag : Math.sign(lag) * allowed);
          const carried = (h: number) => road.carry(scrollY) * road.pin(h);
          s = road.sOfY(yNext - carried(yNext - carried(yNext)));
          dy = yNext - road.at(s).y;
        }
      }
    }
    let x = p.x;
    let y = p.y;
    let b = p.b;
    let g = p.g;
    if (!fixed) {
      const q = road.at(s);
      x = q.x;
      y = q.y + dy;
      b = q.b;
      g = q.g;
    }
    const screenY = y + org.y - scrollY;
    // (it is shown where the reader looks: it goes out softly towards the top and the foot of the screen, never to be seen at the edge)
    const edge = ss((screenY - 0.03 * vh) / (0.03 * vh)) * ss((0.97 * vh - screenY) / (0.03 * vh));
    let target = hidden || goingOut ? 0 : veil * bright * p.veil * edge;
    if (now < v.lockUntil) target = 0;
    if (goingOut && plan !== null && v.op > 0.03) v.lockUntil = now + LOCK_MS;
    // (one that is out of the screen goes out the quicker: nobody sees it)
    const step = Math.min(
      !onScreen ? OP_STEP_OUT : OP_STEP,
      dt * (!onScreen ? OP_RATE_OUT : OP_RATE),
    );
    v.op += clamp(target - v.op, -step, step);
    if (v.op < 0.004 && target === 0) v.op = 0;
    // (what is shown is its opacity and its share of a handover: together they do not change by more than a step in a frame either)
    if (v.mix > 0.001 && v.mix < 1)
      v.op = clamp(v.op, (v.shown - OP_SHOWN) / v.mix, (v.shown + OP_SHOWN) / v.mix);
    v.op = clamp(v.op);
    v.road = fixed ? null : road;
    v.s = s;
    v.dy = dy;
    v.pos = { x, y };
    if (v.prev && dt > 0) {
      const dx = x - v.prev.x;
      const ddy = y - v.prev.y;
      const sp = Math.hypot(dx, ddy) / dt;
      v.speed += (sp - v.speed) * (1 - Math.exp(-dt / 0.07));
      if (sp > 40) {
        const mm = Math.hypot(dx, ddy);
        v.dirX += (dx / mm - v.dirX) * 0.35;
        v.dirY += (ddy / mm - v.dirY) * 0.35;
      }
    }
    v.prev = { x, y };
    // how whole the point is: it shrinks into the page's node it reaches. On a node of the app's the core goes and comes in time (the
    // light goes to it on the demo's own clock, not with the scroll) and the halo stays.
    const merged = ss(p.near / MERGE);
    const own = p.at?.halo === true || (p.near >= 1e6 && v.k < 1);
    v.k = own ? v.k + clamp(merged - v.k, -dt / MERGE_S, dt / MERGE_S) : merged;
    const k = v.k;
    const shown = v.op * v.mix;
    v.shown = shown;
    if (shown <= 0.001) e.style.visibility = 'hidden';
    else {
      e.style.visibility = 'visible';
      e.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0)`;
      e.style.opacity = shown.toFixed(3);
      const tail = clamp(v.speed * 0.022, 0, TAIL) * k;
      e.style.setProperty('--k', k.toFixed(3));
      e.style.setProperty('--h', (p.at?.halo ? 1 : k).toFixed(3));
      e.style.setProperty('--tl', tail < 2 ? '0' : tail.toFixed(1));
      e.style.setProperty('--ta', `${Math.atan2(v.dirY, v.dirX).toFixed(3)}rad`);
      const c = mixOf(mixOf('var(--lt-ag)', 'var(--you)', b), 'var(--lt-gr)', g);
      if (c !== v.colour) {
        v.colour = c;
        e.style.setProperty('--c', c);
      }
    }
    return (
      v.speed > 3 || Math.abs(target - v.op) > 0.004 || (own && Math.abs(merged - v.k) > 0.004)
    );
  };
  // it is shown until it has merged with the last node while the close plays (the close's own light begins there)
  // (and in a flick too fast to follow with the eye it is not shown: it comes back where the scroll says)
  wanted =
    armed() && !jumping && !atEnd
      ? 1 - clamp((Math.max(scrollV, views.main?.speed ?? 0) - FLY) / (FLY_END - FLY))
      : 0;
  // (at the last node, once the close has begun, it is gone for good: the close's light is the only one there, and it does not come back
  // when the close is done: it is shown again when the reader goes back up)
  const out = jumping || atEnd ? 0.03 : 0.07;
  veil = clamp(veil + (wanted - veil) * (1 - Math.exp(-dt / (wanted > veil ? 0.14 : out))));
  if (Math.abs(wanted - veil) < 0.01) veil = wanted;

  const glowing = new Map<Element, number>();
  // The glow is the light's nearness to its node as it is DRAWN (the plan runs ahead of a light that is caught up with, and is not what the
  // eye sees): the node the plan has put the light on, for as long as the drawn light is near it.
  const note = (p: Pose, v: View | null, on: boolean) => {
    if (!v) return;
    if (on && p.at && p.near < MERGE) v.rest = p.at as Stop;
    const st = v.rest as Stop | null;
    if (!on || !st || !v.pos || v.op * v.mix < 0.02) {
      if (!on) v.rest = null;
      return;
    }
    const pl = st.place(scrollY);
    const q = point(pl.road, pl.s, pl.off, scrollY);
    const near = Math.hypot(v.pos.x - q.x, v.pos.y - q.y);
    if (near >= MERGE) {
      v.rest = null;
      return;
    }
    const nodes = st.nodes ?? [];
    const t = st.start ?? nodes[clamp(st.face?.() ?? 0, 0, Math.max(0, nodes.length - 1))]?.el;
    if (t) glowing.set(t, Math.max(glowing.get(t) ?? 0, 1 - ss(near / MERGE)));
  };
  const bm = brightness(L.main, sc);
  let moving = draw(views.main, pm, bm, false);
  // (the light that is going out on the lane it leaves goes on with the scroll while the plan has it there, and stays where it is when not)
  const gv = views.ghost;
  if (gv && gv.mix > 0) {
    const plan =
      other && other.road === gv.road ? ({ ...other, near: 1e6, at: null } as Pose) : null;
    moving = draw(gv, plan ?? gv.last, bm, false) || moving;
  } else if (gv?.road) {
    gv.road = null;
    gv.last = null;
    gv.pos = null;
    gv.prev = null;
    gv.op = 0;
    gv.shown = 0;
    gv.el.style.visibility = 'hidden';
  }
  moving = moving || (views.main?.mix ?? 1) < 1 || (gv?.mix ?? 0) > 0;
  note(pm, views.main, armed());
  if (L.fork) {
    let pf = pose(L.fork, sc, scrollY, vh, lineAt, limitOf);
    let bright = brightness(L.fork, sc);
    let hidden = atEnd;
    if (closing && closeRun) {
      // the close: the light that waited on the agents' lane runs down it into the one line, and goes into the light that goes on
      const u = clamp((now - closeAt) / 650);
      const q = closeRun.path(F.glide(u) * closeRun.len);
      pf = {
        ...pf,
        x: q.x,
        y: q.y,
        g: q.g,
        b: 0,
        veil: 1,
        near: 1e6,
        at: null,
        fixed: true,
      } as Pose;
      bright = 1 - ss((u - 0.62) / 0.38);
      hidden = false;
      moving = true;
    }
    moving = draw(views.fork, pf, bright, hidden) || moving;
    note(pf, views.fork, armed() && !hidden);
  }
  moving = glow(glowing, dt) || moving;
  lastDrawn = scrollY;
  return moving;
}

// The nodes that have a light take their glow, and give it back as the light leaves: in GLOW_MS of time, both ways (a light that is handed
// over, or that a block lets go of, would take the glow away in a step). What is shown follows what the drawn light says at that pace, so a
// glow that the light would have switched on and off is a glow that rises and falls.
function glow(goal: Map<Element, number>, dt: number): boolean {
  const k = Math.min(dt, 0.03) / (GLOW_MS / 1000);
  let moving = false;
  for (const t of goal.keys()) if (!lit.has(t)) lit.set(t, 0);
  for (const [t, v] of lit) {
    const to = goal.get(t) ?? 0;
    const n = v + clamp(to - v, -k, k);
    if (n < 0.002 && to === 0) {
      (t as HTMLElement).style.removeProperty('--lit');
      lit.delete(t);
      continue;
    }
    if (n !== v) (t as HTMLElement).style.setProperty('--lit', n.toFixed(3));
    lit.set(t, n);
    if (n !== to) moving = true;
  }
  return moving;
}

// ── what spine.ts tells it ──────────────────────────────────────────────────────────────────────────
export function lightLive() {
  live = true;
  keepProbing();
  wake();
}
// a demo's work changes hands (its node is on the other lane now): the light goes over with it (a handover between the lanes)
export function lightFace(scene: string, face: number) {
  const s = stops.find((x) => x.id === scene);
  if (!s || faces.get(scene) === face) return void faces.set(scene, face);
  const before = s.place(scrollY);
  faces.set(scene, face);
  swaps.set(scene, { from: before, t0: performance.now() });
  wake();
}
// the first demo's thread has moved (a message came in): the light goes to it (a message is drawn a moment after the step that says it)
export function lightTalk() {
  measureTalk();
  setTimeout(measureTalk, 160);
  setTimeout(measureTalk, 520);
}
function teardown() {
  stops = [];
  lights = null;
  lightState.known = false;
  for (const v of [views.main, views.fork, views.ghost]) if (v) v.el.style.visibility = 'hidden';
  for (const t of lit.keys()) (t as HTMLElement).style.removeProperty('--lit');
  lit.clear();
}

// the close begins: the light that waited on the agents' lane has its own way down, into the line the two lanes become
function startCloseRun() {
  const L = lights;
  const geo = closeTrace();
  const l = lay;
  if (!L?.fork || !geo || !l) return;
  const k = L.fork.keys.at(-1) as Key;
  if (!(k.stop as Stop).nodes) return;
  const p = k.stop.place(scrollY);
  const pt = p.road.at(p.s);
  const yMerge = l.yEnd + 28 + (l.wide ? 56 : 44);
  const sMerge = geo.ag.sOfY(yMerge);
  const d1 = Math.max(0, l.yEnd - pt.y);
  const unit = (v: number) => clamp((v - l.xa) / (l.xm - l.xa || 1));
  closeRun = {
    len: d1 + sMerge,
    path: (u) => {
      if (u <= d1) return { x: pt.x, y: pt.y + u, g: 0 };
      const q = geo.ag.at(u - d1);
      return { x: q.x, y: q.y, g: unit(q.x) };
    },
  };
  closeAt = performance.now();
}

// (the tests read the plan: which stops there are, and the scroll at which each is reached)
Object.assign(window, {
  __light: () =>
    lights && {
      lights: [lights.main, lights.fork].filter(Boolean).map((li) => ({
        id: (li as Light).id,
        lives: (li as Light).lives ?? null,
        keys: (li as Light).keys.map((k) => ({
          id: k.stop.id,
          tIn: Math.round(k.tIn),
          tripFrom: Math.round(k.tripFrom),
          engage: k.engage ?? null,
        })),
      })),
      sc,
      builds,
      lanes: lay && { xa: lay.xa, xb: lay.xb, xm: lay.xm },
      drawn: views.main && {
        road: views.main.road?.id,
        s: views.main.s,
        op: views.main.op,
        locked: performance.now() < views.main.lockUntil,
        veil,
        mix: [views.main.mix, views.ghost?.mix ?? 0],
        wanted,
        jumping,
        scrollV: Math.round(scrollV),
        speed: Math.round(views.main.speed),
      },
      swapping: swaps.size > 0,
      settled:
        !jumping &&
        (views.main?.mix ?? 1) >= 1 &&
        !((views.ghost?.mix ?? 0) > 0) &&
        Math.abs(veil - wanted) < 0.02 &&
        ![views.main, views.fork, views.ghost].some(
          (v) =>
            v?.last &&
            v.pos &&
            v.op > 0.03 &&
            Math.hypot(v.pos.x - v.last.x, v.pos.y - v.last.y) > 0.5,
        ),
      poses: [lights.main, lights.fork].filter(Boolean).map((li) => {
        const p = pose(li as Light, sc, scrollY, innerHeight, lineAt, limitOf);
        return {
          id: (li as Light).id,
          x: p.x,
          y: p.y + org.y - scrollY,
          veil: p.veil,
          at: p.at?.id ?? null,
          near: p.near,
          bright: brightness(li as Light, sc),
        };
      }),
    },
});

// The page's scroll is drawn at once and the light, if it waited for its own frame, would be drawn after it (a block that holds carries
// its node with the page's scroll, and the light of the page does not: a step of the wheel would leave it above its node until the
// next frame, and whoever looks in between sees it off). So the light is drawn for the scroll in the event that says it, which is
// before the frame's painting; the frame loop is for what goes on after.
addEventListener(
  'scroll',
  () => {
    if (!lights || document.hidden) return;
    const now = performance.now();
    if (raf) cancelAnimationFrame(raf);
    else last = now;
    raf = 0;
    frame(now);
  },
  { passive: true },
);
addEventListener('resize', wake, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelAnimationFrame(raf);
    raf = 0;
  } else {
    sc = scrollY;
    vel = 0;
    for (const v of [views.main, views.fork, views.ghost]) if (v) v.prev = null;
    wake();
  }
});
if (closeEl)
  new MutationObserver(() => {
    const was = closing;
    closing = closeEl.dataset.state === 'playing';
    closed = closeEl.dataset.state === 'playing' || closeEl.dataset.state === 'done';
    if (closing && !was) startCloseRun();
    wake();
  }).observe(closeEl, { attributes: true, attributeFilter: ['data-state'] });
