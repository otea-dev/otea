import { C, clamp, F, lerp } from '../../motion/curves.ts';
import { Cord, P } from '../../views/hablar/sides-cord.ts';
import {
  addMark,
  dimmer,
  type Exit,
  gone,
  type Leave,
  type Origin,
  partsOf,
  type R,
  type Run,
  radiusOf,
  rectOf,
  routeTarget,
  screen,
  visible,
} from './transition.ts';

// «Cuerda», the owner's choice (2026-12-21, the reference is movimiento3/vivo.html): the outline of
// the card that was pressed becomes a string of small springs, the lanes' own engine (`Cord`: the
// top starts first and the foot trails, a quintic command followed by a spring), and sweeps to the
// window's edge. The review's surface is cut by that very string, laid out at its final size:
// uncovered, never scaled. The card stays in a hole of the cut until the line has passed. Going back
// is the same string turned round; a move folds it into the route's dot, from which the dot rides on
// with an undulating trail. No thread travels from one element to another.
//
// Only SVG attributes, the clip-path and opacity/transform of a few parts are written while it
// moves; nothing is laid out again. With less motion every way is a short crossfade (motion.ts).

// ---- the string: a rounded rectangle in the same 8 pieces whatever its size ----

type Pt = [number, number];
const N_SIDE = 24;
const N_CORNER = 5;
const N = 4 * (N_SIDE + N_CORNER);
const at = (a: Pt[], k: number): Pt => a[k] ?? [0, 0];

function ringOf(r: R, radius: number): Pt[] {
  const R_ = Math.max(0, Math.min(radius, (r.r - r.l) / 2, (r.b - r.t) / 2));
  const pts: Pt[] = [];
  const side = (x0: number, y0: number, x1: number, y1: number) => {
    for (let i = 0; i < N_SIDE; i++) pts.push([lerp(x0, x1, i / N_SIDE), lerp(y0, y1, i / N_SIDE)]);
  };
  const corner = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i < N_CORNER; i++) {
      const a = a0 + (Math.PI / 2) * (i / N_CORNER);
      pts.push([cx + R_ * Math.cos(a), cy + R_ * Math.sin(a)]);
    }
  };
  side(r.l + R_, r.t, r.r - R_, r.t);
  corner(r.r - R_, r.t + R_, -Math.PI / 2);
  side(r.r, r.t + R_, r.r, r.b - R_);
  corner(r.r - R_, r.b - R_, 0);
  side(r.r - R_, r.b, r.l + R_, r.b);
  corner(r.l + R_, r.b - R_, Math.PI / 2);
  side(r.l, r.b - R_, r.l, r.t + R_);
  corner(r.l + R_, r.t + R_, Math.PI);
  return pts;
}

function circleOf(cx: number, cy: number, rad: number): Pt[] {
  return Array.from({ length: N }, (_, k): Pt => {
    const a = -Math.PI * 0.75 + (2 * Math.PI * k) / N;
    return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)];
  });
}

const dOf = (pts: Pt[]): string =>
  `M${pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L')}Z`;

// ---- one run ----

const NS = 'http://www.w3.org/2000/svg';

type Live = {
  root: HTMLElement;
  cord: Cord;
  // the cut: the card's outline (0), the window's (1), the route's dot (2); the line is drawn a
  // little inside the window's
  A: Pt[];
  B: Pt[];
  C: Pt[];
  LB: Pt[];
  cx: number;
  cy: number;
  // how far down each sample is, which is how late it starts
  dist: number[];
  svg: SVGSVGElement;
  paths: SVGPathElement[];
  // the hole in the cut where the card still stands (1 whole, 0 closed)
  h: number;
  // Pressed on words, not on a picture: no hole is left for them, for the string would cut them in
  // two; the review fades in over them and out again.
  plain: boolean;
  hole: { from: number; to: number; t0: number; ms: number } | null;
  mode: 'in' | 'out';
  kind: Exit | 'in';
  t: number; // since this mode began (ms)
  last: number;
  raf: number;
  aimed: boolean;
  gathered: boolean;
  extras: Element[];
  anims: Animation[];
  resolve: () => void;
  cut: boolean;
};

