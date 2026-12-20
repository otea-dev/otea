import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { type Desk, type Ipc, type Sender, wirePrefs } from './ipc.ts';
import { keepInTray } from './tray-close.ts';

// The whole chain of closing the window, for the on-screen guide's moment «Closing is not quitting»:
// the window's own close (hidden, not quit), the one bit main keeps, the bridge's question over the
// real handler, and what the page learns. Nothing here is faked but the window and the pipe.

const DESK = 'http://127.0.0.1:4486/p/alpha-aaaaaa/';
const STRANGER = 'https://example.com/';

function fakeWindow() {
  const events = new EventEmitter();
  const hide = vi.fn();
  return {
    events,
    hide,
    on: (name: 'close', listener: (event: { preventDefault(): void }) => void) =>
      events.on(name, listener),
    close() {
      const event = { preventDefault: vi.fn() };
      events.emit('close', event);
      return event;
    },
  };
}

// The page's question, as the preload's bridge makes it: over the handler main wired.
function pageAsking(desk: Pick<Desk, 'closedToTray'>) {
  const handlers = new Map<string, (event: Sender, arg?: unknown) => unknown>();
  const ipc: Ipc = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: () => undefined,
  };
  wirePrefs(ipc, {
    fromServerPage: (url: string | undefined) => url?.startsWith('http://127.0.0.1:4486/') === true,
    fromPickerPage: () => false,
    ...desk,
  } as unknown as Desk);
  // ipcMain.handle: a throw in the handler rejects the call.
  return async (url: string | undefined) =>
    handlers.get('window:closed-to-tray')?.({ senderFrame: url ? { url } : null });
}

describe('closing the window to the tray', () => {
  it('hides the window instead of closing it, and tells the page so only after it was', async () => {
    const win = fakeWindow();
    const tray = keepInTray(win, { quitting: () => false, platform: 'win32' });
    const ask = pageAsking({ closedToTray: () => tray.closedToTray() });

    // Nobody has closed it yet: the page is told nothing, and the window is in sight.
    await expect(ask(DESK)).resolves.toBe(false);
    expect(win.hide).not.toHaveBeenCalled();

    const event = win.close();
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(win.hide).toHaveBeenCalledTimes(1);
    // The window is shown again and the page asks again: the answer is yes, to its own page only.
    await expect(ask(DESK)).resolves.toBe(true);
    await expect(ask(STRANGER)).rejects.toThrow();
    await expect(ask(undefined)).rejects.toThrow();
  });

  it('lets the window close for real when the person is quitting, and says nothing of a tray', async () => {
    const win = fakeWindow();
    const tray = keepInTray(win, { quitting: () => true, platform: 'darwin' });
    const event = win.close();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(win.hide).not.toHaveBeenCalled();
    expect(tray.closedToTray()).toBe(false);
  });

  it('knows a tray only where the system surely has one', () => {
    for (const [platform, sure] of [
      ['win32', true],
      ['darwin', true],
      // A Linux desktop may have no indicator or extension: nothing there can be told of a tray.
      ['linux', false],
      ['freebsd', false],
    ] as const) {
      const win = fakeWindow();
      const tray = keepInTray(win, { quitting: () => false, platform });
      win.close();
      // The window hides on every system (as ever); only a sure tray is spoken of.
      expect(win.hide, platform).toHaveBeenCalledTimes(1);
      expect(tray.closedToTray(), platform).toBe(sure);
    }
  });
});
