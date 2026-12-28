// The Otea desktop shell: the UI of `otea serve` in a window, and the attention state on the
// surfaces the desktop has (Desk-Spec): a static app icon, the Windows taskbar's count and flash, the
// macOS Dock badge and bounce, and a tray that carries the living mark. The main process derives the
// state itself from /api/items and the live stream (Desk-Pick: "owner"), with the page's own
// attentionOf, so the tray keeps working while the window is closed to it.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import SCHIBSTED from '@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  type NativeImage,
  Notification,
  nativeTheme,
  autoUpdater as nativeUpdater,
  net,
  powerMonitor,
  shell,
  systemPreferences,
  Tray,
  type WebContents,
} from 'electron';
import electronUpdater from 'electron-updater';
import {
  COMMAND_LINK,
  installCommand,
  isInstalled,
  type LinkPort,
  type LinkState,
} from './command-link.ts';
import { COPY, type Copy, type Lang, langOf } from './copy.ts';
import { createCut, listRuns } from './cut.ts';
import { electronPort } from './electron-port.ts';
import { fakeSource } from './fake-updates.ts';
import { watchDesktopFaults } from './faults.ts';
import { showNotice, whenAsked } from './front.ts';
import { type Icons, loadIcons, type Theme } from './icons.ts';
import { installing, untilInstalled } from './install-wait.ts';
import { INSTALLING_GROUND, installingPage } from './installing-page.ts';
import {
  type AddResult,
  type MenuView,
  wireCapture,
  wirePicker,
  wirePrefs,
  wireProjects,
  wireUpdate,
} from './ipc.ts';
import { appUserModelId, type LaunchData, secondLaunchProject } from './launch.ts';
import {
  addEntry,
  type EntryContext,
  followEntry,
  inspectEntry,
  removeEntry,
} from './linux-entry.ts';
import { type DeskNotice, type Snapshot, type Watch, watchItems, watchNotices } from './live.ts';
import { FRAME_MS } from './marks.ts';
import { externalUrl, navigationVerdict } from './navigation.ts';
import { permissionCheck, permissionRequest } from './permissions.ts';
import { type Answer, pickProject, type Question, samePath } from './pick.ts';
import type { PickerState } from './picker.ts';
import { quitDecision, waitForSync } from './quit-wait.ts';
import { firstProject, forget, parseRecents, type Recent, remember } from './recent.ts';
import {
  type AppServer,
  appSession,
  bundledCli,
  type Cli,
  type Connection,
  connect,
  createProject,
  followedBase,
  oneAtATime,
  otherServerQuestion,
  probeProject,
  provesItself,
  sourceCli,
} from './server.ts';
import { fromServer, parseSettings, type Settings } from './settings.ts';
import {
  badgeText,
  collectionLabel,
  type DeskAttention,
  deskAttention,
  grew,
  itemLabel,
  menuHeader,
  nextLeaseExpiry,
  overlayOf,
  reconnectingTooltip,
  surfaceKey,
  tooltip,
} from './state.ts';
import { terminalVersionNow } from './terminal.ts';
import { realSyncPort } from './terminal-real.ts';
import { TerminalSync } from './terminal-sync.ts';
import { cooldown, throttle } from './throttle.ts';
import { keepInTray } from './tray-close.ts';
import { cutMessage, trayRestart } from './tray-restart.ts';
import { createUpdateDesk } from './update-desk.ts';
import {
  cancelWhenOutOfSight,
  restartInstall,
  restartWithNotice,
  stillWanted,
} from './update-restart.ts';
import { type Notice, type Restart, startUpdates, type UpdateFlow, updateMode } from './updates.ts';
import { windowSession } from './window-session.ts';
import { stepZoom, wheelPace, type ZoomMove, zoomKey } from './zoom.ts';

const { values: options } = parseArgs({
  args: process.argv.slice(app.isPackaged ? 1 : 2),
  options: { project: { type: 'string' }, port: { type: 'string' } },
  strict: false,
});

// This file runs bundled from desktop/dist (see build.mjs), in a checkout and in the app alike.
const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
// From the start: what the app's own process throws is kept for a report (faults.ts).
watchDesktopFaults({
  app,
  process,
  home: process.env.OTEA_HOME || join(homedir(), '.otea'),
  version: app.getVersion(),
  root: resolve(import.meta.dirname, '..'),
});
// The packaged app runs the CLI it carries, on its own Electron; a checkout runs its own source.
const CLI: Cli = app.isPackaged
  ? bundledCli(process.resourcesPath, process.execPath)
  : sourceCli(REPO_ROOT);
// A checkout's `npm start` opens the folder npm was called from (INIT_CWD); the app reopens the
// last project or asks.
const ASKED_DIR =
  typeof options.project === 'string'
    ? resolve(options.project)
    : app.isPackaged
      ? undefined
      : resolve(process.env.INIT_CWD ?? process.cwd());
const PORT = typeof options.port === 'string' ? Number(options.port) : undefined;
// CI starts the packaged app with OTEA_DESKTOP_SMOKE=1: it opens the project, says so and quits.
const SMOKE = process.env.OTEA_DESKTOP_SMOKE === '1';
// The picker page the window loads (build.mjs puts it beside main.mjs).
const PICKER_URL = pathToFileURL(join(import.meta.dirname, 'picker.html')).href;
const RELEASES_URL = 'https://github.com/otea-dev/otea/releases/latest';
// A pretend update source, to look at the update's moments in a development window: never in the
// packaged app, never the real feed (fake-updates.ts).
const FAKE =
  !app.isPackaged && process.env.OTEA_DESKTOP_FAKE_UPDATE
    ? fakeSource(process.env.OTEA_DESKTOP_FAKE_UPDATE)
    : undefined;

const APPLY_MS = 500; // at most twice a second per surface
const ATTENTION_MS = 30_000; // one flash or bounce per 30s
const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const IS_LINUX = !IS_WIN && !IS_MAC;

// What the AppImage's applications-menu entry says of the app (the .deb's synopsis).
const ENTRY_COMMENT = 'The handoff surface between you and your AI agents';

const SETTINGS_FILE = () => join(app.getPath('userData'), 'settings.json');

function readSettings(): Settings {
  try {
    return parseSettings(JSON.parse(readFileSync(SETTINGS_FILE(), 'utf8')));
  } catch {
    return parseSettings(undefined);
  }
}

function writeSettings(settings: Settings): void {
  try {
    writeFileSync(
      SETTINGS_FILE(),
      `${JSON.stringify(settings, null, 2)}
`,
    );
  } catch {
    // only a preference: the app works without keeping it
  }
}

