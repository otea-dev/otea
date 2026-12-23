// Which Otea the terminal runs: the `otea` a shell finds on the PATH, asked its own `--version`.
// The agents' commands run that one, not the app's, so when the two differ an agent's session talks
// to the app with another Otea (and an older one cannot open what a newer one migrated). It is
// known only when the command answered with a version; anything else (no `otea` on the PATH, a
// different program, a timeout) is «not known», and the window then says nothing about it.
//
// The command is found here, from the PATH, as an absolute file, and run from a folder of ours: a
// shell would look first in the working folder (cmd.exe does), where a project's own `otea.cmd`
// would run.
import { execFile, spawn } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { VERSION } from './whats-new.ts';

export type Run = (file: string, args: string[]) => Promise<string>;

// The version in the command's answer, if the answer is a version and nothing else.
export function versionIn(output: string): string | undefined {
  const text = output.trim();
  return VERSION.test(text) ? text : undefined;
}

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

// A folder by its real name, so the working folder is known by any of its names (a link to it;
// macOS gives /var and /private/var to the same one). One that cannot be read keeps the name given.
const realName = (dir: string): string => {
  try {
    return realpathSync.native(dir).toLowerCase();
  } catch {
    return resolve(dir).toLowerCase();
  }
};

// The first file of one of these names the PATH leads to, as an absolute file: only entries that are
// absolute and are not the working folder (an empty entry, `.`, a relative one all mean «here»), in
// the PATH's order.
export function findInPath(
  names: string[],
  o: {
    path: string | undefined;
    platform: NodeJS.Platform;
    cwd: string;
    isFile?: (path: string) => boolean;
  },
): string | undefined {
  const exists = o.isFile ?? isFile;
  const win = o.platform === 'win32';
  const here = realName(o.cwd);
  for (const entry of (o.path ?? '').split(win ? ';' : delimiter)) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1');
    if (dir === '' || !isAbsolute(dir) || realName(dir) === here) continue;
    for (const name of names) {
      const file = join(dir, name);
      if (exists(file)) return file;
    }
  }
  return undefined;
}

// The `otea` the PATH leads to, as an absolute file.
export function findOtea(o: {
  path: string | undefined;
  pathext?: string | undefined;
  platform: NodeJS.Platform;
  cwd: string;
  isFile?: (path: string) => boolean;
}): string | undefined {
  const win = o.platform === 'win32';
  const names = win
    ? (o.pathext ?? '.COM;.EXE;.BAT;.CMD')
        .split(';')
        .filter((ext) => ['.exe', '.cmd', '.bat'].includes(ext.toLowerCase()))
        .map((ext) => `otea${ext.toLowerCase()}`)
    : ['otea'];
  return findInPath(names, o);
}

export async function terminalVersion(
  run: Run,
  find: () => string | undefined,
): Promise<string | undefined> {
  try {
    const file = find();
    return file === undefined ? undefined : versionIn(await run(file, ['--version']));
  } catch {
    return undefined;
  }
}

const TIMEOUT_MS = 4_000;

// The real run: an absolute file and fixed arguments (never anything from a page), from a folder of
// ours, with a short time. A .cmd or .bat goes through cmd.exe by its absolute path. On the time
// running out the whole tree this started is ended, by its own PID.
export function realRun(
  o: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): Run {
  const cwd = o.cwd ?? tmpdir();
  const env = o.env ?? process.env;
  const timeoutMs = o.timeoutMs ?? TIMEOUT_MS;
  return (file, args) =>
    new Promise((done, failed) => {
      if (!isAbsolute(file) || file.includes('"')) return failed(new Error('not a safe command'));
      const win = process.platform === 'win32';
      const script = win && /\.(cmd|bat)$/i.test(file);
      const [command, argv, extra] = script
        ? [
            // The system's own command interpreter, by its absolute path (never found by a search).
            process.env.ComSpec ?? `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\cmd.exe`,
            ['/d', '/s', '/c', `""${file}" ${args.join(' ')}"`],
            { windowsVerbatimArguments: true },
          ]
        : [file, args, {}];
      const child = spawn(command, argv, {
        cwd,
        env,
        windowsHide: true,
        detached: !win,
        stdio: ['ignore', 'pipe', 'ignore'],
        ...extra,
      });
      let out = '';
      let over = false;
      child.stdout.on('data', (chunk) => {
        if (out.length < 200) out += chunk;
      });
      const timer = setTimeout(() => {
        over = true;
        endTree(child);
      }, timeoutMs);
      child.once('error', (error) => {
        clearTimeout(timer);
        failed(error);
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        if (over) failed(new Error('timed out'));
        else if (code === 0) done(out);
        else failed(new Error(`exit ${code}`));
      });
    });
}

// How often, and for how long, a group just ended is signalled again.
const AGAIN_MS = 10;
const AGAIN_FOR_MS = 2_000;

// Ends the process this started and everything it started: taskkill's tree on Windows, the process
// group (it was made the leader of one) elsewhere. macOS can miss a process that is being started
// while the signals go out, so the group is signalled again until none of it is left.
export function endTree(
  child: { pid?: number | undefined; kill: () => boolean },
  kill: (pid: number, signal: NodeJS.Signals) => void = (to, signal) => process.kill(to, signal),
  platform: NodeJS.Platform = process.platform,
): void {
  const { pid } = child;
  if (pid === undefined) return;
  if (platform === 'win32') {
    execFile(
      'taskkill',
      ['/PID', String(pid), '/T', '/F'],
      { windowsHide: true, timeout: 10_000 },
      (error) => {
        // 128: no process has the id, so there is none to end. By the handle and never by the id,
        // which may be another process's by now.
        if (error && error.code !== 128) child.kill();
      },
    );
    return;
  }
  const until = Date.now() + AGAIN_FOR_MS;
  const signalGroup = () => {
    try {
      kill(-pid, 'SIGKILL');
    } catch {
      // None left.
      return;
    }
    if (Date.now() < until) setTimeout(signalGroup, AGAIN_MS);
  };
  signalGroup();
}

// The terminal's version now: the `otea` of this app's own PATH, asked from a folder of ours.
export const terminalVersionNow = (
  env: NodeJS.ProcessEnv = process.env,
  run: Run = realRun({ env }),
): Promise<string | undefined> =>
  terminalVersion(run, () =>
    findOtea({
      path: env.PATH ?? env.Path,
      pathext: env.PATHEXT,
      platform: process.platform,
      cwd: process.cwd(),
    }),
  );
