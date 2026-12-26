// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setMotionPref } from '../../motion/reduced.ts';
import { mount } from '../../test-dom.tsx';
import { ToastHost, type ToastOptions, toast } from './toast.tsx';

// The notice is born from the mark's O and goes back into it (MOTION, «Nace de la O»). Whatever
// happens to it on the way (closed while it opens, replaced, an animation that never ends), the mark
// comes back as it was and is a working link whenever it is seen. The pieces of the mark that the
// notice holds away are named on the mark itself (`data-away`: `tea` the letters tucked into the O,
// `ring` the O handed to the notice, `fade` the crossfade of less motion).

const brand = () => document.querySelector<HTMLElement>('.brand');
const away = () => brand()?.getAttribute('data-away') ?? null;
const standing = () => document.querySelector('.toast');
const words = () =>
  [...document.querySelectorAll('.toast .tmsg:not(.out)')].map((p) => p.textContent).join('|');
const send = (o: ToastOptions) =>
  act(async () => {
    toast(o);
  });
const run = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const click = (sel: string) =>
  act(async () => document.querySelector<HTMLButtonElement>(sel)?.click());
const pressEscape = () =>
  act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

// happy-dom lays nothing out: the bar's pills and the mark stand where a 1024 px desk puts them.
function deskBar() {
  document.body.innerHTML =
    '<header class="topbar"><div class="tb-start"><span></span></div><div class="tb-mid">' +
    '<a class="brand yours" href="#/"><svg class="brand-o"><circle class="brand-ring"/></svg>' +
    '<span class="brand-tea">tea</span></a></div><div class="tb-end"><span></span></div></header>';
  const rect = (left: number, width: number) =>
    ({
      left,
      right: left + width,
      top: 0,
      bottom: 60,
      width,
      height: 60,
      x: left,
      y: 0,
    }) as DOMRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('.tb-start > *')) return rect(0, 200);
    if (this.matches('.tb-end > *')) return rect(824, 200);
    if (this.matches('.brand')) return rect(472, 80);
    return rect(0, 0);
  });
}

