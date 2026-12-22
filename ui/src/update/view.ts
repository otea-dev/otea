// The update as the desktop app's main process says it (desktop/src/update-state.ts), and the one
// bridge the desk's page reaches it by (desktop/src/preload.ts, `oteaDesktopUpdate`). There is no
// bridge in a browser or on the phone: there is nothing to update from the page, so nothing is
// offered. What arrives is data: read here field by field, drawn as text, never as markup.
export type Phase = 'none' | 'checking' | 'available' | 'downloading' | 'ready' | 'link' | 'failed';

export type Words = {
  title: string;
  news: { title: string; text: string }[];
  fixes: string[];
};
export type Notes = { version: string; date: string; en: Words; es: Words };
export type NotesView = { state: 'loading' } | { state: 'ok'; notes: Notes } | { state: 'missing' };
// The versions before the newest one shown, back to the one the person had, newest first. `more`:
// there are others on the releases page. `unknown`: which there are could not be read.
export type Earlier = {
  list: { version: string; notes?: Notes }[];
  more?: true;
  unknown?: true;
};

// How the terminal's otea stands (desktop/src/terminal-sync.ts): said only as verified.
export type TerminalReason =
  | 'permission'
  | 'no-npm'
  | 'network'
  | 'timeout'
  | 'npm'
  | 'broken'
  | 'unverified'
  | 'held'
  | 'auth'
  | 'elsewhere'
  | 'server'
  | 'lock';
export type TerminalView = {
  // The person's switch, and whether the terminal's otea is the global npm package (the one case
  // the switch means anything).
  enabled: boolean;
  npm: boolean;
  state: 'idle' | 'updating' | 'done' | 'unpublished' | 'busy' | 'failed';
  version?: string;
  from?: string;
  next?: number;
  reason?: TerminalReason;
  rolledBack?: boolean;
};

export type UpdateView = {
  phase: Phase;
  current: string;
  next?: string;
  releaseUrl: string;
  told: boolean;
  notes: NotesView;
  now: NotesView;
  notesEarlier?: Earlier;
  nowEarlier?: Earlier;
  updated?: { from?: string };
  terminal: TerminalView;
  // Told by the npm package's desk, not by the desktop app: the window gives the npm command in
  // place of «Restart and update».
  npm?: true;
  // «Restart and update» was tapped and the app is doing something first: looking for a newer one,
  // downloading the newer one it found (`next`), asking this page whether to restart now that it is
  // here (`confirm`), or finishing the terminal's otea.
  restarting?: 'checking' | 'newer' | 'confirm' | 'waiting';
  // How far that newer download is, 0 to 100.
  percent?: number;
  // How it was installed, when the server knows: the command to give is that tool's.
  via?: 'npm' | 'pnpm' | 'yarn' | 'volta';
  // Only in the answer to `told`: this call was the first (the capsule is this tab's to say).
  claimed?: boolean;
  // This source can look when asked: the button stands beside the version only then.
  look?: true;
  // A look is under way (the person's or the automatic one).
  looking?: true;
  // The last look did not answer.
  lookFailed?: true;
  // When the last look that answered did (ms since the epoch).
  checkedAt?: number;
};

export type UpdateBridge = {
  state(): Promise<unknown>;
  onChange(listener: (view: unknown) => void): () => void;
  told(version: string): Promise<unknown>;
  confirmed(): Promise<unknown>;
  restart(): Promise<void>;
  // The app's alone: stop that restart, and say whether to restart now (`confirm`).
  cancelRestart?(): Promise<void>;
  answerRestart?(go: boolean): Promise<void>;
  openRelease(which?: 'current' | 'all'): Promise<void>;
  // The app's alone: the agents' processes a restart cuts, and those an update left cut.
  cut?(): Promise<unknown>;
  stopped?(): Promise<unknown>;
  // «Buscar actualizaciones»: no argument; answers the view once the look ended.
  look?(): Promise<unknown>;
  terminalVersion(): Promise<string | undefined>;
  // The browser's bridge (the server's routes): `told` answers whether this call was the first, and
  // the words of a new version are read only when the window opens.
  claimsTold?: boolean;
  wantWords?(): Promise<unknown>;
  // The window was opened: main may look at the terminal's otea again.
  terminalSync(): Promise<unknown>;
  // The person's switch.
  setTerminalAuto(on: boolean): Promise<unknown>;
};

