// How large a still picture of a diagram is, on the item's page, on the phone's card and in the
// conversation: the one rule. No word under 12 px on the screen (titles, messages, dates, rows), nor
// under 11 px for what is written on a box besides its name. Within that it takes the width it has
// and the height its drawing asks for; past that it shows its start at that size and says so.

import { LONG_NAME } from './Box.tsx';
import { kindWord } from './kinds.ts';
import type { Drawn } from './model.ts';

export const FLOOR = { words: 12, details: 11 } as const;
// Room round the drawing, inside its frame.
export const EDGE = 14;
export const EDGE_NARROW = 6;
// The most height it takes before only its start shows.
export const TALL = 640;

// The sizes of the words in the drawing's own measure (live.css and forms.css).
const SIZE = {
  title: 16.5,
  smallTitle: 13.5,
  formWords: 15,
  flowLabel: 12.5,
  why: 15,
  // A box's details, and its kind, marks and the like as a still picture writes them.
  details: 13,
} as const;

// The smallest scale the picture is drawn at: its smallest words are then at their floor.
export function leastScale(view: Drawn): number {
  const form = !!view.form;
  const words: number[] = [form ? SIZE.formWords : SIZE.title, SIZE.why];
  const details: number[] = [];
  if (!form && view.nodes.some((n) => n.under !== undefined || n.label.length > LONG_NAME))
    words.push(SIZE.smallTitle);
  if (view.edges.some((e) => e.label)) words.push(form ? SIZE.formWords : SIZE.flowLabel);
  const beside = view.nodes.some(
    (n) => n.description || n.was || n.mark || n.mine.length || (!n.slim && kindWord(n.kind)),
  );
  if (beside || (!form && view.zones.length)) details.push(SIZE.details);
  return Math.max(FLOOR.words / Math.min(...words), ...details.map((size) => FLOOR.details / size));
}

export type StillSize = { width: number; height: number; clipped: boolean };

// The drawing of `whole` in `room` px: never larger than it is, never under `least`.
export function stillSize(
  whole: { w: number; h: number },
  room: number,
  least: number,
  { edge = EDGE, tall = TALL }: { edge?: number; tall?: number } = {},
): StillSize {
  const k = Math.min(1, Math.max(least, (room - edge * 2) / whole.w));
  const width = whole.w * k + edge * 2;
  const height = whole.h * k + edge * 2;
  return { width, height, clipped: width > room + 1 || height > tall + 1 };
}
