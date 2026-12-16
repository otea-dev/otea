// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, settle } from '../../test-dom.tsx';
import { cleared, ToastHost, toast } from './toast.tsx';

// What a toast is owed (B1 fix round): an error or an undo nobody read is not wiped by the next
// notice nobody asked for; an error about a page goes when the person leaves it; the holds of the
// mouse and the keys belong to the toast they were made on; and a toast on its way out undoes
// nothing. All through the surface: `toast()` and what the host draws.

// Entering and leaving take about a second each now, so a test that waits for real takes longer.
vi.setConfig({ testTimeout: 30_000 });
const standing = () => document.querySelector('.toast');
const said = () =>
  [...document.querySelectorAll('.toast .tmsg:not(.out)')].map((p) => p.textContent).join('|');
// By the clock, not by turns of it: a turn lasts 15 ms on Windows and one on Linux, and a toast takes
// over a second to close.
const until = async (done: () => boolean) => {
  const limit = performance.now() + 8_000;
  while (!done() && performance.now() < limit) await settle();
  return done();
};
const gone = () => until(() => standing() === null);
const cross = () =>
  act(async () => document.querySelector<HTMLButtonElement>('[data-close]')?.click());

beforeEach(() => {
  document.body.innerHTML = '';
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a notice nobody asked for', () => {
  it('waits behind a standing undo, and shows when it ends', async () => {
    const page = mount(<ToastHost />);
    toast({ id: 'TAR-2', msg: 'aprobado', undo: () => undefined });
    await settle();
    toast({ msg: 'kitop te pregunta en CAM-1', news: true });
    await settle();
    expect(said()).toContain('aprobado');
    await cross();
    expect(await until(() => said().includes('te pregunta'))).toBe(true);
    page.unmount();
  });

  it('waits behind a standing error, and never replaces it', async () => {
    const page = mount(<ToastHost />);
    toast({ msg: 'No se envió la nota', fail: 'note:A-1' });
    await settle();
    toast({ msg: 'Otea se actualizó', news: true });
    await settle();
    expect(said()).toContain('No se envió');
    page.unmount();
  });

  it('is dropped when it is older than half a minute by the time its turn comes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
    const page = mount(<ToastHost />);
    toast({ id: 'TAR-2', msg: 'aprobado', undo: () => undefined });
    await act(async () => vi.advanceTimersByTimeAsync(10));
    toast({ msg: 'kitop te pregunta en CAM-1', news: true });
    await act(async () => vi.advanceTimersByTimeAsync(31_000));
    vi.useRealTimers();
    await cross();
    expect(await gone()).toBe(true);
    page.unmount();
  });

  it('is dropped when it is no longer true', async () => {
    const page = mount(<ToastHost />);
    toast({ id: 'TAR-2', msg: 'aprobado', undo: () => undefined });
    await settle();
    let asking = true;
    toast({ msg: 'kitop te pregunta en CAM-1', news: true, valid: () => asking });
    asking = false;
    await cross();
    expect(await gone()).toBe(true);
    page.unmount();
  });

  it('replaces a plain notice, which has nothing to keep', async () => {
    const page = mount(<ToastHost />);
    toast({ msg: 'Guardado en Notas' });
    await settle();
    toast({ msg: 'Otea se actualizó', news: true });
    expect(await until(() => said().includes('actualizó'))).toBe(true);
    page.unmount();
  });
});

describe('the person’s own move', () => {
  it('shows at once and takes the place of their previous undo', async () => {
    const first = vi.fn();
    const page = mount(<ToastHost />);
    toast({ id: 'TAR-2', msg: 'aprobado', undo: first });
    await settle();
    toast({ id: 'TAR-3', msg: 'devuelto', undo: () => undefined });
    expect(await until(() => said().includes('devuelto'))).toBe(true);
    expect(first).not.toHaveBeenCalled();
    page.unmount();
  });

  it('covers an error, which comes back after it, while it still holds', async () => {
    const page = mount(<ToastHost />);
    toast({ msg: 'No se envió la nota', fail: 'note:A-1' });
    await settle();
    toast({ id: 'TAR-3', msg: 'devuelto', undo: () => undefined });
    expect(await until(() => said().includes('devuelto'))).toBe(true);
    await cross();
    expect(await until(() => said().includes('No se envió'))).toBe(true);
    page.unmount();
  });

  it('does not bring back an error that went through meanwhile', async () => {
    const page = mount(<ToastHost />);
    toast({ msg: 'No se envió la nota', fail: 'note:A-1' });
    await settle();
    toast({ id: 'TAR-3', msg: 'devuelto', undo: () => undefined });
    await until(() => said().includes('devuelto'));
    await act(async () => cleared('note:A-1'));
    await cross();
    expect(await gone()).toBe(true);
    page.unmount();
  });
});

