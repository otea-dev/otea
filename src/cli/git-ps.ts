import { execFileSync } from 'node:child_process';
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

// The computer's own PATH, which only an administrator writes: not the one the caller runs with.
function machinePath(): string[] {
  try {
    const out = execFileSync(
      systemProgram('reg.exe'),
      [
        'query',
        'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
        '/v',
        'Path',
      ],
      { encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return /\sPath\s+REG(?:_EXPAND)?_SZ\s+(.+?)\s*$/im.exec(out)?.[1]?.split(';') ?? [];
  } catch {
    return [];
  }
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
function registeredRoots(): string[] {
  try {
    const out = execFileSync(
      systemProgram('reg.exe'),
      ['query', 'HKLM\\SOFTWARE\\GitForWindows', '/v', 'InstallPath', '/reg:64'],
      { encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const found = /InstallPath\s+REG_SZ\s+(.+?)\s*$/m.exec(out);
    return found ? [found[1] as string] : [];
  } catch {
    return [];
  }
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
export function gitPsFor(
  shell: string,
  exists: (path: string) => boolean = existsSync,
  path: () => readonly string[] = machinePath,
): string | undefined {
  const folder = real(win32.dirname(shell));
  for (const roots of [usualRoots, registeredRoots, () => rootsOnPath(path())]) {
    for (const root of roots()) {
      const holds = [win32.join(root, 'usr', 'bin'), win32.join(root, 'bin')];
      if (!holds.some((each) => real(each) === folder)) continue;
      const ps = win32.join(root, 'usr', 'bin', 'ps.exe');
      return exists(ps) ? ps : undefined;
    }
  }
  return undefined;
}
