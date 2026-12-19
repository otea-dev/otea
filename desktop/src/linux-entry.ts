// «Add Otea to the applications menu» for the AppImage (Linux). An AppImage runs from a mount in
// /tmp that changes at every start, so a pin made from the running window is lost; a launcher in
// the person's own applications folder that points at the real file is not. Everything here is
// the person's: nothing is written until they say yes, never over an entry that is not Otea's, and
// taking it out removes only the two files Otea wrote (the entry and its icon).
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

// What marks an entry as Otea's own: a key the Desktop Entry specification leaves to applications
// (X-…). An entry without this line is someone else's, whatever its name.
export const ENTRY_MARK = 'X-Otea-Entry=appimage';
const ICON_FILE = 'otea-appimage.png';

// What the functions read of the machine (the app fills it in from process.env; tests, from a folder).
export type EntryContext = {
  platform: string;
  // The real file the AppImage runs from (`APPIMAGE`, set by the AppImage runtime).
  appImage: string | undefined;
  // What Electron set from the package's `desktopName` (or its default) when the app started: the
  // window's app id, which is its WM_CLASS and its Wayland app_id, with `.desktop` on the end.
  chromeDesktop: string | undefined;
  home: string;
  xdgDataHome?: string | undefined;
  xdgDataDirs?: string | undefined;
};

// The window's class, as Electron gives it (platform_util GetXdgAppId): CHROME_DESKTOP less its
// `.desktop`. Only a plain name is taken, so it can be a file name and a key's value.
export function wmClassOf(chromeDesktop: string | undefined): string | undefined {
  const name = chromeDesktop?.trim().replace(/\.desktop$/, '');
  return name && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) ? name : undefined;
}

// A string as a Desktop Entry's `Exec` argument: in double quotes, `"`, `` ` ``, `$` and `\` escaped
// for the quoting rule, then every backslash doubled for the string rule (so a literal backslash is
// four), and `%` doubled so it is no field code.
export function execArg(path: string): string {
  const quoted = path.replace(/["`$\\]/g, (char) => `\\${char}`).replace(/\\/g, '\\\\');
  return `"${quoted.replace(/%/g, '%%')}"`;
}

const dataHome = (ctx: EntryContext): string =>
  ctx.xdgDataHome && isAbsolute(ctx.xdgDataHome)
    ? ctx.xdgDataHome
    : join(ctx.home, '.local', 'share');

export type EntryPaths = { entry: string; icon: string };

export function entryPaths(ctx: EntryContext, wmClass: string): EntryPaths {
  const base = dataHome(ctx);
  return {
    entry: join(base, 'applications', `${wmClass}.desktop`),
    icon: join(base, 'icons', 'hicolor', '256x256', 'apps', ICON_FILE),
  };
}

export function entryText(p: {
  exec: string;
  icon: string;
  wmClass: string;
  comment: string;
}): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Otea',
    `Comment=${p.comment}`,
    `Exec=${execArg(p.exec)}`,
    `Icon=${p.icon}`,
    'Terminal=false',
    'Categories=Development;',
    `StartupWMClass=${p.wmClass}`,
    ENTRY_MARK,
    '',
  ].join('\n');
}

const lines = (text: string): string[] => text.split(/\r?\n/);

// Whether the entry at a path is Otea's, and what its Exec and Icon say.
function look(
  path: string,
): { ours: boolean; exec: string | undefined; icon: string | undefined } | undefined {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
  const all = lines(text);
  return {
    ours: all.includes(ENTRY_MARK),
    exec: all.find((line) => line.startsWith('Exec='))?.slice(5),
    icon: all.find((line) => line.startsWith('Icon='))?.slice(5),
  };
}

// The data folders the system lists applications from, apart from the person's own.
function systemDirs(ctx: EntryContext): string[] {
  const listed = ctx.xdgDataDirs?.split(delimiter).filter((dir) => dir && isAbsolute(dir));
  return listed && listed.length > 0 ? listed : ['/usr/local/share', '/usr/share'];
}

export type EntryState =
  // Not an AppImage, not Linux, or no way to know the window's class: nothing is offered.
  | { kind: 'unavailable' }
  // No entry of this name anywhere.
  | { kind: 'absent' }
  // Otea's entry, pointing at the file running now.
  | { kind: 'present' }
  // Otea's entry, pointing at another file (the app updated, or the file moved).
  | { kind: 'stale' }
  // An entry of this name that is not Otea's, in the person's folder or the system's.
  | { kind: 'foreign' };

