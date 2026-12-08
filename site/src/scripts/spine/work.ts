// The work that moves on the route: one light that is where the work is, and how it goes from node to node. When it
// changes hands it is the app's handoff, Plegar: a line of light is absorbed into its node, a pulse travels the lane
// taking the colour of whoever holds the work now, and the next block unfolds from a line that grows out of the node.
// Also here: the clock every gesture runs on, the things that travel over the page, and the pen (how much of the
// lanes is drawn).
import { breathe } from '../../../../ui/src/lanes/breathe.ts';
import {
  type CarryGeom,
  handoffClock,
  LAND,
  plegarPose,
} from '../../../../ui/src/lanes/handoff-pose.ts';
import { clamp, F } from '../../../../ui/src/motion/curves.ts';
import { reduced } from '../../../../ui/src/motion/reduced.ts';
import { Tt } from '../../../../ui/src/motion/time.ts';
import { lightAt, lightKey, lightsOff, paint as paintLayer, showNodes } from './layer.ts';
import {
  COLOR,
  chain,
  fxLayer,
  type Holder,
  type Layout,
  mixOf,
  type Node,
  poly,
  type Route,
  rev,
  spineEl,
  svg,
} from './model.ts';
import { org } from './route.ts';

export const S = {
  lay: null as Layout | null,
  cur: null as Node | null,
  sceneHeld: false,
};

// ── the things that travel, over the page ───────────────────────────────────────────────────────────
export const mkFx = (cls: string, host: HTMLElement = fxLayer as HTMLElement) => {
  const e = document.createElement('i');
  e.className = cls;
  e.style.visibility = 'hidden';
  host.append(e);
  return e;
};
export type Rider = { s: HTMLElement; t: HTMLElement; line: HTMLElement };
export const rider = (host?: HTMLElement): Rider => ({
  s: mkFx('sphere', host),
  t: mkFx('strail', host),
  line: mkFx('fline', host),
});
export const main1 = rider();
export const kids = [rider(), rider(), rider()];
export const hideRider = (r: Rider) => {
  for (const e of [r.s, r.t, r.line]) e.style.visibility = 'hidden';
};
export function paintRider(
  r: Rider,
  p: ReturnType<typeof plegarPose>,
  at: { x: number; y: number },
  ang: number,
  color: string,
  withLine = true,
) {
  const line = r.line;
  if (withLine && p.line.o > 0.004 && p.line.w > 0.5) {
    line.style.visibility = 'visible';
    line.style.transform = `translate3d(${p.line.x}px, ${p.line.y}px, 0) scaleX(${(p.line.w / 100).toFixed(4)})`;
    line.style.opacity = p.line.o.toFixed(3);
    line.style.setProperty('--c', color);
  } else line.style.visibility = 'hidden';
  const s = r.s;
  if (p.pulse.o > 0.004) {
    s.style.visibility = 'visible';
    s.style.transform = `translate3d(${(at.x - 3).toFixed(1)}px, ${(at.y - 3).toFixed(1)}px, 0) scale(${p.pulse.s.toFixed(3)})`;
    s.style.opacity = p.pulse.o.toFixed(3);
    s.style.setProperty('--c', color);
  } else s.style.visibility = 'hidden';
  const t = r.t;
  if (p.trail > 1 && p.pulse.o > 0.02) {
    t.style.visibility = 'visible';
    t.style.transform = `translate3d(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px, 0) rotate(${ang.toFixed(3)}rad) translateX(${(-p.trail).toFixed(1)}px) scaleX(${p.trail.toFixed(1)})`;
    t.style.opacity = (0.9 * p.pulse.o).toFixed(3);
    t.style.setProperty('--c', color);
  } else t.style.visibility = 'hidden';
}

// ── the clock of every gesture: it stops while the scene is held, and a long gap counts as one frame ──
export type Gesture = {
  t: number;
  total: number;
  // true: it waits while the scene the reader is in is held; a function: it waits while that says so (a demo whose own
  // moment goes on while the reader is already at the next scene's node)
  scene: boolean | (() => boolean);
  fn(t: number): void;
  done(): void;
  dead?: boolean;
};
export const gestures = new Set<Gesture>();
let raf = 0;
let last = 0;
function frame(now: number) {
  raf = 0;
  const dt = Math.min(50, Math.max(0, now - last));
  last = now;
  for (const g of [...gestures]) {
    if (typeof g.scene === 'function' ? g.scene() : g.scene && S.sceneHeld) continue;
    g.t += dt;
    g.fn(Math.min(g.t, g.total));
    if (g.t >= g.total && gestures.delete(g)) g.done();
  }
  stepPen(dt);
  if (gestures.size || penMoving) wake();
}
export function wake() {
  if (raf || document.hidden) return;
  raf = requestAnimationFrame((now) => {
    if (!last) last = now;
    frame(now);
  });
}
document.addEventListener('visibilitychange', () => {
  last = 0;
  if (!document.hidden) wake();
});
export function run(
  total: number,
  fn: (t: number) => void,
  done: () => void = () => {},
  scene: boolean | (() => boolean) = false,
): Gesture {
  const g: Gesture = { t: 0, total, scene, fn, done };
  fn(0);
  if (reduced()) {
    fn(total);
    done();
    g.dead = true;
    return g;
  }
  gestures.add(g);
  last = performance.now();
  wake();
  return g;
}
// takes a gesture to its end now: it is overtaken by the next, which starts from where this one lands
export function finish(g: Gesture | null) {
  if (g && gestures.delete(g)) {
    g.fn(g.total);
    g.done();
  }
}