// The Windows taskbar follows Windows mode, not app mode (which nativeTheme reports).
function readTaskbarTheme(): Promise<Theme> {
  if (!IS_WIN) return Promise.resolve(nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
  return new Promise((done) => {
    execFile(
      'reg',
      [
        'query',
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize',
        '/v',
        'SystemUsesLightTheme',
      ],
      { windowsHide: true },
      (error, stdout) => {
        if (error) done('dark');
        else done(/SystemUsesLightTheme\s+REG_DWORD\s+0x0*1\b/.test(stdout) ? 'light' : 'dark');
      },
    );
  });
}

function reducedMotion(): boolean {
  try {
    return systemPreferences.getAnimationSettings().prefersReducedMotion;
  } catch {
    return false;
  }
}

function fail(message: string): void {
  if (SMOKE) console.error(`OTEA_DESKTOP_SMOKE failed: ${message}`);
  else dialog.showErrorBox('Otea', message);
  app.exit(1);
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// The Windows installer's flag while it writes the app's files (build/installer.nsh).
const INSTALLING_FLAG = () => join(app.getPath('userData'), 'installing');

function installerWriting(): boolean {
  if (!IS_WIN || !app.isPackaged) return false;
  try {
    return installing(statSync(INSTALLING_FLAG()).mtimeMs, Date.now());
  } catch {
    return false;
  }
}

// A small window of its own for a state with nothing else to show (the installer at work, an update
// about to restart), drawn from no file of the app's.
function statusWindow(icon: NativeImage, page: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 460,
    height: 200,
    resizable: false,
    title: 'Otea',
    icon,
    autoHideMenuBar: true,
    backgroundColor: INSTALLING_GROUND[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'],
    // No preload, no Node: the page is one string of ours and loads nothing else.
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  // It shows words and goes nowhere: nothing opens from it and nothing navigates away.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-redirect', (event) => event.preventDefault());
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page)}`);
  return win;
}

// Started while the installer still writes the app, it waits in a small window of its own, drawn
// from no file of the app's, and then goes on.
async function waitForInstaller(lang: Lang, icon: NativeImage): Promise<void> {
  let wait: BrowserWindow | undefined;
  await untilInstalled({
    installing: installerWriting,
    onWaiting: () => {
      if (SMOKE) return;
      wait = statusWindow(icon, installingPage({ lang, font: SCHIBSTED }));
    },
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  });
  wait?.destroy();
}

const RECENTS_FILE = () => join(app.getPath('userData'), 'recent-projects.json');

function readRecents(): Recent[] {
  try {
    return parseRecents(JSON.parse(readFileSync(RECENTS_FILE(), 'utf8')));
  } catch {
    return [];
  }
}

function writeRecents(recents: readonly Recent[]): void {
  try {
    writeFileSync(
      RECENTS_FILE(),
      `${JSON.stringify(recents, null, 2)}
`,
    );
  } catch {
    // only a convenience: the app works without it
  }
}

// The build says whether the Mac app is signed (electron-builder's extraMetadata, set by the
// release workflow when it has the certificate): only a signed Mac app can apply an update.
function macSigned(): boolean {
  try {
    const meta = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8'));
    return meta.oteaMacSigned === true;
  } catch {
    return false;
  }
}

const macLinkPort = (copy: Copy): LinkPort => ({
  state(link): LinkState {
    try {
      if (!lstatSync(link).isSymbolicLink()) return { kind: 'file' };
      return { kind: 'link', to: readlinkSync(link) };
    } catch {
      return { kind: 'missing' };
    }
  },
  writable(dir) {
    try {
      accessSync(dir, constants.W_OK);
      return true;
    } catch {
      return false;
    }
  },
  symlink(target, link) {
    rmSync(link, { force: true });
    symlinkSync(target, link);
  },
  runAdmin: (script) =>
    new Promise((done, failed) => {
      execFile('osascript', ['-e', script], (error) => (error ? failed(error) : done()));
    }),
  confirm: async (plan) => {
    const { response } = await dialog.showMessageBox({
      type: 'question',
      message: copy.commandAsk,
      detail: plan === 'install' ? copy.commandInstall : copy.commandReplace,
      buttons: [copy.install, copy.cancel],
      defaultId: 0,
      cancelId: 1,
    });
    return response === 0;
  },
});

class Shell {
  private attention: DeskAttention | undefined;
  private applied: DeskAttention | undefined;
  private appliedKey = '';
  private snapshot: Snapshot = { items: [], collections: [] };
  private connected = false;
  // What the window may send the server shown, and the app's session on it taken again.
  private readonly session = windowSession<Connection>({
    shown: () => this.connection,
    prove: (origin, home) => provesItself(origin, home),
    signIn: ({ url, cookie, project }) =>
      appSession(new URL(url).origin, project.home, this.asServer(), cookie),
    adopt: async (connection) => {
      await this.holdSession(connection);
      this.attach(connection);
    },
  });
  private quitting = false;
  // «Restart» was pressed: the notice is up and the update goes on, whatever is pressed next.
  private restarting = false;
  private theme: Theme = 'light';
  private step = 0;
  private spinner: NodeJS.Timeout | undefined;
  private menuOpen = false;
  private menu: Menu | undefined;
  private leaseTimer: NodeJS.Timeout | undefined;
  private bounceId: number | undefined;
  private settings = readSettings();
  private readonly mayInterrupt = cooldown(ATTENTION_MS);
  private readonly apply = throttle(() => this.applyNow(), APPLY_MS);
  private readonly tray: Tray;
  private readonly win: BrowserWindow;
  private readonly icons: Icons;
  private readonly lang: Lang;
  private readonly copy: Copy;
  private connection: Connection | undefined;
  // The computer's one otea serve, when this app started it: it serves every project, so it stops
  // only when the app quits, never when another project opens.
  private server: Connection['child'];
  private watch: Watch | undefined;
  private notices: Watch | undefined;
  // The system notifications shown, by tag: a later one about the same item takes the place of
  // the earlier, and holding them keeps their clicks alive.
  private readonly shown = new Map<string, Notification>();
  private recents = readRecents();
  // The picker's state while a project opens, or after it failed to.
  private opening: string | undefined;
  private pickerError: string | undefined;
  private update: Notice | undefined;
  // When the app looks for a newer Otea (updates.ts); none in a development run.
  flow: UpdateFlow | undefined;
  // A Mac hands the downloaded file to its installer at the quit itself (electron-port.ts).
  private installedOnQuit = false;
  private readonly macCommand: string | undefined =
    IS_MAC && app.isPackaged ? join(process.resourcesPath, 'bin', 'otea') : undefined;

  constructor(icons: Icons, lang: Lang) {
    this.icons = icons;
    this.lang = lang;
    this.copy = COPY[lang];
    this.win = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 360,
      minHeight: 480,
      title: 'Otea',
      icon: icons.app,
      autoHideMenuBar: true,
      show: !SMOKE,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        preload: join(import.meta.dirname, 'preload.cjs'),
      },
    });
    // The microphone (dictation, which runs in the page) goes to the desk's own page only.
    const session = this.win.webContents.session;
    session.setPermissionRequestHandler((_contents, permission, answer, details) => {
      answer(permissionRequest(permission, details, this.connection?.url));
    });
    session.setPermissionCheckHandler((_contents, permission, origin, details) =>
      permissionCheck(permission, origin, details, this.connection?.url),
    );
    // The switcher opens another project in this window: the tray and the notices follow it.
    this.win.webContents.on('did-navigate', (_event, url) => this.follow(url));
    this.win.webContents.setWindowOpenHandler(({ url }) => {
      this.openOutside(url);
      return { action: 'deny' };
    });
    // The window stays on the project's server and the picker. A link, a redirect or `location=`
    // that leaves for another origin never loads here, where the preload's bridge would follow it.
    this.win.webContents.on('will-navigate', (event) => {
      if (event.isMainFrame) this.keepInside(event, true);
    });
    this.win.webContents.on('will-redirect', (event) => {
      // A redirect is not the person's click: it is held, and never opens the browser by itself.
      if (event.isMainFrame) this.keepInside(event, false);
    });
    this.win.webContents.session.webRequest.onBeforeRequest((details, answer) => {
      void this.session.held(details.url).then((cancel) => answer({ cancel }));
    });
    this.wireZoom(this.win.webContents);
    this.closing = keepInTray(this.win, {
      quitting: () => this.quitting,
      platform: process.platform,
    });
    cancelWhenOutOfSight(this.win, () => {
      this.outOfSight++;
      this.flow?.cancelRestart();
    });
    this.win.on('focus', () => {
      if (IS_WIN) this.win.flashFrame(false);
      // Back after hours away: a newer Otea may be out.
      this.flow?.wake();
    });
    this.win.on('show', () => {
      this.flow?.wake();
      this.drawOverlay();
      // The offer to add Otea to the applications menu waits for a window in sight.
      setTimeout(() => void this.offerMenuEntry(), 2_000).unref();
    });

    this.tray = new Tray(icons.tray('idle', this.theme, 0));
    this.tray.setToolTip('Otea');
    if (IS_WIN) {
      const pop = () => this.menu && this.tray.popUpContextMenu(this.menu);
      this.tray.on('click', pop);
      this.tray.on('right-click', pop);
    }
    if (IS_MAC) {
      app.dock?.setIcon(icons.app);
      app.on('did-become-active', () => {
        if (this.bounceId !== undefined) app.dock?.cancelBounce(this.bounceId);
        this.bounceId = undefined;
      });
    }
    nativeTheme.on('updated', () => void this.readTheme());
    void this.readTheme();
    this.buildMenu();
  }

  // npm may be replacing the terminal's otea (terminal-sync.ts): a quit waits for it once (quit-wait.ts).
  private waitForSync(): Promise<void> {
    return waitForSync({
      busy: () => this.updates.sync.busy(),
      idle: () => this.updates.sync.idle(),
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    });
  }

  private syncWaited = false;

  start(): void {
    app.on('before-quit', (event) => {
      const decision = quitDecision({
        restarting: this.restarting,
        updateAsked: this.updateAsked,
        busy: this.updates.sync.busy(),
        waited: this.syncWaited,
      });
      if (decision === 'hold') {
        // The update that was asked for applies it; this quit is not a second way out.
        event.preventDefault();
        return;
      }
      if (decision === 'wait') {
        this.syncWaited = true;
        event.preventDefault();
        void this.waitForSync().then(() => app.quit());
        return;
      }
      const ready = this.update?.kind === 'restart' && !this.restarting;
      if (IS_MAC && !FAKE && ready && !this.installedOnQuit) {
        event.preventDefault();
        this.installOnMacQuit();
        return;
      }
      // A Windows quit that installs ends the agents' processes too: their list is kept first.
      const installs = ready && !FAKE && electronUpdater.autoUpdater.autoInstallOnAppQuit;
      if (installs && this.cut.holdQuit(() => app.quit())) {
        event.preventDefault();
        return;
      }
      this.quitting = true;
      this.detach();
      this.server?.kill();
      this.server = undefined;
    });
  }

  // Leaves the project shown: stops watching it. The server goes on serving every project.
  private detach(): void {
    this.watch?.close();
    this.watch = undefined;
    this.notices?.close();
    this.notices = undefined;
    this.connection = undefined;
    this.session.reached(true);
  }

  // What this app is to a server already running: its version, and how it asks to end another.
  private asServer(): AppServer {
    const { copy } = this;
    return {
      version: app.getVersion(),
      // Its data folder tells one build of the app on this computer from another.
      instance: createHash('sha256').update(app.getPath('userData')).digest('hex').slice(0, 16),
      ownPid: this.server?.pid,
      signedIn: this.connection && {
        home: this.connection.project.home,
        cookie: this.connection.cookie,
      },
      confirm: (version, background, about) => this.askToEnd(about, version, background),
      kept: (version) => copy.otherServerKept(version),
      moved: (from, to) => {
        if (SMOKE) return;
        void dialog.showMessageBox(this.win, {
          type: 'info',
          message: copy.portMoved(to),
          detail: copy.portMovedDetail(from),
        });
      },
    };
  }

  // One question at a time, however many opens find the other server.
  private readonly askToEnd = oneAtATime(async (version: string | undefined, bg: boolean) => {
    if (SMOKE) return false;
    const question = otherServerQuestion(this.copy, version, bg);
    const { response } = await dialog.showMessageBox(this.win, question);
    return response === 0;
  });

  // Opens the project of the folder: attaches to its otea serve or starts one, and shows its UI.
  // Every project opens on the one server: --port, when given, is that server's port for every
  // open (the picker's, a recent one's, a second launch's), never only the first (P4-14).
  async open(dir: string, port: number | undefined = PORT): Promise<void> {
    this.opening = basename(dir);
    this.pickerError = undefined;
    // An empty window says what it is opening meanwhile.
    if (!this.connection && !SMOKE) {
      this.win.loadFile(join(import.meta.dirname, 'picker.html')).catch(() => {});
    }
    try {
      // Without the folder the CLI cannot even start there (Node says "spawn … ENOENT").
      if (!existsSync(dir)) throw new Error(this.copy.folderMissing(dir));
      const found = await connect(CLI, dir, port, this.asServer());
      if (found.child) this.server = found.child;
      const { connection: shown } = this;
      if (shown?.project.id !== found.project.id || shown.cookie !== found.cookie) {
        this.attach(found);
      }
      // The connect just had the server show it is this computer's.
      this.session.reached(true);
      const connection = this.connection ?? found;
      const { project } = connection;
      this.recents = remember(this.recents, {
        root: project.root,
        name: project.name,
        openedAt: Date.now(),
      });
      writeRecents(this.recents);
      this.opening = undefined;
      await this.holdSession(connection);
      await this.win.loadURL(`${connection.url}/`);
      this.buildMenu();
      if (SMOKE) {
        console.log(`OTEA_DESKTOP_SMOKE ok ${project.name} ${connection.url}`);
        app.quit();
      }
    } catch (error) {
      this.opening = undefined;
      if (SMOKE) return fail(message(error));
      this.pickerError = message(error);
      await this.showPicker();
    }
  }

  // The window went to another project's page on the same server: watch that one instead.
  private follow(url: string): void {
    const connection = this.connection;
    const base = connection ? followedBase(connection.url, url) : undefined;
    if (!connection || base === undefined) return;
    const id = base.slice(base.lastIndexOf('/') + 1);
    this.attach({ ...connection, url: base, project: { ...connection.project, id } });
  }

  private attach(connection: Connection): void {
    this.detach();
    this.connection = connection;
    this.snapshot = { items: [], collections: [] };
    // After the connection is lost, the server shows it is this computer's before it gets the
    // session again.
    const prove = () => provesItself(new URL(connection.url).origin, connection.project.home);
    this.watch = watchItems(
      connection.url,
      connection.cookie,
      {
        onSnapshot: (snapshot) => {
          this.snapshot = snapshot;
          this.derive();
        },
        onConnection: (connected) => {
          this.connected = connected;
          this.session.reached(connected);
          this.derive();
        },
        // Its session ended, by a new key or a long time unused (the app's is closed neither in
        // Settings nor with `otea devices revoke`): the app, on this computer, signs in again.
        onRefused: () => void this.session.signInAgain(),
      },
      prove,
    );
    this.notices = watchNotices(
      connection.url,
      connection.cookie,
      this.lang,
      (notice) => this.notify(notice),
      prove,
    );
  }

  // The window reads as the app does: with the app's session, set before the page loads.
  private async holdSession({ url, cookie }: Connection): Promise<void> {
    const at = cookie.indexOf('=');
    await this.win.webContents.session.cookies.set({
      url: new URL(url).origin,
      name: cookie.slice(0, at),
      value: cookie.slice(at + 1),
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
    });
  }

  // Preferencias › Avisos in the desktop app: the server's notices as the system's notifications;
  // a click opens the window on the item (or Te toca, for a burst).
  private notify(notice: DeskNotice): void {
    if (SMOKE) return;
    showNotice(
      {
        supported: Notification.isSupported(),
        create: ({ title, body }) => new Notification({ title, body, icon: this.icons.app }),
        // A click is the person asking: it opens the window whatever bringToFront says.
        open: (url) => this.showPlace(url),
        shown: this.shown,
      },
      notice,
    );
  }

  // A page of the window asks to go to `event.url`: only the project's server and the picker load.
  private keepInside(event: { url: string; preventDefault(): void }, openBrowser: boolean): void {
    const verdict = navigationVerdict(event.url, {
      serverUrl: this.connection?.url,
      pickerUrl: PICKER_URL,
    });
    if (verdict === 'allow') return;
    event.preventDefault();
    if (verdict === 'external' && openBrowser) this.openOutside(event.url);
  }

  // A web link opens in the system browser, and nothing else leaves the app (externalUrl).
  private openOutside(url: string): void {
    const link = externalUrl(url);
    if (link !== undefined) void shell.openExternal(link);
  }

  async showPicker(): Promise<void> {
    await this.win.loadFile(join(import.meta.dirname, 'picker.html'));
    this.show();
  }

  pickerState(): PickerState {
    return {
      lang: this.lang,
      recents: this.recents,
      ...(this.opening === undefined ? {} : { opening: this.opening }),
      ...(this.pickerError === undefined ? {} : { error: this.pickerError }),
    };
  }

  // "Abrir carpeta" and "Crear proyecto": a folder from the system's dialog, made a project when it
  // is not one yet (asking first: always on open, and on create when it lands elsewhere).
  async pickFolder(create: boolean): Promise<PickerState> {
    const chosen = await dialog.showOpenDialog(this.win, {
      title: create ? this.copy.chooseNewFolder : this.copy.chooseFolder,
      properties: ['openDirectory', 'createDirectory'],
    });
    const dir = chosen.filePaths[0];
    if (chosen.canceled || dir === undefined) return this.pickerState();
    this.pickerError = undefined;
    try {
      const picked = await pickProject(
        {
          probe: (at) => probeProject(CLI, at),
          init: (at, here) => createProject(CLI, at, here),
          ask: (question) => this.ask(question),
        },
        dir,
        create,
      );
      if (picked.kind === 'cancel') return this.pickerState();
      void this.open(picked.dir);
    } catch (error) {
      this.pickerError = message(error);
    }
    return this.pickerState();
  }

  // «Agregar un proyecto» on the desk: the system's chooser and the picker's own questions (a folder
  // that has a project opens it; one that has none asks before anything is made), then the window
  // goes to the project. A failure is told to the page that asked, never by leaving it for the picker.
  async addProject(): Promise<AddResult> {
    const chosen = await dialog.showOpenDialog(this.win, {
      title: this.copy.chooseNewFolder,
      properties: ['openDirectory', 'createDirectory'],
    });
    const dir = chosen.filePaths[0];
    if (chosen.canceled || dir === undefined) return { status: 'cancelled' };
    try {
      const picked = await pickProject(
        {
          probe: (at) => probeProject(CLI, at),
          init: (at, here) => createProject(CLI, at, here),
          ask: (question) => this.ask(question),
        },
        dir,
        false,
      );
      if (picked.kind === 'cancel') return { status: 'cancelled' };
      void this.open(picked.dir);
      return { status: 'opened' };
    } catch (error) {
      return { status: 'failed', error: message(error) };
    }
  }

  forgetFolders(roots: string[]): void {
    for (const root of roots) this.recents = forget(this.recents, root);
    writeRecents(this.recents);
  }

  private async ask(question: Question): Promise<Answer> {
    const { copy } = this;
    if (question.kind === 'create') {
      const { dir, root } = question;
      const { response } = await dialog.showMessageBox(this.win, {
        type: 'question',
        message: copy.noProjectTitle,
        detail: samePath(dir, root) ? copy.noProject(dir) : copy.noProjectInRepo(dir, root),
        buttons: [copy.createProject, copy.cancel],
        defaultId: 0,
        cancelId: 1,
      });
      return response === 0 ? 'create' : 'cancel';
    }
    const { response } = await dialog.showMessageBox(this.win, {
      type: 'question',
      message: copy.coveredTitle,
      detail: copy.covered(question.root, question.covering),
      buttons: [copy.createSeparate, copy.openCovering, copy.cancel],
      defaultId: 1,
      cancelId: 2,
    });
    return (['create', 'open', 'cancel'] as const)[response] ?? 'cancel';
  }

  // A folder given with --project: one that is no project yet is asked about in the app's words,
  // as Abrir carpeta asks, never left to the CLI's raw English refusal (P4-13).
  async openAsked(dir: string): Promise<void> {
    if (!existsSync(dir)) return this.open(dir);
    try {
      const picked = await pickProject(
        {
          probe: (at) => probeProject(CLI, at),
          init: (at, here) => createProject(CLI, at, here),
          ask: (question) => this.ask(question),
        },
        dir,
        false,
      );
      if (picked.kind === 'cancel') return this.showPicker();
      return this.open(picked.dir);
    } catch (error) {
      this.pickerError = message(error);
      return this.showPicker();
    }
  }

  recentProjects(): readonly Recent[] {
    return this.recents;
  }

  openRecent(root: string): PickerState {
    void this.open(root);
    return this.pickerState();
  }

  forgetRecent(root: string): PickerState {
    this.recents = forget(this.recents, root);
    writeRecents(this.recents);
    return this.pickerState();
  }

  // Quitting a Mac with an update ready applies it, and does not open the app again.
  private installOnMacQuit(): void {
    this.installedOnQuit = true;
    this.quitting = true;
    const { autoUpdater } = electronUpdater;
    autoUpdater.autoRunAppAfterInstall = false;
    nativeUpdater.once('error', () => app.quit());
    // Never a quit that does not end.
    setTimeout(() => app.quit(), 60_000).unref();
    autoUpdater.quitAndInstall();
  }

  // An update to tell about: the window says it (the desk's capsule, its row, Configuración) from
  // `updates`; here it is an item in the tray menu. None: the one that was ready is gone.
  setUpdate(notice: Notice | undefined): void {
    this.update = notice;
    this.buildMenu();
  }

  // What «Restart and update» is doing.
  restartState(restart: Restart | undefined): void {
    this.updates.center.setRestart(restart);
  }

  // A newer one found is said in the window, so a tap on the tray's item brings it into sight: once,
  // at the finding.
  showForNewer(): void {
    if (!this.win.isVisible() || this.win.isMinimized()) this.show();
  }

  // «Restart and update», or the tray's item. The app's own flow looks for a newer one first and
  // downloads it; then, once, it is applied.
  actOnUpdate(): void {
    if (this.update?.kind === 'download') {
      void shell.openExternal(this.update.url);
      return;
    }
    if (this.restarting || this.updateAsked) return;
    void this.flow?.restart().then((go) => {
      if (go) this.applyUpdate();
    });
  }

  // Waits once for npm, then really updates (its quit is not held again).
  private applyUpdate(): void {
    const asked = this.update?.kind === 'restart' && !FAKE && !this.restarting;
    const waits = asked && this.updates.sync.busy();
    const seen = this.outOfSight;
    if (asked) {
      // From the tap: nothing else starts npm, any quit waits for this update, and the button says what
      // the wait is for (no new notice).
      this.updateAsked = true;
      this.updates.sync.freeze();
      if (waits) this.updates.center.setWaiting(true);
    }
    void this.waitForSync().then(async () => {
      this.updates.center.setWaiting(false);
      const go = await stillWanted({
        waited: waits,
        wentOutOfSight: () => this.outOfSight !== seen,
        ask: () => {
          // A tap on the tray's item: the question has to be in sight.
          if (!this.win.isVisible()) this.show();
          return this.updates.confirmRestart();
        },
      });
      if (go) this.doUpdate();
      // Not now, or nothing to install after all (the update went away meanwhile): the app can be
      // quit again, and the update stays offered.
      if (asked && !this.restarting) {
        this.updateAsked = false;
        this.updates.sync.thaw();
        this.flow?.resume();
      }
    });
  }

  private updateAsked = false;
  // How many times the window has gone out of sight.
  private outOfSight = 0;

  private doUpdate(): void {
    const update = this.update;
    if (update?.kind === 'restart' && FAKE) {
      // A pretend update installs nothing: the window starts again as the new version.
      FAKE.apply();
      app.relaunch();
      app.exit(0);
    } else if (update?.kind === 'restart') {
      if (this.restarting) return;
      this.restarting = true;
      // The app is gone for several seconds while it is replaced, which looked like a crash: say
      // first that Otea is updating and reopens by itself.
      let notice: BrowserWindow | undefined;
      // The installer could not start: the app stays, so the notice goes and the window returns.
      const recover = () => {
        this.quitting = false;
        this.restarting = false;
        this.updateAsked = false;
        this.updates.sync.thaw();
        this.flow?.resume();
        this.cut.forget();
        if (notice && !notice.isDestroyed()) notice.destroy();
        this.show();
      };
      void restartWithNotice({
        before: () => this.cut.record(),
        show: () => {
          this.win.hide();
          notice = statusWindow(
            this.icons.app,
            installingPage({
              lang: this.lang,
              font: SCHIBSTED,
              lines: [this.copy.updating, this.copy.updatingNote],
            }),
          );
        },
        sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
        install: () => {
          this.quitting = true;
          const { autoUpdater } = electronUpdater;
          // A Mac's installer answers later; a Windows or Linux one says at once that it cannot.
          if (IS_MAC) nativeUpdater.once('error', recover);
          let failed: unknown;
          const onError = (error: unknown) => {
            failed = error;
          };
          autoUpdater.once('error', onError);
          // On Windows the person asked for this restart, so the installer runs where they can see
          // it: its small window with a line stays up until it reopens Otea (build/installer.nsh).
          // It asks nothing. A quit that installs on its own stays silent.
          autoUpdater.quitAndInstall(...restartInstall(process.platform));
          autoUpdater.removeListener('error', onError);
          if (failed) throw failed;
        },
        recover,
      });
    }
  }

  private trayAsking = false;

  // The tray's item (tray-restart.ts): what a restart cuts is listed before it.
  private async updateFromTray(): Promise<void> {
    if (this.update?.kind !== 'restart') return this.actOnUpdate();
    if (this.restarting || this.updateAsked || this.trayAsking) return;
    this.trayAsking = true;
    try {
      const go = await trayRestart({
        desk:
          this.connected &&
          this.updates.center.view().phase === 'ready' &&
          this.fromServerPage(this.win.webContents.getURL()),
        before: () => this.cut.before(),
        show: () => this.show(),
        askPage: () => this.updates.confirmRestart(),
        askDialog: async (coming) => {
          const { response } = await dialog.showMessageBox(this.win, {
            type: 'question',
            ...cutMessage(this.copy, coming),
            buttons: [this.copy.restartUpdate, this.copy.cancel],
            defaultId: 0,
            cancelId: 1,
          });
          return response === 0;
        },
      });
      if (go) this.actOnUpdate();
    } finally {
      this.trayAsking = false;
    }
  }

  // The agents' `otea wait` and `otea mcp` that run from this app's own files (cut.ts).
  private readonly cut = createCut({
    userData: app.getPath('userData'),
    current: FAKE?.current() ?? app.getVersion(),
    platform: process.platform,
    list: () => listRuns({ script: CLI.args.at(-1) ?? '', windows: IS_WIN }),
  });

  // The update as the desk's page reaches it (update-desk.ts): what main knows, what it keeps across
  // a restart, and the few things the page may ask.
  readonly updates = createUpdateDesk({
    cut: this.cut,
    current: FAKE?.current() ?? app.getVersion(),
    releasesUrl: RELEASES_URL,
    userData: app.getPath('userData'),
    words: app.isPackaged
      ? join(process.resourcesPath, 'whats-new')
      : join(import.meta.dirname, '..', '..', 'whats-new'),
    fetch: (url, init) => net.fetch(url, init),
    ...(FAKE ? { notesOf: FAKE.notesOf, versionsOf: FAKE.versionsOf } : {}),
    send: (view) => {
      if (!this.win.isDestroyed()) this.win.webContents.send('update:changed', view);
    },
    openExternal: (url) => void shell.openExternal(url),
    restart: () => this.actOnUpdate(),
    cancelRestart: () => this.flow?.cancelRestart(),
    terminal: () => (FAKE ? FAKE.terminalVersion() : terminalVersionNow()),
    sync: FAKE
      ? FAKE.sync(FAKE.current() ?? app.getVersion())
      : new TerminalSync(
          realSyncPort({
            app: app.getVersion(),
            appBin: app.isPackaged ? [join(process.resourcesPath, 'bin')] : [],
            workDir: join(app.getPath('userData'), 'terminal-sync'),
            enabled: () => this.settings.updateTerminal,
            setEnabled: (on) => {
              this.settings = { ...this.settings, updateTerminal: on };
              writeSettings(this.settings);
            },
          }),
        ),
    // 0.11.0 and before kept no memory of what ran, but wrote these: an app that finds them and no
    // update.json is an update.
    earlierApp: () => existsSync(RECENTS_FILE()) || existsSync(SETTINGS_FILE()),
  });

  private async installCommand(): Promise<void> {
    if (!this.macCommand) return;
    try {
      const done = await installCommand(macLinkPort(this.copy), this.macCommand, COMMAND_LINK);
      if (done === 'installed') {
        await dialog.showMessageBox({ type: 'info', message: this.copy.commandDone });
      }
    } catch (error) {
      dialog.showErrorBox('Otea', message(error));
    }
    this.buildMenu();
  }

  private commandMissing(): boolean {
    if (!this.macCommand) return false;
    return !isInstalled(macLinkPort(this.copy).state(COMMAND_LINK), this.macCommand);
  }

  // Preferencias › Avisos: bring the window to the front when an agent asks. Asked by the page of
  // the project's own server only (wirePrefs).
  fromServerPage(url: string | undefined): boolean {
    return fromServer(url, this.connection?.url);
  }

  // A report's capture (wireCapture): this window's own content, never the screen or another window.
  async captureWindow(): Promise<Uint8Array | null> {
    if (this.win.isDestroyed()) return null;
    const image = await this.win.webContents.capturePage();
    return image.isEmpty() ? null : image.toPNG();
  }

  // The picker's own page: the file the window loads, not any `file:` page.
  fromPickerPage(url: string | undefined): boolean {
    return url !== undefined && navigationVerdict(url, { pickerUrl: PICKER_URL }) === 'allow';
  }

  bringToFront(): boolean {
    return this.settings.bringToFront;
  }

  appVersion(): string {
    return app.getVersion();
  }

  setBringToFront(on: boolean): boolean {
    this.settings = { ...this.settings, bringToFront: on };
    writeSettings(this.settings);
    return on;
  }

  // The zoom (zoom.ts): without a menu Electron gives no shortcut, so the keys and the wheel are
  // read here, one value for every page the window loads, kept in settings.json.
  private wireZoom(contents: WebContents): void {
    const apply = () => contents.setZoomFactor(this.settings.zoom / 100);
    contents.on('dom-ready', apply);
    contents.on('did-navigate', apply);
    contents.on('before-input-event', (event, input) => {
      const move = zoomKey(input, IS_MAC);
      if (move === undefined) return;
      event.preventDefault();
      this.moveZoom(move);
    });
    // Ctrl and the wheel: Electron says which way and leaves the change to us.
    const pace = wheelPace();
    contents.on('zoom-changed', (_event, direction) => {
      if (pace()) this.moveZoom(direction);
    });
  }

  // «Add Otea to the applications menu» (linux-entry.ts): what the machine says now, the person's
  // yes or undo, and the one offer at the start. Nothing is written without the person's yes.
  private entryContext(appImage = process.env.APPIMAGE): EntryContext {
    return {
      platform: process.platform,
      appImage,
      chromeDesktop: process.env.CHROME_DESKTOP,
      home: homedir(),
      xdgDataHome: process.env.XDG_DATA_HOME,
      xdgDataDirs: process.env.XDG_DATA_DIRS,
    };
  }

  private menuView(ok = true): MenuView {
    const { kind } = inspectEntry(this.entryContext());
    return { state: kind === 'stale' ? 'present' : kind, ok };
  }

  menuEntry(): MenuView {
    return this.menuView();
  }

  // The person closed the window to the tray (the close that hides it, where the system surely has a
  // tray): kept in memory for this run, and said to the desk's page as a yes or a no (the on-screen
  // guide, `oteaDesktopWindow`).
  private closing: { closedToTray(): boolean } | undefined;

  closedToTray(): boolean {
    return this.closing?.closedToTray() ?? false;
  }

  setMenuEntry(on: boolean): MenuView {
    const context = this.entryContext();
    const done = on
      ? addEntry(context, this.icons.app.toPNG(), ENTRY_COMMENT)
      : removeEntry(context);
    return this.menuView(done.ok);
  }

  // The entry follows the file: after the updater renamed it, and at the start when it moved.
  // `renamed`: the updater gave the file its new name. `start`: only when the file the entry names
  // is not there any more (a second copy that starts never takes it).
  followMenuEntry(when: 'renamed' | 'start', appImage?: string): void {
    followEntry(this.entryContext(appImage), this.icons.app.toPNG(), ENTRY_COMMENT, when);
  }

  private offering = false;

  // Asked once, whatever the answer (it is in Preferencias after): only where there is nothing in the
  // way, which is an AppImage with no entry of that name, and only with the window in sight (a
  // window hidden in the tray asks again when it is shown). It is kept as asked after the answer,
  // so a dialog nobody saw is asked again.
  async offerMenuEntry(): Promise<void> {
    if (this.offering || SMOKE || this.settings.menuOffered) return;
    if (!this.win.isVisible() || this.win.isMinimized() || this.menuView().state !== 'absent') {
      return;
    }
    this.offering = true;
    let response: number;
    try {
      ({ response } = await dialog.showMessageBox(this.win, {
        type: 'question',
        message: this.copy.entryAsk,
        detail: this.copy.entryDetail,
        buttons: [this.copy.entryAdd, this.copy.entryLater],
        defaultId: 0,
        cancelId: 1,
      }));
    } finally {
      this.offering = false;
    }
    this.settings = { ...this.settings, menuOffered: true };
    writeSettings(this.settings);
    if (response !== 0) return;
    if (!this.setMenuEntry(true).ok) {
      await dialog.showMessageBox(this.win, { type: 'error', message: this.copy.entryFailed });
    }
  }

  zoom(): number {
    return this.settings.zoom;
  }

  moveZoom(move: ZoomMove): number {
    const zoom = stepZoom(this.settings.zoom, move);
    if (zoom === this.settings.zoom) return zoom;
    this.settings = { ...this.settings, zoom };
    writeSettings(this.settings);
    const contents = this.win.webContents;
    contents.setZoomFactor(zoom / 100);
    // An open Preferencias shows the new value.
    contents.send('prefs:zoom-changed', zoom);
    return zoom;
  }

  // A place in the app (`/p/<id>/#/i/T-1`): its hash on the page shown, or that project's page.
  private showPlace(url: string): void {
    this.show();
    const go = `((u) => { const t = new URL(u, location.href); if (t.pathname === location.pathname) location.hash = t.hash; else location.assign(t.href); })`;
    void this.win.webContents.executeJavaScript(`${go}(${JSON.stringify(url)})`);
  }

  show(hash?: string): void {
    if (this.win.isMinimized()) this.win.restore();
    this.win.show();
    this.win.focus();
    if (hash !== undefined) {
      void this.win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`);
    }
  }

  private async readTheme(): Promise<void> {
    const theme = await readTaskbarTheme();
    if (theme === this.theme) return;
    this.theme = theme;
    this.appliedKey = '';
    this.apply();
  }

  // Derive on every event; the surfaces follow under the throttle.
  private derive(): void {
    const now = Date.now();
    this.attention = deskAttention(
      this.snapshot.items,
      this.snapshot.collections,
      now,
      this.snapshot.pending,
    );
    clearTimeout(this.leaseTimer);
    const expiry = nextLeaseExpiry(this.snapshot.items, now);
    if (expiry !== undefined) {
      this.leaseTimer = setTimeout(() => this.derive(), Math.max(0, expiry - now) + 50);
    }
    this.apply();
  }

  private applyNow(): void {
    const next = this.attention;
    if (!next) return;
    const key = `${surfaceKey(next)}|${this.connected}|${this.theme}`;
    if (key !== this.appliedKey) {
      this.appliedKey = key;
      this.tray.setToolTip(
        this.connected ? tooltip(next, this.lang) : reconnectingTooltip(this.lang),
      );
      if (IS_MAC) this.tray.setTitle(next.yours > 0 ? String(next.yours) : '');
      if (IS_MAC) app.dock?.setBadge(badgeText(next.yours));
      this.drawOverlay();
      this.buildMenu();
      this.drawTray();
    }
    if (grew(this.applied, next)) {
      this.askForAttention();
      // Only when the person chose it (Preferencias › Avisos): otherwise the app only signals.
      if (!SMOKE) whenAsked(this.settings, () => this.show());
    }
    this.applied = next;
  }

  // A hidden window has no taskbar button, and the one Windows makes when it shows again has no
  // overlay: it is drawn again on every show.
  private drawOverlay(): void {
    if (!IS_WIN || !this.attention) return;
    const overlay = overlayOf(this.attention, this.lang);
    this.win.setOverlayIcon(
      overlay ? this.icons.badge(overlay.label) : null,
      overlay?.description ?? '',
    );
  }

  private animates(): boolean {
    const frame = this.attention?.frame;
    const working = frame === 'working' || frame === 'yours-working';
    return working && !IS_LINUX && this.settings.animateTray && !reducedMotion();
  }

  // The tray's frame; while an agent works the orbit turns, 12 frames at 142ms, paused while the
  // menu is open and still under reduced motion.
  private drawTray(): void {
    const frame = this.attention?.frame ?? 'idle';
    if (!this.animates()) {
      clearInterval(this.spinner);
      this.spinner = undefined;
      this.step = 0;
    } else if (!this.spinner) {
      this.spinner = setInterval(() => {
        if (this.menuOpen) return;
        this.step = (this.step + 1) % 12;
        this.tray.setImage(this.icons.tray(this.attention?.frame ?? 'idle', this.theme, this.step));
      }, FRAME_MS);
    }
    this.tray.setImage(this.icons.tray(frame, this.theme, this.step));
  }

  // The one event worth interrupting for: something new became yours.
  private askForAttention(): void {
    if (!this.settings.askForAttention) return;
    if (IS_WIN && !this.win.isFocused() && this.mayInterrupt()) this.win.flashFrame(true);
    if (IS_MAC && !BrowserWindow.getFocusedWindow() && this.mayInterrupt()) {
      this.bounceId = app.dock?.bounce('informational');
    }
  }

  private extraItems(): MenuItemConstructorOptions[] {
    const items: MenuItemConstructorOptions[] = [];
    const update = this.update;
    if (update) {
      items.push({
        label:
          update.kind === 'restart'
            ? this.copy.menuRestart(update.version)
            : this.copy.menuDownload(update.version),
        click: () => void this.updateFromTray(),
      });
    }
    if (this.commandMissing()) {
      items.push({ label: this.copy.menuCommand, click: () => void this.installCommand() });
    }
    return items;
  }

  private buildMenu(): void {
    const a = this.attention;
    const said = a ? menuHeader(a, this.lang, this.connection?.project.name) : 'Otea';
    const header: MenuItemConstructorOptions =
      IS_MAC && Number(process.getSystemVersion().split('.')[0]) >= 14
        ? { type: 'header', label: said }
        : { label: said, enabled: false };
    // No mark on each row: the header already says what is yours.
    const recent: MenuItemConstructorOptions[] = (a?.waitingYours ?? []).map((item) => ({
      label: itemLabel(item),
      click: () => this.show(`#${encodeURIComponent(item.id)}`),
    }));
    const collections: MenuItemConstructorOptions[] = (a?.collections ?? []).map((each) => ({
      label: collectionLabel(each, this.lang),
      click: () => this.show(),
    }));
    const menu = Menu.buildFromTemplate([
      header,
      ...(recent.length > 0 ? [{ type: 'separator' } as const, ...recent] : []),
      ...(collections.length > 0 ? [{ type: 'separator' } as const, ...collections] : []),
      { type: 'separator' },
      { label: this.copy.menuOpen, click: () => this.show() },
      { label: this.copy.menuSwitch, click: () => void this.showPicker() },
      ...this.extraItems(),
      { type: 'separator' },
      { label: this.copy.menuQuit, click: () => app.quit() },
    ]);
    menu.on('menu-will-show', () => {
      this.menuOpen = true;
    });
    menu.on('menu-will-close', () => {
      this.menuOpen = false;
    });
    this.menu = menu;
    if (!IS_WIN) this.tray.setContextMenu(menu);
  }
}

