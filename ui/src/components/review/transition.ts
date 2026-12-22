import { C, clamp, linearOf } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import { T, Tt } from '../../motion/time.ts';

// How the review comes from where the person pressed and goes back to it (a prototype, harness only).
//
// The card they pressed is lifted, the page behind it recedes, and the card's own picture travels to
// where the stage will draw it while the review's surface grows out of the card; its chrome then
// arrives one part after another. Going back is the same path walked the other way, into the very
// card, at the place of the page where they were reading, and the card shows what was left on it.
// Approving or sending back folds the review into the route's dot, which the page's own drawing then
// moves (a light trail, a soft ripple where it lands, the step's name brightening). With less
// motion each is a 160 ms crossfade in place.
//
// Two looks (`window.__OTEA_MOTION__`): `bold` (springs with a little overshoot, the page recedes
// with a blur, a trail behind the dot) and `mid` (settled curves, the page recedes in scale only).
//
// FLIP, on every browser: the page under the review keeps running (the route's dot rides while the
// review leaves), which a View Transition's frozen snapshot of the page could not show. The moving
// parts are one picture (transform and clip-path on one layer), the review's own surface (clip-path)
// and a shadow that grows with it (transform); nothing else is laid out again while they go.

declare global {
  interface Window {
    __OTEA_MOTION__?: string;
  }
}

export type Look = 'bold' | 'mid';
export const lookOf = (): Look =>
  typeof window !== 'undefined' && window.__OTEA_MOTION__ === 'bold' ? 'bold' : 'mid';

export type Exit = 'back' | 'approve' | 'sendback' | 'discard';

export type Origin = {
  // The card that was pressed: what the review grows from and goes back into.
  el: HTMLElement;
  // The files the card stands for, by evidence id (none: the whole round).
  ids: number[];
  // Where the page was scrolled, to leave it there.
  scrolls: Array<[HTMLElement, number]>;
  at: number;
};

// ---- where it came from ----

const CARD = '.ev-stage, .p-shot, .p-cmp-open, button[data-ev-ids], [data-origin]';

const cardOf = (t: HTMLElement): HTMLElement =>
  t.closest<HTMLElement>(CARD) ??
  t.closest<HTMLElement>('.ev-module')?.querySelector<HTMLElement>(CARD) ??
  t.closest<HTMLElement>('button') ??
  t;

function scrollersOf(el: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (let e = el.parentElement; e; e = e.parentElement) {
    const o = getComputedStyle(e).overflowY;
    if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight) out.push(e);
  }
  return out;
}

let last: Origin | null = null;

function noteOrigin(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof HTMLElement) || target.closest('.rv, .rv-scrim')) return;
  const el = cardOf(target);
  const ids = (el.closest<HTMLElement>('[data-ev-ids]')?.dataset.evIds ?? '')
    .split(' ')
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0);
  last = {
    el,
    ids,
    scrolls: scrollersOf(el).map((s) => [s, s.scrollTop] as [HTMLElement, number]),
    at: performance.now(),
  };
}

// Every press is remembered a moment: the review that opens from it takes it.
if (typeof document !== 'undefined') document.addEventListener('click', noteOrigin, true);

export function takeOrigin(): Origin | null {
  const o = last;
  last = null;
  return o && performance.now() - o.at < 1500 ? o : null;
}

// ---- geometry ----

export type R = { l: number; t: number; r: number; b: number };

export const rectOf = (el: Element): R => {
  const b = el.getBoundingClientRect();
  return { l: b.left, t: b.top, r: b.right, b: b.bottom };
};
export const meet = (a: R, b: R): R => ({
  l: Math.max(a.l, b.l),
  t: Math.max(a.t, b.t),
  r: Math.min(a.r, b.r),
  b: Math.min(a.b, b.b),
});
export const gone = (a: R): boolean => a.r - a.l < 3 || a.b - a.t < 3;
export const screen = (): R => ({ l: 0, t: 0, r: innerWidth, b: innerHeight });