// The app's bridge, or in a browser served by the npm package the one over the server's routes
// (npm-bridge.ts, set by `follow`). Never both: the app's wins and the server is not asked.
let browser: UpdateBridge | undefined;
export const setBrowserBridge = (bridge: UpdateBridge | undefined): void => {
  browser = bridge;
};
export const appBridge = (): UpdateBridge | undefined => {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { oteaDesktopUpdate?: UpdateBridge }).oteaDesktopUpdate;
};
export function desktopUpdate(): UpdateBridge | undefined {
  return appBridge() ?? browser;
}

const PHASES: readonly string[] = [
  'none',
  'checking',
  'available',
  'downloading',
  'ready',
  'link',
  'failed',
];
const VERSION = /^\d+\.\d+\.\d+$/;
const VIAS: readonly string[] = ['npm', 'pnpm', 'yarn', 'volta'];

// The command that brings Otea to the new version, from how it was installed (npm's when it is not
// known): fixed texts, never anything the server sends.
export const COMMANDS = {
  npm: 'npm i -g @otea/cli',
  pnpm: 'pnpm add -g @otea/cli',
  yarn: 'yarn global add @otea/cli',
  volta: 'volta install @otea/cli',
} as const;
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

function words(v: unknown): Words | undefined {
  if (!isObject(v) || !text(v.title, 200) || !Array.isArray(v.news) || !Array.isArray(v.fixes))
    return undefined;
  if (v.news.length > 10 || v.fixes.length > 20) return undefined;
  const news: Words['news'] = [];
  for (const n of v.news) {
    if (!isObject(n) || !text(n.title, 200) || !text(n.text, 600)) return undefined;
    news.push({ title: n.title, text: n.text });
  }
  const fixes: string[] = [];
  for (const f of v.fixes) {
    if (!text(f, 400)) return undefined;
    fixes.push(f);
  }
  return { title: v.title, news, fixes };
}

function notesView(v: unknown): NotesView {
  if (!isObject(v)) return { state: 'missing' };
  if (v.state === 'loading') return { state: 'loading' };
  if (v.state !== 'ok' || !isObject(v.notes)) return { state: 'missing' };
  const n = v.notes;
  const en = words(n.en);
  const es = words(n.es);
  if (!text(n.version, 20) || !VERSION.test(n.version) || !text(n.date, 10) || !en || !es)
    return { state: 'missing' };
  return { state: 'ok', notes: { version: n.version, date: n.date, en, es } };
}

// The versions in between, or nothing when it is not the shape.
function earlier(v: unknown): Earlier | undefined {
  if (!isObject(v) || !Array.isArray(v.list) || v.list.length > 10) return undefined;
  const list: Earlier['list'] = [];
  for (const each of v.list) {
    if (!isObject(each) || !text(each.version, 20) || !VERSION.test(each.version)) return undefined;
    const read = notesView({ state: 'ok', notes: each.notes });
    list.push({
      version: each.version,
      ...(read.state === 'ok' ? { notes: read.notes } : {}),
    });
  }
  return {
    list,
    ...(v.more === true ? { more: true as const } : {}),
    ...(v.unknown === true ? { unknown: true as const } : {}),
  };
}

const RESTARTING: readonly string[] = ['checking', 'newer', 'confirm', 'waiting'];

const REASONS: readonly string[] = [
  'permission',
  'no-npm',
  'network',
  'timeout',
  'npm',
  'broken',
  'unverified',
  'held',
  'auth',
  'elsewhere',
  'server',
  'lock',
];
const STATES: readonly string[] = ['idle', 'updating', 'done', 'unpublished', 'busy', 'failed'];
const IDLE: TerminalView = { enabled: true, npm: false, state: 'idle' };

// The terminal's state, field by field: one that is not the shape is read as nothing to say.
function terminalView(v: unknown): TerminalView {
  if (!isObject(v) || typeof v.state !== 'string' || !STATES.includes(v.state)) return IDLE;
  const version = (x: unknown) => (text(x, 20) && VERSION.test(x) ? x : undefined);
  const reason = typeof v.reason === 'string' && REASONS.includes(v.reason) ? v.reason : undefined;
  const version_ = version(v.version);
  const from = version(v.from);
  const next = typeof v.next === 'number' && Number.isFinite(v.next) ? v.next : undefined;
  const bad =
    (v.version !== undefined && version_ === undefined) ||
    (v.from !== undefined && from === undefined) ||
    (v.reason !== undefined && reason === undefined);
  if (bad) return IDLE;
  return {
    enabled: v.enabled !== false,
    npm: v.npm === true,
    state: v.state as TerminalView['state'],
    ...(version_ === undefined ? {} : { version: version_ }),
    ...(from === undefined ? {} : { from }),
    ...(next === undefined ? {} : { next }),
    ...(reason === undefined ? {} : { reason: reason as TerminalReason }),
    ...(typeof v.rolledBack === 'boolean' ? { rolledBack: v.rolledBack } : {}),
  };
}