// ── the pen: the lanes are drawn as far as the reader has come ──────────────────────────────────────
// reach: how far the conversation's lines are drawn (the intro's turns); bridge: the lanes leaving the conversation,
// 0 to 1; margin: the height the reader has brought them to (see layer.ts)
export const pen = { reach: 0, bridge: 0, margin: 0 };
// how fast the pen may go, px a second: the close of the page lets it run faster while it waits for the route to reach it
export const penSpeed = { cap: 3200 };
let marginTo = 0;
let penMoving = false;
export const readLine = () => scrollY + innerHeight * 0.6 - org.y;
// Each time the pen's end moves, the layer paints again (a change of the dash is a change of the whole stroke): the pen
// follows the reader at the step of the frame, and the page is painted again at most every PAINT ms while it moves
// (a pen's tip that moves 16 px a frame is as smooth drawn every other frame), and always where it stops.
const PAINT = 30;
let sincePaint = PAINT;
function stepPen(dt: number) {
  if (!S.lay) return;
  const d = marginTo - pen.margin;
  if (Math.abs(d) < 0.5) {
    pen.margin = marginTo;
    penMoving = false;
  } else {
    // a critically damped follow with a speed cap: the pen is drawn by the reader, never thrown
    const k = 1 - Math.exp(-dt / 110);
    pen.margin += clamp(d * k, -penSpeed.cap * (dt / 1000), penSpeed.cap * (dt / 1000));
    penMoving = true;
  }
  sincePaint += dt;
  if (!penMoving || sincePaint >= PAINT) {
    sincePaint = 0;
    drawPen();
  }
}
export function drawPen() {
  const l = S.lay;
  if (!l) return;
  paintLayer(l, pen);
  showNodes(l, pen);
}
export function setMargin(to: number, snap: boolean) {
  marginTo = to;
  if (snap || reduced()) {
    pen.margin = to;
    drawPen();
    return;
  }
  penMoving = true;
  wake();
}
// the conversation's lines are drawn down to a height, as the pen draws (the intro tells it)
let reachG: Gesture | null = null;
export function reachTo(y: number, ms: number) {
  finish(reachG);
  const from = pen.reach;
  if (reduced() || ms <= 0 || y <= from) {
    pen.reach = y;
    drawPen();
    return;
  }
  reachG = run(
    ms,
    (t) => {
      pen.reach = from + (y - from) * F.ink(t / ms);
      drawPen();
    },
    () => {
      reachG = null;
    },
  );
}
// the lanes leave the conversation: drawn by the pen's curve as long as the app's lines take
let bridgeG: Gesture | null = null;
export function drawBridge(delay: number, instant: boolean) {
  const l = S.lay;
  if (!l) return;
  finish(bridgeG);
  if (instant || reduced()) {
    pen.reach = l.conv.bottom;
    pen.bridge = 1;
    drawPen();
    return;
  }
  const dur = Tt.line(l.lanes.ag.len);
  bridgeG = run(
    delay + dur,
    (t) => {
      pen.reach = l.conv.bottom;
      pen.bridge = F.ink(clamp((t - delay) / dur));
      drawPen();
    },
    () => {
      bridgeG = null;
    },
  );
}

// ── the work: where it stands, and how it goes from one node to the next ────────────────────────────
type Active = {
  g: Gesture;
  to: Node;
  pt: { x: number; y: number };
  holder: Holder;
  unfold: boolean;
};
let active: Active | null = null;
export const stageHooks = { setFold: (_k: number) => {} };

// the way from one node to another: along the lanes, from the mark down the margin or between two nodes of the
// same lane or of the two lanes (the pulse changes lane where it must)
function routeBetween(a: Node, b: Node): Route | undefined {
  const l = S.lay;
  if (!l?.heroRoute) return undefined;
  if (a.id !== 'hero' && b.id !== 'hero') return undefined;
  const other = a.id === 'hero' ? b : a;
  const ag = l.lanes.ag;
  const sMargin = ag.marks.get('margin') as number;
  const down = chain([l.heroRoute, ag.between(sMargin, Math.max(sMargin, ag.sOfY(other.y)))]);
  const out =
    other.x === l.xa
      ? down
      : chain([
          down,
          poly([
            { x: l.xa, y: other.y },
            { x: other.x, y: other.y },
          ]),
        ]);
  return a.id === 'hero' ? out : rev(out);
}