// What of an element can be seen: inside the window and inside every box it scrolls in.
export function visible(el: HTMLElement): R {
  let v = meet(rectOf(el), screen());
  for (const s of scrollersOf(el)) v = meet(v, rectOf(s));
  return v;
}

const clipOf = (r: R, radius: number): string =>
  `inset(${r.t}px ${innerWidth - r.r}px ${innerHeight - r.b}px ${r.l}px round ${radius}px)`;
const FULL = 'inset(0px 0px 0px 0px round 0px)';

export const radiusOf = (el: HTMLElement): number =>
  clamp(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 8, 4, 28);

// The picture as drawn inside its box (object-fit contain, cover or fill, centred).
function drawn(img: HTMLImageElement): R {
  const b = rectOf(img);
  const w = b.r - b.l;
  const h = b.b - b.t;
  const fit = getComputedStyle(img).objectFit;
  if (!img.naturalWidth || !img.naturalHeight || fit === 'fill' || fit === '') return b;
  const s =
    fit === 'cover'
      ? Math.max(w / img.naturalWidth, h / img.naturalHeight)
      : Math.min(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  const l = b.l + (w - dw) / 2;
  const t = b.t + (h - dh) / 2;
  return { l, t, r: l + dw, b: t + dh };
}

// The picture the review stands on, where its camera has put it
// (the one that is the card's own picture, when the stage shows two rounds side by side).
export const stageImage = (root: HTMLElement, same?: string): HTMLImageElement | null => {
  const all = [
    ...root.querySelectorAll<HTMLImageElement>(
      '.vw-pane .vw-world img, .rv-card[data-active="true"] .rv-card-img img',
    ),
  ];
  return (same ? all.find((i) => i.currentSrc === same) : all[0]) ?? null;
};

// The stage's own picture, which waits under the one that travels.
const unhide = (root: HTMLElement): void => {
  for (const e of root.querySelectorAll<HTMLElement>('[data-hero]')) delete e.dataset.hero;
};

const framesOf = (): Promise<void> => new Promise((go) => requestAnimationFrame(() => go()));

export async function waitFor<V>(find: () => V | null, frames = 26): Promise<V | null> {
  for (let i = 0; i < frames; i++) {
    const found = find();
    if (found) return found;
    await framesOf();
  }
  return find();
}

// ---- the curves ----

// A spring under-damped by `zeta`, settled by t = 1 (its envelope decays at 4.4 per unit): the little
// overshoot and settle, sampled into a linear() easing like the product's own curves.
function underdamped(zeta: number): (t: number) => number {
  const sigma = 4.4;
  const wd = (sigma * Math.sqrt(1 - zeta * zeta)) / zeta;
  const f = (t: number) =>
    1 - Math.exp(-sigma * t) * (Math.cos(wd * t) + (sigma / wd) * Math.sin(wd * t));
  const end = f(1);
  return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : f(t) / end);
}
const springs = new Map<number, string>();
const spring = (zeta: number): string => {
  let s = springs.get(zeta);
  if (!s) {
    s = linearOf(underdamped(zeta), 64);
    springs.set(zeta, s);
  }
  return s;
};

const feel = (look: Look) =>
  look === 'bold'
    ? {
        hero: spring(0.6),
        chrome: spring(0.7),
        lift: 1.035,
        recede: { scale: 0.972, blur: 3 },
        trail: true,
        fall: true,
      }
    : {
        hero: spring(0.75),
        chrome: C.settle,
        lift: 1,
        recede: { scale: 0.988, blur: 0 },
        trail: false,
        fall: false,
      };

// ---- the timings ----

// The surface takes longer the farther it has to go, on a square root, and never more than a breath
// (DESIGN: `Tt.morph` scaled to the settle of a surface, 440 ms, to a pane, 600 ms).
export const surfaceMs = (distance: number): number =>
  clamp(Math.round(0.78 * Tt.morph(distance)), 480, 600);
const FOLD = 420; // into the route's dot: it has a short way to go
const LEAD = 50; // the picture leads, the surface follows 40-60 ms later
const DIM = 320;