beforeEach(() => {
  localStorage.clear();
  deskBar();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('a notice that stands', () => {
  it('holds no colour of its own, so a change of theme reaches it', async () => {
    // An animation that fills forwards keeps winning over the stylesheet until it is cancelled.
    const holding = new Set<Animation>();
    vi.spyOn(Element.prototype, 'animate').mockImplementation(function (this: Element, frames) {
      const animation = { cancel: () => holding.delete(animation) } as unknown as Animation;
      if (this.matches('.tcap') && (frames as Keyframe[]).some((f) => 'backgroundColor' in f))
        holding.add(animation);
      return animation;
    });
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado' });
    await run(1600);
    const held = holding.size;
    await click('[data-close]');
    await run(2500);
    page.unmount();
    expect(held).toBe(0);
  });
});

describe('the mark, while a notice is born from its O', () => {
  it('holds the letters and the ring away while the notice stands, and is back after a normal close', async () => {
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado' });
    await run(1600);
    expect(away()).toContain('tea');
    expect(away()).toContain('ring');
    await click('[data-close]');
    await run(2500);
    expect(standing()).toBeNull();
    expect(away()).toBeNull();
    expect(document.querySelector('.brand-tea')?.getAttribute('style')).toBeNull();
    page.unmount();
  });

  it('is back although every animation is cancelled or never ends', async () => {
    const dead = { cancel() {}, finished: new Promise(() => {}), commitStyles() {} };
    vi.spyOn(Element.prototype, 'animate').mockImplementation(() => dead as unknown as Animation);
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado' });
    await run(1600);
    expect(away()).toContain('ring');
    await click('[data-close]');
    await run(2500);
    expect(standing()).toBeNull();
    expect(away()).toBeNull();
    page.unmount();
  });

  it('is back after a close during the entrance', async () => {
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado' });
    await run(200);
    await pressEscape();
    await run(2500);
    expect(standing()).toBeNull();
    expect(away()).toBeNull();
    page.unmount();
  });

  it('is back after a close that comes when the O has just been handed over', async () => {
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado' });
    await run(600);
    expect(away()).toContain('ring');
    await click('[data-close]');
    await run(2500);
    expect(standing()).toBeNull();
    expect(away()).toBeNull();
    page.unmount();
  });

  it('stays away across a message that replaces another, and is back after the last one', async () => {
    const page = mount(<ToastHost />);
    await send({ msg: 'Primero' });
    await run(1600);
    await send({ msg: 'Segundo' });
    await run(300);
    expect(words()).toBe('Segundo');
    expect(away()).toContain('ring');
    await click('[data-close]');
    await run(2500);
    expect(standing()).toBeNull();
    expect(away()).toBeNull();
    page.unmount();
  });

  it('a close right after a message replaced another is not undone by the old words being swept', async () => {
    const page = mount(<ToastHost />);
    await send({ msg: 'Primero' });
    await run(1600);
    await send({ msg: 'Segundo' });
    await run(100);
    await click('[data-close]');
    await run(3000);
    expect(standing()).toBeNull();
    expect(away()).toBeNull();
    page.unmount();
  });

  it('a message that comes while the first opens is the one that stands, and the mark still returns', async () => {
    const page = mount(<ToastHost />);
    await send({ msg: 'Primero' });
    await run(300);
    await send({ msg: 'Segundo' });
    await run(1500);
    expect(words()).toBe('Segundo');
    await click('[data-close]');
    await run(2500);
    expect(away()).toBeNull();
    page.unmount();
  });

  it('a message that comes while the notice closes brings it back, and the mark returns after it', async () => {
    const page = mount(<ToastHost />);
    await send({ msg: 'Primero' });
    await run(1600);
    await click('[data-close]');
    await run(300);
    await send({ msg: 'Segundo' });
    await run(1800);
    expect(words()).toBe('Segundo');
    expect(away()).toContain('ring');
    await click('[data-close]');
    await run(2500);
    expect(standing()).toBeNull();
    expect(away()).toBeNull();
    page.unmount();
  });

  it('a message that comes when the mark is already coming back leaves no ring behind', async () => {
    const page = mount(<ToastHost />);
    await send({ msg: 'Primero' });
    await run(1600);
    await click('[data-close]');
    await run(1000);
    await send({ msg: 'Segundo' });
    await run(1800);
    expect(words()).toBe('Segundo');
    await click('[data-close]');
    await run(2500);
    expect(standing()).toBeNull();
    expect(away()).toBeNull();
    page.unmount();
  });
});

describe('Deshacer while the notice opens', () => {
  it('a press on it is obeyed at once', async () => {
    const undo = vi.fn();
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobaste IDE-4', undo });
    await run(150);
    const button = document.querySelector<HTMLButtonElement>('[data-undo]');
    expect(button?.hidden).toBe(false);
    await click('[data-undo]');
    expect(undo).toHaveBeenCalledTimes(1);
    await run(2500);
    expect(standing()).toBeNull();
    expect(away()).toBeNull();
    page.unmount();
  });

  it('Ctrl+Z is obeyed at once too', async () => {
    const undo = vi.fn();
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobaste IDE-4', undo });
    await run(150);
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(undo).toHaveBeenCalledTimes(1);
    await run(2500);
    expect(away()).toBeNull();
    page.unmount();
  });

  it('no press is obeyed once it has started to close', async () => {
    const undo = vi.fn();
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobaste IDE-4', undo });
    await run(1600);
    await pressEscape();
    await click('[data-undo]');
    expect(undo).not.toHaveBeenCalled();
    await run(2500);
    page.unmount();
  });
});

describe('time', () => {
  it('counts from when the notice is open, not from when it was asked for', async () => {
    const page = mount(<ToastHost />);
    await send({ msg: 'Anotado' });
    // Five seconds after it was asked for it still stands: the entrance took about a second.
    await run(5000);
    expect(document.documentElement.hasAttribute('data-toast')).toBe(true);
    await run(2000);
    expect(document.documentElement.hasAttribute('data-toast')).toBe(false);
    page.unmount();
  });
});

describe('with less motion', () => {
  it('only crossfades: no ring, no size, no travel, and the mark returns', async () => {
    setMotionPref('reduced');
    const asked: Keyframe[][] = [];
    const animate = Element.prototype.animate;
    vi.spyOn(Element.prototype, 'animate').mockImplementation(function (
      this: Element,
      kf: Keyframe[] | PropertyIndexedKeyframes | null,
      o?: number | KeyframeAnimationOptions,
    ) {
      asked.push(kf as Keyframe[]);
      return animate.call(this, kf, o);
    });
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado' });
    await run(800);
    expect(standing()).not.toBeNull();
    expect(away()).toBe('fade');
    await click('[data-close]');
    await run(800);
    expect(standing()).toBeNull();
    expect(away()).toBeNull();
    const moves = asked
      .flat()
      .flatMap((k) => Object.keys(k))
      .filter((p) => !['opacity', 'offset', 'easing', 'composite'].includes(p));
    expect(moves).toEqual([]);
    page.unmount();
  });
});

describe('where there is no mark to open', () => {
  it('the phone has none: the mark is never touched', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('max-width: 720px'),
      addEventListener() {},
      removeEventListener() {},
    }));
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado' });
    await run(1600);
    expect(standing()).not.toBeNull();
    expect(away()).toBeNull();
    await click('[data-close]');
    await run(2500);
    expect(standing()).toBeNull();
    expect(away()).toBeNull();
    page.unmount();
  });
});

