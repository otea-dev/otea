// The main process's side of the preload's calls. Every handler checks who is asking (the frame's
// URL) and what it was asked (the argument's type and value) before it does anything: the window
// may be sent to a page that is not the app's, and a page's argument is never trusted.
import type { Coming, CutLine } from './cut.ts';
import type { PickerState } from './picker.ts';
import { type Recent, recentRoot } from './recent.ts';
import { booleanArg } from './settings.ts';
import type { SyncView } from './terminal-sync.ts';
import type { UpdateView } from './update-state.ts';
import type { ZoomMove } from './zoom.ts';

// The slice of Electron's IpcMainEvent and IpcMainInvokeEvent the handlers read.
export type Sender = { senderFrame?: { url: string } | null; returnValue?: unknown };

// How adding a project from the desk ended: it opened, the person cancelled, or it could not be done.
export type AddResult = { status: 'opened' | 'cancelled' | 'failed'; error?: string };

// The slice of Electron's ipcMain the handlers use.
export type Ipc = {
  handle(channel: string, listener: (event: Sender, arg?: unknown) => unknown): void;
  on(channel: string, listener: (event: Sender) => void): void;
};

// What the calls reach in the shell.
export type Desk = {
  pickerState(): PickerState;
  pickFolder(create: boolean): Promise<PickerState>;
  recentProjects(): readonly Recent[];
  // «Agregar un proyecto» on the desk: the system's folder chooser, the same questions as the picker's
  // before anything is made, and the window goes to the project.
  addProject(): Promise<AddResult>;
  // Forgets the recent projects at these folders (a project that was deleted).
  forgetFolders(roots: string[]): void;
  openRecent(root: string): PickerState;
  forgetRecent(root: string): PickerState;
  // Whether a frame's URL is the picker's page, or the page of the project's own server.
  fromPickerPage(url: string | undefined): boolean;
  fromServerPage(url: string | undefined): boolean;
  bringToFront(): boolean;
  setBringToFront(on: boolean): boolean;
  // The desktop app's own version (its package's), for the report Settings lets a person copy.
  appVersion(): string;
  // The window's zoom in percent (zoom.ts), and a move of it (in, out, back to 100 %).
  zoom(): number;
  moveZoom(move: ZoomMove): number;
  // «Add Otea to the applications menu» (Linux AppImage only; linux-entry.ts): how it stands, and the
  // person turning it on or off.
  menuEntry(): MenuView;
  setMenuEntry(on: boolean): MenuView;
  // Whether the person closed the window to the tray since the app started (the close that hides it,
  // never a quit): the on-screen guide tells that closing is not quitting.
  closedToTray(): boolean;
};

// `unavailable` anywhere but a running AppImage; `foreign` when the name is taken by an entry that is not
// Otea's (never touched); `ok` false when the write or the removal failed.
export type MenuView = {
  state: 'unavailable' | 'absent' | 'present' | 'foreign';
  ok: boolean;
};

// The picker's calls, answered only for the picker's own page.
export function wirePicker(ipc: Ipc, desk: Desk): void {
  const handle = (channel: string, run: (arg: unknown) => PickerState | Promise<PickerState>) =>
    ipc.handle(channel, (event, arg) => {
      if (!desk.fromPickerPage(event.senderFrame?.url)) throw new Error('not the picker');
      return run(arg);
    });
  // The recent projects' calls name a folder: one the picker lists, never any other.
  const recent = (channel: string, run: (root: string) => PickerState) =>
    handle(channel, (arg) => {
      const root = recentRoot(arg, desk.recentProjects());
      if (root === undefined) throw new Error('not a recent project');
      return run(root);
    });
  handle('picker:state', () => desk.pickerState());
  handle('picker:open-folder', () => desk.pickFolder(false));
  handle('picker:create', () => desk.pickFolder(true));
  recent('picker:open-recent', (root) => desk.openRecent(root));
  recent('picker:forget', (root) => desk.forgetRecent(root));
}

