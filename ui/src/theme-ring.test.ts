// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { switchChoice } from './theme-dom.ts';

// The new theme grows as a circle whose edge is a lit line; the line is gone with the circle.

let finish: () => void = () => undefined;
let asked: Record<string, unknown>[] = [];

beforeEach(() => {
  asked = [];
  vi.stubGlobal('CSS', { supports: () => true });
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
  vi.spyOn(Element.prototype, 'animate').mockImplementation((kf) => {
    asked.push(kf as unknown as Record<string, unknown>);
    return { cancel: () => {}, finished: Promise.resolve() } as unknown as Animation;
  });
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: (update: () => void) => {
      update();
      return {
        ready: Promise.resolve(),
        finished: new Promise<void>((resolve) => {
          finish = resolve;
        }),
      };
    },
  });
});

afterEach(async () => {
  finish();
  await new Promise((resolve) => setTimeout(resolve, 0));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'startViewTransition');
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

describe('switching the theme', () => {
  it('grows the circle with its lit edge, and takes the edge away with it', async () => {
    switchChoice('light', 'dark', document.body);
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelectorAll('.theme-ring circle').length).toBeGreaterThan(0);
    expect(asked.some((kf) => 'clipPath' in kf)).toBe(true);
    expect(asked.some((kf) => 'r' in kf)).toBe(true);
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector('.theme-ring')).toBeNull();
  });
});
