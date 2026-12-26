// The desk's scroll bar: seven of the ground's own dots, over the room the native bar leaves, which
// stays underneath (wheel, touch, keyboard, a reader, find in page all scroll the box as ever). The dot
// that stands for the place is the clear one and its neighbours are at half, the first at the very top
// and the last at the very end; it shows when the person scrolls and a moment after, or with the pointer
// at the edge, and it can be dragged. The numbers are the ones the owner approved.

import { handsOn } from './own-scroll.ts';

export const DOTS = 7;
export const STEP = 8;
// What is left free above and under the dots, so the first and the last never touch a corner.
export const EDGE = 11;
// How long the bar stays after the last sign of the person (ms).
export const STAY = 1400;
// A scroll counts as the person's own when one of their signs came this long before it (ms).
export const OWN = 900;
// How near the edge the pointer wakes the bar: in from the edge, and past it (px).
export const NEAR_IN = 18;
export const NEAR_OUT = 8;
// How far in from the box's right edge the dots stand (px).
export const INSET = 5;

// How far past the box's right edge a wheel still scrolls it (the window's margin, frame.css), and how
// much a line of the wheel is (px).
const GUTTER = 24;
const LINE = 16;

// How long a box that is being taken off the page may keep its native bar off (ms), and how often the
// pointer reads the box (ms); how many frames the same make the bar rest.
const LEAVE = 600;
const EDGE_LOOK = 200;
const REST = 10;
// When a bar that shows looks again after a click or a key (ms).
const SETTLE = [60, 500];
// Which bar holds a box (a newer one takes it over from one that is leaving).
const attached = new WeakMap<HTMLElement, number>();

export type Metrics = {
  // The box that scrolls, on the window.
  top: number;
  right: number;
  height: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
};

export type Layout = {
  // How far the box can scroll (px); the bar is drawn only above 1.
  max: number;
  // Where the dots stand: the window's x of their middle, y of the first one's top, their length.
  left: number;
  top: number;
  length: number;
  // How far the dots travel down the box (px).
  travel: number;
  // Where in the box the person is (0 at the top, 1 at the end).
  at: number;
  // How near each dot is to that place (1 the clear one, down to 0).
  lit: number[];
};

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

export function layoutOf(m: Metrics): Layout {
  const length = DOTS * STEP;
  const room = m.height - 2 * EDGE;
  const max = Math.max(0, m.scrollHeight - m.clientHeight);
  const at = max > 0 ? clamp(m.scrollTop / max) : 0;
  const travel = Math.max(0, room - length);
  return {
    max,
    left: m.right - INSET,
    top: m.top + EDGE + at * travel,
    length,
    travel,
    at,
    // One clear dot and its two neighbours at half: the light slides between them as one scrolls.
    lit: Array.from({ length: DOTS }, (_, n) => Math.exp(-((n - at * (DOTS - 1)) ** 2) / 0.9)),
  };
}

// Where a drag puts the box: the bar moved by `dy` from where it was taken is the same share of the way
// down the box.
export function dragTo(from: { y: number; scroll: number }, y: number, l: Layout): number {
  if (l.travel <= 0) return from.scroll;
  return clamp(from.scroll + ((y - from.y) / l.travel) * l.max, 0, l.max);
}

// Whether the pointer is at the box's right edge, where the bar wakes.
export function atEdge(
  x: number,
  y: number,
  box: { top: number; right: number; bottom: number },
): boolean {
  return x >= box.right - NEAR_IN && box.right + NEAR_OUT >= x && y >= box.top && box.bottom >= y;
}

// Whether something stands over the whole of the box's right edge: an item's page opened over the list
// leaves the list, and its edge, underneath. A menu or a notice over a part of it does not count.
export function covered(box: HTMLElement): boolean {
  if (typeof document.elementsFromPoint !== 'function') return false;
  const r = box.getBoundingClientRect();
  let over = false;
  for (const share of [0.1, 0.5, 0.9]) {
    const top = document
      .elementsFromPoint(r.right - INSET, r.top + r.height * share)
      .find((el) => !el.closest('.dotbar'));
    if (!top) continue; // off the window: it says nothing
    if (box.contains(top)) return false;
    over = true;
  }
  return over;
}

