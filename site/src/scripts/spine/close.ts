// The close of the page: the mirror of the intro's fold, and the page's second big moment.
//
// The route ends on the last work that waits for you (the item the first scene made, its blue node on your lane, the last row of the
// story that closes the page, `footer [data-close]` in components/SiteFooter.astro). When the close is reached, once, the two lanes
// go on from there; they leave the margin for the
// middle of the page in the bridge's concentric bends; the ink one draws a thin ring and your blue light follows it and
// sets on the ring, top right, with one breath; the lanes undraw into the ring from the margin; the ring shrinks and thickens
// into the «o» and the letters unfold from behind it, the intro's fold reversed (the same perspective, the same
// tilts, the same distances, 700 ms each, a hundred apart); then the line about Otea's name resolves and the signature
// writes itself (scripts/signature.ts).
//
// It is one function of time (`render(t)`), so every state of it is reachable and none is half-made: it plays from 0 to
// the end on its own clock, and a jump (a reload there, a resize, reduced motion) is `render(end)`. The finished state is
// the page's own markup (the wordmark of the footer): the layer's pieces are taken away the frame it is shown.
//
// Pieces are the app's: the lanes' bends (Trace, over lanes/geometry's cubic), the node's look, the pen's curve (F.ink),
// the fold's curves and tilts (C.glide) and the wordmark's own geometry (src/wordmark.ts). What is written here is
// where they are on this page and when they happen. The route's end is the node; nothing here is a lane of the route:
// scrolling back up leaves the lanes as the pen draws them.
//
// The whole page's line ends in Otea's mark: below the last node the two lanes pinch into one grey line (the way they do into
// the trunk), which goes straight down, bends once toward the middle and runs level into the o's left edge, and it stays there
// at rest: it is drawn when the pen reaches the node, it is under the gesture (which no longer undraws it), and it is what is
// left when the gesture is done, when the page is reached by a jump or when motion is reduced. The light that sets on the ring
// is a comet that runs along it.
import { clamp, F, lerp } from '../../../../ui/src/motion/curves.ts';
import { reduced } from '../../../../ui/src/motion/reduced.ts';
import { GLYPH_BOUNDS, O_CENTRE } from '../../wordmark.ts';
import { fxLayer, type Layout, mk, type Pt, svg } from './model.ts';
import { box, org } from './route.ts';
import { Trace } from './trace.ts';
import { lightState, pen, penSpeed, S } from './work.ts';

// the close begins when the light has stayed with the last item for this long, and the reader has gone on this far with it
const END_STAY_MS = 1100;
const END_STAY_PX = 90;
let stayTimer = 0;

// ── the times of the gesture (ms) ──────────────────────────────────────────────────────────────────
const T = {
  draw: 1900, // the line comes out of the list, goes round the corner and draws into the ring: one stroke of the pen
  lightFrom: 600, // your light follows the pen
  setAt: 2040, // and has set on the ring
  undraw: [2040, 2640], // the lanes undraw into the ring; a sweep of light crosses it
  morph: [2700, 3700], // the ring shrinks and thickens into the o
  fold: 700, // each letter unfolds in this, a hundred apart, the last (a) first
  fold0: 2800,
  right: 3650, // the line goes on from the a, 200 ms after the wordmark is whole (the last letter has all but settled, and the o is thick, by 3450)
  origin: 3800, // the line about the name resolves
  sign: 4060, // and the signature writes itself
  end: 4100,
} as const;

// the ring on the page: 96 in radius (64 on a phone); the wordmark finishes at 320 (200)
const RING = { wide: 96, narrow: 64 };
const VB_X = 24; // the wordmark's viewBox (components/Wordmark.astro)
const VB_Y = -552;

type Phase = 'idle' | 'playing' | 'done';
const closeEl = document.querySelector<HTMLElement>('[data-close]');
const group = svg?.querySelector<SVGGElement>('.sp-close') ?? null;
const markEl = closeEl?.querySelector<SVGSVGElement>('svg[data-wordmark]') ?? null;
const T0 = performance.now();

