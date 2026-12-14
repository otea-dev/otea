// What moves on the page: the clock every gesture runs on, the things that travel over the page (the sentence of the first demo
// folding into its tasks, wow.ts), and the pen (how much of the lanes is drawn). The route itself never moves: a node comes in
// when the pen's line reaches it and stays.
import type { plegarPose } from '../../../../ui/src/lanes/handoff-pose.ts';
import { clamp, F } from '../../../../ui/src/motion/curves.ts';
import { reduced } from '../../../../ui/src/motion/reduced.ts';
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

// ── the clock of every gesture: a long gap counts as two frames at 60 Hz (the pen at the hero's pace, 0.4 px/ms, goes 13 px in them; a gap
// of 100 ms, which the page's raster has now and then, was 50 ms of the clock in one frame, 20 px of the stroke). A frame of up to 40 ms,
// which the hero's test judges by its speed, is not shortened by more than a sixth. ──
const MAX_FRAME = 33;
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
  const dt = Math.min(MAX_FRAME, Math.max(0, now - last));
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
// (`painted`: the margin as it was when the lines were last painted: the light never goes past it)
// what the light says to the close: it has got to the last node of the route (the close plays after the reader's light has read the list)
export const lightState = { known: false, atEnd: false, since: 0, scroll: 0 };
export const pen = { reach: 0, bridge: 0, margin: 0, painted: 0 };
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
// The light stands where a line is drawn, and a block that holds carries what stands in it down the page at the scroll's own step, while
// the pen follows the reader smoothly and is painted every PAINT ms: the pen would be behind the light by a few px at each step of the
// wheel, and the light (and the glow of the node it is on, which is the light's nearness to it) would flip between «there» and «not
// yet drawn». So the light asks the pen to be where it needs it, as far as the reader has brought it and no further.
export function drawTo(y: number) {
  if (!S.lay || pen.bridge < 1) return;
  const to = Math.min(y, marginTo);
  if (to <= pen.painted) return;
  pen.margin = Math.max(pen.margin, to);
  sincePaint = 0;
  drawPen();
}
// The pen goes to a height. `snap`: it is there at once, and what it passed is simply there (a page laid out, a reload, a jump
// by the menu or a link): nothing is drawn on the way.
export function setMargin(to: number, snap: boolean) {
  // (while the lanes leave the conversation the run draws them: it goes on to where the reader is)
  // (a reader who is taken far in one go finds the road drawn: the run is done at once)
  if (runG && !reduced()) {
    runEnd = Math.max(runEnd, to);
    if (!snap) return;
    finish(runG);
  }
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
// ── the lanes leave the conversation ────────────────────────────────────────────────────────────────
// The last turn's line does not stop at the foot of the conversation: it is ONE stroke of the pen that goes on out of the hero's own
// lanes, through the bend and down the margin as far as the reader has come, with no stop at the join. Its speed is the hero's own
// where the lines leave the conversation (HERO_V, the pace the turns' lines are drawn at), eases up along the bend to a cruise and
// lifts off softly at the end. It is a function of time over the lane's length, laid by the page as it stands: a page laid out again
// while it draws does not start it again nor make it jump (the fraction of the way is kept, not the pixels).
const HERO_V = 0.33; // px per ms: the conversation's lines (an ink pen over a turn's height)
const CRUISE_V = 0.78;
const ss3 = (t: number) => {
  const k = clamp(t);
  return k * k * (3 - 2 * k);
};
// the time (ms) the pen has taken to come to each distance of a run `len` long whose join with the conversation is `join` from its start
function runClock(len: number, join: number) {
  const N = 480;
  const t = [0];
  const v = (d: number) => {
    const start = 0.55 + 0.45 * ss3(d / 70);
    const hero = HERO_V * start;
    const speed = hero + (CRUISE_V - hero) * ss3((d - join - 30) / 420);
    return speed * (0.1 + 0.9 * ss3((len - d) / 280));
  };
  for (let i = 1; i <= N; i++) {
    const d0 = ((i - 1) / N) * len;
    const d1 = (i / N) * len;
    t.push((t[i - 1] as number) + (d1 - d0) / v((d0 + d1) / 2));
  }
  return t;
}
const distanceAt = (t: number[], ms: number, len: number) => {
  const total = t[t.length - 1] as number;
  if (ms >= total) return len;
  let lo = 0;
  let hi = t.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if ((t[m] as number) < ms) lo = m + 1;
    else hi = m;
  }
  const a = t[lo - 1] ?? 0;
  const b = t[lo] as number;
  return ((lo - 1 + (b > a ? (ms - a) / (b - a) : 0)) / (t.length - 1)) * len;
};
let runG: Gesture | null = null;
let runEnd = 0; // where the margin's line goes on to when the run is done: a height
export const runs = () => runG !== null;
// where the margin's line is to go on to, for a run that has not begun
export const holdMargin = (to: number) => {
  runEnd = Math.max(runEnd, to);
};
// the last turn of the conversation has begun: its line goes on out of it (the turns' own gestures give way to the run)
export function leaveConversation(to: number) {
  // (it takes over from where the turn's line is, not from where it was going: nothing jumps)
  if (reachG) gestures.delete(reachG);
  reachG = null;
  drawBridge(0, false, to);
}
export function drawBridge(delay: number, instant: boolean, to = 0) {
  const l = S.lay;
  if (!l) return;
  finish(runG);
  runEnd = Math.max(runEnd, to, pen.margin);
  if (instant || reduced()) {
    pen.reach = l.conv.bottom;
    pen.bridge = 1;
    drawPen();
    return;
  }
  const reach0 = Math.min(pen.reach, l.conv.bottom);
  const lanes0 = l.lanes.ag;
  const s0 = lanes0.sOfY(reach0);
  const sEnd0 = lanes0.sOfY(l.conv.bottom);
  const sMargin0 = lanes0.marks.get('margin') ?? sEnd0;
  const len0 = Math.max(1, Math.max(sMargin0, lanes0.sOfY(runEnd)) - s0);
  const clock = runClock(len0, sEnd0 - s0);
  const dur = clock[clock.length - 1] as number;
  // (a page laid out again while it draws moves the line's length a little: the drawn length does not follow it in a step, it eases to it)
  let prevAg: unknown = l.lanes.ag;
  let lastS = s0;
  let carry = 0;
  let lastT = 0;
  runG = run(
    delay + dur,
    (t) => {
      const lay = S.lay;
      if (!lay) return;
      const ag = lay.lanes.ag;
      const sEnd = ag.sOfY(lay.conv.bottom);
      const sMargin = ag.marks.get('margin') ?? sEnd;
      const sFrom = ag.sOfY(reach0);
      const sTo = Math.max(sMargin, ag.sOfY(runEnd));
      const raw =
        sFrom + (distanceAt(clock, Math.max(0, t - delay), len0) / len0) * Math.max(0, sTo - sFrom);
      if (ag !== prevAg) {
        prevAg = ag;
        carry = lastS - raw;
      }
      carry *= Math.exp(-Math.max(0, t - lastT) / 160);
      lastT = t;
      const s = Math.max(lastS, raw + carry);
      lastS = s;
      if (s <= sEnd) {
        pen.reach = ag.at(s).y;
        pen.bridge = 0;
      } else if (s < sMargin) {
        pen.reach = lay.conv.bottom;
        pen.bridge = (s - sEnd) / (sMargin - sEnd);
      } else {
        pen.reach = lay.conv.bottom;
        pen.bridge = 1;
        const y = ag.at(s).y;
        pen.margin = Math.max(pen.margin, y);
        marginTo = Math.max(marginTo, y);
      }
      drawPen();
    },
    () => {
      runG = null;
      const lay = S.lay;
      if (lay) pen.reach = lay.conv.bottom;
      pen.bridge = 1;
      pen.margin = Math.max(pen.margin, runEnd);
      marginTo = Math.max(marginTo, runEnd);
      drawPen();
    },
  );
}

// (a run that is drawing goes on across a layout: it is not one of the gestures that are put away)
export const resetWork = () => {
  for (const g of [...gestures]) if (g !== runG) gestures.delete(g);
  reachG = null;
};
