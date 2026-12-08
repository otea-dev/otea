// What moves on the page: the clock every gesture runs on, the things that travel over the page (the sentence of the first demo
// folding into its tasks, wow.ts), and the pen (how much of the lanes is drawn). The route itself never moves: a node comes in
// when the pen's line reaches it and stays.
import type { plegarPose } from '../../../../ui/src/lanes/handoff-pose.ts';
import { clamp, F } from '../../../../ui/src/motion/curves.ts';
import { reduced } from '../../../../ui/src/motion/reduced.ts';
import { Tt } from '../../../../ui/src/motion/time.ts';
import { paint as paintLayer, showNodes } from './layer.ts';
import { fxLayer, type Layout } from './model.ts';
import { org } from './route.ts';

export const S = {
  lay: null as Layout | null,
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

// ── the clock of every gesture: a long gap counts as one frame ──
export type Gesture = {
  t: number;
  total: number;
  // it waits while this says so (a demo's own pause)
  scene: () => boolean;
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
    if (g.scene()) continue;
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
  scene: () => boolean = () => false,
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
// 0 to 1; margin: the height the reader has brought them to (see layer.ts). The margin only ever goes on: a reader who goes
// back up finds the road drawn, and what stood on it standing.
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
  if (d < 0.5) {
    pen.margin = Math.max(pen.margin, marginTo);
    penMoving = false;
  } else {
    // a critically damped follow with a speed cap: the pen is drawn by the reader, never thrown
    const k = 1 - Math.exp(-dt / 110);
    pen.margin += clamp(d * k, 0, penSpeed.cap * (dt / 1000));
    penMoving = true;
  }
  sincePaint += dt;
  if (!penMoving || sincePaint >= PAINT) {
    sincePaint = 0;
    drawPen();
  }
}
export function drawPen(now = false) {
  const l = S.lay;
  if (!l) return;
  paintLayer(l, pen);
  showNodes(l, pen, now);
}
// The pen goes to a height. `snap`: it is there at once, and what it passed is simply there (a page laid out, a reload, a jump
// by the menu or a link): nothing is drawn on the way.
export function setMargin(to: number, snap: boolean) {
  if (snap || reduced()) {
    marginTo = Math.max(marginTo, to);
    pen.margin = Math.max(pen.margin, to);
    drawPen(true);
    return;
  }
  if (to <= marginTo) return;
  marginTo = to;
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

export const resetWork = () => {
  for (const g of [...gestures]) gestures.delete(g);
  reachG = null;
  bridgeG = null;
};
