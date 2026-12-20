// Whether the person is at the foot of the conversation, read from their own scrolling only: the page
// growing or shrinking under them (a picture loads, a fold opens, a card is put away) moves the scroll
// too, and says nothing about where they are. The page follows the foot only while this says they are
// there, so reading higher up is never pulled down.

export const NEAR_BOTTOM = 160;
// Going up, the foot is only the last few pixels: near the top of the foot's reach the person is
// leaving it, never to be pushed back down.
export const AT_BOTTOM = 8;
// A scroll counts as the person's own within this long after one of their inputs.
const OWN_MS = 1200;

export type Near = { current: boolean };

export function watchFoot(box: HTMLElement, near: Near): () => void {
  let touched = Number.NEGATIVE_INFINITY;
  let before = box.scrollTop;
  // How tall the page was when the person last moved it: a scroll that comes with a change of height
  // is the page's own (the browser keeping the scroll inside a page that got shorter), whatever the
  // person had just pressed.
  let tall = box.scrollHeight;
  const touch = () => {
    touched = performance.now();
    tall = box.scrollHeight;
  };
  const scrolled = () => {
    const up = box.scrollTop < before;
    before = box.scrollTop;
    const grew = box.scrollHeight !== tall;
    tall = box.scrollHeight;
    if (grew) return;
    if (performance.now() - touched > OWN_MS) return;
    near.current =
      box.scrollHeight - box.scrollTop - box.clientHeight < (up ? AT_BOTTOM : NEAR_BOTTOM);
  };
  const inputs = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'keydown'] as const;
  for (const name of inputs) box.addEventListener(name, touch, { passive: true });
  box.addEventListener('scroll', scrolled, { passive: true });
  return () => {
    for (const name of inputs) box.removeEventListener(name, touch);
    box.removeEventListener('scroll', scrolled);
  };
}
