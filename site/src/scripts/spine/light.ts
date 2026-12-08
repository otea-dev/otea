// The light: ONE point that goes down the lanes with the reader's scroll.
//
// Its place is a function of the scroll and nothing else (plus a little smoothing, so it is never thrown): it goes slowly when
// the reader goes slowly, stops when the reader stops and runs backwards when the reader goes up. It has no clock of its own.
//
// The route is the nodes of the page, in the order of the page (the loop of «when not» is not on it; it is the trunk's own). The light
// is ON a node when the node is at LINE of the screen, and between two nodes it takes the road the lanes draw (the hero's bend, the
// pinch into the trunk and out of it), never off it and never past the pen's drawn line. Between node A and node B, with S_A and S_B the
// scrolls at which each is at LINE, its place on the road is A + (B - A) * ease(t): it stays with A as A goes up, lets go, glides down
// faster than the page, and gets to B a little early, waiting for it. (A light fixed at one height of the screen would look still, for
// the page moves under it at its own speed: it must move on the screen too.) How much it glides is kept so that it stays on the screen
// (LO to HI) and never runs along the road faster than R_MAX times the scroll. A block that holds (styles/hold.css) is more scroll
// for its node: the light stays on it as long as the block stays, and walks down its nodes in that time.
//
// Going from a node of one lane to a node of the other it crosses in a short S halfway, its colour going from one lane's to the
// other's (ink for the agents, blue for you, grey on the trunk). It shrinks into each node it reaches within MERGE px, and the node
// takes its glow (a quiet halo that stays while the light is there) and gives it back as the light leaves. A demo whose node changes
// side as it plays takes the light with it.
//
// The pieces: the lanes' own traces (the road), the nodes (layout), the pen (how far the road is drawn) and the page's tokens. Nothing here
// draws a lane or moves a node. One element, moved by a transform; a frame loop only while it moves; the geometry is measured when the
// page is laid out, never per frame; nothing runs on a hidden tab or with reduced motion.
import { clamp, lerp } from '../../../../ui/src/motion/curves.ts';
import { reduced } from '../../../../ui/src/motion/reduced.ts';
import { fxLayer, type HoldZone, type Layout, mixOf, mk, type Node } from './model.ts';
import { box, org } from './route.ts';
import { Trace } from './trace.ts';
import { pen } from './work.ts';

const LINE = 0.45; // where on the screen a node is when the light has reached it
const HERO_R = 1.9; // the road from the conversation is taken at this many times the scroll at most
const LO = 0.14; // the light stays between these heights of the screen on the long stretches
const HI = 0.78;
const GLIDE = [0.14, 0.86] as const; // the part of its way in which it glides: it stays with A before, and waits for B after
const R_MAX = 2; // never faster along the road than this many times the scroll
const MERGE = 24; // it shrinks into a node within this many px
const REST = 1e6; // "far from any node"
const MIN_D = 36; // the least scroll between two nodes
const OMEGA = 32; // the smoothing: critically damped (a step is 95% done in 4.7 / OMEGA seconds, 150 ms)
const OMEGA_END = 16; // and the last stretch, to the last node, as the close of the page begins
const TAIL = 40; // the longest tail
const FLY = 7000; // a page going faster than this (px/s) is a flick: the light goes out, and is all out by FLY_END
const FLY_END = 12000;
const JUMP = 0.6; // it lags the scroll by more than this many screens: a jump
const BEHIND = 2; // never nearer than this to the pen's tip

// ── what the road is made of ────────────────────────────────────────────────────────────────────────
type Tint = { b: number; g: number }; // how blue and how grey (none of either is the agents' ink)
type Sample = { x: number; y: number; b: number; g: number };
type Path = { len: number; at(s: number): Sample };
type Side = 'a' | 'b' | 'm'; // the agents' lane, yours, the trunk (both)

const ss = (t: number) => {
  const k = clamp(t);
  return k * k * k * (k * (6 * k - 15) + 10);
};
const near = (a: number, b: number) => Math.abs(a - b) < 0.75;