type Geo = {
  w: number; // the lanes' width
  cx0: number; // the ring's middle while it is drawn (the page's middle)
  cy0: number;
  R0: number;
  dot: number; // the dot's radius where the light sets
  ox: number; // the o's middle in the wordmark
  oy: number;
  u: number; // the wordmark's size: px for one font unit
  ag: Trace; // the agents' lane from the node: the pinch, the trunk, the bend (the level run goes on from `xH`)
  you: Trace; // yours, the same
  xH: number; // where the level run begins
  yEnd: number; // the route's last node
  agLen: number; // each lane with the level run to the ring's left, as it stands before the o forms
  youLen: number;
  ringLen: number;
  arcB: number; // from the ring's left to where the dot sets
  box: { x: number; y: number };
  // The line goes on from the wordmark's right side, the mirror of the one that comes in from its left: level from the a's right edge, the
  // same corner, then down the right margin (as far from the content's right edge as the lanes are from its left one) to the foot.
  mirror: Trace;
};
type Parts = {
  you: SVGPathElement; // the light that runs along the line (a comet)
  o: SVGGElement;
  ring: SVGCircleElement;
  sweepG: SVGCircleElement;
  sweep: SVGCircleElement;
  trailG: SVGCircleElement;
  trail: SVGCircleElement;
  dotg: SVGGElement;
  dot: SVGCircleElement;
  bloom: SVGCircleElement;
  spark: SVGGElement;
  letters: HTMLElement | null;
  els: HTMLElement[];
};

let G: Geo | null = null;
let P: Parts | null = null;
let phase: Phase = 'idle';
let clock = 0;
let raf = 0;
let last = 0;
const fired = { origin: false, sign: false };
let userMoved = false;

const setPhase = (p: Phase) => {
  phase = p;
  closeEl?.setAttribute('data-state', p);
};
const circle = (cls: string) => mk('circle', { class: cls });
const arcOf = (cx: number, cy: number, r: number, a: number): Pt => ({
  // a point of the ring at `a` radians clockwise from its left (where the ink lane arrives), on the page
  x: cx - r * Math.cos(a),
  y: cy - r * Math.sin(a),
});

// ── the geometry, from the page as it is laid out now ───────────────────────────────────────────────
function measure(lay: Layout): Geo | null {
  if (!closeEl || !markEl) return null;
  const g = lay.grid;
  const wb = box(markEl);
  const cb = box(closeEl);
  const u = wb.w / 2060;
  const ox = wb.x + (O_CENTRE.x - VB_X) * u;
  const oy = wb.y + (O_CENTRE.y - VB_Y) * u;
  // (a phone on its side is as short as a narrow one is wide: the ring has the room of the small one)
  const narrow = innerWidth < 600 || innerHeight < 520;
  const R0 = narrow ? RING.narrow : RING.wide;
  const cx0 = g.snapX(wb.x + wb.w / 2);
  const cy0 = g.snapY(oy);
  // below the last node the two lanes pinch into one line, as they do into the trunk (the app's own bend), which goes straight down
  // and bends once toward the middle: the level run into the o is the same for both
  const Ra = lay.wide ? 48 : 32;
  const BEND = lay.wide ? 56 : 44;
  const y0 = lay.yEnd;
  const yP = y0 + 28;
  const yTurn = cy0 - Ra;
  const xm = lay.xm;
  const xH = xm + Ra;
  const trace = (x: number) =>
    new Trace(x, y0)
      .line(x, yP)
      .bend(xm, yP + BEND)
      .line(xm, yTurn)
      .quarter(xm + Ra, yTurn, Ra, 2, 1);
  const ag = trace(lay.xa);
  const you = trace(lay.xb);
  const run = cx0 - R0 - xH;
  const set = (3 * Math.PI) / 4; // top right: 135° clockwise from the ring's left
  // the a's right edge, on the page; the margin the line goes down is the lanes' distance from the content's left edge, on the right
  const xr = wb.x + (GLYPH_BOUNDS[2].x1 - VB_X) * u;
  // the mirror of the trunk the lines come down, about the page's middle (the wordmark's): as far from the screen's edge on the right as the
  // lanes are on the left, and, on a desktop, as far from the content's right edge as they are from its left
  const xrT = g.snapX(lay.mainW - xm);
  const foot = document.documentElement.scrollHeight - org.y;
  const mirror = new Trace(xr, cy0)
    .line(xrT - Ra, cy0)
    .quarter(xrT - Ra, cy0 + Ra, Ra, 3, 4)
    .line(xrT, Math.max(foot, cy0 + Ra + 1));
  return {
    w: g.ink,
    cx0,
    cy0,
    R0,
    dot: narrow ? 5 : 6.5,
    ox,
    oy,
    u,
    ag,
    you,
    xH,
    yEnd: y0,
    agLen: ag.len + run,
    youLen: you.len + run,
    ringLen: 2 * Math.PI * R0,
    arcB: set * R0,
    box: { x: cb.x, y: cb.y },
    mirror,
  };
}

