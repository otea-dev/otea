// What says a scroll of a box is the person's own: the one list, read by the dots bar (it shows only
// for their scrolling) and by the conversation's foot-watch (it follows the foot only while they are
// there). A scroll the page makes (a picture loads, a card goes away, the foot follows a new message)
// comes with none of these.
//
// Their hands: the wheel, a touch, a press in the box (its native bar included), a key in the box or,
// with the focus on the page's body, one that scrolls it, the focus moving into the box (a reader or
// the Tab key brings what it reaches into view), and the dots bar dragged (it writes the box's scroll
// itself, so it says so with `mark`). Both ask the same box and share one set of listeners.

// The keys that scroll a box: they are signs of the person's own.
export const SCROLL_KEY = /^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/;

export type Hands = {
  // When (performance.now) the person last did one of these on the box.
  at(): number;
  // The person moved the box by a means the box cannot see (the dots bar dragged).
  mark(): void;
  // Stops listening for this user; the last one takes the listeners off the box.
  off(): void;
};

type Shared = { at: number; users: Set<() => void>; mark(): void; stop(): void };
const boxes = new WeakMap<HTMLElement, Shared>();

const SIGNS = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown', 'focusin'] as const;

function shareOf(box: HTMLElement): Shared {
  const found = boxes.get(box);
  if (found) return found;
  const made: Shared = {
    at: Number.NEGATIVE_INFINITY,
    users: new Set(),
    mark() {
      made.at = performance.now();
      for (const fn of made.users) fn();
    },
    stop() {
      for (const name of SIGNS) box.removeEventListener(name, made.mark);
      document.removeEventListener('keydown', onBody);
    },
  };
  // A key with the focus on the page's body scrolls the box too, though no event reaches it.
  const onBody = (event: KeyboardEvent) => {
    if (SCROLL_KEY.test(event.key) && document.activeElement === document.body) made.mark();
  };
  for (const name of SIGNS) box.addEventListener(name, made.mark, { passive: true });
  document.addEventListener('keydown', onBody);
  boxes.set(box, made);
  return made;
}

export function handsOn(box: HTMLElement, onInput: () => void = () => undefined): Hands {
  const shared = shareOf(box);
  shared.users.add(onInput);
  return {
    at: () => shared.at,
    mark: () => shared.mark(),
    off: () => {
      shared.users.delete(onInput);
      if (shared.users.size > 0) return;
      shared.stop();
      if (boxes.get(box) === shared) boxes.delete(box);
    },
  };
}
