// Where the assistant's floating button stands, and how big, so nobody has to move it. Pure rules over
// numbers (rects, scroll steps, what the button says); the DOM that feeds them is `use-orb-place.ts`.
//
//   over a band   a band or dock at the foot of a pane (the decision kept at the sheet's foot, the form's
//                 buttons) sets the lowest the button may stand: above it, with a clear margin
//   reading       while the person scrolls down the pane under it the button shrinks to its mark; it is
//                 whole again when they scroll up, stop for a moment, come near it or focus it, and never
//                 shrinks while it says something they must see
//   out of the way  at rest, if it covers a button, a link, an input or a line of text, it stands on the
//                 nearest free spot up the same edge

export type Box = { left: number; top: number; right: number; bottom: number };

// The button's own measures (orb.css): how far its foot stands from the window's at rest, and the
// clear margin it keeps over a band.
export const REST = 22;
export const CLEAR = 14;
// A band touches the foot of the window when its bottom is this near it.
const FOOT = 8;

export const boxOf = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

const overlapsX = (a: Box, b: Box) => a.left < b.right && b.left < a.right;

// How far the button's foot must stand from the window's: the rest (`REST`), or higher so that its bottom
// edge is `CLEAR` over the top of the highest band that lies at the foot of the window over the
// button's own columns. A band that does not reach the foot (a form's buttons the page has not
// scrolled to) is page, not band: the button is moved off it as it is off anything else.
export function liftOver(
  bands: readonly Box[],
  view: { h: number },
  button: { left: number; right: number },
): number {
  let bottom = REST;
  for (const band of bands) {
    if (band.bottom < view.h - FOOT || band.top >= view.h) continue;
    if (!overlapsX(band, { left: button.left, right: button.right, top: 0, bottom: 0 })) continue;
    bottom = Math.max(bottom, view.h - band.top + CLEAR);
  }
  return bottom;
}

// The mark alone (orb.css, `data-small`): its size, and how far its edge stands from the window's right,
// against the whole button's `EDGE_WHOLE`. On a page that fills the width the whole button has no free
// spot, but the mark, against the edge, stands in the gutter beyond the page's column.
export const MARK = 36;
export const EDGE_WHOLE = 22;
export const EDGE_MARK = 12;
// The most it goes up the edge to find a free spot: further is not where the person left it.
export const MAX_TRAVEL = 120;

// The spots up the edge, nearest first, from where the button stands (`dy` 0) up to `maxTravel` and to the
// least top it may reach. `covers` says how many things a box lies over (0: free). Returns how far up, and
// how many things it covers there: where nothing is free, the spot that covers least, the nearest of those.
export function freeSpot(o: {
  // The button where it stands at rest.
  base: Box;
  // The highest its top may stand (under the top bar).
  minTop: number;
  step: number;
  maxTravel: number;
  covers: (box: Box) => number;
}): { dy: number; n: number } {
  const { base, minTop, step, maxTravel, covers } = o;
  let best = { dy: 0, n: Number.POSITIVE_INFINITY };
  for (let dy = 0; dy <= maxTravel && base.top - dy >= minTop; dy += step) {
    const n = covers({ ...base, top: base.top - dy, bottom: base.bottom - dy });
    if (n === 0) return { dy, n };
    if (n < best.n) best = { dy, n };
  }
  return best.n === Number.POSITIVE_INFINITY ? { dy: 0, n: 0 } : best;
}

// ───────── reading: the button shrinks while the person scrolls down ─────────

// How far they scroll down, in one go, before the button steps back, and how little a scroll up brings it
// back (a wheel notch is more than both).
export const DOWN_PX = 28;
export const UP_PX = 6;
// How long the pane has been still before the button is whole again.
export const STILL_MS = 700;
// How near the pointer must come for the button to be whole (px from its edge).
export const NEAR_PX = 72;

export type Look = {
  small: boolean;
  // The way down since the last way up, or since it came back whole.
  down: number;
};

export const WHOLE: Look = { small: false, down: 0 };

// Something the person must see on the button: an unread answer of the assistant's, or «Conectar
// asistente» before they have ever pressed it.
export function mustSee(facts: { asked: number; connect: boolean; connectTold: boolean }): boolean {
  return facts.asked > 0 || (facts.connect && !facts.connectTold);
}

// A step of the pane's scroll (px, positive down). `hold`: something keeps the button whole (it shows
// what must be seen, the pointer is near, or it has the focus).
export function scrolled(look: Look, dy: number, hold: boolean): Look {
  if (hold) return look.small || look.down ? WHOLE : look;
  if (dy < 0) return -dy >= UP_PX ? WHOLE : look;
  if (dy === 0) return look;
  const down = look.down + dy;
  return { small: look.small || down >= DOWN_PX, down };
}

// Whether a point is near a box (the pointer's room around the button).
export function near(box: Box, x: number, y: number, room = NEAR_PX): boolean {
  return (
    x >= box.left - room && x <= box.right + room && y >= box.top - room && y <= box.bottom + room
  );
}