// the lanes below the last node, as they are measured now: the light that waits on the agents' lane runs down it into the one line
export const closeTrace = () => (G ? { ag: G.ag, you: G.you } : null);

// ── the line at rest ─────────────────────────────────────────────────────────────────────────────────
// Two grey paths (each lane from the node, joined from the pinch on) under everything the gesture draws. `endX` is where the
// level run stops: the ring's left edge while the ring is a ring, the o's left edge when it is the o.
const rest: {
  ag: SVGPathElement | null;
  you: SVGPathElement | null;
  right: SVGPathElement | null; // the line that goes on from the a (drawn after the logo is done)
  shown: boolean;
  k: number;
  k0: number; // how much was drawn when the logo began
} = {
  ag: null,
  you: null,
  right: null,
  shown: false,
  k: 0,
  k0: 0,
};
const restEls = () => [rest.ag, rest.you, rest.right].filter((e): e is SVGPathElement => !!e);
const tailEnd = (geo: Geo, cx: number, r: number, sw: number) => cx - r - sw / 2;
const restD = (tr: Trace, geo: Geo, endX: number) => `${tr.d}H${Math.max(geo.xH, endX).toFixed(2)}`;
function restPaint(geo: Geo, endX: number) {
  if (!rest.ag || !rest.you) return;
  rest.ag.setAttribute('d', restD(geo.ag, geo, endX));
  rest.you.setAttribute('d', restD(geo.you, geo, endX));
}
// how much of it is drawn (0 to 1), by the length of the longer of the two
function restDraw(geo: Geo, k: number) {
  rest.k = k;
  for (const [el, len] of [
    [rest.ag, geo.agLen],
    [rest.you, geo.youLen],
  ] as const) {
    if (!el) continue;
    el.style.visibility = k > 0 ? 'visible' : 'hidden';
    el.style.strokeDasharray = k >= 1 ? 'none' : `${(k * len).toFixed(1)} ${(len + 60).toFixed(1)}`;
  }
}
function restBuild(geo: Geo) {
  const grp = group as SVGGElement;
  const mkLine = () => {
    const p = mk('path', { fill: 'none', class: 'cl-ln cl-rest' });
    p.style.strokeWidth = `${geo.w.toFixed(3)}px`;
    p.style.visibility = 'hidden';
    return p;
  };
  rest.ag = mkLine();
  rest.you = mkLine();
  rest.right = mkLine();
  rest.right.setAttribute('class', 'cl-ln cl-mirror');
  rest.right.setAttribute('d', geo.mirror.d);
  rest.shown = false;
  grp.replaceChildren(...restEls());
  restPaint(geo, tailEnd(geo, geo.cx0, geo.R0, geo.w));
}
// the line that goes on from the a: drawn when the logo is done (or simply there, when the page is reached by a jump), by the pen's own
// curve and at the pace the line that came in was drawn at
let rightRaf = 0;
let rightStarted = false;
function rightDraw(geo: Geo, k: number) {
  const el = rest.right;
  if (!el) return;
  const len = geo.mirror.len;
  el.style.visibility = k > 0 ? 'visible' : 'hidden';
  el.style.strokeDasharray = k >= 1 ? 'none' : `${(k * len).toFixed(1)} ${(len + 60).toFixed(1)}`;
}
function rightReveal(geo: Geo, instant: boolean) {
  cancelAnimationFrame(rightRaf);
  rightRaf = 0;
  rightStarted = true;
  if (instant || reduced()) return rightDraw(geo, 1);
  const pace = geo.agLen / Math.min(1400, 500 + geo.agLen * 0.9); // px per ms, as the pen goes along the line that came in
  const dur = clamp(geo.mirror.len / pace, 450, 2400);
  const t0 = performance.now();
  const step = (now: number) => {
    rightRaf = 0;
    const k = clamp((now - t0) / dur);
    rightDraw(geo, F.ink(k));
    if (k < 1) rightRaf = requestAnimationFrame(step);
  };
  rightDraw(geo, 0);
  rightRaf = requestAnimationFrame(step);
}
// the pen has reached the node: the line draws itself from it, in the time the pen takes for the same length
let restRaf = 0;
function restReveal(geo: Geo) {
  if (rest.shown) return;
  rest.shown = true;
  const t0 = performance.now();
  const dur = Math.min(1400, 500 + geo.agLen * 0.9);
  const step = (now: number) => {
    restRaf = 0;
    const k = clamp((now - t0) / dur);
    restDraw(geo, F.ink(k));
    if (k < 1) restRaf = requestAnimationFrame(step);
  };
  restRaf = requestAnimationFrame(step);
}

