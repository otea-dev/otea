// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  atEdge,
  attachDotBar,
  DOTS,
  dragTo,
  EDGE,
  layoutOf,
  type Metrics,
  OWN,
  STAY,
  STEP,
} from './dot-bar.ts';

// The bar of dots: where the clear dot stands, what a drag does to the box, and when it shows: for the
// person's own scrolling, never for the page's.

const long: Metrics = {
  top: 100,
  right: 900,
  height: 500,
  scrollTop: 0,
  scrollHeight: 3000,
  clientHeight: 500,
};

describe('where the dots stand', () => {
  it('has the first dot clear at the top and the last at the end, and the rest at half or less', () => {
    const top = layoutOf(long);
    expect(top.lit[0]).toBeCloseTo(1, 5);
    expect(top.lit[1]).toBeGreaterThan(0.2);
    expect(top.lit[1]).toBeLessThan(0.5);
    expect(top.lit[DOTS - 1]).toBeLessThan(0.01);
    const end = layoutOf({ ...long, scrollTop: 2500 });
    expect(end.lit[DOTS - 1]).toBeCloseTo(1, 5);
    expect(end.lit[0]).toBeLessThan(0.01);
    expect(top.top).toBe(100 + EDGE);
    expect(end.top + end.length).toBe(100 + 500 - EDGE);
  });

  it('is clear on the dot that stands for the middle in the middle', () => {
    const mid = layoutOf({ ...long, scrollTop: 1250 });
    expect(mid.lit[3]).toBeCloseTo(1, 5);
    expect(mid.lit[2]).toBeCloseTo(mid.lit[4] ?? 0, 5);
  });

  it('knows when there is nothing to scroll', () => {
    expect(layoutOf({ ...long, scrollHeight: 500 }).max).toBe(0);
    expect(layoutOf({ ...long, scrollHeight: 501 }).max).toBe(1);
    expect(layoutOf({ ...long, height: 40 }).travel).toBe(0);
  });

  it('keeps the length of its seven dots', () => {
    expect(layoutOf(long).length).toBe(DOTS * STEP);
  });
});

describe('a drag', () => {
  it('moves the box by the share of its length the bar moved of its travel', () => {
    const l = layoutOf(long);
    const half = l.travel / 2;
    expect(dragTo({ y: 300, scroll: 0 }, 300 + half, l)).toBeCloseTo(l.max / 2, 5);
    expect(dragTo({ y: 300, scroll: l.max }, 300 - half, l)).toBeCloseTo(l.max / 2, 5);
  });

  it('never goes past either end', () => {
    const l = layoutOf(long);
    expect(dragTo({ y: 300, scroll: 100 }, -9999, l)).toBe(0);
    expect(dragTo({ y: 300, scroll: 100 }, 9999, l)).toBe(l.max);
  });

  it('stands still when the bar has no travel', () => {
    expect(dragTo({ y: 0, scroll: 7 }, 50, layoutOf({ ...long, height: 40 }))).toBe(7);
  });
});

describe('the pointer at the edge', () => {
  const box = { top: 100, right: 900, bottom: 600 };
  it('wakes the bar only at the right edge of the box', () => {
    expect(atEdge(895, 300, box)).toBe(true);
    expect(atEdge(905, 300, box)).toBe(true);
    expect(atEdge(800, 300, box)).toBe(false);
    expect(atEdge(895, 50, box)).toBe(false);
    expect(atEdge(920, 300, box)).toBe(false);
  });
});