let active: Live | null = null;

function colorOf(kind: Exit | 'in'): string {
  const s = getComputedStyle(document.documentElement);
  const v = s.getPropertyValue(kind === 'sendback' ? '--warn' : '--you').trim();
  return v || 'currentColor';
}

function build(
  root: HTMLElement,
  card: R,
  radius: number,
  q0: number,
  kind: Exit | 'in',
  dot: R | null,
): Live {
  const W = innerWidth;
  const H = innerHeight;
  const B = ringOf({ l: -3, t: -3, r: W + 3, b: H + 3 }, 0);
  const t = dot ?? card;
  const ys = B.map((p) => p[1]);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const dist = Array.from({ length: N }, (_, k) => clamp((at(B, k)[1] - y0) / (y1 - y0 || 1)));
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', `rv-line${kind === 'sendback' ? ' warn' : ''}`);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', String(W));
  svg.setAttribute('height', String(H));
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path class="g3"/><path class="g2"/><path class="ring"/>';
  svg.style.color = colorOf(kind);
  document.body.appendChild(svg);
  return {
    root,
    cord: new Cord(0, (N - 1) * P.step, q0),
    A: ringOf(card, radius),
    B,
    C: circleOf((t.l + t.r) / 2, (t.t + t.b) / 2, 7),
    LB: ringOf({ l: 9, t: 9, r: W - 9, b: H - 9 }, 18),
    cx: (card.l + card.r) / 2,
    cy: (card.t + card.b) / 2,
    dist,
    svg,
    paths: [...svg.querySelectorAll<SVGPathElement>('path')],
    h: 1,
    plain: false,
    hole: null,
    mode: 'in',
    kind,
    t: 0,
    last: performance.now(),
    raf: 0,
    aimed: false,
    gathered: false,
    extras: [svg],
    anims: [],
    resolve: () => undefined,
    cut: true,
  };
}

const delayOf = (S: Live, flip: boolean) => (y: number) => {
  const d = S.dist[Math.round(y / P.step)] ?? 0;
  return P.delay * clamp(flip ? 1 - d : d) ** P.curve;
};

// Where sample k stands: the card's outline at 0, the window's at 1, the dot's at 2.
const place = (S: Live, k: number, q: number, line: boolean): Pt => {
  const a = at(S.A, k);
  const b = at(line ? S.LB : S.B, k);
  const c = at(S.C, k);
  return q <= 1
    ? [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q]
    : [b[0] + (c[0] - b[0]) * (q - 1), b[1] + (c[1] - b[1]) * (q - 1)];
};

const pictureless = (el: Element): boolean =>
  !el.matches('img, video, canvas') && !el.querySelector('img, video, canvas');

function draw(S: Live) {
  const cut: Pt[] = new Array(N);
  const line: Pt[] = new Array(N);
  // Coming back to the card, the samples that trail are drawn in as the whole nears it, so the string
  // ends as the card's outline and never as a spike over it.
  const back = S.mode === 'out' && S.kind === 'back';
  let mean = 0;
  for (let k = 0; k < N; k++) mean += (S.cord.q[k] ?? 0) / N;
  const spread = back ? clamp(mean / 0.4) : 1;
  for (let k = 0; k < N; k++) {
    const own = S.cord.q[k] ?? 0;
    const q = mean + (own - mean) * spread;
    cut[k] = place(S, k, q, false);
    line[k] = place(S, k, q, true);
  }
  if (back && S.plain) S.root.style.opacity = String(clamp(mean / 0.25));
  const d = dOf(line);
  for (const p of S.paths) p.setAttribute('d', d);
  if (!S.cut) return;
  const hole =
    S.h > 0.003
      ? dOf(S.A.map((p): Pt => [S.cx + (p[0] - S.cx) * S.h, S.cy + (p[1] - S.cy) * S.h]))
      : '';
  S.root.style.clipPath = `path(evenodd, "${dOf(cut)}${hole}")`;
}

const extent = (S: Live): { min: number; max: number } => {
  let min = 9;
  let max = -9;
  for (let k = 0; k < N; k++) {
    min = Math.min(min, S.cord.q[k] ?? 0);
    max = Math.max(max, S.cord.q[k] ?? 0);
  }
  return { min, max };
};