describe('an error about a page', () => {
  const leave = () => act(async () => void window.dispatchEvent(new HashChangeEvent('hashchange')));

  it('goes when the person leaves the page', async () => {
    const page = mount(<ToastHost />);
    toast({ msg: 'No se envió la nota', fail: 'note:A-1' });
    await settle();
    await leave();
    expect(await gone()).toBe(true);
    page.unmount();
  });

  it('is not brought back by a toast it was covered by, once they left', async () => {
    const page = mount(<ToastHost />);
    toast({ msg: 'No se envió la nota', fail: 'note:A-1' });
    await settle();
    toast({ id: 'TAR-3', msg: 'devuelto', undo: () => undefined });
    await until(() => said().includes('devuelto'));
    await leave();
    await cross();
    expect(await gone()).toBe(true);
    page.unmount();
  });

  it('stays through a change of page when it is about the connection', async () => {
    const page = mount(<ToastHost />);
    toast({ msg: 'No se envió: sin conexión', fail: 'queue', link: true });
    await settle();
    await leave();
    await settle();
    expect(standing()).not.toBeNull();
    await act(async () => cleared('queue'));
    expect(await gone()).toBe(true);
    page.unmount();
  });
});

describe('what holds a toast belongs to the toast', () => {
  it('a focus the keys gave, put away by Escape, does not keep a later notice for ever', async () => {
    // happy-dom lays out no pointer: the keyboard's focus is judged as the browser does.
    const matches = HTMLElement.prototype.matches;
    vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(function (
      this: HTMLElement,
      sel: string,
    ) {
      return sel === ':focus-visible' ? this === document.activeElement : matches.call(this, sel);
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const page = mount(<ToastHost />);
    toast({ id: 'TAR-2', msg: 'aprobado', undo: () => undefined });
    await act(async () => vi.advanceTimersByTimeAsync(10));
    await act(async () => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyZ', altKey: true, shiftKey: true }),
      );
    });
    expect(document.activeElement?.hasAttribute('data-undo')).toBe(true);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await vi.advanceTimersByTimeAsync(2_000);
    });
    // A later plain notice, touched by the mouse in passing.
    toast({ msg: 'Guardado en Notas' });
    await act(async () => vi.advanceTimersByTimeAsync(50));
    const over = standing() as HTMLElement;
    await act(async () => {
      over.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
      over.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      await vi.advanceTimersByTimeAsync(7_000);
    });
    expect(document.documentElement.hasAttribute('data-toast')).toBe(false);
    page.unmount();
  });
});

describe('a toast on its way out', () => {
  const press = () =>
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }),
    );

  it('undoes nothing by Ctrl+Z once its time is out', async () => {
    const undo = vi.fn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const page = mount(<ToastHost />);
    toast({ id: 'TAR-2', msg: 'aprobado', undo });
    await act(async () => vi.advanceTimersByTimeAsync(10));
    await act(async () => vi.advanceTimersByTimeAsync(11_100));
    expect(document.documentElement.hasAttribute('data-toast')).toBe(false);
    await act(async () => void press());
    expect(undo).not.toHaveBeenCalled();
    page.unmount();
  });

  it('undoes nothing by a click on Deshacer while it leaves', async () => {
    const undo = vi.fn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const page = mount(<ToastHost />);
    toast({ id: 'TAR-2', msg: 'aprobado', undo });
    await act(async () => vi.advanceTimersByTimeAsync(10));
    await act(async () => vi.advanceTimersByTimeAsync(11_100));
    await act(async () => document.querySelector<HTMLButtonElement>('[data-undo]')?.click());
    expect(undo).not.toHaveBeenCalled();
    page.unmount();
  });
});
