import { clamp } from '../motion/curves.ts';

// The size a person gives a side of the desk (the rail, «Historial», the assistant's panel), pure:
// where it is kept, what a stored value becomes, and what a key does. The divider beside an open item
// (views/detail/frame.ts) keeps its own bounds; this is the same grammar for the other sides.

// A key's step on the handle; Shift takes a bigger one.
export const STEP = 16;
export const STEP_BIG = 64;

// The width in force: what was stored (or the default when nothing, or nothing sensible, is), held
// inside the bounds of the moment. A window that shrank below what was stored shows it clamped, and the
// stored number stays, so the person's choice returns when there is room again.
export function sizeOf(stored: number | null, def: number, [lo, hi]: [number, number]): number {
  return Math.round(clamp(stored ?? def, lo, Math.max(lo, hi)));
}

// What a key does on a handle: a new width, or `home` (the default, forgetting the stored width).
// `dir` is where the edge moves as the width grows: 1 when the handle is on the right of what it sizes
// (the rail), -1 when it is on its left («Historial», the panel). An arrow moves the edge that way.
export function resizeKey(
  key: string,
  shift: boolean,
  w: number,
  [lo, hi]: [number, number],
  dir: 1 | -1,
): { w: number } | 'home' | null {
  const step = shift ? STEP_BIG : STEP;
  const top = Math.max(lo, hi);
  if (key === 'ArrowRight') return { w: clamp(w + dir * step, lo, top) };
  if (key === 'ArrowLeft') return { w: clamp(w - dir * step, lo, top) };
  if (key === 'Home') return { w: lo };
  if (key === 'End') return { w: top };
  if (key === 'Enter') return 'home';
  return null;
}

// The stored number, or null when there is none or it is not a size (localStorage is the desk's own
// place for what a person sets on this device; the server never sees it).
export function readSize(key: string): number | null {
  try {
    const v = Number(localStorage.getItem(key));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

export function keepSize(key: string, w: number | null): void {
  try {
    if (w === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(Math.round(w)));
  } catch {
    // kept for this page only
  }
}

// The bounds of each side, for the window (or the page) of the moment. The centre keeps a usable
// width, whatever a side was given: the rail takes at most 360 px and never more than the window
// less 720; «Historial» at most 560 and the page keeps 560 for the conversation; the panel (over the
// page) at most 840 and leaves 360 of the page in sight.
export const railRange = (windowWidth: number): [number, number] => [
  220,
  Math.max(220, Math.min(360, windowWidth - 720)),
];
export const sideRange = (pageWidth: number): [number, number] => [
  300,
  Math.max(300, Math.min(560, pageWidth - 560)),
];
export const panelRange = (windowWidth: number): [number, number] => [
  420,
  Math.max(420, Math.min(840, windowWidth - 360)),
];

export const railBounds = (): [number, number] => railRange(window.innerWidth);
export const panelBounds = (): [number, number] => panelRange(window.innerWidth);
export const sideBounds = (): [number, number] =>
  sideRange(document.querySelector<HTMLElement>('.hb')?.clientWidth ?? 1200);
