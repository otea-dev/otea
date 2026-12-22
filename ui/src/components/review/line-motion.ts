import { C, clamp, F, lerp } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import { Cord, P } from '../../views/hablar/sides-cord.ts';
import {
  addMark,
  bringRoute,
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
  stageImage,
  visible,
  waitFor,
} from './transition.ts';

// The review as the lanes are: the line leads and what is inside it follows.
//
// Otea's own movement is a line that is a string of small springs (`Cord`, the lanes' engine, the
// numbers the owner approved: each height starts a little after the one before, a quintic command,
// a spring of omega 16 and zeta 0.7 that follows it), drawn again every frame as one path, with a light
// that rides on it, and what the line passes over follows it. Here the line is the outline of the
// card that was pressed: a closed string of samples that goes from the card's outline to the window's
// by those springs, in a wave that starts where the thread from the route's dot reaches the card.
// The review's own surface is cut by that very string (clip-path), laid out at its final size: it is
// uncovered, never scaled. The card stays in a hole of the cut until the line has passed, and
// closes it behind it. Going back is the same string turned round, and a thread that runs from the
// card up to its dot; a move folds the string into the dot, from which a line flows along the route.
//
// The owner chose `cuerda`; the other two are kept as the record of what was tried (the reference
// is movimiento3/vivo.html). Milestone M4 of the content review builds from here.
//
// Only SVG attributes, the clip-path and opacity/transform of a few parts are written while it
// moves; nothing is laid out again. Three concepts (`window.__OTEA_MOTION__`):
//   contorno  the thread from the dot, the wave around the card, files as dots on the line
//   cuerda    no thread: the lanes' own sweep, the top of the string leads and the foot trails
//   hilo      the quiet one: the thread, a short, fast wave, a thinner line

export type Concept = 'contorno' | 'cuerda' | 'hilo';
export const conceptOf = (): Concept | null => {
  const m = typeof window !== 'undefined' ? window.__OTEA_MOTION__ : undefined;
  return m === 'contorno' || m === 'cuerda' || m === 'hilo' ? m : null;
};

type Cfg = {
  leader: boolean;
  dots: boolean;
  order: 'around' | 'height';
  delay: number; // how long after the first sample the last one starts (ms)
  ringAt: number; // when the wave starts, after the thread (ms)
  leadMs: number;
  core: number; // line width
  glow: number;
};
const CONCEPTS: Record<Concept, Cfg> = {
  contorno: {
    leader: true,
    dots: true,
    order: 'around',
    delay: 230,
    ringAt: 150,
    leadMs: 320,
    core: 1.6,
    glow: 1,
  },
  cuerda: {
    leader: false,
    dots: false,
    order: 'height',
    delay: P.delay,
    ringAt: 0,
    leadMs: 0,
    core: 1.6,
    glow: 1,
  },
  hilo: {
    leader: true,
    dots: false,
    order: 'around',
    delay: 110,
    ringAt: 90,
    leadMs: 220,
    core: 1.1,
    glow: 0.6,
  },
};

// ---- the string: a rounded rectangle in the same 8 pieces whatever its size ----

type Pt = [number, number];
const N_SIDE = 24;
const N_CORNER = 5;
const PIECE = N_SIDE + N_CORNER;
const N = 4 * PIECE;
const LEFT_SIDE = 3 * PIECE;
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
  cfg: Cfg;
  cord: Cord;
  // the cut: the card's outline, the window's, the dot's; the line is drawn a little inside the window's
  A: Pt[];
  B: Pt[];
  C: Pt[];
  LB: Pt[];
  cx: number;
  cy: number;
  k0: number;
  dist: number[];
  svg: SVGSVGElement;
  paths: SVGPathElement[];
  lead: SVGPathElement;
  leadLen: number;
  head: SVGCircleElement;
  headGlow: SVGCircleElement;
  dots: { k: number; el: SVGCircleElement }[];
  node: Pt | null;
  // the hole in the cut where the card still stands (1 whole, 0 closed)
  h: number;
  hole: { from: number; to: number; t0: number; ms: number } | null;
  holeFor: boolean;
  // the thread from the dot: how much of it is drawn, and from which end
  lead_p: number;
  lead_from: 'dot' | 'card';
  leadRun: { t0: number; ms: number; from: 'dot' | 'card' } | null;
  mode: 'in' | 'out';
  kind: Exit | 'in';
  t: number; // since this mode began (ms)
  last: number;
  raf: number;
  aimed: boolean;
  gathered: number; // when the string reached its goal, or -1
  extras: HTMLElement[];
  anims: Animation[];
  resolve: () => void;
  cut: boolean;
};

