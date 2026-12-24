// The colours of a theme as plain sRGB, asked of the page's own stylesheets: the same expressions
// the canvas's rules use (tokens.css, looks.css), so an export looks as the screen does, in either
// theme whatever the screen shows.

import type { Hue } from '../../../../../src/core/diagram-look.ts';

export type Theme = 'light' | 'dark';

// An expression in CSS (`var(--ink)`, a `color-mix`), under a hue or none, as `rgba()` or `#rrggbb`.
export type Paint = (css: string, hue?: Hue) => string;

const cache = new Map<string, string>();

let surface: CanvasRenderingContext2D | undefined;

// One colour asked of the stylesheets, under the theme wanted and back as it was.
function resolve(theme: Theme, css: string, hue: Hue | undefined): string {
  const root = document.documentElement;
  const was = root.dataset.theme;
  const probe = document.createElement('div');
  probe.style.display = 'none';
  probe.style.color = css;
  if (hue) probe.dataset.hue = hue;
  document.body.append(probe);
  root.dataset.theme = theme;
  if (!surface) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    surface = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  }
  surface.clearRect(0, 0, 1, 1);
  surface.fillStyle = getComputedStyle(probe).color;
  surface.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = surface.getImageData(0, 0, 1, 1).data;
  probe.remove();
  if (was === undefined) delete root.dataset.theme;
  else root.dataset.theme = was;
  const hex = (v: number) => v.toString(16).padStart(2, '0');
  return a === 255
    ? `#${hex(r)}${hex(g)}${hex(b)}`
    : `rgba(${r},${g},${b},${Math.round((a / 255) * 1000) / 1000})`;
}

// Asked once and kept: a frame of a film costs no reading of styles.
export function withPaint<T>(theme: Theme, draw: (paint: Paint) => T): T {
  return draw((css, hue) => {
    const key = `${theme} ${hue ?? ''} ${css}`;
    let out = cache.get(key);
    if (out === undefined) {
      out = resolve(theme, css, hue);
      cache.set(key, out);
    }
    return out;
  });
}

export const mix = (a: string, percent: number, b: string): string =>
  `color-mix(in oklab, ${a} ${percent}%, ${b})`;
