// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Mounted, mount } from '../test-dom.tsx';
import {
  FOLD_AFTER,
  type Fold,
  foldStep,
  NEAR_TOP,
  OWN_FOR,
  resting,
  SHOW_AFTER,
  useFoldOnRead,
} from './fold.ts';

// Reading folds the top away and the first move up brings it back (L7). Only the person's own scrolling
// counts, and nothing folds near the top or by a nudge.

const own = (was: Fold, ...tops: number[]) =>
  tops.reduce((fold, top) => foldStep(fold, top, true), was);

describe('the fold of the top', () => {
  it('folds once the person has read a stretch downwards, away from the top', () => {
    expect(own(resting(0), 20, 40, 60, 80).folded).toBe(true);
    // a nudge is not reading
    expect(own(resting(100), 100 + FOLD_AFTER - 1).folded).toBe(false);
  });

  it('does not fold near the top, where there is nothing to read past', () => {
    expect(own(resting(0), 10, 20, NEAR_TOP - 1).folded).toBe(false);
  });

  it('comes back with the first move upwards, however small, and at the very top', () => {
    const folded = own(resting(200), 230, 260);
    expect(folded.folded).toBe(true);
    expect(foldStep(folded, 260 - SHOW_AFTER, true).folded).toBe(false);
    // a tremor is not a move
    expect(foldStep(folded, 260 - SHOW_AFTER + 1, true).folded).toBe(true);
    expect(own(folded, 100, 0).folded).toBe(false);
  });

  it('stays folded when the page springs back from past its end (iOS pulls it, then lets go)', () => {
    const END = 1000;
    const read = (was: Fold, ...tops: number[]) =>
      tops.reduce((fold, top) => foldStep(fold, top, true, END), was);
    const atEnd = read(resting(900), 930, 960, 990, END);
    expect(atEnd.folded).toBe(true);
    // pulled 30 px past the end, and the spring back to it: that is no move up
    expect(read(atEnd, 1015, 1030, 1020, 1008, 1002, END).folded).toBe(true);
    // while a real move up from the end, however short of it, is one
    expect(read(atEnd, END - SHOW_AFTER - 2).folded).toBe(false);
  });

  it('does not bring the top back for a page pulled past its start', () => {
    const folded = foldStep(own(resting(200), 230, 260), 260, true, 1000);
    expect(foldStep(folded, -24, true, 1000).folded).toBe(true);
    expect(foldStep(foldStep(folded, -24, true, 1000), -6, true, 1000).folded).toBe(true);
  });

  it('ignores a scroll the page made by itself: a message arriving, a jump to a turn', () => {
    const was = own(resting(200), 230, 260);
    expect(foldStep(was, 900, false).folded).toBe(true);
    expect(foldStep(resting(200), 900, false).folded).toBe(false);
    // and what the page moved is not counted into the person's next run
    expect(foldStep(foldStep(resting(200), 900, false), 900 + FOLD_AFTER - 1, true).folded).toBe(
      false,
    );
  });
});

let page: Mounted | undefined;
afterEach(() => {
  page?.unmount();
  page = undefined;
  delete document.documentElement.dataset.reading;
  vi.useRealTimers();
});

function Page({ on = true }: { on?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  useFoldOnRead(box, top, on);
  return (
    <>
      <div id="top" ref={top}>
        <button type="button" id="in-top">
          project
        </button>
      </div>
      <div id="thread" ref={box} style={{ overflowY: 'auto' }}>
        <p>words</p>
      </div>
    </>
  );
}

const thread = () => document.getElementById('thread') as HTMLElement;
const reading = () => document.documentElement.dataset.reading;
const scrollTo = (top: number) => {
  act(() => {
    thread().scrollTop = top;
    thread().dispatchEvent(new Event('scroll'));
  });
};
const touch = () => act(() => void thread().dispatchEvent(new Event('touchmove')));

describe('useFoldOnRead', () => {
  it('folds while the person reads downwards, and the first move up brings the top back', () => {
    page = mount(<Page />);
    touch();
    scrollTo(120);
    expect(reading()).toBe('down');
    scrollTo(110);
    expect(reading()).toBeUndefined();
  });

  it('never folds for a scroll nobody touched, nor for one after a tap that only landed', () => {
    page = mount(<Page />);
    scrollTo(400);
    expect(reading()).toBeUndefined();
    // a tap on an answer: the thread settling after it is the page's own
    act(() => void thread().dispatchEvent(new Event('touchstart')));
    scrollTo(900);
    expect(reading()).toBeUndefined();
  });

  it('keeps counting the finger’s own for a moment after it lifts (the thread coasts), and no longer', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    page = mount(<Page />);
    touch();
    vi.advanceTimersByTime(OWN_FOR - 100);
    scrollTo(300);
    expect(reading()).toBe('down');
    scrollTo(0);
    expect(reading()).toBeUndefined();
    vi.advanceTimersByTime(OWN_FOR + 200);
    scrollTo(400);
    expect(reading()).toBeUndefined();
  });

  it('brings the top back when focus lands in it, so a control is never out of sight', () => {
    page = mount(<Page />);
    touch();
    scrollTo(300);
    expect(reading()).toBe('down');
    act(() => {
      document
        .getElementById('in-top')
        ?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    expect(reading()).toBeUndefined();
  });

  it('does nothing where the page is not short (off), and leaves nothing behind when it goes', () => {
    page = mount(<Page on={false} />);
    touch();
    scrollTo(300);
    expect(reading()).toBeUndefined();
    page.unmount();
    page = mount(<Page />);
    touch();
    scrollTo(300);
    expect(reading()).toBe('down');
    page.unmount();
    page = undefined;
    expect(reading()).toBeUndefined();
  });
});
