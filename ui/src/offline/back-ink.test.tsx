// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineBar } from './OfflineBar.tsx';
import type { SyncState } from './sync-state.ts';

// The lanes turn to ink again when the PC answers, and the line under the bar leaves behind it: only
// then, and never from a clock.

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Asked = { el: Element; kf: Keyframe[]; cancelled: boolean; end: () => void };
let asked: Asked[] = [];
beforeEach(() => {
  asked = [];
  vi.spyOn(Element.prototype, 'animate').mockImplementation(function (this: Element, kf) {
    let end = () => {};
    const finished = new Promise<void>((resolve) => {
      end = resolve;
    });
    const one = { el: this, kf: kf as Keyframe[], cancelled: false, end };
    asked.push(one);
    return {
      cancel: () => {
        one.cancelled = true;
      },
      finished,
    } as unknown as Animation;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
});

const down: SyncState = { offline: true, syncedAt: 1 };
const up: SyncState = { offline: false, syncedAt: 2 };

function page(first: SyncState) {
  document.body.innerHTML =
    '<div class="app"><div id="bar"></div><main class="main"><div class="lanes"><svg class="ink"><g class="lines"><path class="ln lag" d="M16 0V90" /></g></svg></div></main></div>';
  const root = createRoot(document.getElementById('bar') as HTMLElement);
  const show = (sync: SyncState) =>
    act(async () => root.render(<OfflineBar sync={sync} now={3} host="localhost" />));
  return { show, first: show(first) };
}
const bar = () => document.querySelector('.offline-bar');
const inked = () => asked.filter((a) => a.kf.some((k) => 'strokeDashoffset' in k));

describe('the connection coming back', () => {
  it('moves nothing while the PC answers, or while it still does not', async () => {
    const p = page(up);
    await p.first;
    await p.show({ offline: false, syncedAt: 4 });
    await p.show(down);
    await p.show({ offline: true, syncedAt: 5 });
    expect(asked).toEqual([]);
    expect(bar()).not.toBeNull();
  });

  it('inks the lanes again and lets the line leave behind them', async () => {
    const p = page(down);
    await p.first;
    await p.show(up);
    expect(inked()).toHaveLength(1);
    expect(document.querySelectorAll('.ln-ghost')).toHaveLength(1);
    expect(bar()?.hasAttribute('data-leaving')).toBe(true);
    await act(async () => {
      for (const one of asked) one.end();
    });
    expect(bar()).toBeNull();
    expect(document.querySelectorAll('.ln-ghost')).toHaveLength(0);
  });

  it('lost again half way, keeps its line and drops the ink', async () => {
    const p = page(down);
    await p.first;
    await p.show(up);
    await p.show(down);
    expect(bar()?.hasAttribute('data-leaving')).toBe(false);
    expect((bar() as HTMLElement).style.position).toBe('');
    expect(document.querySelectorAll('.ln-ghost')).toHaveLength(0);
    expect(inked().every((a) => a.cancelled)).toBe(true);
  });

  it('is not a return when the PC answers only to ask to sign in again', async () => {
    const p = page(down);
    await p.first;
    await p.show({ offline: false, syncedAt: 2, signedOut: true });
    expect(asked).toEqual([]);
    expect(bar()).toBeNull();
  });

  it('only fades with motion reduced', async () => {
    localStorage.setItem('otea.motion', 'reduced');
    const p = page(down);
    await p.first;
    await p.show(up);
    expect(inked()).toEqual([]);
    expect(asked.flatMap((a) => a.kf).every((k) => !('transform' in k))).toBe(true);
  });
});
