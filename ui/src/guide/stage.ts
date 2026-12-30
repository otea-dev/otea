import { clamp as cl, F, lerp, sstep } from '../motion/curves.ts';
import { reduced } from '../motion/reduced.ts';

// The guide's stage (G1, «Foco»): what is drawn over the page while a moment is told. No outline: the
// tint opens in a soft pool round the thing and the thing lifts off the ground (in the dark it is lit,
// not only uncovered); the ground's own dots answer: from the assistant's mark a ring runs across the
// ground toward the thing and a pulse of light travels with it, the dots round the thing gather toward
// it and stay lit, a last ripple goes out from it, and the box blooms beside it. Closing is the same
// path back to the mark. One clock drives it all (`render(t)`); it runs for about 660 ms, a quarter
// of a second under reduced motion (a fade), and then nothing runs: no frame, no animation, no timer.
// Ported from the approved prototype (guia.js), with the page's own tokens read for its colours.

export const OPEN = 660;
export const OPEN_RM = 160;

export type Rect = {
  l: number;
  t: number;
  r: number;
  b: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
};

export type StageParts = {
  dim: HTMLCanvasElement;
  dots: HTMLCanvasElement;
  svg: SVGSVGElement;
  box: HTMLElement;
};

const mk = (l: number, t: number, r: number, b: number): Rect => ({
  l,
  t,
  r,
  b,
  w: r - l,
  h: b - t,
  cx: (l + r) / 2,
  cy: (t + b) / 2,
});

export function rectOf(els: readonly Element[]): Rect | null {
  let out: Rect | null = null;
  for (const e of els) {
    const b = e.getBoundingClientRect();
    if (b.width < 1 || b.height < 1) continue;
    out = out
      ? mk(
          Math.min(out.l, b.left),
          Math.min(out.t, b.top),
          Math.max(out.r, b.right),
          Math.max(out.b, b.bottom),
        )
      : mk(b.left, b.top, b.right, b.bottom);
  }
  return out;
}

const inflate = (r: Rect, p: number): Rect => ({
  ...mk(r.l - p, r.t - p, r.r + p, r.b + p),
  cx: r.cx,
  cy: r.cy,
});
const hit = (a: Rect, b: Rect) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
const hitAny = (r: Rect, list: readonly Rect[]) => list.some((x) => hit(r, x));

// The pieces of what is lit: each element's rectangle, those that lie close together made one (a row of
// buttons and the line under it), so a thing in two places is two pools of light.
export function piecesOf(els: readonly Element[]): Rect[] {
  let list: Rect[] = [];
  for (const e of els) {
    const r = rectOf([e]);
    if (r) list.push(r);
  }
  for (let again = true; again; ) {
    again = false;
    outer: for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (a && b && hit(inflate(a, 26), b)) {
          const m = mk(
            Math.min(a.l, b.l),
            Math.min(a.t, b.t),
            Math.max(a.r, b.r),
            Math.max(a.b, b.b),
          );
          list = list.filter((_, k) => k !== i && k !== j);
          list.push(m);
          again = true;
          break outer;
        }
      }
    }
  }
  return list;
}

// The mark the guide comes from: the assistant's, where it stands on this page (never the box's own).
export function markOrigin(): { x: number; y: number; r: number } | null {
  for (const el of document.querySelectorAll('[data-mark="assistant"]')) {
    if (el.closest('.gd')) continue;
    const b = el.getBoundingClientRect();
    if (b.width > 4 && b.right > 0 && b.left < innerWidth && b.bottom > 0 && b.top < innerHeight)
      return { x: b.left + b.width / 2, y: b.top + b.height / 2, r: b.width / 2 };
  }
  return null;
}

const WIDTHS = [360, 332, 304];

export type Side = 'right' | 'left' | 'below' | 'above' | 'top' | 'foot';
export type Place = { x: number; y: number; w: number; h: number; side: Side; fit: boolean };