// Preferencias › Avisos asks for the one desktop preference the page shows, and changes it. The
// page of the project's own server only; the argument must be a boolean.
export function wirePrefs(ipc: Ipc, desk: Desk): void {
  const guard = (event: Sender) => {
    if (!desk.fromServerPage(event.senderFrame?.url)) throw new Error('not the desk');
  };
  ipc.handle('prefs:get-front', (event) => {
    guard(event);
    return desk.bringToFront();
  });
  ipc.handle('prefs:set-front', (event, arg) => {
    guard(event);
    const on = booleanArg(arg);
    if (on === undefined) throw new Error('a boolean is expected');
    return desk.setBringToFront(on);
  });
  // Which desktop app this is: a version string, nothing about the machine. Takes no argument.
  ipc.handle('prefs:get-version', (event) => {
    guard(event);
    return desk.appVersion();
  });
  // The zoom in Preferencias: its value, and a move named by one of three words, nothing else.
  ipc.handle('prefs:get-zoom', (event) => {
    guard(event);
    return desk.zoom();
  });
  ipc.handle('prefs:move-zoom', (event, arg) => {
    guard(event);
    if (arg !== 'in' && arg !== 'out' && arg !== 'reset') throw new Error('in, out or reset');
    return desk.moveZoom(arg);
  });
  ipc.handle('prefs:get-menu', (event) => {
    guard(event);
    return desk.menuEntry();
  });
  ipc.handle('prefs:set-menu', (event, arg) => {
    guard(event);
    const on = booleanArg(arg);
    if (on === undefined) throw new Error('a boolean is expected');
    return desk.setMenuEntry(on);
  });
  // A yes or a no, with no argument: the page learns nothing else of the window.
  ipc.handle('window:closed-to-tray', (event) => {
    guard(event);
    return desk.closedToTray();
  });
  // The preload asks, once per page, whether to expose the preferences bridge: it does only on the
  // page of the project's own server. The answer is a boolean, never the server's address.
  ipc.on('desktop:is-desk', (event) => {
    event.returnValue = desk.fromServerPage(event.senderFrame?.url);
  });
}

// What the page's update bridge reaches (`oteaDesktopUpdate`).
export type UpdateDesk = {
  fromServerPage(url: string | undefined): boolean;
  updateView(): UpdateView;
  // The capsule said it for this version: main keeps only the one that is ready, once.
  updateTold(version: unknown): void;
  // The capsule that confirms an update has been said.
  updateConfirmed(): void;
  // Restart and apply the downloaded update: only when one is ready.
  updateRestart(): void;
  // Stop that restart while a newer one is being looked for or downloaded.
  updateCancelRestart(): void;
  // The page's answer to «restart now?», asked once the newer one is downloaded.
  updateAnswerRestart(go: boolean): void;
  // The agents' processes a restart would cut, and after an update those it ended that are not
  // running again (cut.ts). Takes nothing from the page.
  updateCut(): Promise<Coming>;
  updateStopped(): Promise<CutLine[]>;
  // Open the release page of the new version (or the latest), or the list of releases, in the browser.
  updateOpenRelease(which?: 'current' | 'all'): void;
  // The person asked to look for a new version: the one look the updater makes (updates.ts), never a
  // second; answers the state as it stands once the look ended. Takes nothing from the page.
  updateLook(): Promise<UpdateView>;
  // The version of the `otea` the terminal finds, or undefined when it cannot be known.
  terminalVersion(): Promise<string | undefined>;
  // The window about the running version was opened: the terminal's otea may be looked at again,
  // and how it stands is answered. Takes nothing from the page.
  terminalSync(): SyncView;
  // The person's switch for bringing the terminal's otea to the app's version.
  setTerminalAuto(on: boolean): SyncView;
};