const away = (a: R): number =>
  Math.hypot(innerWidth / 2 - (a.l + a.r) / 2, innerHeight / 2 - (a.t + a.b) / 2) +
  (innerWidth - (a.r - a.l)) / 4;

// ---- the parts both ways use ----

export function dimmer(root: HTMLElement): HTMLElement {
  const old = document.querySelector<HTMLElement>('.rv-scrim');
  if (old) return old;
  const dim = document.createElement('div');
  dim.className = 'rv-scrim';
  document.body.insertBefore(dim, root);
  return dim;
}

// The shadow the surface casts: one window-sized box with a soft shadow, moved and scaled onto the
// surface's rectangle by transform alone, so it grows as the surface does.
function liftOf(root: HTMLElement, radius: number): HTMLElement {
  const el = document.createElement('div');
  el.className = 'rv-lift';
  Object.assign(el.style, {
    width: `${innerWidth}px`,
    height: `${innerHeight}px`,
    borderRadius: `${radius}px`,
  });
  document.body.insertBefore(el, root);
  return el;
}
const mapTo = (r: R): string =>
  `translate(${r.l}px, ${r.t}px) scale(${(r.r - r.l) / innerWidth}, ${(r.b - r.t) / innerHeight})`;

// The page behind: it steps back while the review comes, and forward as it goes.
const pageEl = (): HTMLElement | null => document.getElementById('root');
const recedeOf = (look: Look): Keyframe => {
  const { scale, blur } = feel(look).recede;
  return blur > 0
    ? { transform: `scale(${scale})`, filter: `blur(${blur}px) brightness(0.97)` }
    : { transform: `scale(${scale})` };
};
const nearOf = (look: Look): Keyframe =>
  feel(look).recede.blur > 0
    ? { transform: 'scale(1)', filter: 'blur(0px) brightness(1)' }
    : { transform: 'scale(1)' };

// The parts of the review's chrome, in the order they arrive.
export type Part = { el: HTMLElement; shift: string; delay: number };
export function partsOf(root: HTMLElement): Part[] {
  const q = (s: string) => [...root.querySelectorAll<HTMLElement>(s)];
  const part = (els: HTMLElement[], shift: string, delay: number, from = 0): Part[] =>
    els.slice(from).map((el, i) => ({ el, shift, delay: delay + 55 * i }));
  if (root.classList.contains('rv-phone'))
    return [
      ...part(q('.rv-top'), 'translateY(-14px)', 150),
      ...part(q('.rv-feed > .rv-card').slice(0, 3), 'translateY(22px)', 170),
      ...part(q('.rv-dock'), 'translateY(18px)', 300),
    ];
  return [
    ...part(q('.rv-top'), 'translateY(-12px)', 150),
    ...part(q('.rv-rail'), 'translateX(-26px)', 190),
    ...part(q('.rv-itemhead'), 'translateY(10px)', 230),
    ...part(q('.rv-body'), 'translateY(14px)', 250),
    ...part(q('.rv-moves'), 'translateY(10px)', 320),
  ];
}

type Hero = { ghost: HTMLImageElement; drop: () => void };

function ghostOf(src: string, at: R): HTMLImageElement {
  const g = new Image();
  g.src = src;
  g.alt = '';
  g.className = 'rv-hero';
  Object.assign(g.style, {
    left: `${at.l}px`,
    top: `${at.t}px`,
    width: `${at.r - at.l}px`,
    height: `${at.b - at.t}px`,
  });
  document.body.appendChild(g);
  return g;
}

// A picture drawn over a box that is cut to `cut`, in its own pixels.
const cutOf = (picture: R, cut: R, scale: number): string =>
  `inset(${(cut.t - picture.t) / scale}px ${(picture.r - cut.r) / scale}px ${(picture.b - cut.b) / scale}px ${(cut.l - picture.l) / scale}px)`;

// The pose of the picture on the card, and the same lifted a little off it (picked up before it goes).
const poseOf = (from: R, to: R, k: number, lift = 1): string => {
  const dx = from.l - ((from.r - from.l) / 2) * (lift - 1) - to.l;
  const dy = from.t - ((from.b - from.t) / 2) * (lift - 1) - to.t;
  return `translate(${dx}px, ${dy}px) scale(${k * lift})`;
};

