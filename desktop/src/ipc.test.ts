import { describe, expect, it, vi } from 'vitest';
import {
  type Desk,
  type Ipc,
  type Sender,
  type UpdateDesk,
  wireCapture,
  wirePicker,
  wirePrefs,
  wireProjects,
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
    zoom: vi.fn(() => 100),
    moveZoom: vi.fn(() => 110),
    menuEntry: vi.fn(() => ({ state: 'absent' as const, ok: true })),
    setMenuEntry: vi.fn((on: boolean) => ({
      state: on ? ('present' as const) : ('absent' as const),
      ok: true,
    })),
    addProject: vi.fn(async () => ({ status: 'opened' as const })),
    forgetFolders: vi.fn(),
    closedToTray: vi.fn(() => false),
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
    updateCancelRestart: vi.fn(),
    updateAnswerRestart: vi.fn(),
    updateCut: vi.fn(async () => ({ ends: true, lines: [] })),
    updateStopped: vi.fn(async () => []),
    updateOpenRelease: vi.fn(),
    updateLook: vi.fn(async () => view),
    terminalVersion: vi.fn(async () => '0.10.0'),
    terminalSync: vi.fn(() => view),
    setTerminalAuto: vi.fn(() => view),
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
        'update:cancel-restart',
        'update:cut',
        'update:stopped',
        'update:open-release',
        'update:terminal',
        'update:terminal-sync',
      ])
        await expect(invoke(channel, url), `${channel} ${url}`).rejects.toThrow();
      await expect(invoke('update:terminal-auto', url, false)).rejects.toThrow();
      await expect(invoke('update:told', url, '0.12.0')).rejects.toThrow();
    }
    for (const arg of [undefined, null, 12, ['0.12.0'], { v: 1 }, 'x'.repeat(40)])
      await expect(invoke('update:told', DESK, arg)).rejects.toThrow();
    expect(desk.updateTold).not.toHaveBeenCalled();
    expect(desk.updateRestart).not.toHaveBeenCalled();
    expect(desk.updateOpenRelease).not.toHaveBeenCalled();
    expect(desk.terminalSync).not.toHaveBeenCalled();
    expect(desk.setTerminalAuto).not.toHaveBeenCalled();
  });

  it('take the answer to «restart now?» from the desk alone, a yes or a no', async () => {
    const desk = fakeUpdate();
    const { ipc, invoke } = fakeIpc();
    wireUpdate(ipc, desk);
    await invoke('update:answer-restart', DESK, false);
    expect(desk.updateAnswerRestart).toHaveBeenCalledWith(false);
    for (const url of [STRANGER, PICKER, undefined])
      await expect(invoke('update:answer-restart', url, true)).rejects.toThrow();
    for (const arg of [undefined, null, 'true', 1])
      await expect(invoke('update:answer-restart', DESK, arg)).rejects.toThrow();
    expect(desk.updateAnswerRestart).toHaveBeenCalledTimes(1);
  });

  // «Buscar actualizaciones»: a named call with no argument, for the desk's own page only.
  it('look for a new version when the desk asks, taking nothing from the page', async () => {
    const desk = fakeUpdate();
    const { ipc, invoke } = fakeIpc();
    wireUpdate(ipc, desk);

    expect(await invoke('update:look', DESK)).toBe(view);
    expect(desk.updateLook).toHaveBeenCalledTimes(1);

    for (const url of [STRANGER, PICKER, 'file:///C:/other.html', undefined])
      await expect(invoke('update:look', url), String(url)).rejects.toThrow();
    for (const arg of [true, 'now', 0, ['x'], { force: true }, 'C:\\evil\\npm.cmd'])
      await expect(invoke('update:look', DESK, arg)).rejects.toThrow();
    expect(desk.updateLook).toHaveBeenCalledTimes(1);
  });

  it('take only a boolean for the terminal switch, and nothing else from the page', async () => {
    const desk = fakeUpdate();
    const { ipc, invoke } = fakeIpc();
    wireUpdate(ipc, desk);
    await invoke('update:terminal-auto', DESK, false);
    expect(desk.setTerminalAuto).toHaveBeenCalledWith(false);
    for (const arg of [undefined, null, 'false', 0, 1, ['x'], { on: true }])
      await expect(invoke('update:terminal-auto', DESK, arg)).rejects.toThrow();
    expect(desk.setTerminalAuto).toHaveBeenCalledTimes(1);
    await invoke('update:terminal-sync', DESK, 'C:\\evil\\npm.cmd');
    expect(desk.terminalSync).toHaveBeenCalledWith();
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

  it('move the zoom by one of three words, for the project server page only', async () => {
    const desk = fakeDesk();
    const { ipc, invoke } = fakeIpc();
    wirePrefs(ipc, desk);
    expect(await invoke('prefs:get-zoom', DESK)).toBe(100);
    expect(await invoke('prefs:move-zoom', DESK, 'in')).toBe(110);
    for (const arg of ['IN', 110, undefined, { move: 'in' }, 'in; rm'])
      await expect(invoke('prefs:move-zoom', DESK, arg)).rejects.toThrow();
    for (const url of [STRANGER, PICKER, undefined]) {
      await expect(invoke('prefs:get-zoom', url)).rejects.toThrow();
      await expect(invoke('prefs:move-zoom', url, 'out')).rejects.toThrow();
    }
    expect(desk.moveZoom).toHaveBeenCalledTimes(1);
  });

  it('read and set the applications-menu entry with a boolean, for the project server page only', async () => {
    const desk = fakeDesk();
    const { ipc, invoke } = fakeIpc();
    wirePrefs(ipc, desk);
    expect(await invoke('prefs:get-menu', DESK)).toEqual({ state: 'absent', ok: true });
    expect(await invoke('prefs:set-menu', DESK, true)).toEqual({ state: 'present', ok: true });
    for (const arg of ['yes', 1, undefined, null])
      await expect(invoke('prefs:set-menu', DESK, arg)).rejects.toThrow();
    for (const url of [STRANGER, PICKER, undefined]) {
      await expect(invoke('prefs:get-menu', url)).rejects.toThrow();
      await expect(invoke('prefs:set-menu', url, true)).rejects.toThrow();
    }
    expect(desk.setMenuEntry).toHaveBeenCalledTimes(1);
  });

  // The on-screen guide asks whether the window was closed to the tray: a yes or a no, for the
  // project's own page alone, and whatever argument it passes is never read.
  it('answer whether the window was closed to the tray for the project’s own page only', async () => {
    const desk = { ...fakeDesk(), closedToTray: vi.fn(() => true) };
    const { ipc, invoke } = fakeIpc();
    wirePrefs(ipc, desk);

    await expect(invoke('window:closed-to-tray', DESK, { anything: 1 })).resolves.toBe(true);
    for (const url of [PICKER, STRANGER, undefined]) {
      await expect(invoke('window:closed-to-tray', url), String(url)).rejects.toThrow();
    }
    expect(desk.closedToTray).toHaveBeenCalledTimes(1);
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

describe('desk:add-project and desk:forget-folders', () => {
  it('add a project for the project’s own page only, with no argument', async () => {
    const desk = fakeDesk();
    const { ipc, invoke } = fakeIpc();
    wireProjects(ipc, desk);

    await expect(invoke('desk:add-project', DESK)).resolves.toEqual({ status: 'opened' });
    for (const url of [PICKER, STRANGER, undefined]) {
      await expect(invoke('desk:add-project', url), String(url)).rejects.toThrow();
    }
    expect(desk.addProject).toHaveBeenCalledTimes(1);
  });

  it('forget only folders that are recent ones, and never act on a stranger’s page', async () => {
    const desk = fakeDesk();
    const { ipc, invoke } = fakeIpc();
    wireProjects(ipc, desk);

    await invoke('desk:forget-folders', DESK, ['/work/a', 'C:\\Windows', 7, null]);
    expect(desk.forgetFolders).toHaveBeenCalledWith(['/work/a']);
    desk.forgetFolders.mockClear();
    for (const arg of ['/work/a', { 0: '/work/a' }, undefined, Array(200).fill('/work/a')]) {
      await expect(invoke('desk:forget-folders', DESK, arg)).rejects.toThrow();
    }
    await expect(invoke('desk:forget-folders', STRANGER, ['/work/a'])).rejects.toThrow();
    expect(desk.forgetFolders).not.toHaveBeenCalled();
  });
});

describe('report:capture', () => {
  it('gives the desk a picture of its own window, and nobody a choice of what', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const desk = {
      fromServerPage: fakeDesk().fromServerPage,
      captureWindow: vi.fn(async () => png),
    };
    const { ipc, invoke } = fakeIpc();
    wireCapture(ipc, desk);

    await expect(invoke('report:capture', STRANGER)).rejects.toThrow();
    await expect(invoke('report:capture', undefined)).rejects.toThrow();
    for (const target of ['screen:0', 1, { x: 0 }])
      await expect(invoke('report:capture', DESK, target)).rejects.toThrow();
    expect(desk.captureWindow).not.toHaveBeenCalled();

    await expect(invoke('report:capture', DESK)).resolves.toBe(png);
  });
});
