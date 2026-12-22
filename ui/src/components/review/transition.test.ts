// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { moveAfterMs, surfaceMs, takeOrigin } from './transition.ts';

const page = () => {
  document.body.innerHTML = `
    <section class="ev-module" data-ev-ids="7 9">
      <header><button class="ev-read">Leer uno a uno</button></header>
      <div class="ev-stage"><button class="fig-open"><img alt="" /></button></div>
    </section>
    <div class="rv"><button class="inside">x</button></div>`;
};

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  takeOrigin();
});

describe('where the review comes from', () => {
  it('is the card the person pressed, with the files it stands for', () => {
    page();
    document.querySelector<HTMLElement>('.fig-open')?.click();
    const origin = takeOrigin();
    expect(origin?.el.className).toBe('ev-stage');
    expect(origin?.ids).toEqual([7, 9]);
  });

  it('is the module\u2019s picture when the press was on its «read» button', () => {
    page();
    document.querySelector<HTMLElement>('.ev-read')?.click();
    expect(takeOrigin()?.el.className).toBe('ev-stage');
  });

  it('is taken once, only just after the press, and never from inside the review', () => {
    vi.useFakeTimers();
    page();
    document.querySelector<HTMLElement>('.inside')?.click();
    expect(takeOrigin()).toBeNull();
    document.querySelector<HTMLElement>('.fig-open')?.click();
    vi.advanceTimersByTime(2000);
    expect(takeOrigin()).toBeNull();
    document.querySelector<HTMLElement>('.fig-open')?.click();
    expect(takeOrigin()).not.toBeNull();
    expect(takeOrigin()).toBeNull();
  });
});

describe('the timings', () => {
  it('give the surface a breath that grows with the way it has to go, never past DESIGN\u2019s pane', () => {
    const near = surfaceMs(40);
    const far = surfaceMs(900);
    expect(near).toBeGreaterThanOrEqual(480);
    expect(far).toBeLessThanOrEqual(600);
    expect(far).toBeGreaterThanOrEqual(near);
  });

  it('tell the page of a move early (its heavy render lands under the review), of a discard late', () => {
    expect(moveAfterMs('approve')).toBeLessThan(moveAfterMs('discard'));
    expect(moveAfterMs('sendback')).toBe(moveAfterMs('approve'));
  });
});
