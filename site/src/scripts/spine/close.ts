// The close of the page: the mirror of the intro's fold, and the page's second big moment.
//
// The route ends on the last work still going on (the item the first scene made, its node turning on the agents' lane,
// `footer [data-close]` in components/SiteFooter.astro). When the close is reached, once, the trunk goes on from that node and parts
// in two (the app's bend, the one the lanes took into the trunk, run the other way); the lanes leave the margin for the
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
import { clamp, F, lerp } from '../../../../ui/src/motion/curves.ts';
import { reduced } from '../../../../ui/src/motion/reduced.ts';
import { GLYPH_BOUNDS, O_CENTRE } from '../../wordmark.ts';
import { lightsOff } from './layer.ts';
import { fxLayer, type Layout, mk, type Pt, svg } from './model.ts';
import { box } from './route.ts';
import { Trace } from './trace.ts';
import { pen, penSpeed, S } from './work.ts';

// ── the times of the gesture (ms) ──────────────────────────────────────────────────────────────────
const T = {
  draw: 1100, // the trunk parts, the ink lane runs to the middle and draws the ring
  lightFrom: 140, // your light follows
  setAt: 1240, // and has set on the ring
  undraw: [1240, 1840], // the lanes undraw into the ring; a sweep of light crosses it
  dark: 260, // the light that lay along the lanes at the work goes out as they part from it
  morph: [1900, 2900], // the ring shrinks and thickens into the o
  fold: 700, // each letter unfolds in this, a hundred apart, the last (a) first
  fold0: 2000,
  origin: 3000, // the line about the name resolves
  sign: 3260, // and the signature writes itself
  end: 3300,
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
  ag: Trace;
  you: Trace;
  asinS: number; // the angle where your lane meets the ring, from the ring's left, in radians
  ringLen: number;
  arcB: number; // from there to where the dot sets
  box: { x: number; y: number };
};
type Parts = {
  ag: SVGPathElement;
  you: SVGPathElement;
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
const fired = { origin: false, sign: false, dark: false };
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
  const err = lay.byId.get('err-1');
  if (!closeEl || !markEl || !err) return null;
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
  const s = lay.xb - lay.xa;
  // the parting is the trunk's bend into the lanes, the way the install's was out of them; the bends to the middle are
  // concentric, as the bridge's are: the ink lane outside, yours inside
  const bend = lay.wide ? 56 : 44;
  const Ra = lay.wide ? 48 : 32;
  const y0 = err.y;
  const yb = y0 + 22;
  const yTurn = cy0 - Ra;
  const hit = Math.sqrt(R0 * R0 - s * s);
  // (where the lanes never joined the trunk, a phone's, each parts from its own place and goes on straight)
  const ag = (
    lay.fused
      ? new Trace(lay.xm, y0).line(lay.xm, yb).bend(lay.xa, yb + bend)
      : new Trace(lay.xa, y0).line(lay.xa, yb + bend)
  )
    .line(lay.xa, yTurn)
    .quarter(lay.xa + Ra, yTurn, Ra, 2, 1)
    .line(cx0 - R0, cy0);
  const you = (
    lay.fused
      ? new Trace(lay.xm, y0).line(lay.xm, yb).bend(lay.xb, yb + bend)
      : new Trace(lay.xb, y0).line(lay.xb, yb + bend)
  )
    .line(lay.xb, yTurn)
    .quarter(lay.xa + Ra, yTurn, Ra - s, 2, 1)
    .line(cx0 - hit, cy0 - s);
  const asinS = Math.asin(s / R0);
  const set = (3 * Math.PI) / 4; // top right: 135° clockwise from the ring's left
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
    asinS,
    ringLen: 2 * Math.PI * R0,
    arcB: (set - asinS) * R0,
    box: { x: cb.x, y: cb.y },
  };
}

