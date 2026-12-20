// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchFoot } from './foot-watch.ts';

// L9: closing the phone's card while reading higher up threw the thread to its foot. The press on the
// card counts as the person's own input, and the page shrinking under them clamps the scroll to the
// end: that scroll was taken as theirs and as «at the foot», and the page followed the foot.
describe('where the person is in the conversation', () => {
  let box: HTMLDivElement;
  let height: number;
  let top: number;
  const client = 400;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] });
    box = document.createElement('div');
    height = 2000;
    top = 0;
    Object.defineProperty(box, 'scrollHeight', { get: () => height });
    Object.defineProperty(box, 'clientHeight', { get: () => client });
    Object.defineProperty(box, 'scrollTop', { get: () => top, set: (v: number) => (top = v) });
  });
  afterEach(() => vi.useRealTimers());

  const scrollTo = (to: number) => {
    top = to;
    box.dispatchEvent(new Event('scroll'));
  };

  it('does not take the page shrinking under them for scrolling to the foot', () => {
    const near = { current: true };
    const stop = watchFoot(box, near);
    // At the foot, then reading higher up with the wheel.
    scrollTo(1600);
    box.dispatchEvent(new Event('wheel'));
    scrollTo(1450);
    expect(near.current).toBe(false);
    // They press a button of a card in the page; the card goes away and the page is shorter: the
    // browser keeps the scroll inside it, which is the foot, and says it with a scroll.
    box.dispatchEvent(new Event('pointerdown'));
    height = 1900;
    scrollTo(1500);
    expect(near.current).toBe(false);
    stop();
  });

  it('still follows what their own scrolling says: back at the foot, the foot again', () => {
    const near = { current: false };
    const stop = watchFoot(box, near);
    box.dispatchEvent(new Event('wheel'));
    scrollTo(1590);
    expect(near.current).toBe(true);
    // Their own scroll up from there leaves it.
    box.dispatchEvent(new Event('wheel'));
    scrollTo(1500);
    expect(near.current).toBe(false);
    stop();
  });

  it('ignores a scroll nobody asked for, however the page moves', () => {
    const near = { current: false };
    const stop = watchFoot(box, near);
    vi.advanceTimersByTime(5000);
    height = 1500;
    scrollTo(1100);
    expect(near.current).toBe(false);
    stop();
  });
});
