// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Mounted, mount, settle } from '../test-dom.tsx';
import { useWindowFacts, windowBridge } from './window.ts';

// What the desktop app's window tells the page, over its bridge (`oteaDesktopWindow`): a yes or a no
// about the window closed to the tray, asked when the page opens and each time the window comes back
// into sight, and nothing else. The chain from the window's own close to the bridge's answer is
// desktop/src/tray-close.test.ts; this is the page's end of it.

type Bridged = { oteaDesktopWindow?: unknown };
const bridge = (value: unknown) => {
  (window as Bridged).oteaDesktopWindow = value;
};

function Facts() {
  const facts = useWindowFacts();
  return <p>{JSON.stringify(facts)}</p>;
}

describe('the window facts', () => {
  const mounted: Mounted[] = [];
  const shown = () => JSON.parse(document.querySelector('p')?.textContent ?? '{}');
  const open = () => {
    const one = mount(<Facts />);
    mounted.push(one);
    return one;
  };
  afterEach(() => {
    for (const each of mounted.splice(0)) each.unmount();
    bridge(undefined);
    vi.restoreAllMocks();
  });

  it('knows no tray and no desktop app without the bridge (a browser, a phone, another site)', async () => {
    open();
    await settle();
    expect(windowBridge()).toBeUndefined();
    expect(shown()).toEqual({ trayClosed: false, desktopApp: false });
  });

  it('is the desktop app that was not closed until main says it was, asking again when the window is back', async () => {
    let closed = false;
    const ask = vi.fn(async () => closed);
    bridge({ closedToTray: ask });
    open();
    await settle();
    expect(shown()).toEqual({ trayClosed: false, desktopApp: true });
    expect(ask).toHaveBeenCalledTimes(1);

    // The person closed it (main hid the window) and shows it again: the page asks once more.
    closed = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(shown()).toEqual({ trayClosed: true, desktopApp: true });
    expect(ask).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event('focus'));
    await settle();
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it('does not ask while the window is hidden, which is what a closed one is', async () => {
    const ask = vi.fn(async () => true);
    bridge({ closedToTray: ask });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    open();
    await settle();
    expect(ask).not.toHaveBeenCalled();
    expect(shown().trayClosed).toBe(false);
  });

  it('takes only a yes for a yes: any other answer, or a failure, is a no', async () => {
    for (const answer of ['yes', 1, {}, null, undefined]) {
      bridge({ closedToTray: async () => answer });
      const one = open();
      await settle();
      expect(shown().trayClosed, String(answer)).toBe(false);
      one.unmount();
      mounted.pop();
    }
    bridge({
      closedToTray: async () => {
        throw new Error('not the desk');
      },
    });
    open();
    await settle();
    expect(shown()).toEqual({ trayClosed: false, desktopApp: true });
  });

  it('is not fooled by a bridge that is not one', () => {
    for (const value of [null, 'yes', {}, { closedToTray: 'yes' }, 5]) {
      bridge(value);
      expect(windowBridge(), String(value)).toBeUndefined();
    }
  });
});
