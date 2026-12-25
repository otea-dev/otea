// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachDotBar } from '../../scrollbar/dot-bar.ts';
import { backToMessage, HOLD_FOOT, revealEnd, watchFoot } from './foot-watch.ts';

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

  // Whatever the person scrolled with is theirs: the same list the dots bar reads (own-scroll.ts).
  it('follows a key that scrolls with the focus on the page’s body', () => {
    const near = { current: true };
    const stop = watchFoot(box, near);
    scrollTo(1600);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp' }));
    scrollTo(1000);
    expect(near.current).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    scrollTo(1600);
    expect(near.current).toBe(true);
    stop();
  });

  it('does not take a key typed in a field outside the box for scrolling', () => {
    const near = { current: true };
    const stop = watchFoot(box, near);
    const field = document.createElement('textarea');
    document.body.append(field);
    field.focus();
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    scrollTo(600);
    expect(near.current).toBe(true);
    field.remove();
    stop();
  });

  it('follows the dots bar dragged, up and down', () => {
    const bar = document.createElement('div');
    bar.innerHTML = `${'<i></i>'.repeat(7)}<em></em>`;
    document.body.append(box, bar);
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
    const near = { current: true };
    const off = attachDotBar(box, bar, { peek: false });
    const stop = watchFoot(box, near);
    top = 1600;
    const drag = (from: number, to: number) => {
      bar.dispatchEvent(
        new MouseEvent('pointerdown', { clientY: from, bubbles: true, cancelable: true }),
      );
      bar.dispatchEvent(new MouseEvent('pointermove', { clientY: to, bubbles: true }));
      box.dispatchEvent(new Event('scroll'));
      bar.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    };
    // Up from the foot: they left it.
    drag(500, 200);
    expect(top).toBeLessThan(1000);
    expect(near.current).toBe(false);
    // Back down to the foot: the thread follows again.
    drag(200, 900);
    expect(top).toBe(1600);
    expect(near.current).toBe(true);
    stop();
    off();
    bar.remove();
    box.remove();
  });

  it('ends following at the foot a smooth scroll to it reaches, however long it takes', () => {
    const near = { current: false };
    const stop = watchFoot(box, near);
    box.dispatchEvent(new Event('wheel'));
    // A smooth scroll runs frame by frame for longer than the window of a single input.
    for (let at = 800; at <= 1600; at += 40) {
      vi.advanceTimersByTime(100);
      scrollTo(at);
    }
    expect(near.current).toBe(true);
    stop();
  });

  it('does not let a smooth scroll the page started keep going as theirs', () => {
    const near = { current: false };
    const stop = watchFoot(box, near);
    box.dispatchEvent(new Event('wheel'));
    scrollTo(1000);
    vi.advanceTimersByTime(3000);
    // The page scrolls itself to the foot much later: no input came with it.
    for (let at = 1100; at <= 1600; at += 100) {
      vi.advanceTimersByTime(100);
      scrollTo(at);
    }
    expect(near.current).toBe(false);
    stop();
  });
});

// Opening a list of items in the thread grows the page under what is being read: the foot is not
// followed over it.
describe('a list opened in the thread', () => {
  const thread = (height: () => number) => {
    const box = document.createElement('div');
    const button = box.appendChild(document.createElement('button'));
    let top = 1600;
    Object.defineProperty(box, 'scrollHeight', { get: height });
    Object.defineProperty(box, 'clientHeight', { get: () => 400 });
    Object.defineProperty(box, 'scrollTop', { get: () => top, set: (v: number) => (top = v) });
    return { box, button };
  };
  const hold = (from: Element) => from.dispatchEvent(new CustomEvent(HOLD_FOOT, { bubbles: true }));
  afterEach(() => vi.useRealTimers());

  it('stops the page following the foot, and leaves it stopped when the list is long', () => {
    vi.useFakeTimers();
    let height = 2000;
    const { box, button } = thread(() => height);
    const near = { current: true };
    const stop = watchFoot(box, near);

    hold(button);
    expect(near.current).toBe(false);
    height = 3000;
    vi.advanceTimersByTime(1000);
    expect(near.current).toBe(false);
    stop();
  });

  it('follows the foot again when what opened or closed leaves the person there', () => {
    vi.useFakeTimers();
    const { box, button } = thread(() => 2000);
    const near = { current: true };
    const stop = watchFoot(box, near);

    hold(button);
    vi.advanceTimersByTime(1000);
    expect(near.current).toBe(true);
    stop();
  });
});

