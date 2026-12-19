// The desk's scroll bar: seven of the ground's own dots, over the room the native bar leaves, which
// stays underneath (wheel, touch, keyboard, a reader, find in page all scroll the box as ever). The dot
// that stands for the place is the clear one and its neighbours are at half, the first at the very top
// and the last at the very end; it shows when the person scrolls and a moment after, or with the pointer
// at the edge, and it can be dragged. The numbers are the ones the owner approved.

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

// The keys that scroll a box: they are signs of the person's own.
export const SCROLL_KEY = /^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/;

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
  let timer = 0;
  let frame = 0;
  let lastInput = Number.NEGATIVE_INFINITY;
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
    for (const [n, dot] of dots.entries())
      dot.style.setProperty('--lit', (l.lit[n] ?? 0).toFixed(3));
    bar.style.left = `${l.left}px`;
    bar.style.top = `${l.top}px`;
    bar.style.height = `${l.length}px`;
    return l;
  };
  // While it shows, it follows its box frame by frame (a panel sliding in, a page that moves).
  const follow = () => {
    frame = 0;
    if (!on) return;
    place();
    frame = requestAnimationFrame(follow);
  };
  const set = (shown: boolean) => {
    on = shown;
    bar.classList.toggle('on', shown);
    if (shown && !frame) frame = requestAnimationFrame(follow);
    if (!shown && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  };
  const hide = () => {
    if (near || held) return;
    set(false);
  };
  const show = () => {
    if (place().max > 1) set(true);
    clearTimeout(timer);
    timer = window.setTimeout(hide, STAY);
  };

  const input = () => {
    lastInput = performance.now();
  };
  const onKey = (event: KeyboardEvent) => {
    const at = document.activeElement;
    if (SCROLL_KEY.test(event.key) && (at === document.body || box.contains(at))) input();
  };
  const onScroll = () => {
    if (held || near || OWN > performance.now() - lastInput) show();
    else if (on) place();
    if (held && label) label.textContent = day?.(box) ?? '';
  };
  const onPointer = (event: PointerEvent) => {
    if (held) return;
    const r = box.getBoundingClientRect();
    const now = event.pointerType === 'mouse' && atEdge(event.clientX, event.clientY, r);
    if (now || near) {
      near = now;
      show();
    }
    bar.classList.toggle('near', now);
  };
  const onDown = (event: PointerEvent) => {
    event.preventDefault();
    bar.setPointerCapture?.(event.pointerId);
    held = { y: event.clientY, scroll: box.scrollTop };
    if (label) label.textContent = day?.(box) ?? '';
    bar.classList.add('held');
  };
  const onMove = (event: PointerEvent) => {
    if (held) box.scrollTop = dragTo(held, event.clientY, read());
  };
  const onUp = () => {
    held = null;
    bar.classList.remove('held');
    show();
  };

  box.addEventListener('wheel', input, { passive: true });
  box.addEventListener('touchmove', input, { passive: true });
  box.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointermove', onPointer, { passive: true });
  bar.addEventListener('pointerdown', onDown);
  bar.addEventListener('pointermove', onMove);
  bar.addEventListener('pointerup', onUp);
  bar.addEventListener('pointercancel', onUp);
  addEventListener('resize', place);
  // A box that opens with more to read than it shows says so, once, for a moment.
  if (peek) requestAnimationFrame(() => box.isConnected && show());

  return () => {
    clearTimeout(timer);
    if (frame) cancelAnimationFrame(frame);
    box.removeAttribute('data-dotbar');
    box.removeEventListener('wheel', input);
    box.removeEventListener('touchmove', input);
    box.removeEventListener('scroll', onScroll);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointermove', onPointer);
    bar.removeEventListener('pointerdown', onDown);
    bar.removeEventListener('pointermove', onMove);
    bar.removeEventListener('pointerup', onUp);
    bar.removeEventListener('pointercancel', onUp);
    removeEventListener('resize', place);
    bar.classList.remove('on', 'near', 'held');
  };
}