describe('when it shows', () => {
  let box: HTMLElement;
  let bar: HTMLElement;
  let off: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    box = document.createElement('div');
    bar = document.createElement('div');
    bar.className = 'dotbar';
    bar.innerHTML = `${'<i></i>'.repeat(DOTS)}<em></em>`;
    document.body.append(box, bar);
    for (const [prop, value] of [
      ['scrollHeight', 3000],
      ['clientHeight', 500],
    ] as const)
      Object.defineProperty(box, prop, { configurable: true, value });
    box.getBoundingClientRect = () => ({
      top: 100,
      right: 900,
      bottom: 600,
      left: 100,
      width: 800,
      height: 500,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    });
    off = attachDotBar(box, bar, { peek: false });
  });
  afterEach(() => {
    off();
    box.remove();
    bar.remove();
    vi.useRealTimers();
  });
  const scrolled = (to: number) => {
    box.scrollTop = to;
    box.dispatchEvent(new Event('scroll'));
  };

  it('takes the native bar off the box and puts it back when it has gone', () => {
    expect(box.hasAttribute('data-dotbar')).toBe(true);
    off();
    vi.advanceTimersByTime(1000);
    expect(box.hasAttribute('data-dotbar')).toBe(false);
    off = attachDotBar(box, bar, { peek: false });
  });

  it('does not show for a scroll the page makes', () => {
    scrolled(400);
    expect(bar.classList.contains('on')).toBe(false);
    vi.advanceTimersByTime(5000);
    scrolled(900);
    expect(bar.classList.contains('on')).toBe(false);
  });

  // The dead spot of the window's right edge: over the dots, and in the margin past the box.
  const wheel = (on: EventTarget, at: { x: number; y?: number }) => {
    const event = new WheelEvent('wheel', { bubbles: true, deltaY: 120 });
    // (happy-dom keeps no pointer on a wheel event)
    Object.defineProperties(event, {
      clientX: { value: at.x },
      clientY: { value: at.y ?? 300 },
    });
    on.dispatchEvent(event);
  };

  it('scrolls the box for a wheel over the dots, and in the margin past its right edge', () => {
    wheel(bar, { x: 896 });
    expect(box.scrollTop).toBe(120);
    wheel(document.body, { x: 910 });
    expect(box.scrollTop).toBe(240);
    scrolled(box.scrollTop);
    expect(bar.classList.contains('on')).toBe(true);
  });

  it('leaves a wheel elsewhere alone: beside the box, far from its edge, on another box', () => {
    wheel(document.body, { x: 500 });
    wheel(document.body, { x: 940 });
    wheel(document.body, { x: 910, y: 40 });
    const other = document.createElement('div');
    document.body.append(other);
    wheel(other, { x: 910 });
    wheel(box, { x: 896 });
    expect(box.scrollTop).toBe(0);
    other.remove();
  });

  it('shows for the wheel and goes a moment after the last sign', () => {
    box.dispatchEvent(new Event('wheel'));
    scrolled(400);
    expect(bar.classList.contains('on')).toBe(true);
    vi.advanceTimersByTime(STAY - 100);
    expect(bar.classList.contains('on')).toBe(true);
    vi.advanceTimersByTime(200);
    expect(bar.classList.contains('on')).toBe(false);
  });

  it('shows for the keys that scroll, and not for the others', () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    scrolled(100);
    expect(bar.classList.contains('on')).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown' }));
    scrolled(300);
    expect(bar.classList.contains('on')).toBe(true);
  });

  it('counts a sign only for a moment: a later scroll of the page is its own again', () => {
    box.dispatchEvent(new Event('wheel'));
    vi.advanceTimersByTime(OWN + STAY + 200);
    expect(bar.classList.contains('on')).toBe(false);
    scrolled(700);
    expect(bar.classList.contains('on')).toBe(false);
  });

  it('is not drawn over what covers its box, and goes when a click covers it under a still pointer', () => {
    const page = document.createElement('article');
    document.body.append(page);
    let top: Element = box;
    const was = document.elementsFromPoint;
    document.elementsFromPoint = () => [bar, top];
    const move = () =>
      document.dispatchEvent(
        Object.assign(new MouseEvent('pointermove', { clientX: 895, clientY: 300 }), {
          pointerType: 'mouse',
        }),
      );
    try {
      move();
      expect(bar.classList.contains('on')).toBe(true);
      // the click opens an item's page over the list, and the pointer stays where it was
      top = page;
      document.dispatchEvent(new MouseEvent('click'));
      vi.advanceTimersByTime(100);
      expect(bar.classList.contains('on')).toBe(false);
      vi.advanceTimersByTime(2000);
      move();
      box.dispatchEvent(new Event('wheel'));
      scrolled(400);
      expect(bar.classList.contains('on')).toBe(false);
      // the page is closed: the box has its bar again
      top = box;
      vi.advanceTimersByTime(300);
      move();
      expect(bar.classList.contains('on')).toBe(true);
      // covered with no click and no key (the browser's Back): it goes with its own time
      top = page;
      vi.advanceTimersByTime(STAY + 100);
      expect(bar.classList.contains('on')).toBe(false);
    } finally {
      document.elementsFromPoint = was;
      page.remove();
    }
  });

  it('is not drawn at all when there is nothing to scroll', () => {
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 500 });
    box.dispatchEvent(new Event('wheel'));
    scrolled(0);
    expect(bar.classList.contains('on')).toBe(false);
  });

  it('puts the dots over the box and the clear one where the person is', () => {
    box.dispatchEvent(new Event('wheel'));
    scrolled(2500);
    const lit = [...bar.querySelectorAll('i')].map((i) =>
      Number(i.style.getPropertyValue('--lit')),
    );
    expect(lit[DOTS - 1]).toBeCloseTo(1, 2);
    expect(bar.style.left).toBe('895px');
  });

  it('is dragged: the box follows the hand, and the day is said', () => {
    scrolled(0);
    box.dispatchEvent(new Event('wheel'));
    scrolled(0);
    const l = layoutOf({ ...long });
    const down = new MouseEvent('pointerdown', { clientY: 200, bubbles: true, cancelable: true });
    bar.dispatchEvent(down);
    expect(bar.classList.contains('held')).toBe(true);
    bar.dispatchEvent(
      new MouseEvent('pointermove', { clientY: 200 + l.travel / 2, bubbles: true }),
    );
    expect(box.scrollTop).toBeCloseTo(l.max / 2, 3);
    bar.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    expect(bar.classList.contains('held')).toBe(false);
  });
});