// ---- the clock ----

function step(S: Live, now: number) {
  S.raf = 0;
  const dt = Math.min(48, Math.max(0, now - S.last));
  S.last = now;
  S.t += dt;
  if (S.hole) {
    const p = clamp((S.t - S.hole.t0) / S.hole.ms);
    S.h = lerp(S.hole.from, S.hole.to, F.settle(p));
    if (p >= 1) S.hole = null;
  }
  S.cord.step(dt);
  draw(S);
  if (S.mode === 'in') stepIn(S);
  else stepOut(S);
  if (S.raf === 0 && active === S) S.raf = requestAnimationFrame((n) => step(S, n));
}

function stepIn(S: Live) {
  if (!S.aimed) {
    S.aimed = true;
    S.cord.aim(1, delayOf(S, false));
    S.root.style.visibility = '';
  }
  if (!S.hole && S.h > 0.999 && extent(S).min > 0.9) S.hole = { from: 1, to: 0, t0: S.t, ms: 320 };
  if (S.h <= 0.003 && !S.hole && extent(S).min > 0.9 && S.cord.settled()) finish(S);
}

function stepOut(S: Live) {
  const toDot = S.kind !== 'back';
  if (!S.aimed && S.t >= (toDot ? 0 : 110)) {
    S.aimed = true;
    S.cord.aim(toDot ? 2 : 0, delayOf(S, true));
  }
  if (!S.aimed || S.gathered) return;
  const { min, max } = extent(S);
  if ((toDot ? min > 1.94 : max < 0.06) && S.cord.settled()) {
    S.gathered = true;
    S.root.style.visibility = 'hidden';
    S.root.style.clipPath = 'path(evenodd, "M0 0")';
    S.cut = false;
    finish(S);
  }
}

function stop(S: Live) {
  if (S.raf) cancelAnimationFrame(S.raf);
  S.raf = 0;
}

// The string has arrived: it fades where it is.
function finish(S: Live) {
  stop(S);
  if (S.mode === 'in') {
    S.root.style.clipPath = '';
    S.root.style.willChange = '';
    S.cut = false;
  }
  const svg = S.svg;
  const fade = svg.animate?.([{ opacity: 1 }, { opacity: 0 }], {
    duration: S.mode === 'in' ? 460 : 240,
    easing: C.drift,
    fill: 'forwards',
  });
  if (fade)
    void fade.finished.then(
      () => svg.remove(),
      () => svg.remove(),
    );
  else svg.remove();
  for (const e of S.extras) if (e !== svg) e.remove();
  if (active === S) active = null;
  S.resolve();
}

function start(S: Live): Promise<void> {
  const done = new Promise<void>((go) => {
    S.resolve = go;
  });
  S.last = performance.now();
  active = S;
  S.raf = requestAnimationFrame((n) => step(S, n));
  return done;
}

function teardown(S: Live) {
  stop(S);
  for (const a of S.anims) a.cancel();
  for (const e of S.extras) e.remove();
  S.root.style.clipPath = '';
  S.root.style.willChange = '';
  S.root.style.visibility = '';
  S.root.style.pointerEvents = '';
  S.root.style.opacity = '';
  if (active === S) active = null;
  S.resolve();
}

// ---- the way in ----

export function enter(root: HTMLElement, o: Origin): Run {
  const card = visible(o.el);
  const s = build(root, card, radiusOf(o.el), 0, 'in', null);
  root.style.willChange = 'clip-path';
  s.plain = pictureless(o.el);
  if (s.plain) {
    s.h = 0;
    s.anims.push(
      root.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 160,
        easing: C.drift,
        fill: 'both',
      }),
    );
  }
  // empty at first: the card's outline with the card's own hole in it
  draw(s);
  // the chrome arrives after the line, part by part
  for (const p of partsOf(root))
    s.anims.push(
      p.el.animate(
        [
          { opacity: 0, transform: p.shift },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 420, delay: p.delay + 120, easing: C.settle, fill: 'both' },
      ),
    );
  const dim = dimmer(root);
  s.extras.push(dim);
  s.anims.push(
    dim.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 360,
      easing: C.drift,
      fill: 'both',
    }),
  );
  // Only the way in's own: a way out begun meanwhile keeps the ones it added to the same string.
  const own = [...s.anims];
  const done = start(s).then(() => {
    for (const a of own) a.cancel();
  });
  return { done, cancel: () => teardown(s) };
}