// ── the layer's pieces ───────────────────────────────────────────────────────────────────────────────
function make(geo: Geo): Parts {
  const grp = group as SVGGElement;
  grp.replaceChildren(...restEls());
  const w = `${geo.w.toFixed(3)}px`;
  // the light along the line: the same path as the line to the ring, drawn as a short stretch
  const you = mk('path', {
    d: restD(geo.you, geo, geo.cx0 - geo.R0),
    fill: 'none',
    class: 'cl-ln cl-you',
  });
  you.style.strokeWidth = w;
  you.style.visibility = 'hidden';
  const o = mk('g', { class: 'cl-o' });
  // circles are drawn from 3 o'clock; turned half a turn they begin at 9, where the ink lane arrives, and go clockwise
  const ringish = (cls: string) => {
    const c = circle(cls);
    c.setAttribute('pathLength', '1000');
    c.setAttribute('fill', 'none');
    c.setAttribute('transform', 'rotate(180)');
    return c;
  };
  const ring = ringish('cl-ring');
  const sweepG = ringish('cl-sweep-g');
  const sweep = ringish('cl-sweep');
  const trailG = ringish('cl-trail-g');
  const trail = ringish('cl-trail');
  const bloom = circle('cl-bloom');
  const dotg = mk('g', { class: 'cl-dotg' });
  const dot = circle('cl-dot');
  dotg.append(bloom, dot);
  o.append(ring, trailG, trail, sweepG, sweep, dotg);
  const spark = mk('g', { class: 'cl-spark' });
  spark.innerHTML = '<circle class="cl-spark-g" r="10"/><circle class="cl-spark-c" r="3"/>';
  grp.append(you, o, spark);
  ring.style.strokeWidth = w;
  return {
    you,
    o,
    ring,
    sweepG,
    sweep,
    trailG,
    trail,
    dotg,
    dot,
    bloom,
    spark,
    letters: null,
    els: [],
  };
}

