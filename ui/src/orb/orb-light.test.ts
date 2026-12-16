import { describe, expect, it } from 'vitest';
import { drawMark, type Mark, type Palette } from './orb-draw.ts';
import { TARGET } from './orb-state.ts';

// The mark's soft lights (its aura, the orb's halo) fade out inside its canvas: one that reaches past
// the edge is cut in a straight line, and the mark stands in a faint square (B8). In the floating
// button the mark has no light of its own at all.

const P: Palette = {
  v: [120, 78, 214],
  b: [64, 96, 225],
  core: [255, 255, 255],
  grey: [150, 155, 168],
  light: true,
};

type Light = { x: number; y: number; r: number };

// Every radial light drawn over ~40 s of the mark's life, its centre from the canvas's middle.
function lights(size: number, bare: boolean): Light[] {
  const seen: Light[] = [];
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get: (target, name) => {
      if (name === 'createRadialGradient') {
        return (_x0: number, _y0: number, _r0: number, x: number, y: number, r: number) => {
          seen.push({ x, y, r });
          return { addColorStop: () => undefined };
        };
      }
      return Reflect.get(target, name) ?? (() => undefined);
    },
  });
  const mark: Mark = { ctx, size, small: true, bare };
  for (let t = 0; t < 40; t += 0.25) drawMark(mark, t, t, TARGET.thinking, P);
  return seen;
}

describe('the light of the mark', () => {
  it.each([22, 34, 40, 48])('at %i px it ends before the edge of its canvas', (size) => {
    const all = lights(size, false);
    expect(all.length).toBeGreaterThan(0);
    const past = all.filter(
      ({ x, y, r }) => Math.max(Math.abs(x), Math.abs(y)) + r > size / 2 + 0.01,
    );
    expect(past).toEqual([]);
  });

  it('is none in the floating button: what is left is the orb itself', () => {
    expect(Math.max(...lights(34, true).map(({ r }) => r))).toBeLessThan(34 * 0.12);
  });
});