// ---- the way in ----

export type Run = {
  done: Promise<void>;
  // Stops where it is and puts everything back (the review was left in the middle of coming).
  cancel: () => void;
};

let coming: { root: HTMLElement; run: Run } | null = null;

export function enter(root: HTMLElement, o: Origin | null): Run {
  const look = lookOf();
  const f = feel(look);
  const anims: Animation[] = [];
  const extras: HTMLElement[] = [];
  let live = true;
  const clean = () => {
    live = false;
    for (const a of anims) a.cancel();
    for (const e of extras) e.remove();
    root.style.willChange = '';
    root.style.visibility = '';
    unhide(root);
  };
  const run = async (): Promise<void> => {
    if (reduced()) {
      anims.push(
        root.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: T.reduced,
          easing: C.drift,
          fill: 'backwards',
        }),
      );
      await Promise.allSettled(anims.map((a) => a.finished));
      return;
    }
    const card = o && o.el.isConnected ? visible(o.el) : null;
    if (!o || !card || gone(card)) {
      // Nothing to grow from: it rises into place.
      anims.push(
        root.animate(
          [
            { opacity: 0, transform: 'translateY(16px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 420, easing: C.settle, fill: 'backwards' },
        ),
      );
      await Promise.allSettled(anims.map((a) => a.finished));
      return;
    }
    root.style.visibility = 'hidden';
    const Ts = surfaceMs(away(card));
    const radius = radiusOf(o.el);
    // The card's own picture is lifted onto a layer of its own where it stands, so the review can
    // start to grow around it at once; it travels to the stage's picture as soon as that is laid out.
    const img = o.el.querySelector<HTMLImageElement>('img');
    let hero: Hero | null = null;
    let po: R | null = null;
    if (img && img.naturalWidth > 0) {
      po = drawn(img);
      const ghost = ghostOf(img.currentSrc, po);
      ghost.style.clipPath = cutOf(po, meet(po, card), 1);
      extras.push(ghost);
      // Decoded before it is shown, but never waited for long: the layer is the card's own picture,
      // which the page has already drawn.
      await Promise.race([
        ghost.decode().catch(() => undefined),
        new Promise((go) => window.setTimeout(go, 160)),
      ]);
      if (!live) return;
      hero = { ghost, drop: () => ghost.remove() };
    }
    // First frame: everything at its starting pose, in the same task as the change.
    const began = performance.now();
    root.style.willChange = 'clip-path';
    root.style.visibility = '';
    const page = pageEl();
    if (page) {
      anims.push(
        page.animate([nearOf(look), recedeOf(look)], {
          duration: 460,
          easing: C.settle,
          fill: 'both',
        }),
      );
    }
    anims.push(
      root.animate([{ clipPath: clipOf(card, radius) }, { clipPath: FULL }], {
        duration: Ts,
        delay: LEAD,
        easing: C.settle,
        fill: 'both',
      }),
    );
    const lift = liftOf(root, radius);
    extras.push(lift);
    anims.push(
      lift.animate([{ transform: mapTo(card) }, { transform: mapTo(screen()) }], {
        duration: Ts,
        delay: LEAD,
        easing: C.settle,
        fill: 'both',
      }),
    );
    for (const p of partsOf(root))
      anims.push(
        p.el.animate(
          [
            { opacity: 0, transform: p.shift },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 420, delay: p.delay, easing: f.chrome, fill: 'both' },
        ),
      );
    const dim = dimmer(root);
    extras.push(dim);
    anims.push(
      dim.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: DIM,
        easing: C.drift,
        fill: 'both',
      }),
    );
    // The picture's way: to where the stage has put it, if it is the same picture.
    const picture = hero && img && po ? { ghost: hero.ghost, from: po, src: img.currentSrc } : null;
    if (picture) {
      const stage = await waitFor(() => {
        const s = stageImage(root, picture.src);
        return s && s.naturalWidth > 0 && rectOf(s).r - rectOf(s).l > 4 ? s : null;
      });
      if (!live) return;
      const pt = stage ? rectOf(stage) : null;
      const k = pt ? (picture.from.r - picture.from.l) / (pt.r - pt.l) : 0;
      const aspect = pt
        ? (picture.from.b - picture.from.t) /
          (picture.from.r - picture.from.l) /
          ((pt.b - pt.t) / (pt.r - pt.l))
        : 0;
      if (stage && pt && k > 0 && Math.abs(aspect - 1) < 0.03) {
        const g = picture.ghost;
        // Its box becomes the stage picture's; the start pose maps it back onto the card's.
        Object.assign(g.style, {
          left: `${pt.l}px`,
          top: `${pt.t}px`,
          width: `${pt.r - pt.l}px`,
          height: `${pt.b - pt.t}px`,
          clipPath: '',
        });
        const stageBox = root.querySelector('.vw-stage');
        const vt = meet(pt, stageBox ? rectOf(stageBox) : screen());
        const c0 = cutOf(picture.from, meet(picture.from, card), k);
        const c1 = cutOf(pt, vt, 1);
        const T0 = Math.max(Ts + 80 - (performance.now() - began), 420);
        const frames: Keyframe[] =
          f.lift > 1
            ? [
                {
                  transform: poseOf(picture.from, pt, k),
                  clipPath: c0,
                  offset: 0,
                  easing: 'cubic-bezier(.2,.7,.3,1)',
                },
                {
                  transform: poseOf(picture.from, pt, k, f.lift),
                  clipPath: c0,
                  offset: 0.12,
                  easing: f.hero,
                },
                { transform: 'none', clipPath: c1, offset: 1 },
              ]
            : [
                { transform: poseOf(picture.from, pt, k), clipPath: c0, easing: f.hero },
                { transform: 'none', clipPath: c1 },
              ];
        anims.push(g.animate(frames, { duration: T0, easing: 'linear', fill: 'both' }));
        stage.dataset.hero = 'on';
      } else {
        // Not the picture the stage opens on: it gives way to the review, which fades in over it.
        anims.push(
          picture.ghost.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 220,
            delay: Math.round(Ts * 0.4),
            easing: C.drift,
            fill: 'forwards',
          }),
        );
      }
    }
    await Promise.allSettled(anims.map((a) => a.finished));
    // The real picture takes the ghost's place in the same frame.
    unhide(root);
    hero?.drop();
  };
  const done = run().then(
    () => {
      if (live) clean();
    },
    () => clean(),
  );
  const handle: Run = { done, cancel: clean };
  coming = { root, run: handle };
  void done.then(() => {
    if (coming?.run === handle) coming = null;
  });
  return handle;
}

