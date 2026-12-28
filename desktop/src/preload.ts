// The window's preload (sandboxed, bundled to preload.cjs): it gives the project picker (file:) and
// the project's own server page, each only its own few calls into the main process.
import { contextBridge, ipcRenderer } from 'electron';

if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('oteaDesktop', {
    state: () => ipcRenderer.invoke('picker:state'),
    openFolder: () => ipcRenderer.invoke('picker:open-folder'),
    createProject: () => ipcRenderer.invoke('picker:create'),
    openRecent: (root: string) => ipcRenderer.invoke('picker:open-recent', root),
    forget: (root: string) => ipcRenderer.invoke('picker:forget', root),
  });
} else if (ipcRenderer.sendSync('desktop:is-desk') === true) {
  // The desk's Preferencias › Avisos: the one desktop preference it shows. Exposed only on the
  // page of the project's own server (main says so, from the frame's URL): any other page the
  // window might reach gets no bridge. The calls themselves are checked again in main.
  contextBridge.exposeInMainWorld('oteaDesktopPrefs', {
    bringToFront: (): Promise<boolean> => ipcRenderer.invoke('prefs:get-front'),
    setBringToFront: (on: boolean): Promise<boolean> => ipcRenderer.invoke('prefs:set-front', on),
    // The app's own version, for the report Settings lets a person copy.
    appVersion: (): Promise<string> => ipcRenderer.invoke('prefs:get-version'),
    // The applications-menu entry of an AppImage: how it stands, and turning it on or off.
    menuEntry: (): Promise<unknown> => ipcRenderer.invoke('prefs:get-menu'),
    setMenuEntry: (on: boolean): Promise<unknown> => ipcRenderer.invoke('prefs:set-menu', on),
    // The window's zoom in percent, a move of it ('in', 'out' or 'reset': main checks the word),
    // and a subscription for when the keys or the wheel change it.
    zoom: (): Promise<number> => ipcRenderer.invoke('prefs:get-zoom'),
    moveZoom: (move: 'in' | 'out' | 'reset'): Promise<number> =>
      ipcRenderer.invoke('prefs:move-zoom', move),
    onZoom: (listener: (percent: number) => void): (() => void) => {
      if (typeof listener !== 'function') return () => {};
      const on = (_event: unknown, percent: unknown) => {
        if (typeof percent === 'number') listener(percent);
      };
      ipcRenderer.on('prefs:zoom-changed', on);
      return () => {
        ipcRenderer.removeListener('prefs:zoom-changed', on);
      };
    },
  });
  // The update, as main knows it (update-state.ts): a few named calls and one subscription, each
  // answered only for this page and checked again in main. No call takes a path, an address or a
  // command; what main sends back is data for the page to draw as text.
  contextBridge.exposeInMainWorld('oteaDesktopUpdate', {
    state: () => ipcRenderer.invoke('update:get'),
    onChange: (listener: (view: unknown) => void): (() => void) => {
      if (typeof listener !== 'function') return () => {};
      const on = (_event: unknown, view: unknown) => listener(view);
      ipcRenderer.on('update:changed', on);
      return () => {
        ipcRenderer.removeListener('update:changed', on);
      };
    },
    told: (version: string) => ipcRenderer.invoke('update:told', version),
    confirmed: () => ipcRenderer.invoke('update:confirmed'),
    restart: (): Promise<void> => ipcRenderer.invoke('update:restart'),
    cancelRestart: (): Promise<void> => ipcRenderer.invoke('update:cancel-restart'),
    answerRestart: (go: boolean): Promise<void> => ipcRenderer.invoke('update:answer-restart', go),
    // The agents' processes a restart would cut, and those an update left cut (cut.ts).
    cut: (): Promise<unknown> => ipcRenderer.invoke('update:cut'),
    stopped: (): Promise<unknown> => ipcRenderer.invoke('update:stopped'),
    openRelease: (which?: 'current' | 'all'): Promise<void> =>
      ipcRenderer.invoke('update:open-release', which),
    // «Buscar actualizaciones»: a call with no argument.
    look: (): Promise<unknown> => ipcRenderer.invoke('update:look'),
    terminalVersion: (): Promise<string | undefined> => ipcRenderer.invoke('update:terminal'),
    terminalSync: (): Promise<unknown> => ipcRenderer.invoke('update:terminal-sync'),
    setTerminalAuto: (on: boolean): Promise<unknown> =>
      ipcRenderer.invoke('update:terminal-auto', on),
  });
  // Whether the person closed the window to the system tray since the app started: a yes or a no and
  // nothing else, asked with no argument. The on-screen guide tells that closing is not quitting the
  // next time the window is in sight.
  contextBridge.exposeInMainWorld('oteaDesktopWindow', {
    closedToTray: (): Promise<boolean> => ipcRenderer.invoke('window:closed-to-tray'),
  });
  // A picture of this window for a report: asked with no argument, answered with PNG bytes or null.
  contextBridge.exposeInMainWorld('oteaDesktopCapture', {
    window: (): Promise<Uint8Array | null> => ipcRenderer.invoke('report:capture'),
  });
  // «Agregar un proyecto» opens the system's folder chooser; a project deleted is forgotten here.
  contextBridge.exposeInMainWorld('oteaDesktopProjects', {
    addProject: (): Promise<unknown> => ipcRenderer.invoke('desk:add-project'),
    forgetFolders: (folders: string[]): Promise<void> =>
      ipcRenderer.invoke('desk:forget-folders', folders),
  });
}
