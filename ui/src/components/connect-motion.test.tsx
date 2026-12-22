// @vitest-environment happy-dom
import { act, createRef, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetConnected, useConnected } from './connect-motion.ts';

// The light goes down the steps when the assistant's state turns connected, and at no other time.

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let cancelled = 0;
// The nodes that settled: which step's, and after how long.
const settled: { step: number; delay: number | undefined }[] = [];
beforeEach(() => {
  cancelled = 0;
  settled.length = 0;
  vi.spyOn(Element.prototype, 'animate').mockImplementation(function (this: Element, _, options) {
    const o = options as KeyframeAnimationOptions;
    if (o.pseudoElement === '::before')
      settled.push({
        step: [...(this.parentElement?.children ?? [])].indexOf(this),
        delay: o.delay,
      });
    return {
      cancel: () => {
        cancelled += 1;
      },
      finished: new Promise(() => undefined),
    } as unknown as Animation;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  resetConnected();
  localStorage.clear();
  document.body.innerHTML = '';
});

function Steps({ live, list }: { live: boolean; list: RefObject<HTMLOListElement | null> }) {
  useConnected(list, live);
  return (
    <ol ref={list}>
      <li />
      <li />
      <li />
    </ol>
  );
}

function page(live: boolean) {
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const list = createRef<HTMLOListElement>();
  const show = (now: boolean) => act(() => root.render(<Steps live={now} list={list} />));
  show(live);
  return { show, drop: () => act(() => root.unmount()) };
}
const count = (selector: string) => document.querySelectorAll(selector).length;

describe('the steps when the assistant connects', () => {
  it('moves nothing while it waits, nor when it was connected already', () => {
    page(false);
    page(true);
    expect(count('.o-fall, .o-ring')).toBe(0);
  });

  // The first connection: the page draws the steps somewhere else the moment it has an assistant.
  it('sends it also when the steps that waited are drawn anew at that moment', () => {
    const first = page(false);
    first.drop();
    page(true);
    expect(count('.o-fall')).toBe(1);
  });

  it('lets a light down the steps the moment the state says connected', () => {
    const { show } = page(false);
    show(true);
    expect(count('.o-fall')).toBe(1);
    expect(count('.o-ring')).toBe(1);
  });

  it('takes it all back when the state takes connected back', () => {
    const { show } = page(false);
    show(true);
    show(false);
    expect(count('.o-fall, .o-ring')).toBe(0);
    expect(cancelled).toBeGreaterThan(0);
  });

  it('sends no light again within five minutes: the node alone settles', () => {
    const { show } = page(false);
    show(true);
    show(false);
    settled.length = 0;
    show(true);
    expect(count('.o-fall, .o-ring')).toBe(0);
    // the third step's node, at once, with no light to wait for
    expect(settled).toEqual([{ step: 2, delay: 0 }]);
  });

  it('travels nothing with motion reduced', () => {
    localStorage.setItem('otea.motion', 'reduced');
    const { show } = page(false);
    show(true);
    expect(count('.o-fall')).toBe(0);
    expect(count('.o-ring')).toBe(1);
  });
});
