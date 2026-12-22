// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Tab, TabBarView } from './TabBar.tsx';

// The line under the tab you are on: it stands where the tab is, carries to the next one, and a tap
// half way takes it from there.

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Asked = { el: Element; kf: Keyframe[]; cancelled: boolean };
let asked: Asked[] = [];
const AT: Record<string, number> = { toca: 0, hablar: 140, panel: 236 };

beforeEach(() => {
  asked = [];
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return AT[this.dataset.tab ?? ''] ?? 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
  vi.spyOn(Element.prototype, 'animate').mockImplementation(function (this: Element, kf) {
    const one = { el: this, kf: kf as Keyframe[], cancelled: false };
    asked.push(one);
    return {
      cancel: () => {
        one.cancelled = true;
      },
      finished: new Promise(() => undefined),
    } as unknown as Animation;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.body.innerHTML = '';
});

function bar(on: Tab | null) {
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const show = (tab: Tab | null) =>
    act(() =>
      root.render(
        <TabBarView
          on={tab}
          toca={0}
          panelOpen={false}
          asked={0}
          status=""
          onToca={() => {}}
          onHablar={() => {}}
          onPanel={() => {}}
        />,
      ),
    );
  show(on);
  return show;
}
const line = () => document.querySelector<HTMLElement>('.tab-line') as HTMLElement;
const moves = () => asked.filter((a) => a.el === line());

describe('the line under the phone tabs', () => {
  it('stands under the tab you are on from the start, with no travel', () => {
    bar('toca');
    expect(line().style.transform).toBe('translateX(34px)');
    expect(line().style.opacity).toBe('1');
    expect(moves()).toEqual([]);
  });

  it('carries to the next tab, stretched on the way', () => {
    const show = bar('toca');
    show('panel');
    expect(line().style.transform).toBe('translateX(270px)');
    expect(moves()[0]?.kf.map((k) => k.transform)).toEqual([
      'translateX(34px) scaleX(1)',
      expect.stringMatching(/^translateX\(152px\) scaleX\(3\./),
      'translateX(270px) scaleX(1)',
    ]);
  });

  it('takes a second tap from where it is and ends under the last one', () => {
    const show = bar('toca');
    show('panel');
    show('hablar');
    expect(moves()[0]?.cancelled).toBe(true);
    expect(line().style.transform).toBe('translateX(174px)');
  });

  it('shows nothing where no tab is lit', () => {
    const show = bar('toca');
    show(null);
    expect(line().style.opacity).toBe('0');
  });

  it('only fades in at its place with motion reduced', () => {
    localStorage.setItem('otea.motion', 'reduced');
    const show = bar('toca');
    show('panel');
    expect(asked.flatMap((a) => a.kf).every((k) => !('transform' in k))).toBe(true);
    expect(line().style.transform).toBe('translateX(270px)');
  });
});