let active: Live | null = null;
const stats = (ms: number) => {
  const w = window as unknown as { __lineMs?: number[] };
  w.__lineMs?.push(ms);
};

function nodeOf(): Pt | null {
  const n = document.querySelector('.route-wrap .rnode');
  if (!n) return null;
  const b = rectOf(n);
  return [(b.l + b.r) / 2, (b.t + b.b) / 2];
}

function colorOf(kind: Exit | 'in'): string {
  const s = getComputedStyle(document.documentElement);
  const v = (
    kind === 'sendback' ? s.getPropertyValue('--warn') : s.getPropertyValue('--you')
  ).trim();
  return v || 'currentColor';
}

function build(
  root: HTMLElement,
  card: R,
  radius: number,
  concept: Concept,
  q0: number,
  kind: Exit | 'in',
  to: R | null,
): Live {
  const cfg = CONCEPTS[concept];
  const W = innerWidth;
  const H = innerHeight;
  const A = ringOf(card, radius);
  const B = ringOf({ l: -3, t: -3, r: W + 3, b: H + 3 }, 0);
  const LB = ringOf({ l: 9, t: 9, r: W - 9, b: H - 9 }, 18);
  const node = nodeOf();
  const t = to ?? card;
  const C_ = circleOf((t.l + t.r) / 2, (t.t + t.b) / 2, 7);
  const k0 = Math.floor(N_SIDE / 2);
  const cx = (card.l + card.r) / 2;
  const cy = (card.t + card.b) / 2;
  // How far each sample is in the wave: from where the thread reaches the card, or from the top.
  const ys = B.map((p) => p[1]);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const dist = Array.from({ length: N }, (_, k) =>
    cfg.order === 'height'
      ? clamp((at(B, k)[1] - y0) / (y1 - y0 || 1))
      : Math.min(Math.abs(k - k0), N - Math.abs(k - k0)) / (N / 2),
  );
  const cord = new Cord(0, (N - 1) * P.step, q0);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', `rv-line${kind === 'sendback' ? ' warn' : ''}`);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', String(W));
  svg.setAttribute('height', String(H));
  svg.innerHTML =
    '<path class="g3"/><path class="g2"/><path class="ring"/>' +
    '<path class="lead-g"/><path class="lead"/>' +
    '<circle class="hg" r="11"/><circle class="hc" r="3.2"/><g class="dots"></g>';
  svg.style.setProperty('--core', `${cfg.core}px`);
  svg.style.setProperty('--glow', String(cfg.glow));
  svg.style.color = colorOf(kind);
  document.body.appendChild(svg);
  const paths = [...svg.querySelectorAll<SVGPathElement>('.g3, .g2, .ring')];
  const lead = svg.querySelector('.lead') as SVGPathElement;
  const leadGlow = svg.querySelector('.lead-g') as SVGPathElement;
  // The thread: from the dot (or the top of the window, when the route is out of sight) to where the
  // wave starts on the card, leaving the dot downward and arriving from above.
  let leadLen = 0;
  if (cfg.leader) {
    const o = at(A, k0);
    const from: Pt = node && node[1] > 0 ? node : [node?.[0] ?? o[0], -24];
    const dy = o[1] - from[1];
    const d = `M${from[0]} ${from[1]}C${from[0]} ${from[1] + dy * 0.6} ${o[0]} ${o[1] - dy * 0.5} ${o[0]} ${o[1]}`;
    lead.setAttribute('d', d);
    leadGlow.setAttribute('d', d);
    leadLen = lead.getTotalLength();
    for (const p of [lead, leadGlow]) p.style.strokeDasharray = `${leadLen} ${leadLen}`;
  }
  // The files, as dots on the line where the rail's rows are.
  const dots: Live['dots'] = [];
  if (cfg.dots) {
    const rows = [...root.querySelectorAll<HTMLElement>('.rv-rail .rv-row')];
    const g = svg.querySelector('.dots') as SVGGElement;
    const top = 9 + 18;
    const span = H - 18 - 2 * 18;
    for (const row of rows) {
      const b = rectOf(row);
      const y = (b.t + b.b) / 2;
      if (y < 0 || y > H) continue;
      const i = clamp(Math.round(((H - 27 - y) / span) * N_SIDE), 0, N_SIDE - 1);
      const el = document.createElementNS(NS, 'circle');
      el.setAttribute('r', '3.6');
      el.style.opacity = '0';
      g.appendChild(el);
      dots.push({ k: LEFT_SIDE + i, el });
    }
    void top;
  }
  const S: Live = {
    root,
    cfg,
    cord,
    A,
    B,
    C: C_,
    LB,
    cx,
    cy,
    k0,
    dist,
    svg,
    paths,
    lead,
    leadLen,
    head: svg.querySelector('.hc') as SVGCircleElement,
    headGlow: svg.querySelector('.hg') as SVGCircleElement,
    dots,
    node,
    h: 1,
    hole: null,
    holeFor: true,
    lead_p: 0,
    lead_from: 'dot',
    leadRun: null,
    mode: 'in',
    kind,
    t: 0,
    last: performance.now(),
    raf: 0,
    aimed: false,
    gathered: -1,
    extras: [svg as unknown as HTMLElement],
    anims: [],
    resolve: () => undefined,
    cut: true,
  };
  return S;
}

