// Whether the person is at the foot of the conversation, read from their own scrolling only: the page
// growing or shrinking under them (a picture loads, a fold opens, a card is put away) moves the scroll
// too, and says nothing about where they are. The page follows the foot only while this says they are
// there, so reading higher up is never pulled down.
//
// What is the person's own is one list, shared with the dots bar (scrollbar/own-scroll.ts): the wheel,
// a touch, a press, a key (with the focus on the body too), a reader moving the focus, the bar dragged.

import { handsOn } from '../../scrollbar/own-scroll.ts';

export const NEAR_BOTTOM = 160;
// Going up, the foot is only the last few pixels: near the top of the foot's reach the person is
// leaving it, never to be pushed back down.
export const AT_BOTTOM = 8;
// A scroll counts as the person's own within this long after one of their inputs.
const OWN_MS = 1200;
// A smooth scroll their input started goes on frame by frame, longer than that window: a scroll that
// comes this soon after one of theirs is the same movement.
const SAME_MOVE_MS = 250;

export type Near = { current: boolean };

export function watchFoot(box: HTMLElement, near: Near): () => void {
  // How tall the page was when the person last moved it: a scroll that comes with a change of height
  // is the page's own (the browser keeping the scroll inside a page that got shorter), whatever the
  // person had just pressed.
  let tall = box.scrollHeight;
  let before = box.scrollTop;
  let movedAt = Number.NEGATIVE_INFINITY;
  const hands = handsOn(box, () => {
    tall = box.scrollHeight;
  });
  const scrolled = () => {
    const up = box.scrollTop < before;
    before = box.scrollTop;
    const grew = box.scrollHeight !== tall;
    tall = box.scrollHeight;
    if (grew) return;
    const now = performance.now();
    if (now - hands.at() > OWN_MS && now - movedAt > SAME_MOVE_MS) return;
    movedAt = now;
    near.current =
      box.scrollHeight - box.scrollTop - box.clientHeight < (up ? AT_BOTTOM : NEAR_BOTTOM);
  };
  box.addEventListener('scroll', scrolled, { passive: true });
  return () => {
    hands.off();
    box.removeEventListener('scroll', scrolled);
  };
}
