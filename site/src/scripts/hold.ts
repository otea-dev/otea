// Which blocks hold (styles/hold.css). A block holds on a wide screen when its content, whole, fits in the screen under the bar
// with a little air each side; a window too short for it, a phone, a tablet and a scene that is only stills keep the block in the
// flow. It is judged again when the window, the fonts, the block's own size or the scene's mode change, never on scroll.
import { zoom } from './zoom.ts';

const AIR = 16; // the least air, above and below the content, in the held screen
const WIDE = matchMedia('(min-width: 1100px)');
const holds = [...document.querySelectorAll<HTMLElement>('.hold')];

// the content's height, in the page's units: what the block shows, whole (the words and the stage of a demo, the wrap of a section)
function need(sec: HTMLElement): number {
  const parts = [
    ...sec.querySelectorAll<HTMLElement>(
      sec.dataset.fit ?? ':scope > .hold-in > :not(.hold-lanes)',
    ),
  ];
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const e of parts) {
    const r = e.getBoundingClientRect();
    if (!r.height) continue;
    top = Math.min(top, r.top);
    bottom = Math.max(bottom, r.bottom);
  }
  return bottom > top ? (bottom - top) / zoom() : 0;
}

function judge() {
  const bar =
    Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bar-h')) || 56;
  const room = innerHeight - bar - 2 * AIR;
  for (const sec of holds) {
    const on = WIDE.matches && sec.dataset.mode !== 'stills' && need(sec) <= room;
    if (on !== sec.hasAttribute('data-held')) sec.toggleAttribute('data-held', on);
  }
}

let queued = 0;
const queue = () => {
  cancelAnimationFrame(queued);
  queued = requestAnimationFrame(judge);
};
judge();
addEventListener('resize', queue);
document.fonts?.ready.then(queue);
const watch = new ResizeObserver(queue);
const modes = new MutationObserver(queue);
for (const sec of holds) {
  for (const e of sec.querySelectorAll(sec.dataset.fit ?? ':scope > .hold-in > :not(.hold-lanes)'))
    watch.observe(e);
  modes.observe(sec, { attributes: true, attributeFilter: ['data-mode'] });
}