function wireUpdates(shellInstance: Shell): void {
  const mode = FAKE
    ? FAKE.mode()
    : updateMode({
        packaged: app.isPackaged && !SMOKE,
        platform: process.platform,
        macSigned: macSigned(),
      });
  if (mode === 'off') return;
  // The terminal's otea follows the app: at the start (a little later, not to crowd it), and when
  // the window about the running version opens. Not for a pretend update.
  if (!FAKE) setTimeout(() => void shellInstance.updates.sync.run('start'), 8_000).unref();
  const { autoUpdater } = electronUpdater;
  if (!FAKE) {
    autoUpdater.logger = null;
    // An AppImage that updates is renamed with its version: the menu entry follows the new name.
    autoUpdater.on('appimage-filename-updated', (file) =>
      shellInstance.followMenuEntry('renamed', file),
    );
  }
  // electron-port.ts also says what installs on quit: a download is applied when Otea next quits.
  const updater = FAKE
    ? FAKE.updater
    : electronPort(autoUpdater, process.platform, () => new electronUpdater.CancellationToken());
  const flow = startUpdates({
    updater,
    mode,
    releasesUrl: RELEASES_URL,
    every: (ms, run) => {
      const timer = setInterval(run, FAKE ? 1_000 : ms);
      return () => clearInterval(timer);
    },
    onPhase: (phase, version) => shellInstance.updates.center.set(phase, version),
    onProgress: (percent) => shellInstance.updates.center.progress(percent),
    onLook: (look) => {
      const { center } = shellInstance.updates;
      if (look.kind === 'start') center.looking();
      else if (look.kind === 'answered') center.answered(look.at);
      else center.failedLook();
    },
    onNotice: (notice) => shellInstance.setUpdate(notice),
    onWithdraw: () => shellInstance.setUpdate(undefined),
    onRestart: (restart) => shellInstance.restartState(restart),
    onNewer: () => shellInstance.showForNewer(),
    confirm: () => shellInstance.updates.confirmRestart(),
    log: (text) => console.warn(text),
  });
  shellInstance.flow = flow;
  // A look or a download the computer slept through may never end.
  powerMonitor.on('resume', () => flow.awake());
  // «Buscar actualizaciones» in the window: the same updater's look, never another one.
  shellInstance.updates.attachLook(flow.lookNow);
}