// the letters, each its own element in a perspective, as the intro lays them (intro.ts, layWordmark), over the
// wordmark: they unfold to where the wordmark's own letters stand
function makeLetters(geo: Geo): { host: HTMLElement; els: HTMLElement[] } {
  const host = document.createElement('div');
  host.className = 'close-letters';
  host.setAttribute('aria-hidden', 'true');
  const ox = geo.ox - geo.box.x;
  const oy = geo.oy - geo.box.y;
  host.style.perspectiveOrigin = `${ox}px ${oy}px`;
  const paths = [...(markEl as SVGSVGElement).querySelectorAll<SVGPathElement>('.wm-l')];
  const els = paths.map((p, i) => {
    const { x0, x1 } = GLYPH_BOUNDS[i] as (typeof GLYPH_BOUNDS)[number];
    const pad = 10;
    const vb = [x0 - pad, -700, x1 - x0 + 2 * pad, 730] as const;
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('class', 'l');
    s.setAttribute('viewBox', vb.join(' '));
    s.style.cssText = `left:${ox + (vb[0] - O_CENTRE.x) * geo.u}px;top:${oy + (vb[1] - O_CENTRE.y) * geo.u}px;width:${vb[2] * geo.u}px;height:${vb[3] * geo.u}px`;
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', p.getAttribute('d') ?? '');
    s.append(path);
    host.append(s);
    return s as unknown as HTMLElement;
  });
  (closeEl as HTMLElement).prepend(host);
  return { host, els };
}

// ── the gesture, as a function of time ───────────────────────────────────────────────────────────────
const dash = (el: SVGPathElement, from: number, to: number, len: number) => {
  const l = to - from;
  el.style.visibility = l > 0.5 ? 'visible' : 'hidden';
  el.style.strokeDasharray = `${Math.max(0, l).toFixed(1)} ${(len + 40).toFixed(1)}`;
  el.style.strokeDashoffset = `${(-from).toFixed(1)}`;
};
const ringDash = (el: SVGCircleElement, a: number, b: number) => {
  // a stretch of the ring, a to b (0 to 1 from its left, clockwise)
  const lo = clamp(a);
  const hi = clamp(b);
  el.style.visibility = hi - lo > 0.0005 ? 'visible' : 'hidden';
  el.setAttribute(
    'stroke-dasharray',
    `0 ${(lo * 1000).toFixed(2)} ${((hi - lo) * 1000).toFixed(2)} 1000`,
  );
};
const cl = (v: number, a: number, b: number) => clamp((v - a) / (b - a));

// the fold's keyframes (intro.ts): the position of a letter at rest, at .55 and folded, as it is in the intro
const TILT = [12, -9, 16];
function letterPose(i: number, v: number, dx: number): { transform: string; opacity: number } {
  // v: 0 at rest, 1 folded (the intro's own timeline, run backwards)
  const k = v <= 0.55 ? v / 0.55 : (v - 0.55) / 0.45;
  const tilt = TILT[i] ?? 0;
  if (v <= 0.55)
    return {
      transform: `translate3d(${lerp(0, dx * 0.55, k)}px,0,${lerp(0, -60, k)}px) rotateY(${lerp(0, 58, k)}deg) rotateX(${lerp(0, tilt * 0.6, k)}deg) scale(${lerp(1, 0.86, k)})`,
      opacity: 1,
    };
  return {
    transform: `translate3d(${lerp(dx * 0.55, dx, k)}px,0,${lerp(-60, -160, k)}px) rotateY(${lerp(58, 88, k)}deg) rotateX(${lerp(tilt * 0.6, tilt, k)}deg) scale(${lerp(0.86, 0.5, k)})`,
    opacity: lerp(1, 0, k),
  };
}

