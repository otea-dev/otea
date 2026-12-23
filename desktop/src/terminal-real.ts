// The real ports of terminal-sync.ts: the terminal's otea found on this app's PATH (as terminal.ts
// finds it), proved from files, npm found beside it, and the install run from a folder of ours.
// Electron-free, so the real run is tried as it is, with a temp prefix and a PATH of its own.
import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { identityOf, processStartAsync } from '../../src/app/process-start.ts';
import { readServeFile, running } from './server.ts';
import { findOtea, realRun, terminalVersionNow } from './terminal.ts';
import { runNpm } from './terminal-install.ts';
import { lockDir, takeLock } from './terminal-lock.ts';
import { findNpm, inspectOtea, isOurs, REGISTRY } from './terminal-npm.ts';
import type { SyncPort } from './terminal-sync.ts';
import { VERSION } from './whats-new.ts';

// How long `otea --version` may take right after an install (a scanner, a cold disk).
const PATIENT_MS = 20_000;

// The marker is written and flushed before npm runs: a power cut right after still finds it.
function writeMarker(file: string, value: unknown): void {
  mkdirSync(join(file, '..'), { recursive: true });
  const temp = `${file}.tmp`;
  const fd = openSync(temp, 'w');
  try {
    writeSync(fd, JSON.stringify(value));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, file);
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

// A prefix the PATH leads to (its command folder is an absolute entry) whose package folder is ours
// or not there: what an install cut half way leaves, with the command already taken away.
export function cutPlace(prefix: string, pathValue: string | undefined, platform: string): boolean {
  const win = platform === 'win32';
  const commands = win ? prefix : join(prefix, 'bin');
  const key = (p: string) => resolve(p).toLowerCase();
  const onPath = (pathValue ?? '')
    .split(win ? ';' : ':')
    .map((e) => e.trim().replace(/^"(.*)"$/, '$1'))
    .some((e) => isAbsolute(e) && key(e) === key(commands));
  if (!onPath) return false;
  const pkg = win
    ? join(prefix, 'node_modules', '@otea', 'cli')
    : join(prefix, 'lib', 'node_modules', '@otea', 'cli');
  try {
    if (lstatSync(pkg).isSymbolicLink()) return false;
  } catch {
    return true;
  }
  try {
    const json = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')) as {
      name?: unknown;
      repository?: unknown;
    };
    return json.name === '@otea/cli' && isOurs(json.repository);
  } catch {
    // A package folder with no readable package.json: what a cut leaves.
    return true;
  }
}

export function realSyncPort(o: {
  // The version the app runs.
  app: string;
  // The folders of the app's own `otea` command (never acted on).
  appBin: string[];
  // A folder of ours to run npm from (made when needed); the marker lives in it.
  workDir: string;
  enabled(): boolean;
  setEnabled(on: boolean): void;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  // Where the lock folders are made (the system's temp folder).
  lockDir?: string;
  fetch?: typeof fetch;
}): SyncPort {
  const env = o.env ?? process.env;
  const path = () => env.PATH ?? env.Path;
  const markerFile = join(o.workDir, 'installing.json');
  return {
    app: o.app,
    inspect: () => {
      const file = findOtea({
        path: path(),
        pathext: env.PATHEXT,
        platform: process.platform,
        cwd: process.cwd(),
      });
      return file === undefined
        ? { kind: 'none' }
        : inspectOtea(file, { platform: process.platform, appBin: o.appBin });
    },
    npm: (prefix) =>
      findNpm({ prefix, path: path(), platform: process.platform, cwd: process.cwd() }),
    cut: (prefix) => cutPlace(prefix, path(), process.platform),
    asked: (opts) =>
      opts?.patient
        ? terminalVersionNow(env, realRun({ env, timeoutMs: PATIENT_MS }))
        : terminalVersionNow(env),
    install: (plan) => {
      try {
        mkdirSync(o.workDir, { recursive: true });
      } catch {
        return Promise.resolve({ ok: false, failure: 'other', timedOut: false });
      }
      return runNpm({
        ...plan,
        cwd: o.workDir,
        env,
        ...(o.timeoutMs === undefined ? {} : { timeoutMs: o.timeoutMs }),
      });
    },
    // The public registry's own answer about one version: only a 404 says it does not exist.
    published: async (version) => {
      if (!VERSION.test(version)) return 'unknown';
      try {
        const response = await (o.fetch ?? fetch)(`${REGISTRY}@otea%2Fcli/${version}`, {
          signal: AbortSignal.timeout(8_000),
          headers: { accept: 'application/json' },
        });
        return response.status === 404 ? 'no' : response.ok ? 'yes' : 'unknown';
      } catch {
        return 'unknown';
      }
    },
    pause: (ms) => new Promise((done) => setTimeout(done, ms)),
    marker: {
      write: (marker) => {
        try {
          writeMarker(markerFile, marker);
        } catch {
          // Without a marker an install is still safe now; only a cut one cannot be repaired later.
        }
      },
      clear: () => rmSync(markerFile, { force: true }),
      read: () => {
        try {
          return JSON.parse(readFileSync(markerFile, 'utf8')) as unknown;
        } catch {
          return undefined;
        }
      },
    },
    serverOfOther: async (version) => {
      const home = env.OTEA_HOME || join(homedir(), '.otea');
      const record = readServeFile(home);
      if (record === undefined || record.version === version || !running(record.pid)) return false;
      // Linux's starts are after the boot time first read in this boot (app/process-start.ts), which
      // the record's time, a clock time, cannot be held against: the clock set since would read a
      // server that runs as another program, and npm would replace it under its feet. A process
      // running under the recorded id is taken for the server.
      if (process.platform === 'linux') return true;
      // A server writes its record once it runs: a process that started after it took the id of
      // one that ended without removing it.
      const started = await processStartAsync(record.pid);
      try {
        return identityOf(started, statSync(join(home, 'serve.json')).mtimeMs) !== 'another';
      } catch {
        return false;
      }
    },
    lock: (prefix) =>
      takeLock(prefix, {
        dir: o.lockDir ?? lockDir(env, dirname(o.workDir)),
        pid: process.pid,
        now: () => Date.now(),
        startOf: processStartAsync,
        alive,
      }),
    now: () => Date.now(),
    later: (ms, fn) => {
      const timer = setTimeout(fn, ms);
      timer.unref();
      return () => clearTimeout(timer);
    },
    enabled: o.enabled,
    setEnabled: o.setEnabled,
  };
}