// ── the layer's pieces ───────────────────────────────────────────────────────────────────────────────
function make(geo: Geo): Parts {
  const grp = group as SVGGElement;
  grp.replaceChildren();
  const w = `${geo.w.toFixed(3)}px`;
  const lane = (d: string, cls: string) => {
    const p = mk('path', { d, fill: 'none', class: cls });
    p.style.strokeWidth = w;
    p.style.visibility = 'hidden';
    return p;
  };
  const ag = lane(geo.ag.d, 'cl-ln cl-ag');
  const you = lane(geo.you.d, 'cl-ln cl-you');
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
  grp.append(ag, you, o, spark);
  ring.style.strokeWidth = w;
  return {
    ag,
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
  const { ag, you, R0, cx0, cy0, ringLen } = geo;

  // ── the ink lane runs to the middle and draws the ring (the pen's curve over the whole way) ──
  const pen = F.ink(cl(t, 0, T.draw)) * (ag.len + ringLen);
  const ud = F.ink(cl(t, T.undraw[0], T.undraw[1]));
  dash(p.ag, ud * ag.len, Math.min(pen, ag.len), ag.len);
  // ── yours, a little behind, to the ring, and on along it to where the dot sets ──
  const penB = F.ink(cl(t, T.lightFrom, T.setAt)) * (you.len + geo.arcB);
  dash(p.you, ud * you.len, Math.min(penB, you.len), you.len);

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
  const drawn = clamp((pen - ag.len) / ringLen);
  for (const c of [p.ring, p.sweepG, p.sweep, p.trailG, p.trail]) c.setAttribute('r', r.toFixed(2));
  p.ring.style.strokeWidth = `${sw.toFixed(3)}px`;
  p.ring.style.visibility = drawn > 0 ? 'visible' : 'hidden';
  p.ring.setAttribute('stroke-dasharray', `0 0 ${(drawn * 1000).toFixed(2)} 1000`);

  // ── your light: along your lane, round the ring, and set ──
  const f0 = geo.asinS / (2 * Math.PI);
  const onRing = Math.max(0, penB - you.len);
  const fB = f0 + onRing / ringLen;
  const setK = F.settle(cl(t, T.setAt - 40, T.setAt + 320));
  const dotAng = (3 * Math.PI) / 4;
  const settled = t >= T.setAt - 40;
  const tip: Pt = penB < you.len ? you.at(penB) : arcOf(cx, cy, r, fB * 2 * Math.PI);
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

  // the lanes have left the work: the light that lay along them goes, and nothing glows under its node
  if (t >= T.dark && !fired.dark) {
    fired.dark = true;
    lightsOff();
  }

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
  group?.replaceChildren();
  P = null;
}
// the finished state: the wordmark of the footer stands, the layer's pieces go (in the same frame, so nothing is seen
// twice or not at all)
function finishNow(instant: boolean) {
  clear();
  if (!closeEl) return;
  closeEl.setAttribute('data-origin', '');
  lightsOff();
  setPhase('done');
  if (!fired.sign) {
    fired.sign = true;
    dispatchEvent(new CustomEvent('close:sign', { detail: { instant } }));
  }
}

function play() {
  if (!G || phase !== 'idle') return;
  P = make(G);
  const { host, els } = makeLetters(G);
  P.letters = host;
  P.els = els;
  fired.origin = false;
  fired.sign = false;
  fired.dark = false;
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
  if (phase === 'playing') return finishNow(true);
  if (phase === 'done') return;
  G = measure(lay);
  if (!G) return;
  if (reduced()) finishNow(true);
  else setPhase('idle');
}

// where the reader is: the close plays once, when its middle reaches 62% of the screen and the pen has drawn the route
// down to the work it goes on from (a reader who jumped far has the pen still on its way: the close waits for it, so
// its lanes never start from a trunk that is not there yet)
let waiting = 0;
export function closeCheck() {
  if (!G || phase !== 'idle' || !closeEl) return;
  penSpeed.cap = 3200;
  const r = closeEl.getBoundingClientRect();
  const ringY = r.top + (G.cy0 - G.box.y);
  if (r.bottom <= 0 || r.top >= innerHeight) return;
  // (on a tall screen the foot of the page can be reached before the middle of the close is at 62%: the foot is where it plays)
  const atFoot = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  if ((r.top + r.height / 2 > innerHeight * 0.62 && !atFoot) || ringY > innerHeight - 48) return;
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
  play();
}
for (const ev of ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const)
  addEventListener(ev, () => (userMoved = true), { passive: true, once: true });
void fxLayer;
