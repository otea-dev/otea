// The words round a drawing: its title over it, as a heading, and why it has its form under it,
// small and said as the agent's. Both are as wide as the drawing, never narrower than reads well nor
// wider than what of it is seen.

import { t } from '../i18n/i18n.ts';
import { wrapText } from './box-size.ts';
import type { Rect } from './layout.ts';

// About the width of a character and the height of a line, at the sizes of forms.css.
const HEAD = { char: 10, line: 25, gap: 18 } as const;
const WHY = { char: 7.3, line: 20, gap: 16 } as const;
// What a story's label takes over a box, or under it on a timeline (story/StoryLayer.tsx).
const LABEL = 56;
const WIDE = 720;
const LEAST_WIDE = 420;

export type Captions = { title?: Rect | undefined; why?: Rect | undefined };

export function captionsOf(
  {
    title,
    why,
    told,
  }: { title?: string | undefined; why?: string | undefined; told?: boolean | undefined },
  drawing: Rect,
  narrow: boolean,
  // The widest they may be: what of the drawing is seen, in the world.
  across = Number.POSITIVE_INFINITY,
): Captions {
  if (!title && !why) return {};
  // With a story on a phone they keep to the drawing's width: a step is framed round what it names.
  const natural = narrow
    ? Math.min(400, Math.max(told ? 200 : 300, drawing.w))
    : Math.max(LEAST_WIDE, Math.min(drawing.w, WIDE));
  const w = Math.min(natural, across);
  // Over a narrower drawing they stand centred on it.
  const x = drawing.x - Math.max(0, (w - drawing.w) / 2);
  const tall = (words: string, set: { char: number; line: number }) =>
    wrapText(words, Math.max(8, Math.floor(w / set.char))).length * set.line;
  const out: Captions = {};
  if (title) {
    const h = tall(title, HEAD);
    out.title = { x, y: drawing.y - h - (told ? LABEL : HEAD.gap), w, h };
  }
  if (why) {
    const h = tall(`${t('live.why')} ${why}`, WHY);
    out.why = { x, y: drawing.y + drawing.h + (told ? LABEL : WHY.gap), w, h };
  }
  return out;
}