// ---- the way out ----

// Whether there is somewhere for the string to go: the card it came from, or the route's dot.
export function canLeave(o: Origin | null, kind: Exit): boolean {
  if (kind !== 'back') {
    const dot = routeTarget();
    return !!dot && !gone(dot);
  }
  return !!o?.el.isConnected && !gone(visible(o.el));
}

export function leave(
  root: HTMLElement,
  o: Origin | null,
  kind: Exit,
  ask: { notes?: number } = {},
): Leave {
  const toDot = kind !== 'back';
  root.style.pointerEvents = 'none';
  if (!toDot && o)
    for (const [s, top] of o.scrolls)
      if (s.isConnected && Math.abs(s.scrollTop - top) > 1) s.scrollTop = top;
  const card = toDot ? routeTarget() : o?.el.isConnected ? visible(o.el) : null;
  const where = card && !gone(card) ? card : screen();
  const radius = toDot ? 20 : o ? radiusOf(o.el) : 12;
  let S: Live;
  const coming = active && active.root === root && active.mode === 'in' ? active : null;
  if (coming) {
    // Left in the middle of coming: the same string turns round from where it has got to.
    S = coming;
    stop(S);
    S.resolve();
    S.kind = kind;
    if (toDot) {
      S.C = circleOf((where.l + where.r) / 2, (where.t + where.b) / 2, 7);
      S.svg.style.color = colorOf(kind);
    }
  } else S = build(root, where, radius, 1, kind, toDot ? where : null);
  S.mode = 'out';
  S.t = 0;
  S.aimed = false;
  S.gathered = false;
  S.cut = true;
  S.h = coming ? S.h : 0;
  if (!toDot && o) S.plain = pictureless(o.el);
  S.hole = toDot || S.plain ? null : { from: S.h, to: 1, t0: 0, ms: 260 };
  if (toDot) S.h = 0;
  root.style.willChange = 'clip-path';
  if (!coming) draw(S);
  const anims = S.anims;
  partsOf(root)
    // Going back, what was looked at stays in sight until the string has taken it.
    .filter((p) => toDot || !p.el.matches('.rv-body'))
    .reverse()
    .forEach((p, i) => {
      anims.push(
        p.el.animate(
          [
            { opacity: 1, transform: 'none' },
            { opacity: 0, transform: p.shift },
          ],
          { duration: 200, delay: 28 * i, easing: C.drift, fill: 'forwards' },
        ),
      );
    });
  const dim = dimmer(root);
  S.extras.push(dim);
  anims.push(
    dim.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 360,
      delay: 240,
      easing: C.drift,
      fill: 'forwards',
    }),
  );
  let taken = false;
  const done = start(S).then(() => {
    if (taken) return;
    if (!toDot && o && ask.notes) addMark(o.el, ask.notes);
    root.style.willChange = '';
  });
  return {
    done,
    cancel: () => teardown(S),
    // The page did not take the move: the review stands again, whole.
    revert: () => {
      taken = true;
      teardown(S);
    },
  };
}

export const moveAfterMs = (kind: Exit): number => (kind === 'back' ? 820 : 360);

// ---- what the move leaves on the route ----

