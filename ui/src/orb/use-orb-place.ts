import { type RefObject, useEffect, useRef } from 'react';
import { reduced } from '../motion/reduced.ts';
import { orbBands } from './orb-bands.ts';
import { coveredBy } from './orb-cover.ts';
import {
  boxOf,
  EDGE_MARK,
  EDGE_WHOLE,
  freeSpot,
  type Look,
  liftOver,
  MARK,
  MAX_TRAVEL,
  near,
  REST,
  STILL_MS,
  scrolled,
  WHOLE,
} from './orb-place.ts';

// The floating button gives way by itself (DESIGN.md, the assistant's mark): this puts the pure rules
// of `orb-place.ts` on the page. It writes two things on the button and nothing else: `data-small`
// (it is the mark alone, against the edge) and `--orb-up` (how far above its rest it stands, in px,
// which orb.css turns into a short glide). It never reads the assistant's state: what the mark says
// stays what `useOrbState` says.

// The top bar's room, and the gap the button keeps under it when it is moved up the edge.
const BAR = 60 + 8;
// The spots it tries going up the edge, and the quiet before it measures after the page changed.
const STEP = 12;
const LAYOUT_MS = 220;
// A page that keeps changing is measured at most this often (every measure is a lattice of hit tests).
const MEASURE_EVERY_MS = 900;
// The crossfade of reduced motion: half out, half in.
const FADE_MS = 80;