// A move that takes the person to another page (an approval from the item's page goes back to Te
// toca): the notice is born once, in the place it will stand, after the page has changed. While the
// page that is going still holds its head (`data-toast-clear`), the notice would stand under that
// head and then jump to the bar.
describe('a move that changes the page', () => {
  const phone = () =>
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('max-width: 720px'),
      addEventListener() {},
      removeEventListener() {},
    }));
  // The first time the capsule is asked to open (its ring grows), by the clock.
  const opening = () => {
    const first: { at: number | null } = { at: null };
    const animate = Element.prototype.animate;
    vi.spyOn(Element.prototype, 'animate').mockImplementation(function (
      this: Element,
      kf: Keyframe[] | PropertyIndexedKeyframes | null,
      o?: number | KeyframeAnimationOptions,
    ) {
      const asked = (kf as Keyframe[] | null)?.some((k) => 'width' in k);
      if (asked && this.classList.contains('tcap') && first.at === null)
        first.at = performance.now();
      return animate.call(this, kf, o);
    });
    return first;
  };
  const oldPage = () => {
    document.body.insertAdjacentHTML('beforeend', '<h1 id="old" data-toast-clear>Item</h1>');
    return () => document.getElementById('old')?.remove();
  };
  const navigate = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

  it('waits for the page that is going to be gone, then comes down from its bar', async () => {
    phone();
    const first = opening();
    const goOld = oldPage();
    const page = mount(<ToastHost />);
    const t0 = performance.now();
    await send({ msg: 'Aprobado', id: 'TAR-2' });
    await run(20);
    await act(async () => navigate());
    await run(500);
    expect(first.at).toBeNull();
    // Unseen, it goes to its place at once: a travel begun here would be seen as the ring is born.
    const travels = () => document.querySelector('.toast')?.hasAttribute('data-born');
    expect(travels()).toBe(false);
    goOld();
    await run(600);
    expect(first.at).not.toBeNull();
    expect(travels()).toBe(true);
    expect((first.at ?? 0) - t0).toBeGreaterThanOrEqual(520);
    await click('[data-close]');
    await run(2500);
    page.unmount();
  });

  it('only the page it stands over comes down for it, and goes back up as it closes', async () => {
    phone();
    const goOld = oldPage();
    const room = () => document.documentElement.style.getPropertyValue('--toast-room');
    const head = { top: 50, bottom: 90 };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const { top, bottom } = this.hasAttribute('data-toast-clear')
        ? head
        : { top: 64, bottom: 64 };
      return new DOMRect(0, top, 300, bottom - top);
    });
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado', id: 'TAR-2' });
    await run(20);
    await act(async () => navigate());
    await run(400);
    expect(room()).toBe('');
    document.body.insertAdjacentHTML('beforeend', '<h1 id="new" data-toast-clear>Te toca</h1>');
    goOld();
    await run(400);
    expect(Number.parseInt(room(), 10)).toBeGreaterThan(0);
    await run(1500);
    await click('[data-close]');
    expect(room()).toBe('');
    await run(2500);
    document.getElementById('new')?.remove();
    page.unmount();
  });

  it('goes soon after the person moves on to another page', async () => {
    phone();
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado', id: 'TAR-2', undo: () => undefined });
    await run(1600);
    await act(async () => {
      document.body.click();
      navigate();
    });
    await run(3000);
    // Still time to undo.
    expect(standing()).not.toBeNull();
    await run(4000);
    expect(standing()).toBeNull();
    page.unmount();
  });

  it('keeps the whole time of its undo when the page changes without the person’s tap', async () => {
    phone();
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado', id: 'TAR-2', undo: () => undefined });
    await run(1600);
    // The move's own page change, late: a slow server, long after the notice stood.
    await act(async () => navigate());
    await run(7000);
    expect(standing()).not.toBeNull();
    page.unmount();
  });

  it('keeps the whole time of a new notice when the tap that raised it also changes the page', async () => {
    phone();
    const page = mount(<ToastHost />);
    await send({ msg: 'Anotado' });
    await run(1600);
    const button = document.body.appendChild(document.createElement('button'));
    button.onclick = () => toast({ msg: 'Aprobado', id: 'TAR-2', undo: () => undefined });
    await act(async () => button.click());
    await act(async () => navigate());
    await run(7000);
    expect(words()).toContain('Aprobado');
    button.remove();
    page.unmount();
  });

  it('comes down for the tabs on a phone on its side, where the title above them is clipped', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('max-height: 500px'),
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.hasAttribute('data-toast-clear')) return new DOMRect(0, 52, 1, 1);
      if (this.classList.contains('hb-tabs')) return new DOMRect(0, 52, 800, 56);
      return new DOMRect(0, 64, 300, 0);
    });
    document.body.insertAdjacentHTML(
      'beforeend',
      '<header data-toast-clear>Asistente</header><nav class="hb-tabs"></nav>',
    );
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado' });
    await run(1600);
    const room = document.documentElement.style.getPropertyValue('--toast-room');
    expect(Number.parseInt(room, 10)).toBeGreaterThan(0);
    await click('[data-close]');
    await run(2500);
    page.unmount();
  });

  it('comes down for a page’s title, not only for the tabs under it', async () => {
    phone();
    const title = { top: 50, bottom: 90 };
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const at = this.hasAttribute('data-toast-clear')
        ? title
        : this.classList.contains('hb-tabs')
          ? { top: 100, bottom: 130 }
          : { top: 64, bottom: 64 };
      return new DOMRect(0, at.top, 300, at.bottom - at.top);
    });
    document.body.insertAdjacentHTML(
      'beforeend',
      '<header data-toast-clear>Asistente</header><nav class="hb-tabs"></nav>',
    );
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado' });
    await run(1600);
    // The tabs are clear of it where they are; the title is not.
    const room = document.documentElement.style.getPropertyValue('--toast-room');
    expect(Number.parseInt(room, 10)).toBeGreaterThan(0);
    await click('[data-close]');
    await run(2500);
    page.unmount();
  });

  it('is not held when no page change comes', async () => {
    phone();
    const first = opening();
    const page = mount(<ToastHost />);
    const t0 = performance.now();
    await send({ msg: 'Anotado' });
    await run(300);
    expect(first.at).not.toBeNull();
    expect((first.at ?? 0) - t0).toBeLessThanOrEqual(200);
    await click('[data-close]');
    await run(2500);
    page.unmount();
  });

  it('is not held for ever by a page that does not go', async () => {
    phone();
    const first = opening();
    oldPage();
    const page = mount(<ToastHost />);
    const t0 = performance.now();
    await send({ msg: 'Aprobado' });
    await run(20);
    await act(async () => navigate());
    await run(1600);
    expect(first.at).not.toBeNull();
    expect((first.at ?? 0) - t0).toBeLessThanOrEqual(1400);
    await click('[data-close]');
    await run(2500);
    page.unmount();
  });

  it('Ctrl+Z during the wait undoes at once, and its time counts from when it is open', async () => {
    phone();
    oldPage();
    const undo = vi.fn();
    const page = mount(<ToastHost />);
    await send({ msg: 'Aprobado', undo });
    await run(20);
    await act(async () => navigate());
    await run(200);
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(undo).toHaveBeenCalledTimes(1);
    await run(2500);
    expect(standing()).toBeNull();
    page.unmount();

    const goOld = oldPage();
    const again = mount(<ToastHost />);
    await send({ msg: 'Anotado' });
    await run(20);
    await act(async () => navigate());
    await run(300);
    goOld();
    // Open at about 300 + 260 + 780: its five seconds start there, not at the ask.
    await run(5000);
    expect(standing()).not.toBeNull();
    await run(2500);
    expect(document.documentElement.hasAttribute('data-toast')).toBe(false);
    again.unmount();
  });
});