const cssColor = (name: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'currentColor';

// The dot rides on along the route the page draws: a string of its last positions that undulates as
// it goes (the lanes' wobble), a glow at its head, two ripples where it lands and the step's name
// brightening. Read from the page's own traveller.
export function flowRoute(kind: 'approve' | 'sendback'): void {
  const wrap = document.querySelector<HTMLElement>('.route-wrap');
  if (!wrap) return;
  const color = kind === 'approve' ? cssColor('--you') : cssColor('--warn');
  const box = rectOf(wrap);
  const dpr = Math.min(devicePixelRatio || 1, 2);
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  const pts: { x: number; y: number; t: number }[] = [];
  const TAIL = 520;
  const began = performance.now();
  let riding = false;
  let over = false;

  const frame = (now: number) => {
    if (!ctx || !canvas) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const live = pts.filter((p) => now - p.t < TAIL);
    if (live.length < 2) return;
    // the string: each point is pushed sideways by a wave that runs back along it and dies away
    const out: { x: number; y: number; a: number }[] = [];
    for (let i = 0; i < live.length; i++) {
      const p = live[i];
      const before = live[Math.max(0, i - 1)];
      const after = live[Math.min(live.length - 1, i + 1)];
      if (!p || !before || !after) continue;
      const tx = after.x - before.x;
      const ty = after.y - before.y;
      const len = Math.hypot(tx, ty) || 1;
      const age = clamp((now - p.t) / TAIL);
      const wave =
        Math.sin(age * 9 - (now - began) * 0.012) * 6.5 * (1 - age) ** 1.4 * (over ? 0.3 : 1);
      out.push({ x: p.x + (-ty / len) * wave, y: p.y + (tx / len) * wave, a: 1 - age });
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [width, alpha] of [
      [9, 0.1],
      [4.5, 0.22],
      [1.6, 0.95],
    ] as const) {
      for (let i = 1; i < out.length; i++) {
        const a = out[i - 1];
        const b = out[i];
        if (!a || !b) continue;
        ctx.globalAlpha = alpha * b.a;
        ctx.strokeStyle = color;
        ctx.lineWidth = width * (0.35 + 0.65 * b.a) * dpr;
        ctx.beginPath();
        ctx.moveTo((a.x - box.l) * dpr, (a.y - box.t) * dpr);
        ctx.lineTo((b.x - box.l) * dpr, (b.y - box.t) * dpr);
        ctx.stroke();
      }
    }
  };

  const landed = () => {
    const node = wrap.querySelector('.rnode');
    if (!node) return;
    const n = rectOf(node);
    const cx = (n.l + n.r) / 2;
    const cy = (n.t + n.b) / 2;
    for (const [i, size] of [28, 46].entries()) {
      const ring = document.createElement('div');
      ring.className = 'rv-ripple';
      Object.assign(ring.style, {
        left: `${cx}px`,
        top: `${cy}px`,
        width: `${size}px`,
        height: `${size}px`,
        borderColor: color,
      });
      document.body.appendChild(ring);
      const a = ring.animate(
        [
          { opacity: 0.6, transform: 'translate(-50%, -50%) scale(0.35)' },
          { opacity: 0, transform: 'translate(-50%, -50%) scale(1.5)' },
        ],
        { duration: 720, delay: i * 110, easing: C.settle, fill: 'both' },
      );
      void a.finished.then(
        () => ring.remove(),
        () => ring.remove(),
      );
    }
  };

  const tick = () => {
    const now = performance.now();
    const trav = wrap.isConnected
      ? wrap.querySelector('svg > g:not([class])[transform]')
      : document.querySelector('.route-wrap svg > g:not([class])[transform]');
    if (trav) {
      if (!riding) {
        riding = true;
        canvas = document.createElement('canvas');
        canvas.className = 'rv-trail';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.width = Math.ceil((box.r - box.l) * dpr);
        canvas.height = Math.ceil((box.b - box.t) * dpr);
        Object.assign(canvas.style, {
          left: `${box.l}px`,
          top: `${box.t}px`,
          width: `${box.r - box.l}px`,
          height: `${box.b - box.t}px`,
        });
        document.body.appendChild(canvas);
        ctx = canvas.getContext('2d');
      }
      const b = trav.getBoundingClientRect();
      pts.push({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, t: now });
      frame(now);
      requestAnimationFrame(tick);
      return;
    }
    if (riding && !over) {
      over = true;
      landed();
    }
    if (riding) {
      frame(now);
      if (now - (pts[pts.length - 1]?.t ?? now) < TAIL + 60) {
        requestAnimationFrame(tick);
        return;
      }
      canvas?.remove();
      return;
    }
    if (now - began < 3000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