function render(t: number) {
  const geo = G;
  const p = P;
  if (!geo || !p) return;
  const { you, R0, cx0, cy0, ringLen } = geo;
  const lineLen = geo.youLen;

  // ── the pen draws the ring after the line (the pen's curve over the whole way; the line itself is already there) ──
  const pen = F.ink(cl(t, 0, T.draw)) * (geo.agLen + ringLen);
  // ── your light, a little behind: a comet along the line to the ring, and on round it to where the dot sets ──
  // (never ahead of the pen: the light runs along what is drawn)
  const penB = Math.min(
    F.ink(cl(t, T.lightFrom, T.setAt)) * (lineLen + geo.arcB),
    pen + (lineLen - geo.agLen),
  );
  // the line itself is the pen's too: it comes out of the list as the logo begins, from wherever it had been drawn to
  restDraw(geo, rest.k0 + (1 - rest.k0) * clamp(pen / geo.agLen));
  const COMET = 110;
  dash(p.you, Math.max(0, penB - COMET), Math.min(penB, lineLen), lineLen);

  // ── the ring: drawn, then it becomes the o ──
  const m = cl(t, T.morph[0], T.morph[1]);
  const move = F.glide(cl(t, T.morph[0], T.morph[0] + 900));
  const thick = F.glide(cl(t, T.morph[0] + 340, T.morph[1]));
  const r = lerp(R0, 206 * geo.u, move);
  const cx = lerp(cx0, geo.ox, move);
  const cy = lerp(cy0, geo.oy, move);
  const sw = lerp(geo.w, 150 * geo.u, thick);
  const o = p.o;
  o.setAttribute('transform', `translate(${cx.toFixed(2)} ${cy.toFixed(2)})`);
  // the line's level run follows the ring's left edge as the ring moves to the o's place and thickens
  if (move > 0) restPaint(geo, tailEnd(geo, cx, r, sw));
  const drawn = clamp((pen - geo.agLen) / ringLen);
  for (const c of [p.ring, p.sweepG, p.sweep, p.trailG, p.trail]) c.setAttribute('r', r.toFixed(2));
  p.ring.style.strokeWidth = `${sw.toFixed(3)}px`;
  p.ring.style.visibility = drawn > 0 ? 'visible' : 'hidden';
  p.ring.setAttribute('stroke-dasharray', `0 0 ${(drawn * 1000).toFixed(2)} 1000`);

  // ── your light: along your lane, round the ring, and set ──
  const onRing = Math.max(0, penB - lineLen);
  const fB = onRing / ringLen;
  const setK = F.settle(cl(t, T.setAt - 40, T.setAt + 320));
  const dotAng = (3 * Math.PI) / 4;
  const settled = t >= T.setAt - 40;
  const onLine = (s: number): Pt =>
    s <= you.len ? you.at(s) : { x: geo.xH + (s - you.len), y: geo.cy0 };
  const tip: Pt = penB < lineLen ? onLine(penB) : arcOf(cx, cy, r, fB * 2 * Math.PI);
  const sparkK = penB > 0 && !settled ? 1 : 0;
  p.spark.style.opacity = String(sparkK);
  p.spark.style.visibility = sparkK ? 'visible' : 'hidden';
  p.spark.setAttribute('transform', `translate(${tip.x.toFixed(2)} ${tip.y.toFixed(2)})`);
  // the light's trail along the ring (the lane is drawn by its own line)
  const tail = 90 / ringLen;
  const trailOn = onRing > 0 && t < T.undraw[1];
  const fT = Math.min(fB, dotAng / (2 * Math.PI));
  const trailFade = 1 - F.drift(cl(t, T.setAt, T.setAt + 260));
  for (const c of [p.trail, p.trailG]) {
    c.style.opacity = trailOn ? String(trailFade) : '0';
    ringDash(c, fT - tail, fT);
  }
  // the dot: it sets (the light becomes it), and grows into the o's own as the ring does
  const grow = F.settle(cl(t, T.morph[0] + 200, T.morph[1]));
  const dotR = lerp(lerp(0, geo.dot, setK), 76 * geo.u, grow);
  const dotStroke = lerp(lerp(0, 2, setK), 34 * geo.u, grow);
  const dp = arcOf(0, 0, r, dotAng);
  p.dotg.setAttribute('transform', `translate(${dp.x.toFixed(2)} ${dp.y.toFixed(2)})`);
  p.dot.setAttribute('r', Math.max(0, dotR).toFixed(2));
  p.dot.style.strokeWidth = `${Math.max(0, dotStroke).toFixed(2)}px`;
  // one breath as it sets
  const bk = cl(t, T.setAt - 40, T.setAt + 560);
  p.bloom.setAttribute('r', (dotR + 22 * F.glide(bk)).toFixed(2));
  p.bloom.style.opacity = String(bk > 0 && bk < 1 ? 0.5 * (1 - F.drift(bk)) : 0);
  // a sweep of light crosses the ring as the lanes undraw into it
  const sk = F.ink(cl(t, T.undraw[0], T.undraw[1]));
  const sweepIn = t >= T.undraw[0] && t < T.undraw[1] + 120;
  for (const c of [p.sweep, p.sweepG]) {
    c.style.opacity = sweepIn ? String(Math.sin(Math.PI * clamp(sk)) ** 0.7) : '0';
    ringDash(c, sk - 0.2, sk);
  }

  // ── the letters unfold from behind it, the last first ──
  p.els.forEach((el, i) => {
    const q = F.glide(cl(t, T.fold0 + (2 - i) * 100, T.fold0 + (2 - i) * 100 + T.fold));
    const left = Number.parseFloat(el.style.left);
    const dx = geo.ox - geo.box.x + 206 * geo.u - left - 10 * geo.u;
    const pose = letterPose(i, 1 - q, dx);
    el.style.transform = pose.transform;
    el.style.opacity = String(pose.opacity);
  });

  // ── the line goes on from the a: one gesture with the logo ──
  if (t >= T.right && !rightStarted) rightReveal(geo, false);

  // ── the words ──
  if (t >= T.origin && !fired.origin) {
    fired.origin = true;
    closeEl?.setAttribute('data-origin', '');
  }
  if (t >= T.sign && !fired.sign) {
    fired.sign = true;
    dispatchEvent(new CustomEvent('close:sign', { detail: { instant: false } }));
  }
  void m;
}