// Plegar from node a to node b, or from a place (a pressed button) to a node. `unfold`: b is the stage's, which
// opens from the line that grows out of b.
export function hop(
  a: Node,
  b: Node,
  o: {
    folded?: boolean;
    scene?: boolean;
    unfold?: boolean;
    route?: Route;
    light?: string;
    done?: () => void;
  } = {},
): Gesture {
  const route = o.route ?? routeBetween(a, b);
  const dist = route ? route.len : b.y - a.y;
  const T = Tt.travel(dist);
  const clock = handoffClock([dist]);
  const ca = COLOR[a.holder];
  const cb = COLOR[b.holder];
  const base: CarryGeom = {
    dy0: 0,
    dy1: dist,
    xa: a.x,
    xb: b.x,
    xc: a.x,
    h: 0,
    w: a.right + 16,
    off: 0,
    ct: a.y,
    preVirtual: false,
    postVirtual: false,
    arrive: true,
    folded: o.folded || !a.glyph,
  };
  const gFrom = base;
  // the unfold of a stage: its clip is read from k = clip / off (off 1, h 2), the line stays on the node's height
  const gTo: CarryGeom = { ...base, w: b.right + 16, ...(o.unfold ? { off: 1, h: 2 } : {}) };
  const key = o.light ?? lightKey(b);
  let breathed = false;
  const state: Active = {
    g: null as unknown as Gesture,
    to: b,
    pt: { x: a.x, y: a.y },
    holder: a.holder,
    unfold: !!o.unfold,
  };
  const g = run(
    clock.total + 40,
    (t) => {
      const p = plegarPose(t, T, t < clock.FA ? gFrom : gTo);
      const at = route ? route.at(clamp(p.y, 0, route.len)) : { x: p.nx, y: p.ny };
      const back = route
        ? route.at(clamp(p.y - 3, 0, route.len))
        : { x: p.nx, y: p.ny - Math.sign(dist) * 3 };
      const ang = Math.atan2(at.y - back.y, at.x - back.x);
      const color = mixOf(ca, cb, p.mix);
      paintRider(main1, p, at, route ? ang : Math.sign(dist || 1) * (Math.PI / 2), color);
      state.pt = at;
      state.holder = p.mix > 0.5 ? b.holder : a.holder;
      if (t > 0) lightAt(key, null);
      if (o.unfold) stageHooks.setFold(clamp(p.lift.clip[0], 0, 1));
      if (t >= clock.FA + T * LAND) lightAt(key, { x: b.x, y: b.y });
      if (!breathed && p.breath && !reduced() && svg) {
        breathed = true;
        // (a node in a block that holds breathes in the block's own layer, which the browser carries with the node)
        const z = b.zone;
        if (z?.svg)
          breathe(z.svg, b.x - z.x, b.y - z.y, cb, 4000, b.holder === 'closed' ? 90 : 150);
        else breathe(svg, b.x, b.y, cb, S.lay?.mainH ?? 4000, b.holder === 'closed' ? 90 : 150);
      }
    },
    () => {
      hideRider(main1);
      lightAt(key, { x: b.x, y: b.y });
      if (o.unfold) stageHooks.setFold(0);
      if (active === state) active = null;
      S.cur = b;
      (spineEl as HTMLElement).dataset.at = b.id;
      o.done?.();
    },
    o.scene,
  );
  state.g = g;
  active = state;
  return g;
}

// where the light is now, as a node that is nothing but a place (a gesture in flight is taken over from here)
export function here(): Node | null {
  if (active) {
    const { pt, holder } = active;
    const gone = active;
    gone.g.dead = true;
    gestures.delete(gone.g);
    hideRider(main1);
    if (gone.unfold) stageHooks.setFold(0);
    active = null;
    return {
      id: 'mid',
      holder,
      look: 'yours',
      x: pt.x,
      y: pt.y,
      right: pt.x,
      at: 0,
      glyph: false,
    };
  }
  return S.cur;
}
// the work rests at a node (and the page says where, for whoever reads it: the tests, a screen reader's log is none)
export function rest(n: Node) {
  S.cur = n;
  (spineEl as HTMLElement).dataset.at = n.id;
}
export function goTo(n: Node, o: { unfold?: boolean; light?: string } = {}) {
  if (!S.lay) return;
  const from = here();
  lightsOff();
  if (!from || from === n) {
    rest(n);
    lightAt(lightKey(n), n);
    return;
  }
  const key = lightKey(n);
  if (reduced()) {
    rest(n);
    lightAt(key, n);
    return;
  }
  hop(from, n, { ...o, folded: from.id === 'mid' ? true : undefined, light: key });
}

export const resetWork = () => {
  for (const g of [...gestures]) gestures.delete(g);
  active = null;
  reachG = null;
  bridgeG = null;
  for (const r of [main1, ...kids]) hideRider(r);
};