// The box's place. Desk: beside the thing, never over it, the mark or the page's edge. Phone: just under
// or over the thing, else at the foot or the top.
export function placeBox(
  tr: Rect,
  pieces: readonly Rect[],
  phone: boolean,
  box: HTMLElement,
): Place {
  const M = 16;
  const W = innerWidth;
  const H = innerHeight;
  const setW = (w: number) => {
    box.style.width = `${w}px`;
    return { w: box.offsetWidth, h: box.offsetHeight };
  };
  const rectIf = (sel: string): DOMRect | null => {
    const el = document.querySelector(sel);
    const r = el?.getBoundingClientRect();
    return r && r.width > 0 && r.height > 0 ? r : null;
  };
  if (phone) {
    const { w, h } = setW(Math.min(WIDTHS[0] ?? 360, W - 24));
    const bar = rectIf('.tabbar');
    const barTop = bar ? bar.top : H;
    const top = rectIf('.topbar');
    const lo = (top ? top.bottom : 0) + 8;
    // A thing that stands in the bar itself (its tab) has the box right over it, not over the bar.
    const hi = tr.t >= barTop - 6 ? tr.t - 10 : barTop - 8;
    const x = Math.round((W - w) / 2);
    const keep = pieces.map((p) => inflate(p, 12));
    const mid = (lo + hi) / 2;
    const under = { side: 'below' as Side, y: tr.b + 14 };
    const above = { side: 'above' as Side, y: tr.t - 14 - h };
    const foot = { side: 'foot' as Side, y: hi - h };
    const top0 = { side: 'top' as Side, y: lo };
    const order = tr.cy < mid ? [under, above, foot, top0] : [above, under, top0, foot];
    const at = (c: { y: number }) => mk(x, c.y, x + w, c.y + h);
    const ok = (c: { y: number }) => c.y >= lo - 0.5 && c.y + h <= hi + 0.5 && !hitAny(at(c), keep);
    const best = order.find(ok) ?? order.find((c) => !hitAny(at(c), keep)) ?? foot;
    // Where nothing fits, never past the window: a little over the thing's edge is read, a box cut is not.
    const y = Math.round(cl(best.y, 8, Math.max(8, H - 8 - h)));
    return { x, y, w, h, side: best.side, fit: ok(best) };
  }
  const keep = pieces.map((p) => inflate(p, 14));
  const ask = rectIf('.ask-btn');
  const mo = markOrigin();
  const apart: Rect[] = [];
  if (ask) apart.push(inflate(mk(ask.left, ask.top, ask.right, ask.bottom), 10));
  if (mo) apart.push(inflate(mk(mo.x - mo.r, mo.y - mo.r, mo.x + mo.r, mo.y + mo.r), 10));
  const topbar = rectIf('.topbar');
  const top0 = topbar ? topbar.bottom + 12 : M;
  for (const gap of [34, 22]) {
    for (const cw of WIDTHS) {
      const { w, h } = setW(cw);
      const clampX = (x: number) => cl(x, M, W - M - w);
      const clampY = (y: number) => cl(y, top0, H - M - h);
      const cands: { side: Side; x: number; y: number }[] = [
        { side: 'right', x: tr.r + gap, y: clampY(tr.cy - h / 2) },
        { side: 'left', x: tr.l - gap - w, y: clampY(tr.cy - h / 2) },
        { side: 'below', x: clampX(tr.cx - w / 2), y: tr.b + gap },
        { side: 'above', x: clampX(tr.cx - w / 2), y: tr.t - gap - h },
      ];
      const ok = (c: { x: number; y: number }) => {
        const r = mk(c.x, c.y, c.x + w, c.y + h);
        return (
          c.x >= M - 0.5 &&
          c.x + w <= W - M + 0.5 &&
          c.y >= top0 - 0.5 &&
          c.y + h <= H - M + 0.5 &&
          !hitAny(r, keep) &&
          !hitAny(r, apart)
        );
      };
      const dist = (c: { x: number; y: number }) =>
        Math.hypot(c.x + w / 2 - tr.cx, c.y + h / 2 - tr.cy);
      const good = cands.filter(ok).sort((a, b) => dist(a) - dist(b))[0];
      if (good)
        return { x: Math.round(good.x), y: Math.round(good.y), w, h, side: good.side, fit: true };
    }
  }
  // No side fits: the free spot nearest to the thing.
  const { w, h } = setW(WIDTHS[2] ?? 304);
  let found: { x: number; y: number; d: number } | null = null;
  for (let y = top0; y <= H - M - h; y += 16) {
    for (let x = M; x <= W - M - w; x += 16) {
      const r = mk(x, y, x + w, y + h);
      if (hitAny(r, keep) || hitAny(r, apart)) continue;
      const d = Math.hypot(x + w / 2 - tr.cx, y + h / 2 - tr.cy);
      if (!found || d < found.d) found = { x, y, d };
    }
  }
  if (found)
    return {
      x: found.x,
      y: found.y,
      w,
      h,
      side: found.x + w / 2 > tr.cx ? 'right' : 'left',
      fit: true,
    };
  // Nothing fits (a narrow window, a large zoom): in the window, whatever it covers.
  return {
    x: Math.round(cl(tr.r + 22, M, Math.max(M, W - M - w))),
    y: Math.round(cl(top0, M, Math.max(M, H - M - h))),
    w,
    h,
    side: 'right',
    fit: false,
  };
}