// Closing a long list from its end leaves the person at its message, not somewhere further down.
describe('a list closed from its end', () => {
  // A thread 600 px tall from y = 100: what is at `y` of the page is on screen at y - scroll + 100.
  const closed = (scroll: number, at: { message: number; button: number }) => {
    const box = document.createElement('div');
    box.className = 'hb-chat';
    const message = box.appendChild(document.createElement('article'));
    const button = message.appendChild(document.createElement('button'));
    let top = scroll;
    Object.defineProperty(box, 'scrollTop', {
      get: () => top,
      set: (v: number) => (top = Math.max(0, v)),
    });
    box.getBoundingClientRect = () => new DOMRect(0, 100, 400, 600);
    message.getBoundingClientRect = () => new DOMRect(0, at.message - top + 100, 400, 100);
    button.getBoundingClientRect = () => new DOMRect(0, at.button - top + 100, 60, 20);
    return { message, button };
  };

  it('keeps the button where it was on the screen', () => {
    const { message, button } = closed(1500, { message: 300, button: 600 });
    backToMessage(button, 600);
    expect(button.getBoundingClientRect().top).toBe(600);
    expect(message.getBoundingClientRect().top).toBe(300);
  });

  it('brings the whole message into view when the button stood high up', () => {
    const { message, button } = closed(1500, { message: 300, button: 600 });
    backToMessage(button, 150);
    expect(message.getBoundingClientRect().top).toBe(116);
    expect(button.getBoundingClientRect().top).toBe(416);
  });

  it('never pushes the button out of sight to show the top of a message taller than the thread', () => {
    const { button } = closed(1500, { message: 0, button: 900 });
    backToMessage(button, 400);
    expect(button.getBoundingClientRect().bottom).toBe(692);
  });
});

// Opening «N más» puts the cards above the button, which goes under the foot with «ver menos».
describe('a list opened from the button at its end', () => {
  // A thread 600 px tall from y = 100, the first card opened at `first` and the button at `button`.
  const opened = (at: { first: number; button: number }) => {
    const box = document.createElement('div');
    box.className = 'hb-chat';
    const first = box.appendChild(document.createElement('li'));
    const button = box.appendChild(document.createElement('button'));
    const scrolled: number[] = [];
    box.scrollBy = ((to: ScrollToOptions) => scrolled.push(to.top ?? 0)) as typeof box.scrollBy;
    box.getBoundingClientRect = () => new DOMRect(0, 100, 400, 600);
    first.getBoundingClientRect = () => new DOMRect(0, at.first, 400, 40);
    button.getBoundingClientRect = () => new DOMRect(0, at.button, 60, 20);
    return { first, button, scrolled };
  };

  it('scrolls only as far as the button needs to be in sight', () => {
    const { first, button, scrolled } = opened({ first: 500, button: 802 });
    revealEnd(button, first);
    // its bottom (822) stands 8 px over the foot (700)
    expect(scrolled).toEqual([130]);
  });

  it('never takes the first card it opened out of sight', () => {
    const { first, button, scrolled } = opened({ first: 208, button: 1500 });
    revealEnd(button, first);
    expect(scrolled).toEqual([100]);
  });

  it('moves nothing while the button is in sight', () => {
    const { first, button, scrolled } = opened({ first: 300, button: 600 });
    revealEnd(button, first);
    expect(scrolled).toEqual([]);
  });
});