// ---- the way out ----

export type Leave = Run & {
  // Brings the review back, from where it has got to (the move it was leaving for did not go).
  revert: () => void;
};

type Ask = {
  // What the person left on the file the card stands for, shown when the card is back.
  notes?: number;
};

// Where the route's dot is: the page's own drawing, which the move will make ride.
export function routeTarget(): R | null {
  const node = document.querySelector('.route-wrap .rnode');
  if (node) {
    const n = rectOf(node);
    const cx = (n.l + n.r) / 2;
    const cy = (n.t + n.b) / 2;
    return meet({ l: cx - 38, t: cy - 24, r: cx + 38, b: cy + 24 }, screen());
  }
  const wrap = document.querySelector('.route-wrap');
  return wrap ? meet(rectOf(wrap), screen()) : null;
}

// The page's move, brought where the route and the button are both in sight (the review covers the
// page while this happens, so nothing is seen to jump).
export function bringRoute(): void {
  const button =
    document.querySelector<HTMLElement>('[data-move].primary') ??
    document.querySelector<HTMLElement>('[data-move]') ??
    document.querySelector<HTMLElement>('.route-wrap');
  button?.scrollIntoView({ block: 'center', behavior: 'instant' });
}

// What was left on the card, drawn on it: a ring inks itself round the count, which comes in with
// a settle (and, in the bold look, a ripple leaves it once).
export function addMark(card: HTMLElement, count: number): void {
  card.querySelector(':scope > .rv-origin-mark')?.remove();
  if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
  const m = document.createElement('span');
  m.className = 'rv-origin-mark';
  m.setAttribute('role', 'img');
  m.innerHTML =
    '<svg viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="15.5" pathLength="1"/></svg><b></b><i></i>';
  (m.querySelector('b') as HTMLElement).textContent = String(count);
  card.appendChild(m);
  const ring = m.querySelector('circle') as SVGCircleElement;
  const number = m.querySelector('b') as HTMLElement;
  const ripple = m.querySelector('i') as HTMLElement;
  if (reduced()) {
    m.animate([{ opacity: 0 }, { opacity: 1 }], { duration: T.reduced, easing: C.drift });
    return;
  }
  ring.style.strokeDasharray = '1';
  ring.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
    duration: 520,
    easing: C.ink,
    fill: 'backwards',
  });
  number.animate(
    [
      { opacity: 0, transform: 'scale(0.5)' },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 420, delay: 280, easing: feel(lookOf()).chrome, fill: 'backwards' },
  );
  m.animate([{ backgroundColor: 'transparent' }, { backgroundColor: 'var(--you)' }], {
    duration: 320,
    delay: 300,
    easing: C.drift,
    fill: 'backwards',
  });
  ripple.animate(
    [
      { opacity: 0.55, transform: 'scale(1)' },
      { opacity: 0, transform: 'scale(2.1)' },
    ],
    { duration: 640, delay: 340, easing: C.settle, fill: 'backwards' },
  );
}

