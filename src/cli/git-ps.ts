import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { userInfo } from 'node:os';
import { win32 } from 'node:path';
import { systemProgram, windowsFolder } from '../app/process-start.ts';

// Git Bash's ps says which shell is above another (owner.ts), and its answer is believed, so it is
// run only from a Git or MSYS2 installation Otea knows: never one merely lying beside a program
// called sh.exe. Where they are is read without the caller's environment. A portable copy in a
// folder of the person's choosing that is not on the computer's PATH is not known.

// Where their installers put them: Git for every account or for this one (its profile, as the
// system says it), MSYS2, Cmder, and Scoop for this account or for all.
function usualRoots(): string[] {
  const drive = win32.parse(windowsFolder()).root;
  const home = userInfo().homedir;
  const scoops = [win32.join(home, 'scoop'), win32.join(drive, 'ProgramData', 'scoop')];
  return [
    win32.join(drive, 'Program Files', 'Git'),
    win32.join(drive, 'Program Files (x86)', 'Git'),
    win32.join(home, 'AppData', 'Local', 'Programs', 'Git'),
    ...scoops.flatMap((scoop) => [
      win32.join(scoop, 'apps', 'git', 'current'),
      win32.join(scoop, 'apps', 'msys2', 'current'),
    ]),
    win32.join(drive, 'msys64'),
    win32.join(drive, 'msys32'),
    win32.join(drive, 'tools', 'msys64'),
    win32.join(drive, 'tools', 'Cmder', 'vendor', 'git-for-windows'),
    win32.join(drive, 'cmder', 'vendor', 'git-for-windows'),
  ];
}

// What reg.exe prints of a key's value, or nothing. Never waited for on the thread: one that hangs
// would hold everything else, a quit's time limit among it.
function query(args: readonly string[]): Promise<string> {
  return new Promise((done) => {
    try {
      execFile(
        systemProgram('reg.exe'),
        ['query', ...args],
        { encoding: 'utf8', timeout: 5000, windowsHide: true },
        (error, out) => done(error ? '' : out),
      );
    } catch {
      done('');
    }
  });
}

// The computer's own PATH, which only an administrator writes: not the one the caller runs with.
async function machinePath(): Promise<string[]> {
  const out = await query([
    'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
    '/v',
    'Path',
  ]);
  return /\sPath\s+REG(?:_EXPAND)?_SZ\s+(.+?)\s*$/im.exec(out)?.[1]?.split(';') ?? [];
}

// The installation a PATH folder belongs to: its cmd, bin, usr\bin or mingw64\bin. One written with
// a variable is left out, as the caller's environment would say what it is.
function rootsOnPath(entries: readonly string[]): string[] {
  return entries.flatMap((entry) => {
    if (entry.includes('%') || !win32.isAbsolute(entry)) return [];
    const folder = win32.normalize(entry).replace(/(?<!:)\\$/, '');
    const name = win32.basename(folder).toLowerCase();
    const above = win32.dirname(folder);
    if (name === 'cmd') return [above];
    if (name !== 'bin') return [];
    return /^(usr|mingw32|mingw64)$/i.test(win32.basename(above))
      ? [win32.dirname(above)]
      : [above];
  });
}

// Where Git's installer wrote that it put it, for one installed somewhere else.
async function registeredRoots(): Promise<string[]> {
  const out = await query(['HKLM\\SOFTWARE\\GitForWindows', '/v', 'InstallPath', '/reg:64']);
  const found = /InstallPath\s+REG_SZ\s+(.+?)\s*$/m.exec(out);
  return found ? [found[1] as string] : [];
}

const real = (path: string) => {
  try {
    return realpathSync.native(path).toLowerCase();
  } catch {
    return win32.normalize(path).toLowerCase();
  }
};

// The ps of the installation `shell` is part of, or undefined when it is part of none. The cheap
// places are looked at first: the registry is asked only when they do not hold the shell.
export async function gitPsFor(
  shell: string,
  exists: (path: string) => boolean = existsSync,
  path: () => readonly string[] | Promise<readonly string[]> = machinePath,
): Promise<string | undefined> {
  const folder = real(win32.dirname(shell));
  const places = [usualRoots, registeredRoots, async () => rootsOnPath(await path())];
  for (const roots of places) {
    for (const root of await roots()) {
      const holds = [win32.join(root, 'usr', 'bin'), win32.join(root, 'bin')];
      if (!holds.some((each) => real(each) === folder)) continue;
      const ps = win32.join(root, 'usr', 'bin', 'ps.exe');
      return exists(ps) ? ps : undefined;
    }
  }
  return undefined;
}
