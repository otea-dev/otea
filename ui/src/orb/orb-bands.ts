import { useEffect } from 'react';
import type { Box } from './orb-place.ts';

// The bands and docks at the foot of a pane that the assistant's floating button stands above (the
// decision kept at the sheet's foot, a form's buttons, the day's composers to come). A band makes itself
// known with `useOrbBand`: the button reads where each one stands, from its box on the page, so there is
// no offset per page and a band that is not there (or not at the foot) asks nothing.

const bands = new Set<Element>();
const listeners = new Set<() => void>();
const notify = () => {
  for (const fn of [...listeners]) fn();
};

export const orbBands = {
  // A band is there: its size changing or its going tells the button.
  add(el: Element): () => void {
    bands.add(el);
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(notify);
    watch?.observe(el);
    notify();
    return () => {
      watch?.disconnect();
      bands.delete(el);
      notify();
    };
  },
  boxes(): Box[] {
    return [...bands].map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    });
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

// Marks the element as a band while it is mounted: `useOrbBand(el)` with the element held in state.
export function useOrbBand(el: Element | null): void {
  useEffect(() => (el ? orbBands.add(el) : undefined), [el]);
}