export type Options = {
  // The day of what is at the top of the box, said while the bar is dragged (the conversation's).
  day?: ((box: HTMLElement) => string) | undefined;
  // Wakes the bar for a moment when the box can scroll as it opens, so that what lies beyond is never
  // hidden by a bar that is not there.
  peek?: boolean;
};

// Wires a bar element to a box that scrolls. Returns what takes it off again.
export function attachDotBar(
  box: HTMLElement,
  bar: HTMLElement,
  { day, peek = true }: Options = {},
): () => void {
  const dots = [...bar.querySelectorAll<HTMLElement>('i')];
  const label = bar.querySelector<HTMLElement>('em');
  for (const [n, dot] of dots.entries()) dot.style.top = `${STEP / 2 + n * STEP}px`;
  box.setAttribute('data-dotbar', '');
  const gen = (attached.get(box) ?? 0) + 1;
  attached.set(box, gen);
  let dead = false;
  let timer = 0;
  let frame = 0;
  let looks: number[] = [];
  let peekFrame = 0;
  // What was last written, so that a frame in which nothing moved writes nothing, and how many frames
  // in a row have been the same.
  let stamp = '';
  let still = 0;
  // The box's rect, read at most every EDGE_LOOK ms for the pointer, never at each move.
  let seen: DOMRect | null = null;
  let hidden = false;
  let seenAt = Number.NEGATIVE_INFINITY;
  // What the person's own scrolling is, one list for this bar and the conversation's foot-watch.
  const hands = handsOn(box);
  let near = false;
  let held: { y: number; scroll: number } | null = null;
  let on = false;

  const read = (): Layout => {
    const r = box.getBoundingClientRect();
    return layoutOf({
      top: r.top,
      right: r.right,
      height: r.height,
      scrollTop: box.scrollTop,
      scrollHeight: box.scrollHeight,
      clientHeight: box.clientHeight,
    });
  };
  const place = (): Layout => {
    const l = read();
    const lit = l.lit.map((x) => x.toFixed(3));
    const next = `${l.left}|${l.top}|${l.length}|${lit.join(',')}`;
    if (next !== stamp) {
      stamp = next;
      still = 0;
      for (const [n, dot] of dots.entries()) dot.style.setProperty('--lit', lit[n] ?? '0');
      bar.style.left = `${l.left}px`;
      bar.style.top = `${l.top}px`;
      bar.style.height = `${l.length}px`;
    } else still++;
    return l;
  };
  // While it shows, it follows its box frame by frame (a panel sliding in, a page that moves), and rests
  // once the box has stood still for a while: a scroll or a new sign wakes it again.
  const follow = () => {
    frame = 0;
    if (dead || !on) return;
    place();
    if (still < REST) frame = requestAnimationFrame(follow);
  };
  // A click or a key can cover the box, or move its edge, under a still pointer (a row that opens its
  // page): a bar that shows looks again just after, and once the page has settled.
  const onAct = () => {
    if (!on) return;
    for (const l of looks) clearTimeout(l);
    looks = SETTLE.map((ms) => window.setTimeout(look, ms));
  };
  const look = () => {
    if (dead || !on) return;
    if (!covered(box)) {
      set(true);
      return;
    }
    near = false;
    held = null;
    bar.classList.remove('near', 'held');
    set(false);
  };
  const set = (shown: boolean) => {
    on = shown;
    bar.classList.toggle('on', shown);
    if (shown) {
      still = 0;
      if (!frame) frame = requestAnimationFrame(follow);
    }
    if (!shown && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };
  const hide = () => {
    if (held) return;
    if (near) {
      // The pointer rests at the edge: the bar stays, unless something came over its box meanwhile
      // (a page opened by Back, with no click and no key here).
      look();
      return;
    }
    set(false);
  };
  const show = () => {
    if (dead) return;
    if (place().max > 1 && !covered(box)) set(true);
    clearTimeout(timer);
    timer = window.setTimeout(hide, STAY);
  };

  const onScroll = () => {
    if (held || near || OWN > performance.now() - hands.at()) show();
    else if (on) place();
    if (held && label) label.textContent = day?.(box) ?? '';
  };
  const onPointer = (event: PointerEvent) => {
    if (held) return;
    const t = performance.now();
    if (!seen || t - seenAt > EDGE_LOOK) {
      seen = box.getBoundingClientRect();
      seenAt = t;
      // Looked at only where the pointer is at the edge: nothing else asks for it.
      hidden = atEdge(event.clientX, event.clientY, seen) && covered(box);
    }
    const r = seen;
    const now = event.pointerType === 'mouse' && !hidden && atEdge(event.clientX, event.clientY, r);
    // only a change (it arrives, it leaves, or it rests at the edge with the bar off) says anything
    if (now !== near || (now && !on)) {
      near = now;
      show();
    }
    bar.classList.toggle('near', now);
  };
  // A wheel over the dots, or in the window's margin past the box's edge, scrolls the box: neither is
  // inside it, so the browser moves nothing there, and that edge is where people go to scroll.
  const onWheel = (event: WheelEvent) => {
    if (dead || event.ctrlKey || event.defaultPrevented) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (!bar.contains(target)) {
      // The margin belongs to what holds the box (the frame), never to something else on the page.
      if (target === box || box.contains(target) || !target.contains(box)) return;
      const r = box.getBoundingClientRect();
      const x = event.clientX - r.right;
      if (!(x >= 0 && x <= GUTTER && event.clientY >= r.top && event.clientY <= r.bottom)) return;
    }
    if (covered(box)) return;
    hands.mark();
    const unit = event.deltaMode === 1 ? LINE : event.deltaMode === 2 ? box.clientHeight : 1;
    box.scrollTop += event.deltaY * unit;
  };
  const onDown = (event: PointerEvent) => {
    event.preventDefault();
    bar.setPointerCapture?.(event.pointerId);
    held = { y: event.clientY, scroll: box.scrollTop };
    if (label) label.textContent = day?.(box) ?? '';
    bar.classList.add('held');
    hands.mark();
  };
  const onMove = (event: PointerEvent) => {
    if (!held) return;
    // The drag writes the box's scroll itself: it says it is the person's own.
    hands.mark();
    box.scrollTop = dragTo(held, event.clientY, read());
  };
  const onUp = () => {
    held = null;
    bar.classList.remove('held');
    show();
  };

  box.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('pointermove', onPointer, { passive: true });
  document.addEventListener('click', onAct);
  document.addEventListener('keydown', onAct);
  document.addEventListener('wheel', onWheel, { passive: true });
  bar.addEventListener('pointerdown', onDown);
  bar.addEventListener('pointermove', onMove);
  bar.addEventListener('pointerup', onUp);
  bar.addEventListener('pointercancel', onUp);
  addEventListener('resize', place);
  // A box that opens with more to read than it shows says so, once, for a moment.
  if (peek)
    peekFrame = requestAnimationFrame(() => {
      peekFrame = 0;
      if (box.isConnected) show();
    });

  return () => {
    dead = true;
    clearTimeout(timer);
    for (const l of looks) clearTimeout(l);
    if (frame) cancelAnimationFrame(frame);
    if (peekFrame) cancelAnimationFrame(peekFrame);
    frame = 0;
    peekFrame = 0;
    // A box that is still leaving (a view fading out) keeps the native bar off until it has gone, so
    // that it never shows its own for a moment; one that stays gets it back after the same wait.
    const until = performance.now() + LEAVE;
    const drop = () => {
      if (attached.get(box) !== gen) return; // another bar took it over
      if (!box.isConnected || performance.now() >= until) {
        box.removeAttribute('data-dotbar');
        attached.delete(box);
      } else setTimeout(drop, 50);
    };
    drop();
    hands.off();
    box.removeEventListener('scroll', onScroll);
    document.removeEventListener('pointermove', onPointer);
    document.removeEventListener('click', onAct);
    document.removeEventListener('keydown', onAct);
    document.removeEventListener('wheel', onWheel);
    bar.removeEventListener('pointerdown', onDown);
    bar.removeEventListener('pointermove', onMove);
    bar.removeEventListener('pointerup', onUp);
    bar.removeEventListener('pointercancel', onUp);
    removeEventListener('resize', place);
    bar.classList.remove('on', 'near', 'held');
  };
}