describe('what it leaves and what it costs', () => {
  let box: HTMLElement;
  let bar: HTMLElement;
  let reads = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    box = document.createElement('div');
    bar = document.createElement('div');
    bar.className = 'dotbar';
    bar.innerHTML = `${'<i></i>'.repeat(DOTS)}<em></em>`;
    document.body.append(box, bar);
    for (const [prop, value] of [
      ['scrollHeight', 3000],
      ['clientHeight', 500],
    ] as const)
      Object.defineProperty(box, prop, { configurable: true, value });
    reads = 0;
    box.getBoundingClientRect = () => {
      reads++;
      return {
        top: 100,
        right: 900,
        bottom: 600,
        left: 100,
        width: 800,
        height: 500,
        x: 100,
        y: 100,
        toJSON: () => ({}),
      };
    };
  });
  afterEach(() => {
    box.remove();
    bar.remove();
    vi.useRealTimers();
  });

  it('is not woken by the peek of a bar that was taken off before the frame came', () => {
    const off = attachDotBar(box, bar);
    off();
    vi.advanceTimersByTime(100);
    expect(bar.classList.contains('on')).toBe(false);
  });

  it('keeps the native bar off a box that is still leaving, and gives it back once it has left', () => {
    const off = attachDotBar(box, bar, { peek: false });
    off();
    vi.advanceTimersByTime(100);
    expect(box.hasAttribute('data-dotbar')).toBe(true);
    box.remove();
    vi.advanceTimersByTime(100);
    expect(box.hasAttribute('data-dotbar')).toBe(false);
  });

  it('gives the native bar back at once to a box that is already gone, and to a box that stays', () => {
    const off = attachDotBar(box, bar, { peek: false });
    box.remove();
    off();
    expect(box.hasAttribute('data-dotbar')).toBe(false);
    document.body.append(box);
    const again = attachDotBar(box, bar, { peek: false });
    again();
    vi.advanceTimersByTime(5000);
    expect(box.hasAttribute('data-dotbar')).toBe(false);
  });

  it('does not take the bar of a newer attach off the box', () => {
    const off = attachDotBar(box, bar, { peek: false });
    off();
    const again = attachDotBar(box, bar, { peek: false });
    vi.advanceTimersByTime(5000);
    expect(box.hasAttribute('data-dotbar')).toBe(true);
    again();
  });

  it('rests while the pointer rests at the edge: no frames, no reads', () => {
    const off = attachDotBar(box, bar, { peek: false });
    const move = () =>
      document.dispatchEvent(
        Object.assign(new MouseEvent('pointermove', { clientX: 895, clientY: 300 }), {
          pointerType: 'mouse',
        }),
      );
    move();
    vi.advanceTimersByTime(500);
    expect(bar.classList.contains('on')).toBe(true);
    const before = reads;
    vi.advanceTimersByTime(500);
    expect(reads).toBe(before);
    // and a hand that moves a lot reads the box a few times, not at every move
    for (let i = 0; i < 100; i++) move();
    expect(reads - before).toBeLessThan(5);
    off();
  });
});