// A second launch hands the running app the folder it was asked for, resolved where it ran.
const launchData: LaunchData =
  typeof options.project === 'string' ? { project: resolve(options.project) } : {};

if (!app.requestSingleInstanceLock(launchData)) app.quit();
else {
  if (IS_WIN) {
    app.setAppUserModelId(
      appUserModelId(app.isPackaged, app.commandLine.getSwitchValue('user-data-dir')),
    );
  }
  Menu.setApplicationMenu(null);
  let shellInstance: Shell | undefined;
  // `--project` on a second launch opens that project in the running app.
  app.on('second-instance', (_event, argv, workingDirectory, data) => {
    const dir = secondLaunchProject(data, argv, workingDirectory);
    // A launch is the person asking for Otea: a window closed to the tray comes back whether or not
    // the launch names a folder (`--project` used to load the project into the hidden window).
    shellInstance?.show();
    if (dir !== undefined) void shellInstance?.openAsked(dir);
  });
  // Closed to the tray: the app lives on until Quit Otea.
  app.on('window-all-closed', () => {});
  app.on('activate', () => shellInstance?.show());
  void app.whenReady().then(async () => {
    try {
      // The icons first: they are drawn into Otea's data folder, never the app's, so the window
      // that waits for the installer can wear the app icon too.
      const icons = await loadIcons(join(app.getPath('userData'), 'icons'));
      await waitForInstaller(langOf(app.getLocale()), icons.app);
      shellInstance = new Shell(icons, langOf(app.getLocale()));
      shellInstance.start();
      // An AppImage that was moved by hand: its menu entry, if Otea made one and the file it names is
      // gone, points at this one.
      shellInstance.followMenuEntry('start');
      setTimeout(() => void shellInstance?.offerMenuEntry(), 5_000).unref();
      wirePicker(ipcMain, shellInstance);
      wirePrefs(ipcMain, shellInstance);
      wireUpdate(ipcMain, {
        fromServerPage: (url) => shellInstance?.fromServerPage(url) === true,
        ...shellInstance.updates,
      });
      wireProjects(ipcMain, shellInstance);
      wireCapture(ipcMain, shellInstance);
      wireUpdates(shellInstance);
      const first = firstProject({ asked: ASKED_DIR, recents: readRecents(), exists: existsSync });
      // The folder --project names may be no project yet; a recent one is.
      if (first.kind === 'open' && first.dir === ASKED_DIR)
        await shellInstance.openAsked(first.dir);
      else if (first.kind === 'open') await shellInstance.open(first.dir);
      else await shellInstance.showPicker();
    } catch (error) {
      fail(message(error));
    }
  });
}