type Part = {
  tr: Trace;
  s0: number;
  s1: number;
  tint: (s: number, x: number) => Tint;
  cum: number;
};
// A route is a lane from the top of the page to the end of it, as the reader sees it: yours is the one trace until it joins the trunk,
// the trunk is the agents' trace, and where the trunk opens again yours goes on in its own.
class Route implements Path {
  readonly len: number;
  private parts: Part[] = [];
  constructor(parts: Omit<Part, 'cum'>[]) {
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
  // the length at which the route first reaches a height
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
const slice = (r: Path, s0: number, s1: number): Path => ({
  len: Math.max(0, s1 - s0),
  at: (s) => r.at(s0 + s),
});
const cat = (paths: Path[]): Path => {
  const len = paths.reduce((n, p) => n + p.len, 0);
  return {
    len,
    at(s) {
      let rest = clamp(s, 0, len);
      for (const p of paths) {
        if (rest <= p.len) return p.at(rest);
        rest -= p.len;
      }
      const l = paths.at(-1) as Path;
      return l.at(l.len);
    },
  };
};
// the short S that crosses from one lane to the other, its colour going over with it
const cross = (a: Sample, b: Sample): Path => {
  const tr = new Trace(a.x, a.y).bend(b.x, b.y);
  return {
    len: tr.len,
    at(s) {
      const p = tr.at(s);
      const k = ss(s / (tr.len || 1));
      return { ...p, b: lerp(a.b, b.b, k), g: lerp(a.g, b.g, k) };
    },
  };
};

// ── the page's nodes as stops of the route ──────────────────────────────────────────────────────────
// a block that holds: it stands in the flow until the scroll `sStick`, stays on the screen to `sEnd` and goes on with the page
type Zone = { extra: number; sStick: number; sEnd: number };
type Stop = {
  id: string;
  nodes: Node[]; // a demo's node has one for each of its looks (the lane it is on changes with them)
  x: number[]; // where each stands
  y0: number; // where it stands in the flow (the main's coordinates)
  zone?: Zone;
  inS: number; // the scroll at which it is at LINE: the light gets there
  outS: number; // and the scroll at which the light goes on
  start?: HTMLElement; // the conversation's last node, which is the app's: its glow is the light layer's
  // a place where the light rests, level with a title, that is no node of the route: it does not merge into it (the first demo)
  rest?: boolean;
  side?: Side;
};
type Leg = {
  path: Path;
  sameZone?: Zone; // both ends are in one block that holds: the road goes with it
  a: number; // how much it glides (0 to 1)
  from: number; // the scroll it begins at, and how long it takes
  span: number;
  down: boolean; // it sets off from a block that has let go of its node: the ease has no stay with it
  parked: boolean; // it begins further down the road than its node (a road too long for the scroll it has): it rests there until it goes
};

let stops: Stop[] = [];
let lay: Layout | null = null;
let routes: { a: Route; b: Route } | null = null;
const legs = new Map<string, Leg>();
const faces = new Map<string, number>();

const shiftOf = (z: Zone | undefined, sc: number) => (z ? clamp(sc - z.sStick, 0, z.extra) : 0);
const yAt = (s: Stop, sc: number) => s.y0 + shiftOf(s.zone, sc);
const faceOf = (s: Stop) => Math.max(0, Math.min(faces.get(s.id) ?? 0, s.nodes.length - 1));
const sideOf = (s: Stop): Side => {
  if (s.side) return s.side;
  const x = s.x[faceOf(s)] as number;
  const l = lay as Layout;
  return l.fused && near(x, l.xm) ? 'm' : Math.abs(x - l.xb) < Math.abs(x - l.xa) ? 'b' : 'a';
};

function buildRoutes(l: Layout): { a: Route; b: Route } {
  const { ag, you, you2 } = l.lanes;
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
  const a = new Route([{ tr: ag, s0: 0, s1: ag.len, tint: tAg }]);
  if (!l.fused) return { a, b: new Route([{ tr: you, s0: 0, s1: you.len, tint: tYou }]) };
  const part = you2 ? ag.marks.get('part') : undefined;
  const sTrunk = ag.sOfY(you.end.y);
  const b = new Route([
    { tr: you, s0: 0, s1: you.len, tint: tYou },
    { tr: ag, s0: sTrunk, s1: part ?? ag.len, tint: tAg },
    ...(you2 ? [{ tr: you2, s0: 0, s1: you2.len, tint: tYou2 }] : []),
  ]);
  return { a, b };
}

// the scroll at which a node is at LINE, and where it is then (a block that holds keeps its node on the screen for as long as it holds)
function anchors(y0: number, zone: Zone | undefined, at = LINE) {
  const line = at * innerHeight;
  const abs = y0 + org.y;
  if (!zone) return abs - line;
  const held = abs - zone.sStick; // where on the screen it stands while the block holds
  return held <= line ? abs - line : zone.sEnd + held - line;
}

// ── the light's own things ──────────────────────────────────────────────────────────────────────────
let el: HTMLElement | null = null;
let live = false; // the conversation has been said and the lanes have left it
let closing = false; // the close of the page is playing: its own blue light takes over
let closed = false; // or it has played (or is simply there: a reload at the foot, reduced motion)
let raf = 0;
let last = 0;
let sc = 0; // the smoothed scroll the light is at
let vel = 0;
let veil = 0; // how much of it is shown (it comes in and goes out, never in a step)
let lastY = 0;
let scrollV = 0; // how fast the page goes, px/s
let jumping = false; // the page is going faster than the eye follows (a jump, a flick): the light is out until it settles
let calm = 0;
let off = { x: 0, b: 0, g: 0 }; // what is left of a change of lane of its node (a demo that changes the side of its work)
let prev: { x: number; y: number } | null = null;
let speed = 0;
let dirX = 0;
let dirY = 1;
let lit = new Map<Element, number>();

const closeEl = document.querySelector<HTMLElement>('[data-close]');

function ensure() {
  if (el || !fxLayer) return;
  el = document.createElement('i');
  el.className = 'lt';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<i class="lt-tail"></i><i class="lt-halo"></i><i class="lt-core"></i>';
  el.style.visibility = 'hidden';
  fxLayer.append(el);
}

// ── laying the route out ────────────────────────────────────────────────────────────────────────────
export function lightBuild(l: Layout) {
  lay = l;
  legs.clear();
  stops = [];
  if (reduced() || !fxLayer) return teardown();
  ensure();
  routes = buildRoutes(l);
  // a node of the loop of «when not» is the trunk's own: the light keeps to the trunk
  const byId = new Map<string, Stop>();
  const zones = new Map<HoldZone, Zone>();
  for (const n of l.nodes) {
    if (n.branch) continue;
    const have = byId.get(n.id);
    if (have) {
      have.nodes.push(n);
      have.x.push(n.x);
      continue;
    }
    let zone: Zone | undefined;
    if (n.zone) {
      zone = zones.get(n.zone);
      if (!zone) {
        const top = Number.parseFloat(getComputedStyle(n.zone.el).top) || 0;
        const sStick = org.y + n.zone.y - top;
        zone = { extra: n.zone.extra, sStick, sEnd: sStick + n.zone.extra };
        zones.set(n.zone, zone);
      }
    }
    const s: Stop = { id: n.id, nodes: [n], x: [n.x], y0: n.y, zone, inS: 0, outS: 0 };
    byId.set(n.id, s);
    stops.push(s);
  }
  const talk = talkStop(l);
  if (talk) stops.push(talk);
  stops.sort((p, q) => p.y0 - q.y0);
  const first = startStop(l);
  // (the light begins on the conversation's last node: until the conversation has been said there is none)
  if (first) stops.unshift(first);
  if (!first || stops.length < 2) {
    stops = [];
    return teardown();
  }
  for (const n of l.nodes) n.el?.prepend(mk('circle', { class: 'lt-glow', r: '9' }));
  // the scroll at which each is reached, and at which the light goes on: the last of a block's nodes lets go when the block does
  const releaseOf = (i: number) => {
    const s = stops[i] as Stop;
    return s.zone && stops[i + 1]?.zone !== s.zone ? Math.max(s.inS, s.zone.sEnd) : s.inS;
  };
  // the least scroll between two nodes: the light never goes along the page faster than R_MAX times the scroll, so a road takes
  // the scroll it needs (the road from the conversation is the one exception: it begins further down, see `legBetween`)
  const gap = (i: number) => {
    const a = stops[i] as Stop;
    const b = stops[i + 1] as Stop;
    // (a block's last node goes on from where the block lets go of it, `extra` lower)
    const dy = b.y0 - (a.y0 + (a.zone && a.zone !== b.zone ? a.zone.extra : 0));
    return a.start ? MIN_D : Math.max(MIN_D, dy / R_MAX);
  };
  stops.forEach((s, i) => {
    if (s.start) {
      s.inS = Number.NEGATIVE_INFINITY;
      s.outS = 0;
    } else {
      s.inS = anchors(s.y0, s.zone);
      s.outS = releaseOf(i);
      // never two nodes at one scroll, nor nearer than the road between them allows
      s.inS = Math.max(s.inS, (stops[i - 1] as Stop).outS + gap(i - 1));
      s.outS = releaseOf(i);
    }
  });
  // and the last one is reached before the page ends
  const lastStop = stops.at(-1) as Stop;
  const maxScroll = document.documentElement.scrollHeight - innerHeight;
  lastStop.inS = Math.min(
    lastStop.inS,
    Math.max(maxScroll - 4, (stops.at(-2) as Stop).outS + MIN_D),
  );
  lastStop.outS = lastStop.inS;
  for (let i = stops.length - 2; i > 0; i--) {
    const s = stops[i] as Stop;
    s.outS = Math.min(s.outS, (stops[i + 1] as Stop).inS - MIN_D);
    s.inS = Math.min(s.inS, s.outS);
  }
  // the light begins where the scroll is: a page laid out again does not send it anywhere
  if (!built) {
    sc = scrollY;
    lastY = scrollY;
  }
  built = true;
  prev = null;
  wake();
}
let built = false;

// the conversation's last node, which is the app's own: the light begins on it
function startStop(l: Layout): Stop | null {
  const nd = [...document.querySelectorAll<SVGElement>('#content .hb-lanes .hb-row svg.nd')].at(-1);
  if (!nd) return null;
  const r = nd.getBoundingClientRect();
  if (!r.width) return null;
  const y = r.top + scrollY - org.y + r.height / 2;
  const x = r.left + scrollX - org.x + r.width / 2;
  const side: Side = Math.abs(x - l.conv.xb) < Math.abs(x - l.conv.xa) ? 'b' : 'a';
  const lane = side === 'b' ? l.lanes.you : l.lanes.ag;
  const host = fxLayer as HTMLElement;
  host.querySelector('.lt-pad')?.remove();
  const pad = document.createElement('i');
  pad.className = 'lt-pad';
  pad.setAttribute('aria-hidden', 'true');
  pad.style.cssText = `transform:translate3d(${lane.at(lane.sOfY(y)).x}px,${y}px,0)${side === 'b' ? ';--lt-pad:var(--you)' : ''}`;
  host.append(pad);
  return {
    id: 'conversation',
    nodes: [],
    x: [lane.at(lane.sOfY(y)).x],
    y0: y,
    inS: 0,
    outS: 0,
    start: pad,
    side,
  };
}

// The first demo has no node of the route (its thread is the app's, inside its frame): the light rests on the lane level with the demo's
// title for as long as the demo holds, and goes on when it lets go.
function talkStop(l: Layout): Stop | null {
  const sec = document.getElementById('talk');
  const title = sec?.querySelector<HTMLElement>('.scene-title');
  const pin = sec?.querySelector<HTMLElement>('.scene-pin');
  if (!sec || !title || !pin) return null;
  const sticky = getComputedStyle(pin).position === 'sticky';
  const top = sticky ? Number.parseFloat(getComputedStyle(pin).top) || 0 : 0;
  const extra = sticky ? Math.max(0, sec.offsetHeight - pin.offsetHeight) : 0;
  const flow = box(sec).y;
  const sStick = org.y + flow - top;
  const zone: Zone | undefined = extra > 0 ? { extra, sStick, sEnd: sStick + extra } : undefined;
  const t = box(title);
  const lh = Number.parseFloat(getComputedStyle(title).lineHeight) || t.h;
  // (measured where it stands now: the part of its way that the block has taken is taken out)
  const y = t.y + lh * 0.52 - shiftOf(zone, scrollY);
  return { id: 'talk', nodes: [], x: [l.xa], y0: y, zone, inS: 0, outS: 0, rest: true, side: 'a' };
}

// ── the road between two nodes ──────────────────────────────────────────────────────────────────────
function roadOf(s: Side) {
  return (routes as NonNullable<typeof routes>)[s === 'b' ? 'b' : 'a'];
}

function legBetween(i: number): Leg {
  const A = stops[i] as Stop;
  const B = stops[i + 1] as Stop;
  const sa = sideOf(A);
  const sb = sideOf(B);
  const key = `${i}${sa}${sb}`;
  const have = legs.get(key);
  if (have) return have;
  const same = A.zone && A.zone === B.zone ? A.zone : undefined;
  const yA = same ? A.y0 : yAt(A, A.outS);
  const yB = same ? B.y0 : yAt(B, B.inS);
  let path: Path;
  if (sa === 'm' || sb === 'm' || sa === sb) {
    const r = roadOf(sa === 'b' || sb === 'b' ? 'b' : 'a');
    path = slice(r, r.sOfY(yA), r.sOfY(yB));
  } else {
    // across: the S is where both lanes are straight, as near the middle as it can be
    const P = roadOf(sa);
    const Q = roadOf(sb);
    const l = lay as Layout;
    const gap = Math.max(1, yB - yA);
    const h = Math.min(clamp(gap * 0.5, 22, 40), gap * 0.9);
    const straight = (r: Route, x: number, y: number) => near(r.at(r.sOfY(y)).x, x);
    const xP = sa === 'a' ? l.xa : l.xb;
    const xQ = sb === 'a' ? l.xa : l.xb;
    let y1 = (yA + yB) / 2 - h / 2;
    for (let d = 0; d <= gap / 2; d += 6) {
      const ok = [d, -d].find((o) => {
        const t = (yA + yB) / 2 + o - h / 2;
        return (
          t >= yA - 0.5 &&
          t + h <= yB + 0.5 &&
          straight(P, xP, t) &&
          straight(Q, xQ, t + h) &&
          straight(P, xP, t - 2) &&
          straight(Q, xQ, t + h + 2)
        );
      });
      if (ok !== undefined) {
        y1 = (yA + yB) / 2 + ok - h / 2;
        break;
      }
    }
    const p = P.at(P.sOfY(y1));
    const q = Q.at(Q.sOfY(y1 + h));
    path = cat([
      slice(P, P.sOfY(yA), P.sOfY(y1)),
      cross(p, q),
      slice(Q, Q.sOfY(y1 + h), Q.sOfY(yB)),
    ]);
  }
  const from = A.outS;
  const span = Math.max(1, B.inS - A.outS);
  // The road from the conversation is longer than the scroll up to the first node lets it go at a pace worth seeing (the bridge runs the
  // width of the page): the light begins where the rest of the road is as long as the scroll can carry it, and rests there until the reader
  // goes on, rather than rushing the whole road.
  let parked = false;
  if (A.start && path.len > HERO_R * span) {
    path = slice(path, path.len - HERO_R * span, path.len);
    parked = true;
  }
  const down = !!A.zone && A.zone !== B.zone;
  const leg: Leg = { path, sameZone: same, a: 1, from, span, parked, down };
  leg.a = glideOf(leg);
  legs.set(key, leg);
  return leg;
}

// How far along its road the light is at t (0 to 1 of the scroll between two nodes). The S: it stays with A, glides, and waits for B. A
// light that sets off from a block that has just let go of its node (which is going up and off the screen) does not stay with it: it
// leaves at once, a little faster than the page (`down`), and is slowed by B.
const ease = (t: number, a: number, down = false) => {
  if (down) return t + a * t * (1 - t);
  const e = ss((t - GLIDE[0]) / (GLIDE[1] - GLIDE[0]));
  return t + a * (e - t);
};
// how much of the glide a stretch can have: as much as keeps the light on the screen and no faster than R_MAX times the scroll
function glideOf(leg: Leg): number {
  const vh = innerHeight;
  const N = 48;
  const screen = (t: number, a: number) => {
    const at = leg.from + t * leg.span;
    const p = leg.path.at(ease(t, a, leg.down) * leg.path.len);
    return p.y + org.y + shiftOf(leg.sameZone, at) - at;
  };
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (let i = 0; i <= N; i++) {
    const y = screen(i / N, 0);
    lo = Math.min(lo, y);
    hi = Math.max(hi, y);
  }
  // (where its own ends are off those heights, it only goes no further out than they are)
  lo = Math.min(lo, LO * vh);
  hi = Math.max(hi, HI * vh);
  const peak = 1.875 / (GLIDE[1] - GLIDE[0]);
  for (const a of [1, 0.85, 0.7, 0.55, 0.4, 0.28, 0.16, 0.08]) {
    if ((leg.path.len * (leg.down ? 1 + a : 1 - a + a * peak)) / leg.span > R_MAX) continue;
    let ok = true;
    for (let i = 0; i <= N && ok; i++) {
      const y = screen(i / N, a);
      ok = y >= lo - 0.5 && y <= hi + 0.5;
    }
    if (ok) return a;
  }
  return 0;
}

// ── where the light is for a scroll ─────────────────────────────────────────────────────────────────
type Where = {
  x: number;
  y: number; // the main's coordinates
  b: number;
  g: number;
  near: number; // how far it is from the nearest node, along its road
  at: [Stop, number][]; // the nodes that have it, and how much
};
const sideTint = (s: Side): Tint =>
  s === 'b' ? { b: 1, g: 0 } : s === 'm' ? { b: 0, g: 1 } : { b: 0, g: 0 };

// `at` is the smoothed scroll the light is at; where a block that holds has its node is where the page is (`scrollY`), so that on it the
// light is exactly on it
function where(at: number, real = scrollY): Where {
  const n = stops.length;
  let i = 0;
  while (i < n - 1 && at >= (stops[i + 1] as Stop).inS) i++;
  const A = stops[i] as Stop;
  // on a node: it is where the node is
  if (at <= A.outS || i === n - 1) {
    const s = sideOf(A);
    // (the conversation's node, when the road from it begins further down: the light is there, resting)
    if (A.start && i < n - 1 && legBetween(i).parked) {
      const p = legBetween(i).path.at(0);
      return { x: p.x, y: p.y, b: p.b, g: p.g, near: REST, at: [] };
    }
    // (and a place of rest, level with a title, is no node: it is not merged into)
    if (A.rest) return { x: A.x[0] as number, y: yAt(A, real), ...sideTint(s), near: REST, at: [] };
    return { x: A.x[faceOf(A)] as number, y: yAt(A, real), ...sideTint(s), near: 0, at: [[A, 1]] };
  }
  const B = stops[i + 1] as Stop;
  const leg = legBetween(i);
  const t = clamp((at - leg.from) / leg.span);
  let u = ease(t, leg.a, leg.down) * leg.path.len;
  const sh = shiftOf(leg.sameZone, real);
  // never ahead of the pen's drawn line
  const limit = pen.margin - BEHIND;
  if (leg.path.at(u).y + sh > limit) {
    let lo = 0;
    let hi = u;
    for (let k = 0; k < 18; k++) {
      const m = (lo + hi) / 2;
      if (leg.path.at(m).y + sh > limit) hi = m;
      else lo = m;
    }
    u = lo;
  }
  const p = leg.path.at(u);
  // how far it is from a node it merges into (a place of rest, or a parked start, is none)
  const dA = A.rest || leg.parked ? REST : u;
  const dB = B.rest ? REST : leg.path.len - u;
  const near = Math.min(dA, dB);
  const k = 1 - ss(near / MERGE);
  // A block that holds is where the page has it, and the road between two nodes is laid for where it ends up: a light that leaves the node
  // of a block (or comes to it) goes with it, as much as it is still (or already) at it, so there is no step where it meets the node.
  const e = leg.path.len ? u / leg.path.len : 1;
  const hang =
    leg.sameZone === undefined
      ? (A.zone ? (1 - e) * (shiftOf(A.zone, real) - shiftOf(A.zone, A.outS)) : 0) +
        (B.zone ? e * (shiftOf(B.zone, real) - shiftOf(B.zone, B.inS)) : 0)
      : 0;
  return {
    x: p.x,
    y: p.y + sh + hang,
    b: p.b,
    g: p.g,
    near,
    at: near >= MERGE ? [] : [[dA <= dB ? A : B, k]],
  };
}

// ── the frame ───────────────────────────────────────────────────────────────────────────────────────
// the light is there once the lanes have left the conversation
const armed = () => live && stops.length > 1 && pen.bridge >= 1 && !reduced();
let wanted = 0;

function wake() {
  if (raf || document.hidden || !el || !stops.length) return;
  last = performance.now();
  raf = requestAnimationFrame(frame);
}

function frame(now: number) {
  raf = 0;
  if (!el) return;
  const dt = clamp((now - last) / 1000, 0.001, 0.05);
  last = now;
  // while the close plays the light goes on to the last node and merges with it (the close's blue light starts from there)
  const end = stops.at(-1);
  const handing = closing && end !== undefined;
  const target = handing ? Math.max(scrollY, end.inS) : scrollY;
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
    prev = null;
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
  let busy = !settled || jumping || (live && pen.bridge < 1);
  if (stops.length > 1) busy = render(dt) || busy;
  busy = busy || Math.abs(veil - wanted) > 0.002;
  if (busy) raf = requestAnimationFrame(frame);
}

// writes the light and the glow of its node for the scroll it is at; true while something is still on its way
function render(dt: number): boolean {
  const e = el as HTMLElement;
  const w = where(sc);
  let moving = false;
  // the side of a demo's node that changes while it is there goes over to the other lane, not in a step
  const decay = Math.exp(-dt * 9);
  off = { x: off.x * decay, b: off.b * decay, g: off.g * decay };
  if (Math.abs(off.x) > 0.05 || Math.abs(off.b) > 0.01 || Math.abs(off.g) > 0.01) moving = true;
  else off = { x: 0, b: 0, g: 0 };
  const x = w.x + off.x;
  const b = clamp(w.b + off.b);
  const g = clamp(w.g + off.g);
  // how fast it goes along its road (not the page's): its tail
  if (prev && dt > 0) {
    const dx = x - prev.x;
    const dy = w.y - prev.y;
    const v = Math.hypot(dx, dy) / dt;
    speed += (v - speed) * (1 - Math.exp(-dt / 0.07));
    if (v > 40) {
      const m = Math.hypot(dx, dy);
      dirX += (dx / m - dirX) * 0.35;
      dirY += (dy / m - dirY) * 0.35;
    }
  }
  prev = { x, y: w.y };
  const k = ss(w.near / MERGE);
  // it is shown until it has merged with the last node while the close plays (the close's own light begins there)
  // (and in a flick too fast to follow with the eye it is not shown: it comes back where the scroll says)
  wanted =
    armed() && !jumping && (!closed || w.near > 3)
      ? 1 - clamp((Math.max(scrollV, speed) - FLY) / (FLY_END - FLY))
      : 0;
  // (at the last node, once the close has begun, it is gone for good: the close's light is the only one there, and it does not come back
  // when the close is done: it is shown again when the reader goes back up)
  const out = jumping || (closed && w.near <= 3) ? 0.03 : 0.07;
  veil = clamp(veil + (wanted - veil) * (1 - Math.exp(-dt / (wanted > veil ? 0.14 : out))));
  if (Math.abs(wanted - veil) < 0.01) veil = wanted;
  const screenY = w.y + org.y - scrollY;
  const onScreen = screenY > -40 && screenY < innerHeight + 40;
  if (veil <= 0.001 || !onScreen) e.style.visibility = 'hidden';
  else {
    e.style.visibility = 'visible';
    e.style.transform = `translate3d(${x.toFixed(2)}px,${w.y.toFixed(2)}px,0)`;
    e.style.opacity = veil.toFixed(3);
    const tail = clamp(speed * 0.022, 0, TAIL) * k;
    e.style.setProperty('--k', k.toFixed(3));
    e.style.setProperty('--tl', tail < 2 ? '0' : tail.toFixed(1));
    e.style.setProperty('--ta', `${Math.atan2(dirY, dirX).toFixed(3)}rad`);
    const c = mixOf(mixOf('var(--lt-ag)', 'var(--you)', b), 'var(--lt-gr)', g);
    if (c !== colour) {
      colour = c;
      e.style.setProperty('--c', c);
    }
  }
  if (speed > 3) moving = true;
  glow(w, armed());
  return moving;
}
let colour = '';

// the node that has the light takes its glow, and gives it back as the light leaves
function glow(w: Where, on: boolean) {
  const now = new Map<Element, number>();
  if (on) {
    for (const [s, k] of w.at) {
      const t = s.start ?? s.nodes[faceOf(s)]?.el;
      if (t) now.set(t, k);
    }
  }
  for (const [t, v] of now)
    if (lit.get(t) !== v) (t as HTMLElement).style.setProperty('--lit', v.toFixed(3));
  for (const t of lit.keys()) if (!now.has(t)) (t as HTMLElement).style.removeProperty('--lit');
  lit = now;
}

// ── what spine.ts tells it ──────────────────────────────────────────────────────────────────────────
export function lightLive() {
  live = true;
  wake();
}
// a demo's work changes hands (its node is on the other lane now): the light goes over with it
export function lightFace(scene: string, face: number) {
  if (!stops.length || faces.get(scene) === face) return void faces.set(scene, face);
  const before = where(sc);
  faces.set(scene, face);
  const after = where(sc);
  off = {
    x: off.x + before.x - after.x,
    b: off.b + before.b - after.b,
    g: off.g + before.g - after.g,
  };
  wake();
}
function teardown() {
  stops = [];
  glow({ x: 0, y: 0, b: 0, g: 0, near: 0, at: [] }, false);
  if (el) el.style.visibility = 'hidden';
}

addEventListener('scroll', wake, { passive: true });
addEventListener('resize', wake, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelAnimationFrame(raf);
    raf = 0;
  } else {
    sc = scrollY;
    vel = 0;
    prev = null;
    wake();
  }
});
if (closeEl)
  new MutationObserver(() => {
    closing = closeEl.dataset.state === 'playing';
    closed = closeEl.dataset.state === 'playing' || closeEl.dataset.state === 'done';
    wake();
  }).observe(closeEl, { attributes: true, attributeFilter: ['data-state'] });
