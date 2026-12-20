import { type RefObject, useEffect } from 'react';

// Reading folds the top away, as a browser's bar does: while the person reads downwards (the thread
// or a page scrolled by their own finger) the top bar and what stands over the thread leave, and
// the first move upwards brings them back. Only the person's own scrolling counts: a message that
// arrives, a link to a turn or the page's own settling move the thread without folding anything.
// The fold is `data-reading` on the root (hablar.css reads it, and only on a short phone page,
// `ROOM_QUERY`): nothing in the thread changes size, so the line being read stays where it is.

// How far down, in one run, before it folds: a nudge is not reading.
export const FOLD_AFTER = 28;
// How far up, in one run, before it comes back: the first move upwards is enough, a tremor is not.
export const SHOW_AFTER = 6;
// Near the top there is nothing to read past: the top stays.
export const NEAR_TOP = 56;
// A finger lifted leaves the thread moving for a while (its momentum): still the person's.
export const OWN_FOR = 1100;

export type Fold = {
  folded: boolean;
  // Where the thread was last seen, and how far it has gone one way since it turned.
  last: number;
  run: number;
};

export const resting = (top = 0): Fold => ({ folded: false, last: top, run: 0 });

// One scroll event: where the thread is now, and whether the person is the one moving it. `end` is the
// most it can scroll to: a phone's page that is pulled past either end springs back (iOS), and that
// spring is a move up from the end (or down from before the start) that nobody made.
export function foldStep(
  was: Fold,
  top: number,
  own: boolean,
  end = Number.POSITIVE_INFINITY,
): Fold {
  const delta = top - was.last;
  if (delta === 0) return was;
  // The page moved by itself: it is followed, and the top stays as it was.
  if (!own) return { folded: was.folded, last: top, run: 0 };
  // Pulled past the start, or springing back from past the end to it: no one's reading either.
  if (top < 0 || (delta < 0 && top >= end - 1)) return { folded: was.folded, last: top, run: 0 };
  const run = Math.sign(delta) === Math.sign(was.run) ? was.run + delta : delta;
  if (top <= 0 || run <= -SHOW_AFTER) return { folded: false, last: top, run };
  if (run >= FOLD_AFTER && top >= NEAR_TOP) return { folded: true, last: top, run };
  return { folded: was.folded, last: top, run };
}

const KEYS = new Set([
  'ArrowDown',
  'ArrowUp',
  'PageDown',
  'PageUp',
  'Home',
  'End',
  ' ',
  'Spacebar',
]);

// Folds the top of the page while its `box` is read downwards; `top` is what folds (a focus that
// lands in it brings it back, so a keyboard or a screen reader never meets a control that is out of
// sight). `on` off (a page that is not short, a keyboard that is up): nothing folds.
export function useFoldOnRead(
  box: RefObject<HTMLElement | null>,
  top: RefObject<HTMLElement | null>,
  on: boolean,
  // What the box is (the thread, the list of topics): a change reads again from where it stands.
  which: string = '',
): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `which` says the box under the ref changed
  useEffect(() => {
    const el = box.current;
    if (!on || !el) return;
    const root = document.documentElement;
    let fold = resting(el.scrollTop);
    let input = Number.NEGATIVE_INFINITY;
    const touched = () => {
      input = performance.now();
    };
    const keyed = (event: KeyboardEvent) => {
      if (KEYS.has(event.key)) touched();
    };
    const apply = (folded: boolean) => {
      if (folded) root.dataset.reading = 'down';
      else delete root.dataset.reading;
    };
    const scrolled = () => {
      // (a box with nothing to scroll has no end to spring back from)
      const end = el.scrollHeight - el.clientHeight;
      const next = foldStep(
        fold,
        el.scrollTop,
        performance.now() - input < OWN_FOR,
        end > 0 ? end : Number.POSITIVE_INFINITY,
      );
      if (next.folded !== fold.folded) apply(next.folded);
      fold = next;
    };
    const unfold = () => {
      fold = { ...fold, folded: false, run: 0 };
      apply(false);
    };
    el.addEventListener('scroll', scrolled, { passive: true });
    // A touch that only lands (a tap on an answer) is no reading: the thread settling after it is the
    // page's own. A finger that drags is.
    el.addEventListener('touchmove', touched, { passive: true });
    el.addEventListener('wheel', touched, { passive: true });
    el.addEventListener('keydown', keyed);
    const above = top.current;
    above?.addEventListener('focusin', unfold);
    return () => {
      el.removeEventListener('scroll', scrolled);
      el.removeEventListener('touchmove', touched);
      el.removeEventListener('wheel', touched);
      el.removeEventListener('keydown', keyed);
      above?.removeEventListener('focusin', unfold);
      delete root.dataset.reading;
    };
  }, [box, top, on, which]);
}