// The update's calls, answered only for the page of the project's own server. Each takes no
// argument or a plain value that is checked here and again where it acts; none takes a path, a URL
// or a command from the page.
export function wireUpdate(ipc: Ipc, desk: UpdateDesk): void {
  const guard = (event: Sender) => {
    if (!desk.fromServerPage(event.senderFrame?.url)) throw new Error('not the desk');
  };
  ipc.handle('update:get', (event) => {
    guard(event);
    return desk.updateView();
  });
  ipc.handle('update:told', (event, arg) => {
    guard(event);
    if (typeof arg !== 'string' || arg.length > 32) throw new Error('a version is expected');
    desk.updateTold(arg);
    return desk.updateView();
  });
  ipc.handle('update:confirmed', (event) => {
    guard(event);
    desk.updateConfirmed();
    return desk.updateView();
  });
  ipc.handle('update:restart', (event) => {
    guard(event);
    desk.updateRestart();
  });
  ipc.handle('update:cancel-restart', (event) => {
    guard(event);
    desk.updateCancelRestart();
  });
  ipc.handle('update:answer-restart', (event, arg) => {
    guard(event);
    const go = booleanArg(arg);
    if (go === undefined) throw new Error('a boolean is expected');
    desk.updateAnswerRestart(go);
  });
  ipc.handle('update:cut', (event) => {
    guard(event);
    return desk.updateCut();
  });
  ipc.handle('update:stopped', (event) => {
    guard(event);
    return desk.updateStopped();
  });
  ipc.handle('update:open-release', (event, arg) => {
    guard(event);
    if (arg !== undefined && arg !== 'current' && arg !== 'all')
      throw new Error('current, all or nothing is expected');
    desk.updateOpenRelease(arg);
  });
  ipc.handle('update:look', (event, arg) => {
    guard(event);
    if (arg !== undefined) throw new Error('no argument is expected');
    return desk.updateLook();
  });
  ipc.handle('update:terminal', (event) => {
    guard(event);
    return desk.terminalVersion();
  });
  ipc.handle('update:terminal-sync', (event) => {
    guard(event);
    return desk.terminalSync();
  });
  ipc.handle('update:terminal-auto', (event, arg) => {
    guard(event);
    const on = booleanArg(arg);
    if (on === undefined) throw new Error('a boolean is expected');
    return desk.setTerminalAuto(on);
  });
}

// What a report's capture reaches (`oteaDesktopCapture`).
export type CaptureDesk = {
  fromServerPage(url: string | undefined): boolean;
  // A PNG of what Otea's own window shows, or null when there is nothing to draw (a hidden window).
  captureWindow(): Promise<Uint8Array | null>;
};

// One call with no argument: the page chooses no screen, window or region.
export function wireCapture(ipc: Ipc, desk: CaptureDesk): void {
  ipc.handle('report:capture', (event, arg) => {
    if (!desk.fromServerPage(event.senderFrame?.url)) throw new Error('not the desk');
    if (arg !== undefined) throw new Error('no argument is expected');
    return desk.captureWindow();
  });
}

// The desk's project calls: adding one through the system's chooser, and forgetting what the app
// remembers of one that was deleted. The page of the project's own server only; the add takes no
// argument, and a folder to forget counts only when it is one of the recent roots (recentRoot).
const MOST_FORGOTTEN = 64;

export function wireProjects(ipc: Ipc, desk: Desk): void {
  const guard = (event: Sender) => {
    if (!desk.fromServerPage(event.senderFrame?.url)) throw new Error('not the desk');
  };
  ipc.handle('desk:add-project', (event) => {
    guard(event);
    return desk.addProject();
  });
  ipc.handle('desk:forget-folders', (event, arg) => {
    guard(event);
    if (!Array.isArray(arg) || arg.length > MOST_FORGOTTEN)
      throw new Error('a list of folders is expected');
    const known = desk.recentProjects();
    const roots = arg.flatMap((each) => {
      const root = recentRoot(each, known);
      return root === undefined ? [] : [root];
    });
    if (roots.length > 0) desk.forgetFolders(roots);
  });
}
