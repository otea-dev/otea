// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Choreo, part } from '../motion/choreo.ts';
import { archOpen } from './sheet-arch.ts';

// The sheet comes up with its edge arched, the middle first. Only as it first opens: closed half
// way, or opened again, it moves from where it is.

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

const points = (frame: Keyframe | undefined) =>
  [...String(frame?.clipPath).matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
  }));

describe('a sheet with an arched edge', () => {
  it('starts below the screen, leads with its middle and ends flat and unclipped', () => {
    const arch = archOpen(390, 300);
    const kf = arch.kf;
    expect(kf[0]?.transform).toBe('translateY(302px)');
    const half = points(kf[Math.floor(kf.length / 4)]).slice(0, -2);
    const middle = half[Math.floor(half.length / 2)];
    expect(middle?.y).toBeLessThan(half[0]?.y ?? 0);
    expect(kf.at(-1)).toEqual({ transform: 'translateY(0px)', clipPath: 'none' });
  });

  it('is what Choreo opens with the first time, and never on the way back', () => {
    const asked: Keyframe[][] = [];
    const el = {
      animate: (kf: Keyframe[]) => {
        asked.push(kf);
        return { cancel: () => {} } as unknown as Animation;
      },
    } as unknown as Element;
    vi.stubGlobal('getComputedStyle', () => ({ transform: 'matrix(1, 0, 0, 1, 0, 40)' }));
    const open = archOpen(390, 300);
    const ch = new Choreo([
      part(
        el,
        { transform: 'translateY(100%)' },
        { transform: 'translateY(0px)' },
        560,
        'settle',
        0,
        {
          open,
        },
      ),
    ]);
    void ch.go(1);
    expect(asked[0]).toBe(open.kf);
    void ch.go(0);
    void ch.go(1);
    expect(asked[1]).toEqual([
      { transform: 'matrix(1, 0, 0, 1, 0, 40)' },
      { transform: 'translateY(100%)' },
    ]);
    expect(asked[2]?.length).toBe(2);
    vi.unstubAllGlobals();
  });

  it('is not used with motion reduced', () => {
    localStorage.setItem('otea.motion', 'reduced');
    const asked: Keyframe[][] = [];
    const el = {
      animate: (kf: Keyframe[]) => {
        asked.push(kf);
        return { cancel: () => {} } as unknown as Animation;
      },
    } as unknown as Element;
    const ch = new Choreo([
      part(
        el,
        { transform: 'translateY(100%)' },
        { transform: 'translateY(0px)' },
        560,
        'settle',
        0,
        {
          open: archOpen(390, 300),
        },
      ),
    ]);
    void ch.go(1);
    expect(JSON.stringify(asked[0])).not.toContain('polygon');
  });
});
