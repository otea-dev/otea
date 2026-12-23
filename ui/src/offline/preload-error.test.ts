import { describe, expect, it, vi } from 'vitest';
import { reloadOnPreloadError } from './preload-error.ts';

function memory() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

// A lazy chunk of the page (the PDF reader) that the server no longer has: the page was kept from
// before an update, or the file was never stored and the server dropped it. A reload brings the
// page of the version that runs; a broken reader is the alternative.
describe('a lazy file the page cannot load', () => {
  function setup(unsent?: () => boolean) {
    const win = Object.assign(new EventTarget(), { location: { reload: vi.fn() } });
    const store = memory();
    let clock = 1_000_000;
    reloadOnPreloadError(win, store, () => clock, unsent);
    const fail = () => {
      const event = new Event('vite:preloadError', { cancelable: true });
      win.dispatchEvent(event);
      return event;
    };
    return { win, fail, advance: (ms: number) => (clock += ms) };
  }

  it('reloads the page once, and the error is not thrown', () => {
    const { win, fail } = setup();
    const event = fail();

    expect(win.location.reload).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('never reloads a page that holds words not sent: the error shows as it is', () => {
    const { win, fail } = setup(() => true);
    const event = fail();

    expect(win.location.reload).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('never reloads in a loop: past the cap the error shows as it is', () => {
    const { win, fail, advance } = setup();
    fail();
    fail();
    const third = fail();

    expect(win.location.reload).toHaveBeenCalledTimes(2);
    expect(third.defaultPrevented).toBe(false);

    advance(11 * 60_000);
    fail();
    expect(win.location.reload).toHaveBeenCalledTimes(3);
  });
});
