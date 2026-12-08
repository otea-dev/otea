// The letters of the logo, from the repo's own logo file (the topbar's wordmark in outlines, in font
// units). The intro folds the t, e and a toward the o; each goes in its own SVG, so it can swing in
// perspective. The logo stays the one source: nothing here is drawn by hand.
import logo from '../../docs/images/otea-logo-dark.svg?raw';

// Where each letter starts and ends along the logo's x axis (font units), and the o's centre.
export const GLYPH_BOUNDS = [
  { x0: 613, x1: 938.7 },
  { x0: 972.6, x1: 1498.5 },
  { x0: 1544.7, x1: 2080.4 },
] as const;
export const O_CENTRE = { x: 305.5, y: -265.6 } as const;

export function letterPaths(): [string, string, string] {
  const d = [...logo.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]).at(-1);
  if (!d) throw new Error('otea-logo-dark.svg: no wordmark path found');
  const letters = ['', '', ''] as [string, string, string];
  for (const part of d.split(/Z(?=M)/)) {
    const sub = part.endsWith('Z') ? part : `${part}Z`;
    const x = Number(/^M(-?[\d.]+)/.exec(sub)?.[1]);
    // t, e, a; the a has a second contour (its counter), which goes with it
    letters[x < 972 ? 0 : x < 1544 ? 1 : 2] += sub;
  }
  if (letters.some((l) => !l))
    throw new Error('otea-logo-dark.svg: expected the letters t, e and a');
  return letters;
}
