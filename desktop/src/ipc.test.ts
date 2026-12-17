import { describe, expect, it, vi } from 'vitest';
import {
  type Desk,
  type Ipc,
  type Sender,
  type UpdateDesk,
  wirePicker,
  wirePrefs,
  wireUpdate,
} from './ipc.ts';
import type { Recent } from './recent.ts';

const PICKER = 'file:///app/dist/picker.html';
const DESK = 'http://127.0.0.1:4486/p/alpha-aaaaaa/';
const STRANGER = 'https://example.com/';

const a: Recent = { root: '/work/a', name: 'A', openedAt: 1 };
const state = { lang: 'en', recents: [a] } as never;

function fakeDesk() {
  return {
    pickerState: vi.fn(() => state),
    pickFolder: vi.fn(async () => state),
    recentProjects: () => [a],
    openRecent: vi.fn(() => state),
    forgetRecent: vi.fn(() => state),
    fromPickerPage: (url: string | undefined) => url === PICKER,
    fromServerPage: (url: string | undefined) => url?.startsWith('http://127.0.0.1:4486/') === true,
    bringToFront: vi.fn(() => false),
    setBringToFront: vi.fn((on: boolean) => on),
    appVersion: vi.fn(() => '1.2.3'),
  } satisfies Desk;
}

function fakeIpc() {
  const handlers = new Map<string, (event: Sender, arg?: unknown) => unknown>();
  const listeners = new Map<string, (event: Sender) => void>();
  const ipc: Ipc = {
    handle: (channel, listener) => void handlers.set(channel, listener),
    on: (channel, listener) => void listeners.set(channel, listener),
  };
  const from = (url: string | undefined): Sender => ({ senderFrame: url ? { url } : null });
  return {
    ipc,
    // ipcMain.handle: a throw in the handler rejects the call.
    invoke: async (channel: string, url: string | undefined, arg?: unknown) =>
      handlers.get(channel)?.(from(url), arg),
    send: (channel: string, url: string | undefined) => listeners.get(channel)?.(from(url)),
    sendSync: (channel: string, url: string | undefined) => {
      const event = from(url);
      listeners.get(channel)?.(event);
      return event.returnValue;
    },
  };
}

describe('picker:open-recent and picker:forget', () => {
  it('act on a stored recent root, from the picker page', async () => {
    const desk = fakeDesk();
    const { ipc, invoke } = fakeIpc();
    wirePicker(ipc, desk);
    await invoke('picker:open-recent', PICKER, '/work/a');
    await invoke('picker:forget', PICKER, '/work/a');
    expect(desk.openRecent).toHaveBeenCalledWith('/work/a');
    expect(desk.forgetRecent).toHaveBeenCalledWith('/work/a');
  });

  it('refuse a folder that is not a recent one, and a value that is not a string', async () => {
    const desk = fakeDesk();
    const { ipc, invoke } = fakeIpc();
    wirePicker(ipc, desk);
    const args = ['C:\\Windows', '/work', undefined, null, 7, ['/work/a'], { root: '/work/a' }];
    for (const channel of ['picker:open-recent', 'picker:forget']) {
      for (const arg of args) {
        await expect(invoke(channel, PICKER, arg), `${channel} ${String(arg)}`).rejects.toThrow();
      }
    }
    expect(desk.openRecent).not.toHaveBeenCalled();
    expect(desk.forgetRecent).not.toHaveBeenCalled();
  });

  it('answer the picker page only', async () => {
    const desk = fakeDesk();
    const { ipc, invoke } = fakeIpc();
    wirePicker(ipc, desk);
    for (const url of [DESK, STRANGER, 'file:///C:/other.html', undefined]) {
      await expect(invoke('picker:open-recent', url, '/work/a')).rejects.toThrow();
      await expect(invoke('picker:state', url)).rejects.toThrow();
    }
    expect(desk.openRecent).not.toHaveBeenCalled();
  });
});