type Ground = { xs: number[]; ys: number[]; n: number };

const groundCache = new WeakMap<Element, boolean>();
const NOT_BARE =
  /^(IMG|CANVAS|BUTTON|INPUT|TEXTAREA|SELECT|VIDEO|SVG|PATH|CIRCLE|LINE|RECT|G|USE|I|A|LABEL|FIELDSET|LEGEND|P|SPAN|H1|H2|H3|H4|LI|UL|OL|SMALL|B|EM|CODE|PRE)$/i;

// Whether the element under a dot is bare ground (so the dot may answer), not a control or a card.
function bare(el: Element | null): boolean {
  if (!el) return false;
  const known = groundCache.get(el);
  if (known !== undefined) return known;
  let v = false;
  if (!NOT_BARE.test(el.tagName)) {
    const cs = getComputedStyle(el);
    const clear = (c: string) => c === 'rgba(0, 0, 0, 0)' || c === 'transparent';
    const text = [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
    v =
      !text &&
      clear(cs.backgroundColor) &&
      cs.backgroundImage === 'none' &&
      cs.boxShadow === 'none' &&
      ['Top', 'Right', 'Bottom', 'Left'].every(
        (s) => Number.parseFloat(cs.getPropertyValue(`border-${s.toLowerCase()}-width`)) === 0,
      );
  }
  groundCache.set(el, v);
  return v;
}

// The dots the guide may touch: those of the ground that lie near the thing or in the cone from the
// mark to it, tested once when the guide opens (never while it moves).
function readGround(
  holes: readonly Rect[],
  O: { x: number; y: number },
  C: { x: number; y: number },
): Ground | null {
  const main = document.querySelector('.main');
  if (!main) return null;
  const mb = main.getBoundingClientRect();
  const cs = getComputedStyle(main);
  if (cs.backgroundImage === 'none') return null;
  const ox = mb.left + Number.parseFloat(cs.borderLeftWidth || '0');
  const oy = mb.top + Number.parseFloat(cs.borderTopWidth || '0');
  const STEP = 22;
  const R = 270;
  const dir = Math.atan2(C.y - O.y, C.x - O.x);
  const Dc = Math.hypot(C.x - O.x, C.y - O.y);
  const xs: number[] = [];
  const ys: number[] = [];
  const near = holes.map((h) => ({ l: h.l - R, r: h.r + R, t: h.t - R, b: h.b + R }));
  const fromX = Math.ceil((mb.left - ox) / STEP);
  const fromY = Math.ceil((mb.top - oy) / STEP);
  for (let j = fromY; oy + j * STEP < mb.bottom; j++) {
    const y = oy + j * STEP;
    for (let i = fromX; ox + i * STEP < mb.right; i++) {
      const x = ox + i * STEP;
      let want = near.some((n) => x >= n.l && x <= n.r && y >= n.t && y <= n.b);
      if (!want && Dc > 40 && Math.hypot(x - O.x, y - O.y) <= Dc + 40) {
        let a = Math.atan2(y - O.y, x - O.x) - dir;
        a = Math.atan2(Math.sin(a), Math.cos(a));
        want = Math.abs(a) < 0.95;
      }
      if (!want) continue;
      if (holes.some((h) => x > h.l && x < h.r && y > h.t && y < h.b)) continue;
      if (!bare(document.elementFromPoint(x, y))) continue;
      xs.push(x);
      ys.push(y);
    }
  }
  return { xs, ys, n: xs.length };
}

type Layout = {
  box: Place;
  mark: { x: number; y: number; r: number } | null;
  O: { x: number; y: number };
  C: { x: number; y: number };
  c1: { x: number; y: number };
  c2: { x: number; y: number };
  dist: number;
  holes: Rect[];
  br: number;
  tr: Rect;
  radius: string;
};

const bez = (g: Layout, s: number) => {
  const u = 1 - s;
  return {
    x: u * u * u * g.O.x + 3 * u * u * s * g.c1.x + 3 * u * s * s * g.c2.x + s * s * s * g.C.x,
    y: u * u * u * g.O.y + 3 * u * u * s * g.c1.y + 3 * u * s * s * g.c2.y + s * s * s * g.C.y,
  };
};

// The point of the box's edge that faces the thing, where it blooms from.
function bloomOrigin(g: Layout): { x: number; y: number } {
  const b = g.box;
  const hx = cl(g.tr.cx, b.x, b.x + b.w);
  const hy = cl(g.tr.cy, b.y, b.y + b.h);
  if (b.side === 'right') return { x: 0, y: hy - b.y };
  if (b.side === 'left') return { x: b.w, y: hy - b.y };
  if (b.side === 'below' || b.side === 'top') return { x: hx - b.x, y: 0 };
  return { x: hx - b.x, y: b.h };
}

export type Stage = {
  // Opens the stage over `els`: lays it out, draws the first frame and runs the opening.
  open(els: readonly HTMLElement[], phone: boolean): Promise<void>;
  // Runs the closing and clears everything it drew.
  close(): Promise<void>;
  // The thing moved or the window changed: lays out again and draws once.
  // `force`: the look changed (language, theme), so the box is measured and the colours read again.
  relayout(els: readonly HTMLElement[], force?: boolean): void;
  // Draws the stage at once, opened (a still: no frame runs).
  settle(): void;
  readonly running: boolean;
  readonly place: Place | null;
  destroy(): void;
};

export function createStage(parts: StageParts): Stage {
  const { dim, dots, svg, box } = parts;
  const q = (sel: string) => svg.querySelector<SVGElement>(sel);
  const ripple = q('.gd-ripple');
  const ripple2 = q('.gd-ripple2');
  const orbit = q('.gd-orbit');
  const halo = q('.gd-orbit-halo');
  const trails = [...svg.querySelectorAll<SVGPathElement>('.gd-trail')];
  const colours = { dim: '', dot: '', lit: '', violet: '', shadow: '', glow: '', lift: '' };
  const probe = document.createElement('i');
  probe.style.cssText =
    'position:fixed;left:-9px;top:-9px;width:1px;height:1px;pointer-events:none;visibility:hidden';
  svg.parentElement?.appendChild(probe);
  const read = (value: string) => {
    probe.style.background = 'none';
    probe.style.backgroundColor = value;
    return getComputedStyle(probe).backgroundColor;
  };
  const readColours = () => {
    colours.dim = read('var(--gd-dim)');
    colours.dot = read('var(--dot)');
    colours.lit = read('var(--gd-dot-lit)');
    colours.violet = read('var(--assistant)');
    colours.shadow = read('var(--shadow)');
    colours.glow = read('var(--gd-glow)');
    colours.lift = read('var(--gd-lift)');
  };

  let t = 0;
  let goal = 0;
  let last = 0;
  let raf = 0;
  let layout: Layout | null = null;
  let ground: Ground | null = null;
  let done: (() => void) | null = null;
  let phone = false;
  let dead = false;
  let els: readonly HTMLElement[] = [];

  const span = () => (reduced() ? OPEN_RM : OPEN);

  const sizeCanvas = (c: HTMLCanvasElement, w: number, h: number, scale: number) => {
    const k = `${w}x${h}x${scale}`;
    if (c.dataset.k !== k) {
      c.width = Math.round(w * scale);
      c.height = Math.round(h * scale);
      c.dataset.k = k;
    }
  };

  function makeLayout(tr: Rect, radius: string): Layout {
    const origin = markOrigin();
    const pieces = piecesOf(els);
    const pl = placeBox(tr, pieces, phone, box);
    const pad = 6;
    const holes = pieces.map((p) => inflate(p, pad));
    const O = origin ?? { x: tr.cx, y: tr.cy + Math.max(innerHeight, 400) };
    const reach = (h: Rect) => Math.hypot(cl(O.x, h.l, h.r) - O.x, cl(O.y, h.t, h.b) - O.y);
    const hole = holes.slice().sort((a, b) => reach(a) - reach(b))[0] ?? inflate(tr, pad);
    const C = { x: cl(O.x, hole.l, hole.r), y: cl(O.y, hole.t, hole.b) };
    if (C.x > hole.l && C.x < hole.r && C.y > hole.t && C.y < hole.b) {
      // The mark is inside the thing's box: land on its middle.
      C.x = hole.cx;
      C.y = hole.cy;
    }
    const br = Math.min(
      Number.parseFloat(radius) + pad || 10,
      18,
      Math.min(...holes.map((h) => h.h)) / 2,
    );
    const dx = C.x - O.x;
    const dy = C.y - O.y;
    const len = Math.hypot(dx, dy) || 1;
    const bend = Math.min(90, len * 0.2) * (dx * dy >= 0 ? 1 : -1);
    const nx = -dy / len;
    const ny = dx / len;
    return {
      box: pl,
      mark: origin,
      O,
      C,
      c1: { x: O.x + dx * 0.18 + nx * bend, y: O.y + dy * 0.18 + ny * bend },
      c2: { x: O.x + dx * 0.72 + nx * bend * 0.55, y: O.y + dy * 0.72 + ny * bend * 0.55 },
      dist: Math.hypot(dx, dy),
      holes,
      br,
      tr,
      radius,
    };
  }

  function render() {
    const g = layout;
    if (!g) return;
    const rm = reduced();
    const k = rm ? cl(t / OPEN_RM) : 0;
    const e = rm ? F.drift(k) : 0;
    const p = {
      dim: rm ? e : F.drift(cl(t / 300)),
      pool: rm ? 1 : F.glide(cl((t - 170) / 420)),
      lift: rm ? e : F.drift(cl((t - 230) / 380)),
      mark: rm ? 0 : cl(t / 300),
      pulse: rm ? 0 : F.ink(cl((t - 30) / 330)),
      gather: rm ? e : F.drift(cl((t - 290) / 360)),
      out: rm ? 0 : cl((t - 330) / 330),
      box: rm ? e : F.settle(cl((t - 300) / 330)),
      boxO: rm ? e : F.drift(cl((t - 300) / 120)),
    };
    const b = g.box;
    const ia = rm ? 0 : 330;
    const step = rm ? 0 : 24;
    const dur = 170;
    const heads = [...box.querySelectorAll<HTMLElement>('[data-part]')];
    heads.forEach((el, i) => {
      const slot = Number(el.dataset.part) || i;
      const v = rm ? e : F.drift(cl((t - (ia + step * slot)) / dur));
      el.style.opacity = String(v);
      el.style.transform = rm ? '' : `translateY(${(1 - v) * 4}px)`;
    });
    box.style.opacity = String(p.boxO);
    const s = rm ? 1 : 0.94 + 0.06 * p.box;
    const bo = bloomOrigin(g);
    box.style.transformOrigin = `${bo.x}px ${bo.y}px`;
    box.style.transform = `translate(${b.x}px, ${b.y}px) scale(${s})`;
    drawField(g, p);
    drawLight(g, p, rm);
  }

  type P = {
    dim: number;
    pool: number;
    lift: number;
    mark: number;
    pulse: number;
    gather: number;
    out: number;
    box: number;
    boxO: number;
  };

  function drawField(g: Layout, p: P) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = innerWidth;
    const H = innerHeight;
    const dark =
      document.documentElement.dataset.theme === 'dark' ||
      (document.documentElement.dataset.theme !== 'light' &&
        matchMedia('(prefers-color-scheme: dark)').matches);
    const scale = Math.min(1, dpr) * 0.5;
    sizeCanvas(dim, W, H, scale);
    const ctx = dim.getContext('2d');
    if (!ctx) return;
    const rr = (x: number, y: number, w: number, h: number, r: number) => {
      if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
      else ctx.rect(x, y, w, h);
    };
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.globalAlpha = (dark ? 0.54 : 0.5) * p.dim;
    ctx.fillStyle = colours.dim;
    ctx.fillRect(0, 0, W, H);
    // The holes: the pool round each piece of the thing (soft), and a small one for the mark.
    const { holes, br } = g;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    const soft = 8 + 26 * p.pool;
    ctx.filter = `blur(${soft * 0.5}px)`;
    const grow = soft * 0.4 + 4 + 14 * p.pool;
    ctx.beginPath();
    for (const h of holes)
      rr(h.l - grow * 0.5, h.t - grow * 0.5, h.w + grow, h.h + grow, br + grow * 0.5);
    if (g.mark) {
      const r = g.mark.r + 8;
      ctx.moveTo(g.mark.x + r, g.mark.y);
      ctx.arc(g.mark.x, g.mark.y, r, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.filter = 'none';
    ctx.globalCompositeOperation = 'source-over';
    // The lift: a light (dark) or a shadow (light) round the thing, outside it, and in the dark the
    // thing's own surface lifted a step.
    if (p.lift > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      for (const h of holes) rr(h.l, h.t, h.w, h.h, br);
      ctx.clip('evenodd');
      ctx.fillStyle = '#000';
      if (dark) {
        ctx.shadowColor = colours.glow;
        ctx.shadowBlur = 56 * scale;
        ctx.shadowOffsetY = 0;
        ctx.globalAlpha = 0.62 * p.lift;
      } else {
        ctx.shadowColor = colours.shadow;
        ctx.shadowBlur = 30 * scale;
        ctx.shadowOffsetY = 8 * scale;
        ctx.globalAlpha = p.lift;
      }
      for (let i = 0; i < 2; i++) {
        ctx.beginPath();
        for (const h of holes) rr(h.l, h.t, h.w, h.h, br);
        ctx.fill();
      }
      ctx.restore();
      if (dark) {
        ctx.globalAlpha = 0.07 * p.lift;
        ctx.fillStyle = colours.lift;
        ctx.beginPath();
        for (const h of holes) rr(h.l, h.t, h.w, h.h, br);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    // The ground's dots.
    sizeCanvas(dots, W, H, dpr);
    const d = dots.getContext('2d');
    if (!d) return;
    d.setTransform(dpr, 0, 0, dpr, 0, 0);
    d.clearRect(0, 0, W, H);
    const gr = ground;
    if (!gr || gr.n === 0) return;
    const { O, C } = g;
    const dir = Math.atan2(C.y - O.y, C.x - O.x);
    const Dc = Math.max(g.dist, 1);
    const WAVE = 58;
    const r1 = Dc * p.pulse;
    const front = p.pulse > 0 && p.pulse < 1;
    const R2 = 250;
    const r2 = R2 * F.drift(p.out);
    const Rg = 150;
    const dotR = 0.95;
    for (let i = 0; i < gr.n; i++) {
      const x = gr.xs[i] ?? 0;
      const y = gr.ys[i] ?? 0;
      let hx = 0;
      let hy = 0;
      let dH = 1e9;
      for (const h of holes) {
        const ax = cl(x, h.l, h.r) - x;
        const ay = cl(y, h.t, h.b) - y;
        const dd = Math.hypot(ax, ay);
        if (dd < dH) {
          dH = dd;
          hx = ax;
          hy = ay;
        }
      }
      let a1 = 0;
      let ox = 0;
      let oy = 0;
      if (front && Dc > 40) {
        const dO = Math.hypot(x - O.x, y - O.y);
        let ang = Math.atan2(y - O.y, x - O.x) - dir;
        ang = Math.atan2(Math.sin(ang), Math.cos(ang));
        const cone = 1 - sstep(cl((Math.abs(ang) - 0.4) / 0.5));
        const crest = Math.exp(-(((dO - r1) / WAVE) ** 2));
        const tail = 1 - sstep(cl((r1 - Dc * 0.88) / (Dc * 0.12 + 1)));
        a1 = crest * cone * tail;
        if (a1 > 0.01 && dO > 0) {
          ox += ((x - O.x) / dO) * 3.2 * a1;
          oy += ((y - O.y) / dO) * 3.2 * a1;
        }
      }
      let a2 = 0;
      if (p.out > 0 && p.out < 1) {
        const crest = Math.exp(-(((dH - r2) / 30) ** 2));
        a2 = crest * (1 - F.drift(p.out)) ** 0.8;
        if (a2 > 0.01 && dH > 0) {
          ox -= (hx / dH) * 2.6 * a2;
          oy -= (hy / dH) * 2.6 * a2;
        }
      }
      let aG = 0;
      if (p.gather > 0 && dH < Rg) {
        const f = 1 - sstep(cl(dH / Rg));
        aG = f * p.gather;
        if (dH > 0) {
          const pull = 6.5 * f * p.gather;
          ox += (hx / dH) * pull;
          oy += (hy / dH) * pull;
        }
      }
      const wv = Math.max(a1, a2);
      const A = Math.max(wv, aG * 0.8);
      if (A < 0.03) continue;
      const violet = wv > aG * 0.8;
      d.globalAlpha = cl(A * (violet ? 1 : 0.95), 0, 1);
      d.fillStyle = violet ? colours.violet : colours.lit;
      d.beginPath();
      d.arc(x + ox, y + oy, dotR + 1.55 * wv + 0.8 * aG, 0, Math.PI * 2);
      d.fill();
    }
    d.globalAlpha = 1;
  }

  // The light: the mark's ring, the pulse that crosses to the thing and the ripple where it lands.
  function drawLight(g: Layout, p: P, rm: boolean) {
    const all = [...trails, ripple, ripple2, orbit, halo].filter((x): x is SVGElement => !!x);
    for (const el of all) el.style.display = rm ? 'none' : '';
    if (rm || !ripple || !ripple2 || !orbit || !halo) return;
    const { O, C, mark } = g;
    if (mark && p.mark > 0 && p.mark < 1) {
      const v = F.drift(p.mark);
      ripple.setAttribute('cx', String(O.x));
      ripple.setAttribute('cy', String(O.y));
      ripple.setAttribute('r', String(mark.r + 4 + 22 * v));
      ripple.style.opacity = String(0.6 * (1 - v));
    } else ripple.style.opacity = '0';
    const head = p.pulse;
    if (head > 0 && head < 1) {
      const hp = bez(g, head);
      for (const el of [orbit, halo]) {
        el.setAttribute('cx', String(hp.x));
        el.setAttribute('cy', String(hp.y));
      }
      const fade = head > 0.9 ? 1 - (head - 0.9) / 0.1 : 1;
      orbit.style.opacity = String(fade);
      halo.style.opacity = String(0.38 * fade);
      const lens = [0.3, 0.19, 0.09];
      trails.forEach((tp, i) => {
        const from = Math.max(0, head - (lens[i] ?? 0.1));
        const pts: string[] = [];
        for (let j = 0; j <= 14; j++) {
          const q2 = bez(g, lerp(from, head, j / 14));
          pts.push(`${q2.x.toFixed(1)} ${q2.y.toFixed(1)}`);
        }
        tp.setAttribute('d', `M${pts.join('L')}`);
        tp.style.strokeWidth = String([2, 3.6, 5.4][i] ?? 3);
        tp.style.opacity = String(([0.3, 0.5, 0.78][i] ?? 0.5) * fade);
      });
    } else {
      orbit.style.opacity = '0';
      halo.style.opacity = '0';
      for (const tp of trails) tp.style.opacity = '0';
    }
    if (p.out > 0 && p.out < 1) {
      const v = F.drift(p.out);
      ripple2.setAttribute('cx', String(C.x));
      ripple2.setAttribute('cy', String(C.y));
      ripple2.setAttribute('r', String(10 + 64 * v));
      ripple2.style.opacity = String(0.55 * (1 - v));
    } else ripple2.style.opacity = '0';
  }

  const clear = () => {
    for (const c of [dim, dots]) c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    for (const el of svg.querySelectorAll<SVGElement>(
      '.gd-ripple,.gd-ripple2,.gd-orbit,.gd-orbit-halo,.gd-trail',
    ))
      el.style.opacity = '0';
  };

  function frame(now: number) {
    raf = 0;
    if (dead) return;
    const dt = last ? Math.min(64, now - last) : 16;
    last = now;
    if (t < goal) t = Math.min(goal, t + dt);
    else if (t > goal) t = Math.max(goal, t - dt);
    render();
    if (t !== goal) {
      raf = requestAnimationFrame(frame);
      return;
    }
    last = 0;
    if (goal === 0) clear();
    const d = done;
    done = null;
    d?.();
  }

  function go(to: number): Promise<void> {
    goal = to;
    return new Promise((resolve) => {
      const before = done;
      done = () => {
        before?.();
        resolve();
      };
      if (!raf) {
        last = 0;
        raf = requestAnimationFrame(frame);
      }
    });
  }

  // What a layout depends on: the rectangle of what is lit, the window, and how many things there are.
  let layoutKey = '';
  const keyOf = (list: readonly Element[]): string => {
    const r = rectOf(list);
    return r
      ? `${[r.l, r.t, r.r, r.b].map(Math.round).join(',')}|${innerWidth}x${innerHeight}|${list.length}`
      : '';
  };

  function build(): boolean {
    const tr = rectOf(els);
    if (!tr || !els[0]) return false;
    layoutKey = keyOf(els);
    layout = makeLayout(tr, getComputedStyle(els[0]).borderTopLeftRadius);
    ground = readGround(layout.holes, layout.O, layout.C);
    return true;
  }

  return {
    open(next, onPhone) {
      els = next;
      phone = onPhone;
      readColours();
      if (!build()) return Promise.resolve();
      t = 0;
      render();
      return go(span());
    },
    close() {
      if (!layout) return Promise.resolve();
      return go(0);
    },
    relayout(next, force = false) {
      els = next;
      // The page changes all the time (a clock, a list): only a thing that moved, a window that
      // changed or a look that was asked for lays out again. The ground is read once per layout.
      const k = keyOf(next);
      if (!force && k === layoutKey) return;
      if (force) readColours();
      if (!layout || !build()) return;
      render();
    },
    settle() {
      if (!layout) return;
      cancelAnimationFrame(raf);
      raf = 0;
      t = span();
      goal = t;
      render();
    },
    get running() {
      return raf !== 0;
    },
    get place() {
      return layout?.box ?? null;
    },
    destroy() {
      dead = true;
      cancelAnimationFrame(raf);
      raf = 0;
      probe.remove();
      clear();
      done?.();
      done = null;
    },
  };
}