// ── playing it ───────────────────────────────────────────────────────────────────────────────────────
function frame(now: number) {
  raf = 0;
  const dt = Math.min(50, Math.max(0, now - last));
  last = now;
  clock += dt;
  render(Math.min(clock, T.end));
  if (clock >= T.end) return finishNow(false);
  raf = requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => {
  last = 0;
  if (!document.hidden && phase === 'playing' && !raf) {
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
});

function clear() {
  cancelAnimationFrame(raf);
  raf = 0;
  P?.letters?.remove();
  // (the line at rest stays: it is the page's end)
  group?.replaceChildren(...restEls());
  P = null;
}
// the finished state: the wordmark of the footer stands, the layer's pieces go (in the same frame, so nothing is seen
// twice or not at all)
function finishNow(instant: boolean) {
  clear();
  if (!closeEl) return;
  // the line stands whole and ends at the o's left edge, as the wordmark is now
  if (G) {
    cancelAnimationFrame(restRaf);
    restRaf = 0;
    rest.shown = true;
    restPaint(G, tailEnd(G, G.ox, 206 * G.u, 150 * G.u));
    restDraw(G, 1);
    // (and the line goes on from the logo's other side, now that it is done)
    // (it began a moment ago, while the gesture was still playing: it is not begun again)
    if (instant || !rightStarted) rightReveal(G, instant);
  }
  closeEl.setAttribute('data-origin', '');
  setPhase('done');
  if (!fired.sign) {
    fired.sign = true;
    dispatchEvent(new CustomEvent('close:sign', { detail: { instant } }));
  }
}

function play() {
  if (!G || phase !== 'idle') return;
  // (the line that came out of the list goes on from where it had been drawn: it is not whole at once)
  cancelAnimationFrame(restRaf);
  restRaf = 0;
  rest.shown = true;
  rest.k0 = rest.k;
  rightStarted = false;
  P = make(G);
  const { host, els } = makeLetters(G);
  P.letters = host;
  P.els = els;
  fired.origin = false;
  fired.sign = false;
  clock = 0;
  setPhase('playing');
  render(0);
  last = performance.now();
  raf = requestAnimationFrame(frame);
}

// ── what spine.ts says ───────────────────────────────────────────────────────────────────────────────
// the page has been laid out (again): the close is measured; a close that was playing is taken to its end
export function closeBuild(lay: Layout) {
  if (!closeEl || !group || !markEl) return;
  cancelAnimationFrame(restRaf);
  restRaf = 0;
  cancelAnimationFrame(rightRaf);
  rightRaf = 0;
  if (phase !== 'playing') rightStarted = false;
  G = measure(lay) ?? G;
  if (!G) return;
  if (phase === 'playing') return finishNow(true);
  restBuild(G);
  // (a close that has been played, or was not needed, stands where the page is now: the page grows after it is laid out, as the stills
  // of a demo expand under reduced motion, and the line to the o is laid again with it)
  if (phase === 'done') {
    rest.shown = true;
    restPaint(G, tailEnd(G, G.ox, 206 * G.u, 150 * G.u));
    restDraw(G, 1);
    rightDraw(G, 1);
    return;
  }
  if (reduced()) finishNow(true);
  else {
    setPhase('idle');
    // a layout after the pen had reached the node: the line is simply there
    if (pen.margin >= G.yEnd - 4) {
      rest.shown = true;
      restDraw(G, 1);
    }
  }
}

// where the reader is: the close plays once, when its middle reaches 62% of the screen and the pen has drawn the route
// down to the work it goes on from (a reader who jumped far has the pen still on its way: the close waits for it, so
// its lanes never start from a trunk that is not there yet)
let waiting = 0;
let watching = 0;
export function closeCheck() {
  if (!G || phase !== 'idle' || !closeEl) return;
  penSpeed.cap = 3200;
  const r = closeEl.getBoundingClientRect();
  // the line at rest is drawn from the node when the pen gets there (while the foot is within two screens, the pen is watched)
  if (!rest.shown) {
    if (pen.margin >= G.yEnd - 4) restReveal(G);
    else if (!watching && r.top < innerHeight * 2) {
      watching = requestAnimationFrame(() => {
        watching = 0;
        closeCheck();
      });
    }
  }
  const ringY = r.top + (G.cy0 - G.box.y);
  if (r.bottom <= 0 || r.top >= innerHeight) return;
  // On a tall screen the middle of the close may never be at 62% (the foot of the page comes first, and on a 4K screen the wordmark stands
  // in the last quarter of it), so the close plays too when most of the wordmark is in view or the foot is near: whatever the size, there
  // is a comfortable stretch of scroll in which it starts.
  const wm = (markEl as SVGSVGElement).getBoundingClientRect();
  const seen = Math.min(wm.bottom, innerHeight) - Math.max(wm.top, 0) >= wm.height * 0.6;
  const nearFoot =
    scrollY + innerHeight >= document.documentElement.scrollHeight - innerHeight * 0.25;
  const atFoot = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  const ready = r.top + r.height / 2 <= innerHeight * 0.62 || seen || nearFoot;
  if (!ready || (ringY > innerHeight - 48 && !atFoot)) return;
  // arrived at by the browser putting the reader back (a reload at the foot): it is not played, it is there
  if (!userMoved && performance.now() - T0 < 2500) return finishNow(true);
  // (the pen's last stretch is quick: it is a few tens of pixels from the node when the lanes may part from it)
  if (S.lay && pen.margin < S.lay.yEnd - 60) {
    penSpeed.cap = 10000;
    if (!waiting) {
      waiting = requestAnimationFrame(() => {
        waiting = 0;
        closeCheck();
      });
    }
    return;
  }
  penSpeed.cap = 3200;
  // (the light reads the list first: the close begins when it has settled on the last item, or the page is at its foot)
  // and it has stayed with it: a reader at slow speed reads the last item for as long as the others (the close takes it from a page that
  // has not gone on for END_STAY_PX, or a second, only at the foot)
  if (lightState.known && !atFoot) {
    if (!lightState.atEnd) return;
    const left = END_STAY_MS - (performance.now() - lightState.since);
    if (left > 0 || scrollY - lightState.scroll < END_STAY_PX) {
      clearTimeout(stayTimer);
      if (left > 0) stayTimer = window.setTimeout(closeCheck, left + 20);
      return;
    }
  }
  play();
}
for (const ev of ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const)
  addEventListener(ev, () => (userMoved = true), { passive: true, once: true });
void fxLayer;
