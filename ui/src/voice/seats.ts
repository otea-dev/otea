// Where dictation may listen: the boxes the page has drawn for it. A box takes a seat when it is
// put in the page and leaves it when it goes; whether it is in sight is read from the page itself,
// so no screen has to remember to say it. Part of the app's first load: small on purpose.

export interface Seat {
  // Whose box it is, and which (its item, topic or question included).
  id: object;
  box: string;
  element: Element;
  // The text box the words go into, where there is one (the settings have none), and its
  // microphone.
  field?: () => Element | null;
  mic?: () => Element | null;
}

const taken = new Set<Seat>();
const listeners = new Set<() => void>();
let telling = false;

// Said once for all the changes of a turn: a box redrawn in another place never reads as gone.
function changed(): void {
  if (telling || listeners.size === 0) return;
  telling = true;
  queueMicrotask(() => {
    telling = false;
    for (const listener of [...listeners]) listener();
  });
}

export function takeSeat(seat: Seat): () => void {
  taken.add(seat);
  changed();
  return () => {
    taken.delete(seat);
    changed();
  };
}

// In the page, and nothing from it up hides it, takes it off the layout or out of reach.
export function isShown(element: Element | null | undefined): boolean {
  if (!element?.isConnected) return false;
  if (getComputedStyle(element).visibility === 'hidden') return false;
  for (let at: Element | null = element; at; at = at.parentElement) {
    if (at.hasAttribute('hidden') || at.hasAttribute('inert')) return false;
    if (getComputedStyle(at).display === 'none') return false;
  }
  return true;
}

// What dictation itself draws over the page (its bubble, its window of models): it is no other
// screen. Each is told by the element it registers, never by a name anything could wear.
const own = new WeakSet<Element>();
export function ownLayer(element: Element): void {
  own.add(element);
}
const isOwn = (element: Element): boolean => {
  for (let at: Element | null = element; at; at = at.parentElement) if (own.has(at)) return true;
  return false;
};

// Another screen is painted over it: what the page shows at its middle belongs to neither side of it
// and covers it whole. A notice or a bar that only crosses it does not.
export function isCovered(element: Element): boolean {
  const box = element.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return false;
  const x = (box.left + box.right) / 2;
  const y = (box.top + box.bottom) / 2;
  let top: Element | null | undefined = document.elementFromPoint?.(x, y);
  // Under what is dictation's own, what is there is what counts.
  if (top && isOwn(top)) top = document.elementsFromPoint?.(x, y).find((each) => !isOwn(each));
  for (; top && !top.contains(element) && !element.contains(top); top = top.parentElement) {
    const over = top.getBoundingClientRect();
    if (
      over.left <= box.left &&
      over.top <= box.top &&
      over.right >= box.right &&
      over.bottom >= box.bottom
    )
      return true;
  }
  return false;
}

export const inSight = (element: Element | null | undefined): boolean =>
  !!element && isShown(element) && !isCovered(element);

const seatsOf = (id: object, box?: string) =>
  [...taken].filter((seat) => seat.id === id && (box === undefined || seat.box === box));

// The box is in sight, its text box with it, and the microphone that stops it where there is one.
export function seated(id: object, box?: string): boolean {
  return seatsOf(id, box).some((seat) => {
    if (!inSight(seat.element)) return false;
    if (!seat.field) return true;
    const mic = seat.mic?.();
    return inSight(seat.field()) && (!mic || inSight(mic));
  });
}

// Still in the page, in sight or not (another tab of a phone's screen).
export function mounted(id: object): boolean {
  return seatsOf(id).some((seat) => seat.element.isConnected);
}

let stopLooking: (() => void) | null = null;

// The page changes under the boxes in ways no one announces: an attribute, a node, a size. The
// timer is for what only a style sheet does (a media query, an animation).
const look = (): (() => void) => {
  const page = new MutationObserver(changed);
  page.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['hidden', 'inert', 'class', 'style', 'open'],
  });
  window.addEventListener('resize', changed);
  const timer = setInterval(changed, 500);
  return () => {
    page.disconnect();
    window.removeEventListener('resize', changed);
    clearInterval(timer);
  };
};

// Called after anything that may have moved a box. The page is watched only while someone asks.
export function watchSeats(listener: () => void): () => void {
  listeners.add(listener);
  stopLooking ??= look();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopLooking?.();
    stopLooking = null;
  };
}
