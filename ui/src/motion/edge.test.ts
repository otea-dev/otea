// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  Object.defineProperty(node, 'offsetWidth', { value: 400 });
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

  it('takes its line with it when the panel goes at once', async () => {
    const edge = edgeSweep(panel());
    edge.open();
    await frames(60);
    edge.dispose();
    expect(lines()).toBe(0);
  });
});