function unsafe(path: string): boolean {
  return !isAbsolute(path) || /[\0\n\r]/.test(path);
}

export function inspectEntry(ctx: EntryContext): EntryState {
  const wmClass = wmClassOf(ctx.chromeDesktop);
  if (ctx.platform !== 'linux' || !ctx.appImage || !wmClass || unsafe(ctx.appImage)) {
    return { kind: 'unavailable' };
  }
  const { entry } = entryPaths(ctx, wmClass);
  const mine = look(entry);
  if (mine) {
    if (!mine.ours) return { kind: 'foreign' };
    return mine.exec === `${execArg(ctx.appImage)}` ? { kind: 'present' } : { kind: 'stale' };
  }
  if (systemDirs(ctx).some((dir) => existsSync(join(dir, 'applications', `${wmClass}.desktop`)))) {
    return { kind: 'foreign' };
  }
  return { kind: 'absent' };
}

// Writes a file whole: to a name of its own, then into place, so no one reads half of it.
function put(path: string, data: string | Buffer): void {
  mkdirSync(join(path, '..'), { recursive: true });
  const temp = `${path}.otea-${process.pid}`;
  try {
    writeFileSync(temp, data, { mode: 0o644 });
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

export type EntryResult = { ok: true; state: EntryState } | { ok: false; reason: string };

// The person said yes. Refused when it is no AppImage, or when the name is taken by an entry that is
// not Otea's; an entry that is Otea's is written again (the file it points at, and the icon).
export function addEntry(ctx: EntryContext, icon: Buffer, comment: string): EntryResult {
  const before = inspectEntry(ctx);
  if (before.kind === 'unavailable') return { ok: false, reason: 'unavailable' };
  if (before.kind === 'foreign') return { ok: false, reason: 'foreign' };
  const wmClass = wmClassOf(ctx.chromeDesktop) as string;
  const paths = entryPaths(ctx, wmClass);
  try {
    put(paths.icon, icon);
    put(
      paths.entry,
      entryText({ exec: ctx.appImage as string, icon: paths.icon, wmClass, comment }),
    );
  } catch (error) {
    if (before.kind === 'absent') rmSync(paths.icon, { force: true });
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  return { ok: true, state: inspectEntry(ctx) };
}

// The undo: takes out Otea's entry and the icon that entry names (the one Otea wrote), and nothing else.
export function removeEntry(ctx: EntryContext): EntryResult {
  const wmClass = wmClassOf(ctx.chromeDesktop);
  if (ctx.platform !== 'linux' || !wmClass) return { ok: false, reason: 'unavailable' };
  const paths = entryPaths(ctx, wmClass);
  const mine = look(paths.entry);
  if (!mine) return { ok: true, state: { kind: 'absent' } };
  if (!mine.ours) return { ok: false, reason: 'foreign' };
  try {
    rmSync(paths.entry, { force: true });
    if (mine.icon === paths.icon) rmSync(paths.icon, { force: true });
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  return { ok: true, state: inspectEntry(ctx) };
}

// The path an `Exec` value names, the inverse of execArg; undefined for anything else.
export function execPathOf(exec: string | undefined): string | undefined {
  const match = exec?.match(/^"(.*)"$/s);
  if (!match) return undefined;
  return (match[1] as string)
    .replace(/%%/g, '%')
    .replace(/\\\\/g, '\\')
    .replace(/\\(["`$\\])/g, '$1');
}

// Otea's entry that points at another file points at this one, only (a) when the updater renamed
// the file ('renamed'), or (b) at the start ('start'), when the file the entry names is not there any
// more. A second copy of the AppImage that starts while the first is still there never takes the
// entry. An absent, foreign or current entry is left as it is.
export function followEntry(
  ctx: EntryContext,
  icon: Buffer,
  comment: string,
  when: 'renamed' | 'start',
): boolean {
  if (inspectEntry(ctx).kind !== 'stale') return false;
  if (when === 'start') {
    const wmClass = wmClassOf(ctx.chromeDesktop) as string;
    const named = execPathOf(look(entryPaths(ctx, wmClass).entry)?.exec);
    if (named === undefined || existsSync(named)) return false;
  }
  return addEntry(ctx, icon, comment).ok;
}
