// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Mounted, mount } from '../test-dom.tsx';
import { useAboveKeyboard } from './above-keyboard.ts';

// On a phone the box of the assistant stayed under the keyboard, and the page slid whole under the
// finger. The sizes are those of Chrome on Android (784 px of page, 472 over the keys).

class Viewport extends EventTarget {
  height = 784;
  offsetTop = 0;
  scale = 1;
  to(height: number, offsetTop = 0) {
    this.height = height;
    this.offsetTop = offsetTop;
    this.dispatchEvent(new Event('resize'));
  }
}

function Page() {
  const box = useRef<HTMLDivElement>(null);
  useAboveKeyboard(box, true);
  return (
    <>
      <input id="other" />
      <div id="thread" style={{ overflowY: 'auto' }}>
        <p id="words">words</p>
      </div>
      <div ref={box}>
        <textarea />
        <button type="button">send</button>
      </div>
    </>
  );
}

let page: Mounted;
let vv: Viewport;
const root = document.documentElement;
const el = <T extends HTMLElement>(selector: string) => page.root.querySelector<T>(selector) as T;
beforeEach(() => {
  vv = new Viewport();
  vi.stubGlobal('visualViewport', vv);
  vi.stubGlobal('innerHeight', 784);
  page = mount(<Page />);
});
afterEach(() => {
  page.unmount();
  vi.unstubAllGlobals();
});

describe('the app while the keyboard is up for the box', () => {
  it('is as tall as what is seen, where it is seen, until the keyboard goes', () => {
    el('textarea').focus();
    expect(root.dataset.talkKeys).toBeUndefined();
    act(() => vv.to(472, 90));
    expect(root.dataset.talkKeys).toBe('');
    expect(root.style.getPropertyValue('--seen-h')).toBe('472px');
    expect(root.style.getPropertyValue('--seen-top')).toBe('90px');

    // The tap on Enviar takes the focus before the keyboard goes: the button must not move.
    el('button').focus();
    el('button').blur();
    vv.dispatchEvent(new Event('scroll'));
    expect(root.dataset.talkKeys).toBe('');

    act(() => vv.to(784));
    expect(root.dataset.talkKeys).toBeUndefined();
    expect(root.style.getPropertyValue('--seen-h')).toBe('');
  });

  it('stays as it is for another box, the browser’s own bar, and a page zoomed in', () => {
    el('#other').focus();
    vv.to(472);
    expect(root.dataset.talkKeys).toBeUndefined();
    el('textarea').focus();
    vv.to(728);
    expect(root.dataset.talkKeys).toBeUndefined();
    vv.scale = 2;
    vv.to(392);
    expect(root.dataset.talkKeys).toBeUndefined();
  });

  it('gives the page back when the box leaves with the keyboard up', () => {
    el('textarea').focus();
    vv.to(472);
    page.unmount();
    expect(root.dataset.talkKeys).toBeUndefined();
    page = mount(<Page />);
  });
});

describe('a drag while the keyboard is up', () => {
  const drag = (target: HTMLElement, by: number) => {
    const touch = (type: string, y: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', { value: [{ clientX: 0, clientY: y }] });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    touch('touchstart', 300);
    return touch('touchmove', 300 + by);
  };

  it('moves the thread while it has more to show, and never the page', () => {
    const thread = el('#thread');
    Object.defineProperties(thread, {
      scrollHeight: { value: 900 },
      clientHeight: { value: 340 },
    });
    thread.scrollTop = 560;
    el('textarea').focus();
    vv.to(472);

    expect(drag(el('textarea'), -80)).toBe(true);
    expect(drag(el('#words'), 80)).toBe(false);
    expect(drag(el('#words'), -80)).toBe(true);

    // Without the keyboard the browser keeps every drag.
    vv.to(784);
    expect(drag(el('textarea'), -80)).toBe(false);
  });
});
