import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { userInfo } from 'node:os';
import { win32 } from 'node:path';
import { systemProgram, windowsFolder } from '../app/process-start.ts';

// Git Bash's ps says which shell is above another (owner.ts), and its answer is believed, so it is
// run only from a Git installation: never one merely lying beside a program called sh.exe. Where
// Git is installed is read without the caller's environment.

// For every account (the system drive's Program Files), for this one (its profile, as the system
// says it), or through Scoop.
function usualRoots(): string[] {
  const drive = win32.parse(windowsFolder()).root;
  const home = userInfo().homedir;
  return [
    win32.join(drive, 'Program Files', 'Git'),
    win32.join(drive, 'Program Files (x86)', 'Git'),
    win32.join(home, 'AppData', 'Local', 'Programs', 'Git'),
    win32.join(home, 'scoop', 'apps', 'git', 'current'),
  ];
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

// The ps of the installation `shell` is part of, or undefined when it is part of none.
export function gitPsFor(shell: string): string | undefined {
  const folder = real(win32.dirname(shell));
  for (const roots of [usualRoots, registeredRoots]) {
    for (const root of roots()) {
      const holds = [win32.join(root, 'usr', 'bin'), win32.join(root, 'bin')];
      if (!holds.some((each) => real(each) === folder)) continue;
      const ps = win32.join(root, 'usr', 'bin', 'ps.exe');
      return existsSync(ps) ? ps : undefined;
    }
  }
  return undefined;
}
