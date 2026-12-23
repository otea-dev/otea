// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Mounted, mount, settle } from '../../../test-dom.tsx';
import { Zoomable } from './Zoomable.tsx';

let page: Mounted | undefined;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 400,
    height: 300,
  } as DOMRect);
});
afterEach(() => {
  page?.unmount();
  page = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const world = () => page?.root.querySelector<HTMLElement>('.rvp-zoom-world') as HTMLElement;
const scale = () => Number(/scale\(([\d.]+)\)/.exec(world().style.transform)?.[1]);
const shift = () => /translate3d\((-?[\d.]+)px, (-?[\d.]+)px/.exec(world().style.transform)?.[1];

const finger = (type: string, id: number, x: number, y: number) =>
  act(async () => {
    world().dispatchEvent(
      new PointerEvent(type, { bubbles: true, pointerId: id, clientX: x, clientY: y }),
    );
  });
const tap = async (x: number, y: number) => {
  await finger('pointerdown', 1, x, y);
  await finger('pointerup', 1, x, y);
};
const pinchOut = async () => {
  await finger('pointerdown', 1, 150, 150);
  await finger('pointerdown', 2, 250, 150);
  await finger('pointermove', 2, 350, 150);
  await finger('pointerup', 1, 150, 150);
  await finger('pointerup', 2, 350, 150);
};

async function open(drawing = false) {
  page = mount(
    <Zoomable drawing={drawing}>
      <p>frame</p>
    </Zoomable>,
  );
  await settle();
}

describe('a recording under the fingers', () => {
  it('zooms with two fingers and pans with one', async () => {
    await open();
    await pinchOut();
    expect(scale()).toBeCloseTo(2);
    const was = shift();
    await finger('pointerdown', 1, 200, 150);
    await finger('pointermove', 1, 230, 150);
    await finger('pointerup', 1, 230, 150);
    expect(Number(shift()) - Number(was)).toBeCloseTo(30);
  });

  it('goes in on a double tap and back on the next', async () => {
    // The ease lasts about a second, more where frames come late (each counts for 64 ms at most): the
    // test runs the frames' clock itself, to where the movement ends.
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const movementEnds = () => act(() => vi.advanceTimersByTimeAsync(3_000));
    await open();
    await tap(200, 150);
    await tap(200, 150);
    await movementEnds();
    expect(scale()).toBe(2.5);
    await tap(200, 150);
    await tap(200, 150);
    await movementEnds();
    expect(scale()).toBe(1);
  });

  it('keeps still under one finger while a box is being drawn', async () => {
    await open(true);
    await pinchOut();
    const was = shift();
    await finger('pointerdown', 1, 200, 150);
    await finger('pointermove', 1, 260, 150);
    await finger('pointerup', 1, 260, 150);
    expect(shift()).toBe(was);
  });
});