const delayOf = (S: Live, flip: boolean) => (y: number) => {
  const d = S.dist[Math.round(y / P.step)] ?? 0;
  return S.cfg.delay * clamp(flip ? 1 - d : d) ** P.curve;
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

function draw(S: Live) {
  const t0 = performance.now();
  const cut: Pt[] = new Array(N);
  const line: Pt[] = new Array(N);
  for (let k = 0; k < N; k++) {
    const q = S.cord.q[k] ?? 0;
    cut[k] = place(S, k, q, false);
    line[k] = place(S, k, q, true);
  }
  const d = dOf(line);
  for (const p of S.paths) p.setAttribute('d', d);
  if (S.cut) {
    let hole = '';
    if (S.h > 0.003) {
      hole = dOf(S.A.map((p): Pt => [S.cx + (p[0] - S.cx) * S.h, S.cy + (p[1] - S.cy) * S.h]));
    }
    S.root.style.clipPath = `path(evenodd, "${dOf(cut)}${hole}")`;
  }
  // the thread and its head
  if (S.cfg.leader && S.leadLen > 0) {
    const p = clamp(S.lead_p);
    const from = S.lead_from;
    const off = from === 'dot' ? S.leadLen * (1 - p) : -S.leadLen * (1 - p);
    S.lead.style.strokeDashoffset = String(off);
    (S.svg.querySelector('.lead-g') as SVGPathElement).style.strokeDashoffset = String(off);
    const len = from === 'dot' ? S.leadLen * p : S.leadLen * (1 - p);
    const hp = p > 0.001 && p < 0.999 ? S.lead.getPointAtLength(len) : null;
    for (const h of [S.head, S.headGlow]) {
      if (hp) {
        h.setAttribute('cx', hp.x.toFixed(1));
        h.setAttribute('cy', hp.y.toFixed(1));
        h.style.opacity = h === S.head ? '1' : '0.32';
      } else h.style.opacity = '0';
    }
  }
  // the files
  for (const dot of S.dots) {
    const q = S.cord.q[dot.k] ?? 0;
    const s = clamp((q - 0.78) / 0.22);
    const p = at(line, dot.k);
    dot.el.setAttribute('cx', p[0].toFixed(1));
    dot.el.setAttribute('cy', p[1].toFixed(1));
    dot.el.style.opacity = String(s);
    dot.el.setAttribute('r', (3.6 * (0.4 + 0.6 * s)).toFixed(2));
  }
  stats(performance.now() - t0);
}

const minQ = (S: Live): number => {
  let m = 9;
  for (let k = 0; k < N; k++) m = Math.min(m, S.cord.q[k] ?? 0);
  return m;
};
const maxQ = (S: Live): number => {
  let m = -9;
  for (let k = 0; k < N; k++) m = Math.max(m, S.cord.q[k] ?? 0);
  return m;
};

// ---- the clock ----

function step(S: Live, now: number) {
  S.raf = 0;
  const dt = Math.min(48, now - S.last);
  S.last = now;
  S.t += dt;
  // the thread
  if (S.leadRun) {
    const p = clamp((S.t - S.leadRun.t0) / S.leadRun.ms);
    S.lead_p = F.ink(p);
    S.lead_from = S.leadRun.from;
    if (p >= 1) S.leadRun = null;
  }
  // the hole where the card stands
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
  if (!S.aimed && S.t >= S.cfg.ringAt) {
    S.aimed = true;
    S.cord.aim(1, delayOf(S, false));
    S.root.style.visibility = '';
  }
  if (S.aimed && !S.hole && S.h > 0.999 && minQ(S) > 0.9)
    S.hole = { from: 1, to: 0, t0: S.t, ms: 320 };
  if (S.aimed && S.h <= 0.003 && !S.hole && S.cord.settled()) finishIn(S);
}

function stepOut(S: Live) {
  const toDot = S.kind === 'approve' || S.kind === 'sendback';
  const goal = toDot ? 2 : 0;
  if (!S.aimed && S.t >= (S.holeFor ? 110 : 0)) {
    S.aimed = true;
    S.cord.aim(goal, delayOf(S, true));
  }
  if (S.aimed && S.gathered < 0) {
    const arrived = toDot ? minQ(S) > 1.94 : maxQ(S) < 0.06;
    if (arrived && S.cord.settled()) {
      S.gathered = S.t;
      S.root.style.visibility = 'hidden';
      S.root.style.clipPath = 'path(evenodd, "M0 0")';
      S.cut = false;
      // the thread runs from the card up to its dot
      if (!toDot && S.cfg.leader && S.leadLen > 0) S.leadRun = { t0: S.t, ms: 300, from: 'card' };
    }
  }
  if (S.gathered >= 0 && !S.leadRun && S.t - S.gathered > (S.cfg.leader && !toDot ? 40 : 0))
    finishOut(S);
}

function stop(S: Live) {
  if (S.raf) cancelAnimationFrame(S.raf);
  S.raf = 0;
}

function finishIn(S: Live) {
  stop(S);
  S.root.style.clipPath = '';
  S.root.style.willChange = '';
  S.cut = false;
  const svg = S.svg;
  const fade = svg.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 460,
    easing: C.drift,
    fill: 'forwards',
  });
  void fade.finished.then(() => svg.remove());
  for (const e of S.extras) if (e !== (svg as unknown as HTMLElement)) e.remove();
  if (active === S) active = null;
  S.resolve();
}

