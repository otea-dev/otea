import { describe, expect, it, vi } from 'vitest';
import { launchGoesTo, moveTo, promptInstall, reloadIntoNew, whenInFront } from './register.ts';

describe('the page reloading into a new version by itself', () => {
  it('leaves alone a page that holds words it would lose', () => {
    const reload = vi.fn();

    reloadIntoNew(() => true, undefined, 1_000, reload);
    expect(reload).not.toHaveBeenCalled();

    reloadIntoNew(() => false, undefined, 1_000, reload);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

// P7-F3: Instalar with no browser prompt behind it did nothing the person could see.
describe('promptInstall', () => {
  it('says there was no browser prompt to open, so the banner can give the steps', async () => {
    await expect(promptInstall()).resolves.toBe(false);
  });
});

const HERE = 'https://desk.tail1.ts.net/p/alpha-aaaaaa/#/';

// TS-34: a launch with the app open comes back to the open window (the manifest's launch_handler);
// the page then goes where the launch asked, unless it is only the app's start.
describe('launchGoesTo', () => {
  it('stays where it is for the app’s start, or the page already open', () => {
    expect(launchGoesTo('https://desk.tail1.ts.net/', HERE)).toBeUndefined();
    expect(launchGoesTo(HERE, HERE)).toBeUndefined();
  });

  it('goes to the place a launch names', () => {
    expect(launchGoesTo('https://desk.tail1.ts.net/p/beta-bbbbbb/#/i/PED-1', HERE)).toBe(
      'https://desk.tail1.ts.net/p/beta-bbbbbb/#/i/PED-1',
    );
  });
});

describe('moveTo', () => {
  it("moves within this project's page by its hash", () => {
    expect(moveTo('/p/alpha-aaaaaa/#/i/PED-1', HERE)).toEqual({ hash: '#/i/PED-1' });
  });

  it("loads another project's page for a notice about it", () => {
    expect(moveTo('/p/beta-bbbbbb/#/i/PED-1', HERE)).toEqual({
      page: 'https://desk.tail1.ts.net/p/beta-bbbbbb/#/i/PED-1',
    });
  });

  it('never leaves for another site', () => {
    expect(moveTo('https://evil.example/#/', HERE)).toBeUndefined();
  });
});

// TS-17: with the app open on Te toca, a tap on Android's bundle of notices pulls the shade away
// and back: the page stays visible, and only its window's focus comes and goes.
describe('whenInFront', () => {
  const setup = () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const win = new EventTarget();
    const look = vi.fn();
    whenInFront(look, doc, win);
    return { doc, win, look };
  };

  it('looks as the app opens and as it comes back to the front', () => {
    const { doc, look } = setup();
    expect(look).toHaveBeenCalledTimes(1);
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(look).toHaveBeenCalledTimes(1);
    doc.visibilityState = 'visible';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(look).toHaveBeenCalledTimes(2);
  });

  it('looks again as the window gets the focus back while it stays in front', () => {
    const { win, look } = setup();
    win.dispatchEvent(new Event('focus'));
    expect(look).toHaveBeenCalledTimes(1);
    win.dispatchEvent(new Event('blur'));
    win.dispatchEvent(new Event('focus'));
    expect(look).toHaveBeenCalledTimes(2);
  });
});