export function useOrbPlace(
  ref: RefObject<HTMLElement | null>,
  o: {
    // The button must stay whole while the person reads down: it says something they must see.
    hold: boolean;
    // What it must say is in its words, not only its count: it is whole even where it covers.
    words: boolean;
    // It rests (the panel is open): nothing is read or moved.
    off: boolean;
    // What the page under it is: a different one is measured again.
    page: string;
  },
): void {
  const hold = useRef(o.hold);
  hold.current = o.hold;
  const words = useRef(o.words);
  words.current = o.words;
  const measure = useRef<(() => void) | null>(null);
  const makeWhole = useRef<(() => void) | null>(null);

  // A page that came, a reason to hold, or words that have to be read came with it: look again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `page` and `words` are triggers
  useEffect(() => {
    if (o.hold) makeWhole.current?.();
    const timer = setTimeout(() => measure.current?.(), LAYOUT_MS);
    return () => clearTimeout(timer);
  }, [o.page, o.hold, o.words]);

  useEffect(() => {
    const el = ref.current;
    if (!el || o.off) return;
    const view = () => ({ w: window.innerWidth, h: window.innerHeight });

    let look: Look = WHOLE;
    let focused = false;
    let pointerNear = false;
    let starting = true;
    const pending: (() => void)[] = [];
    let up = 0;
    let tucked = false;
    let shown = false;
    let shownTucked = false;
    // The button at rest and whole, as last seen settled: its size and its gap from the window's right.
    let whole = { w: 0, h: 0, gap: 0 };
    let lastMeasure = 0;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const later = (fn: () => void, ms: number) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        fn();
      }, ms);
      timers.add(timer);
      return timer;
    };
    let still: ReturnType<typeof setTimeout> | undefined;
    let layout: ReturnType<typeof setTimeout> | undefined;
    const lastTop = new WeakMap<Element, number>();

    // A change of look or of place: glides by CSS (orb.css), or, with reduced motion, nothing travels:
    // the button fades out, changes where nobody sees it and fades in.
    const change = (apply: () => void) => {
      if (starting || !reduced() || !el.isConnected) return apply();
      pending.push(apply);
      if (pending.length > 1) return;
      const out = el.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: FADE_MS,
        fill: 'forwards',
      });
      out.onfinish = () => {
        for (const fn of pending.splice(0)) fn();
        out.cancel();
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS });
      };
    };

    // The mark alone is shown while the person reads down, or where the whole button has no free spot
    // and the mark has (`tucked`): there it is whole only for a pointer on it or the focus, the person
    // going to it, never over the page at rest.
    const sync = () => {
      const small = look.small || (tucked && !pointerNear && !focused);
      if (small === shown && tucked === shownTucked) return;
      shown = small;
      shownTucked = tucked;
      change(() => {
        el.toggleAttribute('data-small', small);
        el.toggleAttribute('data-tucked', tucked);
      });
    };

    const setLook = (next: Look) => {
      look = next;
      sync();
    };

    const keepsWhole = () => hold.current || pointerNear || focused;

    const readWhole = () => {
      if (el.hasAttribute('data-small')) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0) whole = { w: r.width, h: r.height, gap: window.innerWidth - r.right };
    };

    // At rest: the button's lowest stand is above any band at the foot of the window, and from there it
    // goes up the edge to the nearest spot that covers no button, link, input or line of text. Where the
    // whole button has none (a page that fills the width) the mark alone, against the edge, may have
    // one; where neither has, it stays where it covers least. What must be seen stays whole.
    const place = () => {
      lastMeasure = Date.now();
      readWhole();
      if (whole.w === 0) return;
      const v = view();
      const bands = orbBands.boxes();
      const forms = [
        { small: false, w: whole.w, h: whole.h, gap: whole.gap },
        { small: true, w: MARK, h: MARK, gap: whole.gap - (EDGE_WHOLE - EDGE_MARK) },
      ];
      type Stand = { small: boolean; up: number; n: number };
      const standOf = (f: (typeof forms)[number], rows: boolean): Stand => {
        const left = v.w - f.gap - f.w;
        const foot = liftOver(bands, v, { left, right: left + f.w });
        const base = boxOf(left, v.h - foot - f.h, f.w, f.h);
        const spot = freeSpot({
          base,
          minTop: BAR,
          step: STEP,
          maxTravel: MAX_TRAVEL,
          covers: (box) => coveredBy(box, undefined, rows),
        });
        return { small: f.small, up: foot - REST + spot.dy, n: spot.n };
      };
      // Strictly free first (the whole button, then the mark); then free but for the empty end of a row
      // that is one link; else where it covers least.
      let best: Stand | undefined;
      for (const rows of [true, false]) {
        // The mark keeps the count of what waits to be read, so it may stand where the whole button
        // would cover a row or a card; only words the person has to read keep it whole there.
        for (const f of words.current ? forms.slice(0, 1) : forms) {
          const stand = standOf(f, rows);
          if (stand.n === 0) {
            best = stand;
            break;
          }
          if (rows && (!best || stand.n < best.n)) best = stand;
        }
        if (best?.n === 0) break;
      }
      if (!best) return;
      tucked = best.small;
      sync();
      if (Math.abs(best.up - up) < 1) return;
      up = best.up;
      const to = best.up;
      change(() => el.style.setProperty('--orb-up', `${to}px`));
    };

    const askPlace = () => {
      clearTimeout(layout);
      const wait = Math.max(LAYOUT_MS, MEASURE_EVERY_MS - (Date.now() - lastMeasure));
      layout = later(place, wait);
    };

    // The lift over a band is not a guess and does not wait for the page to settle.
    const askBands = () => {
      clearTimeout(layout);
      layout = later(place, 0);
    };

    const rest = () => {
      place();
      if (!keepsWhole()) setLook(WHOLE);
    };

    const onScroll = (e: Event) => {
      const pane = e.target;
      if (!(pane instanceof Element) || pane.closest('.ask-btn')) return;
      const top = pane.scrollTop;
      const before = lastTop.get(pane);
      lastTop.set(pane, top);
      if (before === undefined || top === before) return;
      // Only the pane under the button: one that does not reach it is another one's scroll.
      const b = el.getBoundingClientRect();
      const p = pane.getBoundingClientRect();
      if (b.left + b.width / 2 < p.left || b.left + b.width / 2 > p.right || b.top > p.bottom)
        return;
      setLook(scrolled(look, top - before, keepsWhole()));
      clearTimeout(still);
      still = later(rest, STILL_MS);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const r = el.getBoundingClientRect();
      const now = near(
        { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
        e.clientX,
        e.clientY,
        // the mark tucked against the edge opens only for a pointer that is on it
        tucked ? 4 : undefined,
      );
      if (now === pointerNear) return;
      pointerNear = now;
      if (now) setLook(WHOLE);
      else sync();
    };

    const onFocus = () => {
      focused = true;
      setLook(WHOLE);
    };
    const onBlur = () => {
      focused = false;
      sync();
    };

    makeWhole.current = () => setLook(WHOLE);
    measure.current = askPlace;

    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(readWhole);
    watch?.observe(el);
    const main = document.querySelector('.main');
    const sized =
      typeof ResizeObserver === 'undefined' || !main ? null : new ResizeObserver(askPlace);
    if (main) sized?.observe(main);
    // New rows, a sheet opening, a list that grew: a layout change. Text that only changes (a clock)
    // is not.
    const changed =
      typeof MutationObserver === 'undefined' || !main ? null : new MutationObserver(askPlace);
    if (main) changed?.observe(main, { childList: true, subtree: true });

    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    document.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('resize', askPlace);
    el.addEventListener('focusin', onFocus);
    el.addEventListener('focusout', onBlur);
    const unband = orbBands.subscribe(askBands);

    // The first stand is taken at once, where it is, with no glide in from the rest.
    el.setAttribute('data-jump', '');
    readWhole();
    place();
    starting = false;
    requestAnimationFrame(() => el.removeAttribute('data-jump'));

    return () => {
      for (const timer of timers) clearTimeout(timer);
      watch?.disconnect();
      sized?.disconnect();
      changed?.disconnect();
      document.removeEventListener('scroll', onScroll, { capture: true });
      document.removeEventListener('pointermove', onMove);
      window.removeEventListener('resize', askPlace);
      el.removeEventListener('focusin', onFocus);
      el.removeEventListener('focusout', onBlur);
      unband();
      makeWhole.current = null;
      measure.current = null;
      el.removeAttribute('data-small');
      el.style.removeProperty('--orb-up');
    };
  }, [ref, o.off]);
}