export function leave(root: HTMLElement, o: Origin | null, kind: Exit, ask: Ask = {}): Leave {
  const look = lookOf();
  const f = feel(look);
  const anims: Animation[] = [];
  const extras: HTMLElement[] = [];
  const timers: number[] = [];
  const parts = partsOf(root);
  root.style.pointerEvents = 'none';
  const here = coming && coming.root === root ? coming : null;
  const page = pageEl();
  // Left in the middle of coming: it goes from where it has got to.
  const from = here ? getComputedStyle(root).clipPath : FULL;
  const pageFrom: Keyframe | null =
    here && page
      ? {
          transform: getComputedStyle(page).transform,
          filter: getComputedStyle(page).filter,
        }
      : page
        ? recedeOf(look)
        : null;
  if (here) here.run.cancel();
  const clean = () => {
    for (const a of anims) a.cancel();
    for (const e of extras) e.remove();
    for (const t of timers) window.clearTimeout(t);
    root.style.willChange = '';
    unhide(root);
  };
  const settle = async () => {
    await Promise.allSettled(anims.map((a) => a.finished));
  };

  const small = reduced();
  const toRoute = kind === 'approve' || kind === 'sendback';
  // The page is put where it will be seen (the route in sight, or where it was left) while the review
  // still covers it, so not even the crossfade shows it move.
  if (toRoute) bringRoute();
  if (!toRoute && o)
    for (const [s, top] of o.scrolls)
      if (s.isConnected && Math.abs(s.scrollTop - top) > 1) s.scrollTop = top;

  let card: R | null = null;
  if (toRoute) card = small ? null : routeTarget();
  else if (o?.el.isConnected) card = visible(o.el);
  const where = card && !gone(card) ? card : null;

  if (small || !where) {
    // With less motion, or with the place it came from out of sight, it goes where it is: a short
    // fade (reduced) or a fade that sinks a little (the card cannot be seen to go into).
    anims.push(
      root.animate(
        small
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [
              { opacity: 1, transform: 'none' },
              { opacity: 0, transform: 'translateY(14px)' },
            ],
        { duration: small ? T.reduced : 320, easing: C.drift, fill: 'forwards' },
      ),
    );
    if (!toRoute && o && ask.notes) {
      const notes = ask.notes;
      timers.push(window.setTimeout(() => addMark(o.el, notes), small ? T.reduced : 260));
    }
    return {
      done: settle().then(clean),
      cancel: clean,
      revert: () => {
        for (const a of anims) a.reverse();
        root.style.pointerEvents = '';
      },
    };
  }

  const Ts = toRoute ? FOLD : surfaceMs(away(where));
  const radius = toRoute ? 20 : radiusOf(o?.el ?? root);
  const dim = dimmer(root);
  if (!dim.isConnected) document.body.insertBefore(dim, root);
  extras.push(dim);
  const lift = liftOf(root, radius);
  extras.push(lift);
  // The surface goes into the card (or the route's dot) once its chrome has begun to leave, last
  // part first; the page steps forward as it goes.
  const lag = toRoute ? 40 : 90;
  root.style.willChange = 'clip-path, opacity';
  anims.push(
    root.animate([{ clipPath: from }, { clipPath: clipOf(where, radius) }], {
      duration: Ts,
      delay: lag,
      easing: C.settle,
      fill: 'forwards',
    }),
  );
  // It is the surface's last stretch that fades it, so the card under it is never shown half done.
  anims.push(
    root.animate([{ opacity: 1 }, { opacity: 1, offset: toRoute ? 0.25 : 0.82 }, { opacity: 0 }], {
      duration: Ts,
      delay: lag,
      easing: 'linear',
      fill: 'forwards',
    }),
  );
  anims.push(
    lift.animate([{ transform: mapTo(screen()) }, { transform: mapTo(where) }], {
      duration: Ts,
      delay: lag,
      easing: C.settle,
      fill: 'forwards',
    }),
  );
  anims.push(
    lift.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], {
      duration: Ts,
      delay: lag,
      easing: 'linear',
      fill: 'forwards',
    }),
  );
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
  if (page && pageFrom)
    anims.push(
      page.animate([pageFrom, nearOf(look)], {
        duration: Ts + lag,
        easing: C.settle,
        fill: 'forwards',
      }),
    );
  anims.push(
    dim.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: DIM,
      delay: Math.round(Ts * 0.35),
      easing: C.drift,
      fill: 'forwards',
    }),
  );

  // The picture goes home last, landing with a small settle, if the review stands on the one the
  // card shows.
  if (!toRoute && o && !here) {
    const img = o.el.querySelector<HTMLImageElement>('img');
    const stage = img ? stageImage(root, img.currentSrc) : null;
    if (img && stage && img.naturalWidth > 0) {
      const po = drawn(img);
      const pt = rectOf(stage);
      const k = (po.r - po.l) / (pt.r - pt.l);
      if (k > 0) {
        const ghost = ghostOf(img.currentSrc, pt);
        extras.push(ghost);
        const stageBox = root.querySelector('.vw-stage');
        const vt = meet(pt, stageBox ? rectOf(stageBox) : screen());
        const vo = meet(po, visible(o.el));
        ghost.animate(
          [
            { transform: 'none', clipPath: cutOf(pt, vt, 1), easing: f.hero },
            { transform: poseOf(po, pt, k), clipPath: cutOf(po, vo, k) },
          ],
          { duration: Ts + 60, delay: 110, easing: 'linear', fill: 'both' },
        );
        anims.push(...ghost.getAnimations());
        stage.dataset.hero = 'on';
      }
    }
  }
  if (!toRoute && o) {
    // The card settles as the review lands in it, and shows what was left on it.
    const el = o.el;
    timers.push(
      window.setTimeout(
        () => {
          el.animate([{ transform: 'scale(0.985)' }, { transform: 'none' }], {
            duration: 460,
            easing: f.chrome,
          });
        },
        Math.round(lag + Ts * 0.8),
      ),
    );
    if (ask.notes) {
      const notes = ask.notes;
      timers.push(window.setTimeout(() => addMark(el, notes), Math.round(lag + Ts * 0.78)));
    }
  }

  return {
    done: settle().then(clean),
    cancel: clean,
    revert: () => {
      for (const t of timers) window.clearTimeout(t);
      for (const a of anims) a.reverse();
      root.style.pointerEvents = '';
    },
  };
}

