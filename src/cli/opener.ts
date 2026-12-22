import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

export type Opener = (url: string) => Promise<void>;

type Child = {
  once(event: 'spawn' | 'error', listener: (error?: Error) => void): unknown;
  unref(): void;
};

type Spawn = (
  command: string,
  args: string[],
  options: { detached: true; stdio: 'ignore' },
) => Child;

// Where Linux and the BSDs keep xdg-open.
const XDG_OPEN = [
  '/usr/bin/xdg-open',
  '/usr/local/bin/xdg-open',
  '/bin/xdg-open',
  '/run/current-system/sw/bin/xdg-open',
];

// The url may carry a sign-in, so the program that gets it is the system's own, by its whole path:
// a name is looked for on the PATH, and on Windows first in the folder the command runs in, and
// whoever put a program of that name there would be handed the link. Where none of these paths
// has it, the first is tried and fails as a browser that cannot be opened.
export function openCommand(
  platform: string,
  url: string,
  exists: (path: string) => boolean = existsSync,
): { command: string; args: string[] } {
  if (platform === 'win32') {
    const root = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows';
    return {
      command: win32.join(root, 'System32', 'rundll32.exe'),
      args: ['url.dll,FileProtocolHandler', url],
    };
  }
  if (platform === 'darwin') return { command: '/usr/bin/open', args: [url] };
  return { command: XDG_OPEN.find(exists) ?? (XDG_OPEN[0] as string), args: [url] };
}

export function systemOpener(
  platform: string = process.platform,
  spawn: Spawn = nodeSpawn as unknown as Spawn,
): Opener {
  return (url) => {
    const { command, args } = openCommand(platform, url);
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    return new Promise((resolve, reject) => {
      child.once('error', (error) => reject(error));
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    });
  };
}
