// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Mounted, mount } from '../test-dom.tsx';
import { panelRange, railRange, readSize, resizeKey, sideRange, sizeOf } from './resize.ts';
import { Resizer } from './Resizer.tsx';

// The handle on a side's inner edge: what a stored width becomes on load, what the keys do, and that
// what is set is kept on this device and held inside the bounds as the window changes.

const KEY = 'otea.testWidth';
const VAR = '--test-w';
let page: Mounted | undefined;
let range: [number, number] = [200, 400];

beforeEach(() => {
  localStorage.clear();
  document.documentElement.style.removeProperty(VAR);
  range = [200, 400];
});
afterEach(() => {
  page?.unmount();
  page = undefined;
});

const draw = (dir: 1 | -1 = 1) => {
  page = mount(
    <Resizer
      at="test"
      cssVar={VAR}
      storeKey={KEY}
      def={300}
      dir={dir}
      label="Change the width"
      bounds={() => range}
    />,
  );
  return page.root.querySelector('[role="separator"]') as HTMLElement;
};
const width = () => document.documentElement.style.getPropertyValue(VAR);
const press = (el: HTMLElement, key: string, shiftKey = false) =>
  act(() => {
    el.dispatchEvent(
      new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }),
    );
  });

describe('a stored width', () => {
  it('is held inside the bounds on load, and the stored number stays', () => {
    localStorage.setItem(KEY, '9999');
    const handle = draw();
    expect(width()).toBe('400px');
    expect(handle.getAttribute('aria-valuenow')).toBe('400');
    expect(localStorage.getItem(KEY)).toBe('9999');
  });

  it('under the least comes up to it; nothing sensible is the default', () => {
    localStorage.setItem(KEY, '12');
    draw();
    expect(width()).toBe('200px');
    page?.unmount();
    localStorage.setItem(KEY, 'wide');
    draw();
    expect(width()).toBe('300px');
  });

  it('is clamped again as the window changes, and returns when there is room', () => {
    localStorage.setItem(KEY, '380');
    draw();
    expect(width()).toBe('380px');
    range = [200, 320];
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(width()).toBe('320px');
    range = [200, 400];
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(width()).toBe('380px');
  });
});

describe('the handle', () => {
  it('is a vertical separator that says its bounds and its width', () => {
    const handle = draw();
    expect(handle.getAttribute('aria-orientation')).toBe('vertical');
    expect(handle.getAttribute('aria-valuemin')).toBe('200');
    expect(handle.getAttribute('aria-valuemax')).toBe('400');
    expect(handle.getAttribute('aria-valuenow')).toBe('300');
    expect(handle.tabIndex).toBe(0);
  });

  it('moves by 16 with an arrow and 64 with Shift, as far as the bounds, and keeps it', () => {
    const handle = draw(1);
    press(handle, 'ArrowRight');
    expect(width()).toBe('316px');
    press(handle, 'ArrowLeft', true);
    expect(width()).toBe('252px');
    press(handle, 'End');
    expect(width()).toBe('400px');
    press(handle, 'ArrowRight', true);
    expect(width()).toBe('400px');
    press(handle, 'Home');
    expect(width()).toBe('200px');
    expect(handle.getAttribute('aria-valuenow')).toBe('200');
    expect(readSize(KEY)).toBe(200);
  });

  it('on a left edge an arrow moves the edge, so Right narrows', () => {
    const handle = draw(-1);
    press(handle, 'ArrowRight');
    expect(width()).toBe('284px');
    press(handle, 'ArrowLeft', true);
    expect(width()).toBe('348px');
  });

  it('Enter returns to the default and forgets the stored width', async () => {
    localStorage.setItem(KEY, '380');
    const handle = draw();
    press(handle, 'Enter');
    expect(localStorage.getItem(KEY)).toBeNull();
    // it eases home (200 ms)
    await act(async () => {
      await new Promise((done) => setTimeout(done, 400));
    });
    expect(width()).toBe('300px');
  });

  it('leaves other keys alone', () => {
    const handle = draw();
    press(handle, 'a');
    expect(width()).toBe('300px');
  });
});

describe('the bounds of each side', () => {
  it('never squeeze the centre: the rail leaves the window 720, History the page 560', () => {
    expect(railRange(1280)).toEqual([220, 360]);
    expect(railRange(800)).toEqual([220, 220]);
    expect(sideRange(979)).toEqual([300, 419]);
    expect(sideRange(700)).toEqual([300, 300]);
    expect(sideRange(2300)).toEqual([300, 560]);
    expect(panelRange(1440)).toEqual([420, 840]);
    expect(panelRange(700)).toEqual([420, 420]);
  });

  it('a width is the stored one held in the bounds, else the default', () => {
    expect(sizeOf(null, 244, [200, 360])).toBe(244);
    expect(sizeOf(500, 244, [200, 360])).toBe(360);
    expect(sizeOf(100, 244, [200, 360])).toBe(200);
    expect(resizeKey('ArrowRight', false, 244, [200, 360], 1)).toEqual({ w: 260 });
  });
});