// A time a look can have: after the first release (2020) and not in the future beyond a minute (the
// clocks of one computer, or of the person's and the server's, differ by less). Whatever else a file
// or a server says is no time at all, and nothing is claimed of it.
const FIRST_TIME = Date.UTC(2020, 0, 1);
const SKEW_MS = 60_000;
const sane = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= FIRST_TIME && v <= Date.now() + SKEW_MS;

// What main sent, or nothing when it is not the shape of a view.
export function readUpdateView(raw: unknown): UpdateView | undefined {
  if (!isObject(raw) || typeof raw.phase !== 'string' || !PHASES.includes(raw.phase))
    return undefined;
  if (!text(raw.current, 20) || !VERSION.test(raw.current) || !text(raw.releaseUrl, 300))
    return undefined;
  const next = text(raw.next, 20) && VERSION.test(raw.next) ? raw.next : undefined;
  // Updated: from a version, or from one that is not known (an empty object): never a made-up one.
  const updated: { from?: string } | undefined = isObject(raw.updated)
    ? text(raw.updated.from, 20) && VERSION.test(raw.updated.from)
      ? { from: raw.updated.from }
      : {}
    : undefined;
  const restarting = RESTARTING.includes(String(raw.restarting))
    ? (raw.restarting as NonNullable<UpdateView['restarting']>)
    : undefined;
  const { percent } = raw;
  const notesEarlier = earlier(raw.notesEarlier);
  const nowEarlier = earlier(raw.nowEarlier);
  return {
    phase: raw.phase as Phase,
    current: raw.current,
    ...(next === undefined ? {} : { next }),
    releaseUrl: raw.releaseUrl,
    told: raw.told === true,
    notes: notesView(raw.notes),
    now: notesView(raw.now),
    ...(notesEarlier ? { notesEarlier } : {}),
    ...(nowEarlier ? { nowEarlier } : {}),
    terminal: terminalView(raw.terminal),
    ...(restarting ? { restarting } : {}),
    ...(typeof percent === 'number' && percent >= 0 && percent <= 100 ? { percent } : {}),
    ...(raw.npm === true ? { npm: true as const } : {}),
    ...(raw.npm === true && VIAS.includes(String(raw.via)) ? { via: raw.via as 'npm' } : {}),
    ...(typeof raw.claimed === 'boolean' ? { claimed: raw.claimed } : {}),
    ...(raw.look === true ? { look: true as const } : {}),
    ...(raw.looking === true ? { looking: true as const } : {}),
    ...(raw.lookFailed === true ? { lookFailed: true as const } : {}),
    ...(sane(raw.checkedAt) ? { checkedAt: raw.checkedAt } : {}),
    ...(updated === undefined ? {} : { updated }),
  };
}

// «0.12» for 0.12.0, «0.12.1» for a patch: how the capsule and the row name a version.
export const shortVersion = (v: string): string => (v.endsWith('.0') ? v.slice(0, -2) : v);

// What the person is to be offered, from one reading of the view.
export const isNewReady = (v: UpdateView | undefined): v is UpdateView & { next: string } =>
  !!v && (v.phase === 'ready' || v.phase === 'link') && v.next !== undefined;

const DAY_MS = 24 * 60 * 60_000;

// Whether the new version's number may be said. The app's is the file it has; in the browser the
// command installs the latest there is, so a number heard more than a day ago is not said.
export const isNamed = (v: UpdateView): boolean =>
  !v.npm || (v.checkedAt !== undefined && Date.now() - v.checkedAt < DAY_MS);

// The same, or the newer one «Restart and update» found and is downloading.
export const isOffered = (v: UpdateView | undefined): v is UpdateView & { next: string } =>
  isNewReady(v) || (v?.restarting === 'newer' && v.next !== undefined);

export const isOlder = (a: string, b: string): boolean => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
};

// The person's switch for the terminal's otea: main keeps it and says the view as it now is.
export async function setTerminalSwitch(on: boolean): Promise<void> {
  try {
    await desktopUpdate()?.setTerminalAuto(on);
  } catch {
    // The view stays as it was.
  }
}