// How long after it starts to leave the page is told of the move: the surface is nearly gone, the
// route is in sight, and the page's own drawing has the room to itself.
export const moveAfterMs = (kind: Exit): number =>
  reduced() ? 100 : kind === 'approve' || kind === 'sendback' ? 120 : 560;

// ---- what the move leaves on the route ----

const colorOf = (name: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'currentColor';

// The dot rides the route's own curve (the page draws that): a short light trail follows it, a soft
// ripple opens where it lands and the name of the step brightens a moment. Read from what the page
// draws, never from a path of its own; with less motion nothing is added.
export function followRoute(kind: 'approve' | 'sendback'): void {
  if (reduced()) return;
  const wrap = document.querySelector<HTMLElement>('.route-wrap');
  if (!wrap) return;
  const look = lookOf();
  const color = kind === 'approve' ? colorOf('--you') : colorOf('--warn');
  const box = rectOf(wrap);
  const dpr = Math.min(devicePixelRatio || 1, 2);
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  const trail: Array<{ x: number; y: number; t: number }> = [];
  const TAIL = 300;
  const began = performance.now();
  let riding = false;
  let over = false;

  const drawTrail = (now: number) => {
    if (!ctx || !canvas) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const pts = trail.filter((p) => now - p.t < TAIL);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (!a || !b) continue;
      const age = clamp((now - b.t) / TAIL);
      ctx.globalAlpha = (1 - age) * 0.75;
      ctx.strokeStyle = color;
      ctx.lineWidth = (1 - age) * 5 + 1;
      ctx.beginPath();
      ctx.moveTo((a.x - box.l) * dpr, (a.y - box.t) * dpr);
      ctx.lineTo((b.x - box.l) * dpr, (b.y - box.t) * dpr);
      ctx.stroke();
    }
    const head = pts[pts.length - 1];
    if (head && !over) {
      const g = ctx.createRadialGradient(
        (head.x - box.l) * dpr,
        (head.y - box.t) * dpr,
        0,
        (head.x - box.l) * dpr,
        (head.y - box.t) * dpr,
        16 * dpr,
      );
      g.addColorStop(0, color);
      g.addColorStop(1, 'transparent');
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc((head.x - box.l) * dpr, (head.y - box.t) * dpr, 16 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const landed = () => {
    const node = wrap.querySelector('.rnode');
    if (!node) return;
    const n = rectOf(node);
    const cx = (n.l + n.r) / 2;
    const cy = (n.t + n.b) / 2;
    // The ripple.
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
    // The step's name brightens.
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
        if (feel(look).trail) {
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
      }
      const b = trav.getBoundingClientRect();
      trail.push({ x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2, t: now });
      drawTrail(now);
      requestAnimationFrame(tick);
      return;
    }
    if (riding && !over) {
      over = true;
      landed();
    }
    if (riding) {
      drawTrail(now);
      if (trail.length && now - (trail[trail.length - 1]?.t ?? now) < TAIL + 60) {
        requestAnimationFrame(tick);
        return;
      }
      canvas?.remove();
      return;
    }
    // The page has not started yet: it is waited for a little.
    if (now - began < 2600) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// A discarded card dissolves aside with a gentle fall (the list closes the gap on its own).
export function fallAside(card: HTMLElement | null): void {
  if (!card?.isConnected) return;
  const look = lookOf();
  if (reduced()) {
    card.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: T.reduced,
      easing: C.drift,
      fill: 'forwards',
    });
    return;
  }
  card.animate(
    look === 'bold'
      ? [
          { opacity: 1, transform: 'none', filter: 'blur(0px)' },
          {
            opacity: 0,
            transform: 'translateY(26px) rotate(1.2deg) scale(0.97)',
            filter: 'blur(2px)',
          },
        ]
      : [
          { opacity: 1, transform: 'none' },
          { opacity: 0, transform: 'translateY(12px)' },
        ],
    { duration: look === 'bold' ? 620 : 380, easing: C.settle, fill: 'forwards' },
  );
}
