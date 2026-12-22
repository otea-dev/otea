import type { Box } from './orb-place.ts';

// What the floating button may not stand over: a button, a link, an input or a line of text of the page
// under it. It is read from what lies under the button's box (`elementsFromPoint` at a lattice of
// points over it), never from a list of pages, so a page that has not been written yet is covered too.

const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
// A card of pictures and figures, which a page marks so the button leaves it whole.
const CARD = '[data-orb-avoid]';
const CONTROL =
  'button, a[href], summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"]';

export type Probe = {
  // Every element painted at a point, topmost first.
  at: (x: number, y: number) => Element[];
  // Where an element's own text stands, line by line.
  lines: (el: Element) => Box[];
  rect: (el: Element) => Box;
};

const rectOf = (r: DOMRect): Box => ({
  left: r.left,
  top: r.top,
  right: r.right,
  bottom: r.bottom,
});

export const domProbe: Probe = {
  at: (x, y) => document.elementsFromPoint(x, y),
  rect: (el) => rectOf(el.getBoundingClientRect()),
  lines: (el) => {
    const out: Box[] = [];
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !(node.textContent ?? '').trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) out.push(rectOf(r));
    }
    return out;
  },
};

// A control this large is a row or a card, not a button: wide as a list and taller than a line.
export const ROW_AREA = 20_000;
const big = (b: Box) => (b.right - b.left) * (b.bottom - b.top) > ROW_AREA;

const inside = (b: Box, x: number, y: number) =>
  x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;

// How many things the box lies over: the distinct controls, fields and lines of text that a point of its
// lattice falls on. Zero means free. The button's own box (`own`) and what is inert are not counted.
//
// `rowLinks`: whether a row that is one big link counts as covered by any part of it (strict), or only by
// the text and the small controls on it (tolerant). A page whose rows fill the width has no strictly free
// spot, and the empty end of a row is the least that can be covered there.
export function coveredBy(
  box: Box,
  probe: Probe = domProbe,
  rowLinks = true,
  own: (el: Element) => boolean = isOwn,
) {
  const w = box.right - box.left;
  const h = box.bottom - box.top;
  // About every 28 px across and 12 px down: a line of text is 14 px and a control 30 or more.
  const cols = Math.max(2, Math.ceil(w / 28) + 1);
  const rows = Math.max(2, Math.ceil(h / 12) + 1);
  const seen = new Set<Element>();
  const lines = new Map<Element, Box[]>();
  let n = 0;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const x = box.left + 1 + ((w - 2) * i) / (cols - 1);
      const y = box.top + 1 + ((h - 2) * j) / (rows - 1);
      for (const el of probe.at(x, y)) {
        if (own(el) || seen.has(el)) continue;
        if (el.matches(CARD)) {
          seen.add(el);
          n++;
          continue;
        }
        // a control or a field is covered by any part of it, a row that is one link included; each
        // counts once, however many points fall on it
        if (el.matches(FIELD) || el.matches(CONTROL)) {
          if (!rowLinks && !el.matches(FIELD) && big(probe.rect(el))) continue;
          seen.add(el);
          n++;
          continue;
        }
        // text is covered only where a line of it stands, not on the empty corner of its paragraph
        let own_ = lines.get(el);
        if (!own_) {
          own_ = probe.lines(el);
          lines.set(el, own_);
        }
        if (own_.some((line) => inside(line, x, y))) {
          seen.add(el);
          n++;
        }
      }
    }
  }
  return n;
}

// The button itself, and the layers that are not the page (a menu or a notice that lies over it is
// the page's business, and the button moving for it would be a jump for nothing).
function isOwn(el: Element): boolean {
  return el.closest('.ask-btn') !== null || el.closest('[inert]') !== null;
}
