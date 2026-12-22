// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enter, leave, takeOrigin } from './motion.ts';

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

  it('is the module’s picture when the press was on its «read» button', () => {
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

describe('with nowhere to come from or go to', () => {
  it('fades in and out, and can be brought back', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    enter(root, null).cancel();
    const going = leave(root, null, 'approve');
    expect(root.style.pointerEvents).toBe('none');
    going.revert();
    expect(root.style.pointerEvents).toBe('');
  });
});
