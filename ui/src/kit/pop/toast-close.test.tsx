// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, settle } from '../../test-dom.tsx';
import { pushEscape } from '../escape.ts';
import { announce, cleared, ToastHost, toast } from './toast.tsx';

// A toast can always be closed, says no more than two lines of itself unless asked, and stands only
// as long as it has something to say: five seconds, ten with a move, an error until it is closed.

const standing = () => document.querySelector('.toast');
// The toast has begun to go (the mark of the top bar comes back) or is gone.
const leaving = () => !document.documentElement.hasAttribute('data-toast');
const pressEscape = () =>
  act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
const gone = async () => {
  // By the clock: a turn of it is far shorter on Linux than on Windows.
  const limit = performance.now() + 8_000;
  while (standing() && performance.now() < limit) await settle();
  return standing() === null;
};

beforeEach(() => {
  document.body.innerHTML = '';
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('closing a toast', () => {
  it('the cross closes it, and gives up the undo it offered: nothing is undone', async () => {
    const undo = vi.fn();
    const page = mount(<ToastHost />);
    toast({ msg: 'Aprobaste IDE-4', undo });
    await settle();
    expect(standing()).not.toBeNull();
    await act(async () => document.querySelector<HTMLButtonElement>('[data-close]')?.click());
    expect(await gone()).toBe(true);
    expect(undo).not.toHaveBeenCalled();
    page.unmount();
  });

  it('Escape closes it, and the undo is not run either', async () => {
    const undo = vi.fn();
    const page = mount(<ToastHost />);
    toast({ msg: 'Aprobaste IDE-4', undo });
    await settle();
    await pressEscape();
    expect(await gone()).toBe(true);
    expect(undo).not.toHaveBeenCalled();
    page.unmount();
  });

  it('Escape goes first to what stands above it (a dialog, a menu, the panel)', async () => {
    const dialog = vi.fn();
    const off = pushEscape('dialog', dialog);
    const page = mount(<ToastHost />);
    toast({ msg: 'Anotado' });
    await settle();
    await pressEscape();
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(standing()).not.toBeNull();
    off();
    await pressEscape();
    expect(await gone()).toBe(true);
    page.unmount();
  });
});

describe('a long text', () => {
  const long = 'Un título larguísimo que no cabe en dos líneas '.repeat(12);
  // happy-dom lays nothing out: the text counts as cut when its box says it overflows.
  const overflow = (on: boolean) => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(on ? 120 : 21);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(42);
  };

  it('offers «ver más» only when it is cut, opens whole in place and shuts again', async () => {
    overflow(true);
    const page = mount(<ToastHost />);
    toast({ msg: long });
    await settle();
    const more = () => document.querySelector<HTMLButtonElement>('.tmore');
    expect(more()?.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('.tmsg.whole')).toBeNull();
    await act(async () => more()?.click());
    expect(document.querySelector('.tmsg.whole')).not.toBeNull();
    expect(more()?.getAttribute('aria-expanded')).toBe('true');
    await act(async () => more()?.click());
    expect(document.querySelector('.tmsg.whole')).toBeNull();
    page.unmount();
  });

  it('offers nothing when it fits', async () => {
    overflow(false);
    const page = mount(<ToastHost />);
    toast({ msg: 'Corto' });
    await settle();
    expect(document.querySelector('.tmore')).toBeNull();
    page.unmount();
  });

  it('reaches a screen reader whole and once, cut or not', async () => {
    overflow(true);
    const page = mount(<ToastHost />);
    toast({ msg: long });
    await settle();
    expect(document.querySelector('[data-toast-say]')?.textContent).toBe(long.trim());
    // The surface itself is not a live region: it does not say it a second time.
    expect(standing()?.getAttribute('aria-live')).toBe('off');
    page.unmount();
  });

  it('its time does not run while it is open', async () => {
    overflow(true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const page = mount(<ToastHost />);
    toast({ msg: long });
    await act(async () => vi.advanceTimersByTimeAsync(10));
    await act(async () => document.querySelector<HTMLButtonElement>('.tmore')?.click());
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(standing()).not.toBeNull();
    // Shut again, it runs out in the time that is left (never less than a few seconds).
    await act(async () => document.querySelector<HTMLButtonElement>('.tmore')?.click());
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(leaving()).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(3_000));
    expect(leaving()).toBe(true);
    vi.useRealTimers();
    page.unmount();
  });
});

describe('how long it stands, in the host', () => {
  it('a plain notice goes in about five seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const page = mount(<ToastHost />);
    toast({ msg: 'Anotado en la Bandeja' });
    await act(async () => vi.advanceTimersByTimeAsync(10));
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    expect(standing()).not.toBeNull();
    // Its five seconds count from when the capsule is open (about a second in), not from the ask.
    await act(async () => vi.advanceTimersByTimeAsync(2_600));
    expect(leaving()).toBe(true);
    vi.useRealTimers();
    page.unmount();
  });

  it('an error stays until it is closed, or the same thing is tried again and goes through', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const page = mount(<ToastHost />);
    toast({ msg: 'No se envió la nota', fail: 'note:IDE-4' });
    await act(async () => vi.advanceTimersByTimeAsync(10));
    await act(async () => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(standing()).not.toBeNull();
    // Another thing's success does not clear it; the same thing's does.
    cleared('note:IDE-9');
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(standing()).not.toBeNull();
    await act(async () => cleared('note:IDE-4'));
    expect(leaving()).toBe(true);
    vi.useRealTimers();
    page.unmount();
  });
});

describe('a result the page shows already', () => {
  it('reaches a screen reader with no surface drawn', async () => {
    const page = mount(<ToastHost />);
    announce('Guardaste «Plazo» de «IDE-4».');
    await settle();
    expect(document.querySelector('[data-toast-say]')?.textContent).toBe(
      'Guardaste «Plazo» de «IDE-4».',
    );
    expect(standing()).toBeNull();
    page.unmount();
  });
});
