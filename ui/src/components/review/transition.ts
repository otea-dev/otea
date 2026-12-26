import { C, clamp } from '../../motion/curves.ts';
import { reduced } from '../../motion/reduced.ts';
import { T } from '../../motion/time.ts';

// What the review's way in and out (line-motion.ts) stands on: the card the person pressed, the
// geometry, the parts of the review that arrive after it, the route's dot and the mark left on the
// card.

export type Exit = 'back' | 'approve' | 'sendback';

export type Run = {
  done: Promise<void>;
  // Stops where it is and puts everything back (the review was left in the middle of coming).
  cancel: () => void;
};

export type Leave = Run & {
  // Brings the review back, from where it has got to (the move it was leaving for did not go).
  revert: () => void;
};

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

export const radiusOf = (el: HTMLElement): number =>
  clamp(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 8, 4, 28);

// ---- the parts both ways use ----

export function dimmer(root: HTMLElement): HTMLElement {
  const old = document.querySelector<HTMLElement>('.rv-scrim');
  if (old) return old;
  const dim = document.createElement('div');
  dim.className = 'rv-scrim';
  document.body.insertBefore(dim, root);
  return dim;
}

// The parts of the review's chrome, in the order they arrive.
export type Part = { el: HTMLElement; shift: string; delay: number };
export function partsOf(root: HTMLElement): Part[] {
  const q = (s: string) => [...root.querySelectorAll<HTMLElement>(s)];
  const part = (els: HTMLElement[], shift: string, delay: number): Part[] =>
    els.map((el, i) => ({ el, shift, delay: delay + 55 * i }));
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
  ];
}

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

// The page's route (or, with none, its move) brought into sight, so the dot is seen to ride (the
// review covers the page while this happens, so nothing is seen to jump).
export function bringRoute(): void {
  const seen =
    document.querySelector<HTMLElement>('.route-wrap') ??
    document.querySelector<HTMLElement>('[data-move]');
  seen?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
}

// What was left on the card, drawn on it: a ring inks itself round the count, which comes in with
// a settle.
export function addMark(card: HTMLElement, count: number): void {
  card.querySelector(':scope > .rv-origin-mark')?.remove();
  // A button of words (Review delivery) has no corner to spare: the mark would lie over them.
  if (card.matches('button') && !card.matches(CARD) && !card.querySelector('img, video')) return;
  if (getComputedStyle(card).position === 'static') card.style.position = 'relative';
  const m = document.createElement('span');
  m.className = 'rv-origin-mark';
  m.setAttribute('role', 'img');
  m.setAttribute('aria-label', String(count));
  m.innerHTML =
    '<svg viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="15.5" pathLength="1"/></svg><b></b>';
  (m.querySelector('b') as HTMLElement).textContent = String(count);
  card.appendChild(m);
  if (reduced()) {
    m.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: T.reduced, easing: C.drift });
    return;
  }
  const ring = m.querySelector('circle') as SVGCircleElement;
  ring.style.strokeDasharray = '1';
  ring.animate?.([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
    duration: 520,
    easing: C.ink,
    fill: 'backwards',
  });
  m.animate?.([{ backgroundColor: 'transparent' }, { backgroundColor: 'var(--you)' }], {
    duration: 320,
    delay: 300,
    easing: C.drift,
    fill: 'backwards',
  });
}
