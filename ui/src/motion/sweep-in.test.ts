// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sweepIn } from './sweep-in.ts';

// A group that arrives at once: one line sweeps down it and each block resolves as it passes.

type Asked = { el: Element; delay: number; cancelled: boolean };
let asked: Asked[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
  vi.spyOn(Element.prototype, 'animate').mockImplementation(function (this: Element, _, options) {
    const one = {
      el: this,
      delay: (options as KeyframeAnimationOptions).delay ?? 0,
      cancelled: false,
    };
    asked.push(one);
    return {
      cancel: () => {
        one.cancelled = true;
      },
      finished: Promise.resolve(),
    } as unknown as Animation;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  document.body.innerHTML = '';
});

function group() {
  const box = document.body.appendChild(document.createElement('div'));
  Object.defineProperty(box, 'offsetWidth', { value: 600 });
  Object.defineProperty(box, 'offsetHeight', { value: 400 });
  const blocks = [0, 150, 320].map((top) => {
    const block = box.appendChild(document.createElement('section'));
    Object.defineProperty(block, 'offsetTop', { value: top });
    return block;
  });
  return { box, blocks };
}
const line = () => document.querySelector('.o-sweep');

describe('a group swept in', () => {
  it('resolves each block as the line reaches it, then takes the line away', async () => {
    const { box, blocks } = group();
    sweepIn(box, blocks);
    const delays = blocks.map((b) => asked.find((a) => a.el === b)?.delay ?? -1);
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    expect(delays[2]).toBeGreaterThan(delays[0] ?? 0);
    expect(line()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(2000);
    expect(line()).toBeNull();
  });

  it('shows everything at once when it is interrupted', () => {
    const { box, blocks } = group();
    const stop = sweepIn(box, blocks);
    stop();
    expect(line()).toBeNull();
    expect(
      asked.filter((a) => blocks.includes(a.el as HTMLElement)).every((a) => a.cancelled),
    ).toBe(true);
  });

  it('only fades with motion reduced', () => {
    localStorage.setItem('otea.motion', 'reduced');
    const { box, blocks } = group();
    sweepIn(box, blocks);
    expect(line()).toBeNull();
    expect(asked.map((a) => a.delay)).toEqual([0, 0, 0]);
  });
});