function finishOut(S: Live) {
  stop(S);
  const svg = S.svg;
  const toDot = S.kind === 'approve' || S.kind === 'sendback';
  if (S.kind === 'discard') {
    // the line lets go: it opens a little round the card and fades
    svg.style.transformOrigin = `${S.cx}px ${S.cy}px`;
    const a = svg.animate(
      [
        { opacity: 1, transform: 'scale(1)' },
        { opacity: 0, transform: 'scale(1.07)' },
      ],
      { duration: 720, easing: C.settle, fill: 'forwards' },
    );
    void a.finished.then(() => svg.remove());
  } else {
    const a = svg.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: toDot ? 220 : 260,
      easing: C.drift,
      fill: 'forwards',
    });
    void a.finished.then(() => svg.remove());
  }
  for (const e of S.extras) if (e !== (svg as unknown as HTMLElement)) e.remove();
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
  if (active === S) active = null;
  S.resolve();
}

// ---- the way in ----

export function enter(root: HTMLElement, o: Origin | null): Run {
  const concept = conceptOf() ?? 'contorno';
  let S: Live | null = null;
  let live = true;
  const cancel = () => {
    live = false;
    if (S) teardown(S);
  };
  const run = async (): Promise<void> => {
    const card = o?.el.isConnected ? visible(o.el) : null;
    if (!o || !card || gone(card)) {
      root.animate(
        [
          { opacity: 0, transform: 'translateY(16px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 420, easing: C.settle, fill: 'backwards' },
      );
      return;
    }
    root.style.visibility = 'hidden';
    // The picture the review opens on is decoded before anything moves, so no frame of it is spent
    // while the line runs.
    const stage = await waitFor(() => {
      const s = stageImage(root);
      return s && s.naturalWidth > 0 ? s : null;
    }, 10);
    if (stage) await Promise.race([stage.decode().catch(() => undefined), sleep(200)]);
    if (!live) return;
    const s = build(root, card, radiusOf(o.el), concept, 0, 'in', null);
    S = s;
    s.cut = true;
    root.style.willChange = 'clip-path';
    // empty at first: the card's outline with the card's own hole in it
    draw(s);
    if (s.cfg.leader && s.leadLen > 0) s.leadRun = { t0: 0, ms: s.cfg.leadMs, from: 'dot' };
    // the chrome arrives after the line, part by part
    for (const p of partsOf(root))
      s.anims.push(
        p.el.animate(
          [
            { opacity: 0, transform: p.shift },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 420, delay: p.delay + s.cfg.ringAt + 120, easing: C.settle, fill: 'both' },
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
    // the root shows once the wave has begun (it is cut to nothing until then)
    if (s.cfg.ringAt === 0) root.style.visibility = '';
    await start(s);
  };
  const done = run().then(() => {
    if (S) for (const a of S.anims) a.cancel();
  });
  return { done, cancel };
}

const sleep = (ms: number) => new Promise<void>((go) => window.setTimeout(go, ms));

// ---- the way out ----

export function leave(
  root: HTMLElement,
  o: Origin | null,
  kind: Exit,
  ask: { notes?: number } = {},
): Leave {
  const concept = conceptOf() ?? 'contorno';
  const toDot = kind === 'approve' || kind === 'sendback';
  root.style.pointerEvents = 'none';
  if (toDot) bringRoute();
  if (!toDot && o)
    for (const [s, top] of o.scrolls)
      if (s.isConnected && Math.abs(s.scrollTop - top) > 1) s.scrollTop = top;
  const card = toDot ? routeTarget() : o?.el.isConnected ? visible(o.el) : null;
  const where = card && !gone(card) ? card : screen();
  const radius = toDot ? 20 : o ? radiusOf(o.el) : 12;
  const parts = partsOf(root);
  let S: Live;
  const mid = active && active.root === root && active.mode === 'in' ? active : null;
  if (mid) {
    // Left in the middle of coming: the same string turns round from where it has got to.
    S = mid;
    stop(S);
    S.resolve();
    S.mode = 'out';
    S.kind = kind;
    S.t = 0;
    S.aimed = false;
    S.gathered = -1;
    S.hole = null;
    S.leadRun = null;
    S.cut = true;
    if (toDot) {
      S.C = circleOf((where.l + where.r) / 2, (where.t + where.b) / 2, 7);
      S.svg.style.color = colorOf(kind);
    }
  } else {
    S = build(root, where, radius, concept, 1, kind, toDot ? where : null);
    // build() made the card's outline from `where`; the string starts at the window
    S.mode = 'out';
    S.h = toDot || !o ? 0 : 0;
    S.cut = true;
    root.style.willChange = 'clip-path';
    S.hole = !toDot ? { from: 0, to: 1, t0: 0, ms: 260 } : null;
    draw(S);
  }
  S.holeFor = !toDot;
  if (!toDot && mid) S.hole = { from: S.h, to: 1, t0: 0, ms: 260 };
  if (toDot) S.h = 0;
  const anims = S.anims;
  parts.reverse().forEach((p, i) => {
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
  if (!dim.isConnected) document.body.insertBefore(dim, root);
  S.extras.push(dim);
  anims.push(
    dim.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 360,
      delay: 240,
      easing: C.drift,
      fill: 'forwards',
    }),
  );
  const landed = () => {
    if (!toDot && o) {
      if (ask.notes) addMark(o.el, ask.notes);
    }
  };
  const done = start(S).then(() => {
    landed();
    for (const a of S.anims) a.cancel();
    root.style.willChange = '';
  });
  return {
    done,
    cancel: () => teardown(S),
    revert: () => {
      // the page did not take the move: the string goes back to the window
      if (active !== S) return;
      stop(S);
      S.mode = 'in';
      S.t = 0;
      S.aimed = false;
      S.hole = null;
      S.cut = true;
      S.root.style.visibility = '';
      S.cord.aim(1, delayOf(S, false));
      S.aimed = true;
      for (const a of S.anims) a.reverse();
      root.style.pointerEvents = '';
      S.raf = requestAnimationFrame((n) => step(S, n));
    },
  };
}

// How long after it starts to leave the page is told of the move: the string is half way to the dot.
export const moveAfterMs = (kind: Exit): number =>
  reduced() ? 100 : kind === 'approve' || kind === 'sendback' ? 360 : 820;

// ---- what the move leaves on the route ----

const cssColor = (name: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'currentColor';

// The line flows on from the dot along the route the page draws: a string of the dot's last positions
// that undulates as it goes (the lanes' wobble), a glow at its head, two ripples where it lands and
// the step's name brightening. Read from the page's own traveller; with less motion nothing is added.
export function flowRoute(kind: 'approve' | 'sendback'): void {
  if (reduced()) return;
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
        ctx.lineWidth = width * (0.35 + 0.65 * b.a);
        ctx.beginPath();
        ctx.moveTo((a.x - box.l) * dpr, (a.y - box.t) * dpr);
        ctx.lineTo((b.x - box.l) * dpr, (b.y - box.t) * dpr);
        ctx.stroke();
      }
    }
    const head = out[out.length - 1];
    if (head && !over) {
      const g = ctx.createRadialGradient(
        (head.x - box.l) * dpr,
        (head.y - box.t) * dpr,
        0,
        (head.x - box.l) * dpr,
        (head.y - box.t) * dpr,
        18 * dpr,
      );
      g.addColorStop(0, color);
      g.addColorStop(1, 'transparent');
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc((head.x - box.l) * dpr, (head.y - box.t) * dpr, 18 * dpr, 0, Math.PI * 2);
      ctx.fill();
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
      void a.finished.then(() => ring.remove());
    }
    const labels = [...wrap.querySelectorAll<SVGTextElement>('.rlab text')];
    const nearest = labels
      .map((l) => ({ l, d: Math.abs((rectOf(l).l + rectOf(l).r) / 2 - cx) }))
      .sort((a, b) => a.d - b.d)[0]?.l;
    nearest?.animate(
      [{ fill: color, opacity: 1 }, { fill: color, opacity: 1, offset: 0.35 }, { opacity: 1 }],
      { duration: 1100, easing: C.drift },
    );
  };

  const tick = () => {
    const now = performance.now();
    const trav = wrap.querySelector('svg > g:not([class])[transform]');
    if (trav) {
      if (!riding) {
        riding = true;
        canvas = document.createElement('canvas');
        canvas.className = 'rv-trail';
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
    if (now - began < 2600) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