const view = { phase: 'ready', current: '0.11.0', next: '0.12.0' } as never;

function fakeUpdate() {
  return {
    fromServerPage: (url: string | undefined) => url?.startsWith('http://127.0.0.1:4486/') === true,
    updateView: vi.fn(() => view),
    updateTold: vi.fn(),
    updateConfirmed: vi.fn(),
    updateRestart: vi.fn(),
    updateOpenRelease: vi.fn(),
    terminalVersion: vi.fn(async () => '0.10.0'),
  } satisfies UpdateDesk;
}

describe('the update calls', () => {
  it('answer the project server page, with a version for told', async () => {
    const desk = fakeUpdate();
    const { ipc, invoke } = fakeIpc();
    wireUpdate(ipc, desk);
    expect(await invoke('update:get', DESK)).toBe(view);
    await invoke('update:told', DESK, '0.12.0');
    await invoke('update:confirmed', DESK);
    await invoke('update:restart', DESK);
    await invoke('update:open-release', DESK);
    expect(await invoke('update:terminal', DESK)).toBe('0.10.0');
    expect(desk.updateTold).toHaveBeenCalledWith('0.12.0');
    expect(desk.updateRestart).toHaveBeenCalledTimes(1);
  });

  it('refuse any other page, the picker included, and any argument that is no version', async () => {
    const desk = fakeUpdate();
    const { ipc, invoke } = fakeIpc();
    wireUpdate(ipc, desk);
    for (const url of [STRANGER, PICKER, 'file:///C:/other.html', undefined]) {
      for (const channel of [
        'update:get',
        'update:confirmed',
        'update:restart',
        'update:open-release',
        'update:terminal',
      ])
        await expect(invoke(channel, url), `${channel} ${url}`).rejects.toThrow();
      await expect(invoke('update:told', url, '0.12.0')).rejects.toThrow();
    }
    for (const arg of [undefined, null, 12, ['0.12.0'], { v: 1 }, 'x'.repeat(40)])
      await expect(invoke('update:told', DESK, arg)).rejects.toThrow();
    expect(desk.updateTold).not.toHaveBeenCalled();
    expect(desk.updateRestart).not.toHaveBeenCalled();
    expect(desk.updateOpenRelease).not.toHaveBeenCalled();
  });
});

describe('the preferences calls', () => {
  it('answer the project server page only, with a boolean', async () => {
    const desk = fakeDesk();
    const { ipc, invoke } = fakeIpc();
    wirePrefs(ipc, desk);
    expect(await invoke('prefs:set-front', DESK, true)).toBe(true);
    await expect(invoke('prefs:set-front', DESK, 'yes')).rejects.toThrow();
    await expect(invoke('prefs:get-front', STRANGER)).rejects.toThrow();
    await expect(invoke('prefs:set-front', PICKER, true)).rejects.toThrow();
    expect(desk.setBringToFront).toHaveBeenCalledTimes(1);
  });

  it('say the app version to the project server page only', async () => {
    const desk = fakeDesk();
    const { ipc, invoke } = fakeIpc();
    wirePrefs(ipc, desk);
    expect(await invoke('prefs:get-version', DESK)).toBe('1.2.3');
    for (const url of [STRANGER, PICKER, undefined])
      await expect(invoke('prefs:get-version', url)).rejects.toThrow();
    expect(desk.appVersion).toHaveBeenCalledTimes(1);
  });

  it('tell the preload whether its page is the project server page', () => {
    const { ipc, sendSync } = fakeIpc();
    wirePrefs(ipc, fakeDesk());
    expect(sendSync('desktop:is-desk', DESK)).toBe(true);
    expect(sendSync('desktop:is-desk', STRANGER)).toBe(false);
    expect(sendSync('desktop:is-desk', PICKER)).toBe(false);
    expect(sendSync('desktop:is-desk', undefined)).toBe(false);
  });
});
