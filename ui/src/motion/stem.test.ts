// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type StemBox, stemOutline, stemSweep } from './stem.ts';

// A box that grows from the button under it. Whatever is asked of it while it moves, it ends wholly
// shown or wholly gone, with no line and no clip left on the page.

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Element.prototype, 'animate').mockImplementation(
    () => ({ cancel: () => {}, finished: Promise.resolve() }) as unknown as Animation,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const box: StemBox = { w: 260, h: 200, x: 100, gap: 8 };
const width = (points: [number, number][], y: number) => {
  const xs = points.filter((p) => Math.abs(p[1] - y) < 0.01).map((p) => p[0]);
  return Math.max(...xs) - Math.min(...xs);
};

describe('the outline of a box that grows from a line', () => {
  it('is the line alone while it goes up, over its button', () => {
    expect(stemOutline(box, 0, () => 0)).toEqual([]);
    const half = stemOutline(box, 0.5, () => 0);
    expect(new Set(half.map(([x]) => x))).toEqual(new Set([100]));
    expect(Math.min(...half.map(([, y]) => y))).toBeCloseTo(104);
  });

  it('ends as the whole box, its corners round', () => {
    const whole = stemOutline(box, 1, () => 1);
    const xs = whole.map(([x]) => x);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 260]);
    expect(width(whole, 0)).toBeCloseTo(260 - 2 * 12);
    expect(width(whole, 200)).toBeCloseTo(260 - 2 * 12);
  });
});

describe('a box over its button', () => {
  function drawn() {
    const node = document.createElement('div');
    const surface = document.createElement('div');
    Object.defineProperty(node, 'offsetWidth', { value: box.w });
    Object.defineProperty(node, 'offsetHeight', { value: box.h });
    node.append(surface);
    document.body.append(node);
    return { node, surface, stem: stemSweep(node, surface, () => ({ x: box.x, gap: box.gap })) };
  }
  const lines = () => document.querySelectorAll('.o-stem').length;
  const frames = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('opens to nothing clipped and no line, and closes to nothing seen', async () => {
    const { node, surface, stem } = drawn();
    stem.open();
    await frames(100);
    expect(surface.style.clipPath).toContain('polygon');
    expect(lines()).toBe(1);
    await frames(2000);
    expect(surface.style.clipPath).toBe('');
    expect(node.dataset.growing).toBeUndefined();
    expect(lines()).toBe(0);

    const closed = stem.close();
    // From the whole box: it never flashes gone and back.
    expect(surface.style.clipPath).toContain('260.0px');
    await frames(1000);
    expect(await closed).toBe(true);
    expect(surface.style.clipPath).toBe('polygon(0 0, 0 0, 0 0)');
  });

  it('pressed again while it closes, ends whole, and the close says it was not', async () => {
    const { surface, stem } = drawn();
    stem.open();
    await frames(2000);
    const closed = stem.close();
    await frames(80);
    stem.open();
    await frames(2000);
    expect(await closed).toBe(false);
    expect(surface.style.clipPath).toBe('');
    expect(lines()).toBe(0);
  });

  it('with motion reduced, pressed again as it fades out, nothing holds it unseen', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }) as MediaQueryList);
    const { stem } = drawn();
    const cancel = vi.fn();
    vi.mocked(Element.prototype.animate).mockImplementation(
      () => ({ cancel, finished: new Promise(() => {}) }) as unknown as Animation,
    );
    stem.open();
    stem.close();
    expect(cancel).not.toHaveBeenCalled();
    stem.open();
    expect(cancel).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('closed half way through opening, is gone', async () => {
    const { surface, stem } = drawn();
    stem.open();
    await frames(180);
    const closed = stem.close();
    await frames(1000);
    expect(await closed).toBe(true);
    expect(surface.style.clipPath).toBe('polygon(0 0, 0 0, 0 0)');
  });
});
