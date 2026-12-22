// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeAnimations } from '../test-animations.ts';
import { edgeSweep } from './edge.ts';

// A panel uncovered by its own edge: whatever is asked of it while it moves, it ends wholly shown or
// wholly gone, with no line and no clip left on the page.

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Element.prototype, 'animate').mockImplementation(
    () => ({ cancel: () => {}, finished: Promise.resolve() }) as unknown as Animation,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  document.body.innerHTML = '';
});

function panel() {
  const node = document.createElement('aside');
  Object.defineProperty(node, 'offsetWidth', { value: 400, configurable: true });
  Object.defineProperty(node, 'offsetHeight', { value: 700 });
  document.body.appendChild(node);
  return node;
}
const lines = () => document.querySelectorAll('.o-edge').length;
const frames = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('a panel uncovered by its edge', () => {
  it('ends with nothing clipped and no line', async () => {
    const node = panel();
    edgeSweep(node).open();
    await frames(120);
    expect(node.style.clipPath).toContain('polygon');
    expect(lines()).toBe(1);
    await frames(2000);
    expect(node.style.clipPath).toBe('');
    expect(lines()).toBe(0);
  });

  it('turns back half way, and says it closed', async () => {
    const node = panel();
    const edge = edgeSweep(node);
    edge.open();
    await frames(150);
    const closed = edge.close();
    await frames(2000);
    expect(await closed).toBe(true);
    expect(lines()).toBe(0);
    // still clipped away: nothing flashes before the page takes it out
    expect(node.style.clipPath).toContain('polygon');
  });

  it('opened again while it closes, ends whole and the close says it was not', async () => {
    const node = panel();
    const edge = edgeSweep(node);
    edge.open();
    await frames(2000);
    const closed = edge.close();
    await frames(100);
    edge.open();
    await frames(2000);
    expect(await closed).toBe(false);
    expect(node.style.clipPath).toBe('');
    expect(lines()).toBe(0);
  });

  it('only fades with motion reduced: nothing sweeps', async () => {
    localStorage.setItem('otea.motion', 'reduced');
    const node = panel();
    const edge = edgeSweep(node);
    edge.open();
    await frames(60);
    expect(node.style.clipPath).toBe('');
    expect(await edge.close()).toBe(true);
    expect(node.style.clipPath).toBe('');
  });

  // The panel has a handle: it may be wider when it closes than when it opened.
  it('closes all of a panel made wider while it was open', async () => {
    const node = panel();
    const edge = edgeSweep(node);
    edge.open();
    await frames(2000);
    Object.defineProperty(node, 'offsetWidth', { value: 640, configurable: true });
    edge.close();
    await frames(2000);
    const xs = [...node.style.clipPath.matchAll(/(-?[\d.]+)px -?[\d.]+px/g)].map((m) =>
      Number(m[1]),
    );
    // every point of the edge ends at the panel's right side: nothing of it is left showing
    expect(Math.min(...xs.slice(1))).toBeGreaterThan(620);
  });

  it.each(['full', 'reduced'])(
    'opened again while it closes, nothing keeps the panel unseen (motion %s)',
    async (motion) => {
      localStorage.setItem('otea.motion', motion);
      vi.restoreAllMocks();
      const animations = fakeAnimations();
      const node = panel();
      const edge = edgeSweep(node);
      edge.open();
      await frames(2000);
      edge.close();
      await frames(50);
      edge.open();
      await frames(2000);
      expect(animations.unseen(node)).toBe(false);
      expect(node.style.clipPath).toBe('');
      animations.restore();
    },
  );

  it('takes its line with it when the panel goes at once', async () => {
    const edge = edgeSweep(panel());
    edge.open();
    await frames(60);
    edge.dispose();
    expect(lines()).toBe(0);
  });
});
