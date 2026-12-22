// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runHandoff, type Snap, snap } from './handoff.ts';

// A row that is new in your lane comes down it; one only shown again does not. Another change takes
// the arrival over and leaves nothing of it behind.

type Asked = { el: Element; kf: Keyframe[]; cancelled: boolean };
let asked: Asked[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  asked = [];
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
  vi.useRealTimers();
  localStorage.clear();
  document.body.innerHTML = '';
});

const row = (key: string) => {
  const el = document.createElement('div');
  el.className = 'row';
  el.dataset.k = key;
  el.dataset.h = 'you';
  el.dataset.look = 'yours';
  el.innerHTML = '<div class="lift"><svg class="nd"></svg><span class="tt">words</span></div>';
  return el;
};

// Adds a row to an empty list and hands the change to the engine, as LaneList does.
function change(arrivals: boolean, known: 'you' | null = null) {
  const list = document.createElement('div');
  document.body.appendChild(list);
  const before: Snap = snap(list);
  if (known) before.st.NEW = { h: known, look: 'yours', closed: false };
  const el = row('NEW');
  const done = runHandoff(list, before, () => list.appendChild(el), { arrivals });
  return { list, el, done };
}

const temps = (list: HTMLElement) => list.querySelectorAll('.o-fall, .o-ring').length;
const clipped = () => asked.filter((a) => a.kf.some((k) => 'clipPath' in k));

describe('a row that arrives in your lane', () => {
  it('comes down it: a light, its node, then its words drawn out', () => {
    const { list } = change(true);
    expect(temps(list)).toBe(2);
    expect(clipped().map((a) => a.el.className)).toEqual(['lift']);
  });

  it('only fades in a list that does not say what reaches you, or when it was already yours', () => {
    for (const { list } of [change(false), change(true, 'you')]) expect(temps(list)).toBe(0);
    expect(clipped()).toEqual([]);
  });

  it('only lights its node, with no way travelled, under reduced motion', () => {
    localStorage.setItem('otea.motion', 'reduced');
    const { list } = change(true);
    expect(list.querySelectorAll('.o-fall')).toHaveLength(0);
    expect(list.querySelectorAll('.o-ring')).toHaveLength(1);
    expect(asked.flatMap((a) => a.kf).every((k) => !('transform' in k) && !('clipPath' in k))).toBe(
      true,
    );
  });

  it('animates nothing on a page nobody looks at', () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const { list } = change(true);
    expect(temps(list)).toBe(0);
    expect(asked.filter((a) => a.el.className !== '')).toEqual([]);
  });

  it('leaves no light and no clip behind when the next change takes it over', async () => {
    const { list, done } = change(true);
    const next = runHandoff(list, snap(list), () => undefined, { arrivals: true });
    await done;
    expect(temps(list)).toBe(0);
    expect(clipped().every((a) => a.cancelled)).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    await next;
  });
});
