import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { restrictToOwner } from '../app/owner-only.ts';
import { processAlive } from '../app/presence.ts';
import {
  identityOf,
  powershellProgram,
  processStartAsync,
  psEnv,
  psProgram,
  statStart,
  systemProgram,
} from '../app/process-start.ts';
import { readUiToken } from '../server/token.ts';
import { probeServer } from './probe.ts';
import { readServeFile, removeServeFile, SERVE_FILE, type ServeInfo } from './serve-file.ts';
import { serveCommand } from './serve-process.ts';

// What the background server prints (its stdout and stderr), kept in the Otea home beside serve.json.
export const SERVE_LOG = 'serve.log';

// Held while one `serve start` looks for a server and starts one, so two starts never start two.
const START_LOCK = 'serve.lock';

export type ServerState =
  // Alive, and it answers with this Otea home's key.
  | { kind: 'running'; pid: number; port: number; url: string; token: string }
  // serve.json names a process that ended, or one that is no server of this home (a process id
  // another program took, or a server of another home or another program on that port): nothing
  // to stop.
  | { kind: 'stale'; info: ServeInfo; ended: boolean }
  // The process lives but cannot be told from a server of this home: its port did not answer in
  // time, several times over (it may be busy), the key to check its answer with is missing or
  // unreadable, or its record is from a server too old to prove whose it is. The record stays;
  // nothing here proves it stale.
  | { kind: 'unresponsive'; info: ServeInfo; why: 'timeout' | 'no-key' | 'unproven' }
  | { kind: 'none' };

// What a person is told about a server that cannot be confirmed, with the command that ends it.
export function unresponsiveText(state: Extract<ServerState, { kind: 'unresponsive' }>): string {
  const { pid, port, owner } = state.info;
  const end =
    owner === 'desktop'
      ? 'quit the desktop app and open it again, or end it with otea serve stop --force'
      : 'end it with otea serve stop';
  if (state.why === 'no-key') {
    return `otea serve (pid ${pid}, port ${port}) is running but this home's key (ui-token) is missing or unreadable, so it cannot be confirmed: ${end}`;
  }
  if (state.why === 'unproven') {
    return `The otea serve this home records (pid ${pid}, port ${port}) is still running and does not show that it is this home's: it is from an older Otea, or what answers there is another program. To go on, ${end}, then run this again`;
  }
  return `otea serve (pid ${pid}, port ${port}) is running but did not answer in time: wait, or ${end}`;
}

function readKey(home: string): string | undefined {
  try {
    return readUiToken(home);
  } catch {
    return undefined;
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const PROBE_TRIES = 3;

// Whether this Otea home's server runs, from the record it keeps in the home (serve.json) and a
// probe: a process id alone proves nothing, one that ended may belong to anything by now.
// Only a definite no makes a record stale: the process gone, the port refusing, or answering as
// something else than the server that record was written by. A probe that times out is retried,
// then reported as unresponsive.
export async function inspectServer(home: string): Promise<ServerState> {
  const info = readServeFile(home);
  if (!info) return { kind: 'none' };
  const token = readKey(home);
  if (!processAlive(info.pid)) return { kind: 'stale', info, ended: true };
  // Without the key nothing can be asked of the process: not a proof that it is no server.
  if (!token) return { kind: 'unresponsive', info, why: 'no-key' };
  const url = `http://127.0.0.1:${info.port}`;
  for (let attempt = 1; ; attempt++) {
    const probe = await probeServer(info.port, token);
    if (probe === 'ours') return { kind: 'running', pid: info.pid, port: info.port, url, token };
    // An older server cannot prove anything: its record is kept, so it can still be stopped.
    if (probe === 'unproven' && !info.proves) {
      return { kind: 'unresponsive', info, why: 'unproven' };
    }
    if (probe !== 'slow') return { kind: 'stale', info, ended: false };
    if (attempt >= PROBE_TRIES) return { kind: 'unresponsive', info, why: 'timeout' };
    await pause(300);
  }
}

// Forgets the record of a server that is gone, as the server itself does when it ends.
export function forgetStale(home: string, state: ServerState): void {
  if (state.kind === 'stale') removeServeFile(home, state.info.pid);
}

// The command line of a process, when the system says (ps; on Windows, WMI through PowerShell).
export function processCommand(pid: number): string | undefined {
  try {
    const out =
      process.platform === 'win32'
        ? execFileSync(
            powershellProgram(),
            [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              `Import-Module "$PSHOME\\Modules\\CimCmdlets\\CimCmdlets.psd1"; (CimCmdlets\\Get-CimInstance Win32_Process -Filter 'ProcessId=${Math.trunc(pid)}').CommandLine`,
            ],
            {
              encoding: 'utf8',
              timeout: 15_000,
              windowsHide: true,
              stdio: ['ignore', 'pipe', 'ignore'],
            },
          )
        : psOfProcess(Math.trunc(pid));
    return out.trim() || undefined;
  } catch {
    return undefined;
  }
}

// The whole command line, whatever width the caller's terminal says; a ps that knows no -ww
// (busybox without wide output) is asked plainly.
function psOfProcess(pid: number): string {
  const ask = (wide: readonly string[]) =>
    execFileSync(psProgram() ?? '', [...wide, '-o', 'command=', '-p', String(pid)], {
      encoding: 'utf8',
      env: psEnv(),
      timeout: 5_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  try {
    return ask(['-ww']);
  } catch {
    return ask([]);
  }
}

// How the background server starts: Node (or the desktop app's Electron) on Otea's own main.
export type Launch = {
  command: string;
  args: readonly string[];
  env?: Readonly<Record<string, string>>;
};

export type StartOptions = {
  port: number;
  launch: Launch;
  // Where a notice goes (the start fell back to another way to start the server).
  warn: (message: string) => void;
};

const POLL_MS = 100;
// A cold start on Windows takes several seconds before the server answers.
const START_TIMEOUT_MS = 30_000;

// What the log keeps a person from reading by accident: a sign-in link or a pairing code.
function redact(text: string): string {
  return text
    .replace(/token=[^&\s)]+/g, 'token=<redacted>')
    .replace(/pairing code \S+/gi, 'pairing code <redacted>');
}

function logTail(home: string): string {
  try {
    const lines = readFileSync(join(home, SERVE_LOG), 'utf8').trim().split(/\r?\n/);
    return redact(lines.slice(-5).join('\n'));
  } catch {
    return '';
  }
}

const LOG_KEPT_BYTES = 256 * 1024;

// The log is appended to, kept to its owner as the UI key is, and emptied once it grows.
function prepareLog(home: string): string {
  const path = join(home, SERVE_LOG);
  const fresh = !existsSync(path) || statSync(path).size > LOG_KEPT_BYTES;
  if (fresh) {
    writeFileSync(path, '', { mode: 0o600 });
    restrictToOwner(path);
  }
  return path;
}

// The process that starts the server, as far as the start can tell whether it is still coming up.
type Starting = {
  failed: () => Error | undefined;
  ended: () => boolean;
  // Says, when it ended nothing, why the process may still run.
  kill: () => Promise<string>;
};

// A new session on Linux and macOS, with the output in the log. Only the three standard streams
// reach it: the shell's own pipes are closed in the child, so a command that captures this one's
// output sees it end as soon as this ends.
function detach(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  logPath: string,
): Starting {
  const log = openSync(logPath, 'a');
  let ended = false;
  let failed: Error | undefined;
  const child = spawn(command, args as string[], {
    // Never from a project's folder: it would stay busy for as long as the server runs.
    cwd: tmpdir(),
    env,
    stdio: ['ignore', log, log],
    detached: true,
    windowsHide: true,
  });
  closeSync(log);
  child.on('error', (error) => {
    failed = error;
  });
  child.on('exit', () => {
    ended = true;
  });
  child.unref();
  return {
    failed: () => failed,
    ended: () => ended,
    // Through its handle: its id may be another process's once it ended.
    kill: async () => {
      child.kill();
      return '';
    },
  };
}

const HELPER_TIMEOUT_MS = 30_000;

// A reason PowerShell could not start the server, which is no reason to give the start up: the
// server can still start the plain way.
class HelperUnavailable extends Error {}

// On Windows a child inherits every inheritable handle of its parent, whatever it is given as its
// streams: started the usual way, the server would hold the pipe a harness reads this command's
// output from, and that read would not end for as long as the server runs. A process the shell
// starts (ShellExecute, through PowerShell's Start-Process) inherits none, so PowerShell starts
// cmd, which runs the server with its output in the log. `-PassThru` names cmd, which lives as long
// as the server does. What cmd runs is read from the environment (%OTEA_DAEMON_n%), which cmd
// expands once: a path with a % or a & in it reaches the server as it is.
async function detachOnWindows(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  logPath: string,
): Promise<Starting> {
  const words = [command, ...args];
  const named = Object.fromEntries(words.map((word, index) => [`OTEA_DAEMON_${index}`, word]));
  const quoted = words.map((_, index) => `"%OTEA_DAEMON_${index}%"`).join(' ');
  // cmd /s drops the outer pair of quotes and keeps the rest as typed.
  const line = `/d /s /c "${quoted} >>"%OTEA_DAEMON_LOG%" 2>&1"`;
  const cmd = systemProgram('cmd.exe').replaceAll("'", "''");
  const script = [
    `$p = Start-Process -FilePath '${cmd}' -ArgumentList '${line}' -WindowStyle Hidden -PassThru`,
    '[Console]::Out.Write($p.Id)',
    // With its start: its id alone may be another process's by the time it would be ended.
    "try { [Console]::Out.Write(' ' + ([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds()) } catch {}",
  ].join('\n');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const [wrapper, began] = await new Promise<[number, number | undefined]>((resolve, reject) => {
    const helper = spawn(
      powershellProgram(),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {
        cwd: tmpdir(),
        env: { ...env, ...named, OTEA_DAEMON_LOG: logPath },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
    let printed = '';
    let said = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      helper.kill();
    }, HELPER_TIMEOUT_MS);
    helper.stdout.on('data', (chunk) => {
      printed += String(chunk);
    });
    helper.stderr.on('data', (chunk) => {
      said += String(chunk);
    });
    helper.on('error', (error) => {
      clearTimeout(timer);
      reject(new HelperUnavailable(error.message));
    });
    helper.on('close', (code) => {
      clearTimeout(timer);
      const printedWrapper = startedWrapper(printed);
      if (printedWrapper) resolve(printedWrapper);
      else if (timedOut) {
        reject(new Error(`PowerShell did not start otea serve in ${HELPER_TIMEOUT_MS / 1000} s`));
      } else {
        const why = said.trim().split(/\r?\n/)[0] ?? '';
        reject(new HelperUnavailable(`PowerShell exited ${code}${why ? `: ${why}` : ''}`));
      }
    });
  });
  return {
    failed: () => undefined,
    ended: () => !processAlive(wrapper),
    kill: () =>
      endWrapper(wrapper, began, () => {
        spawnSync(systemProgram('taskkill.exe'), ['/PID', String(wrapper), '/T', '/F'], {
          windowsHide: true,
        });
      }),
  };
}

// The id and the start PowerShell printed for the process it started; undefined without an id.
export function startedWrapper(printed: string): [number, number | undefined] | undefined {
  const [pid = 0, started] = printed.trim().split(' ').map(Number);
  return Number.isInteger(pid) && pid > 0 ? [pid, started] : undefined;
}

// Ends the tree of the server that never answered, if it is still the one started. Says, for the
// failed start's message, what to do when that could not be told and nothing was ended.
export async function endWrapper(
  pid: number,
  began: number | undefined,
  force: () => void,
  processes: Processes = SYSTEM,
): Promise<string> {
  if ((await forceIfSame(pid, began, force, processes)) !== 'unsure') return '';
  return `; its process (pid ${pid}) was not ended, as Otea could not tell that it is still the same one: look with otea serve status; if it runs, run otea serve stop; otherwise end process ${pid} yourself`;
}

// Starts otea serve on its own, detached from the shell that ran this (a new session on
// Linux and macOS, a process of its own without a window on Windows), and resolves once it answers.
// It watches no owner, prints no sign-in link and opens no local network access (--daemon), and
// keeps serving after the terminal or the agent's session that started it is gone, until
// `stopServer`. Its output goes to the log in the home. Fails with the log's last lines when it
// ends before it answers.
async function startServer(
  home: string,
  { port, launch, warn }: StartOptions,
): Promise<Extract<ServerState, { kind: 'running' }>> {
  const args = [
    ...launch.args,
    'serve',
    '--no-owner',
    '--no-open',
    '--daemon',
    '--port',
    String(port),
  ];
  const env = { ...process.env, ...launch.env, OTEA_HOME: home };
  const logPath = prepareLog(home);
  let child: Starting;
  if (process.platform === 'win32') {
    try {
      child = await detachOnWindows(launch.command, args, env, logPath);
    } catch (error) {
      if (!(error instanceof HelperUnavailable)) {
        throw new Error(`Could not start otea serve: ${(error as Error).message}`);
      }
      warn(
        `${error.message}; started otea serve directly instead: a program reading this command's output may wait until the server ends`,
      );
      child = detach(launch.command, args, env, logPath);
    }
  } else {
    child = detach(launch.command, args, env, logPath);
  }
  const deadline = Date.now() + START_TIMEOUT_MS;
  for (;;) {
    const state = await inspectServer(home);
    if (state.kind === 'running') return state;
    const failed = child.failed();
    if (failed) throw new Error(`Could not start otea serve: ${failed.message}`);
    // Ended without serving: it failed (the log says why).
    if (child.ended()) {
      await pause(POLL_MS);
      const other = await inspectServer(home);
      if (other.kind === 'running') return other;
      const said = logTail(home);
      throw new Error(`otea serve ended before it answered${said ? `:\n${said}` : ''}`);
    }
    if (Date.now() > deadline) {
      const left = await child.kill();
      throw new Error(
        `otea serve did not answer in ${START_TIMEOUT_MS / 1000} s; its log is ${join(home, SERVE_LOG)}${left}`,
      );
    }
    await pause(POLL_MS);
  }
}

const LOCK_WAIT_MS = 90_000;
const LOCK_STALE_MS = 120_000;
const LOCK_UNWRITTEN_MS = 5_000;

// Runs `work` as the only start in this home: the lock file is made exclusively (wx), and one left
// by a process that ended, or by a start that took longer than any start can, is cleared.
async function withStartLock<T>(home: string, work: () => Promise<T>): Promise<T> {
  mkdirSync(home, { recursive: true });
  const path = join(home, START_LOCK);
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      writeFileSync(path, `${process.pid}\n`, { flag: 'wx' });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      let holder = 0;
      let age = 0;
      try {
        holder = Number.parseInt(readFileSync(path, 'utf8'), 10);
        age = Date.now() - statSync(path).mtimeMs;
      } catch {
        continue; // Released between the two reads.
      }
      // The file exists a moment before its owner's id is written into it: an empty one that young
      // is held, not left behind.
      const unwritten = !(holder > 0) && age < LOCK_UNWRITTEN_MS;
      const gone = holder > 0 && !processAlive(holder);
      if (!unwritten && (gone || !(holder > 0) || age > LOCK_STALE_MS)) {
        rmSync(path, { force: true });
        continue;
      }
      if (Date.now() > deadline) throw new Error(`Another otea serve start holds ${path}`);
      await pause(POLL_MS);
    }
  }
  try {
    return await work();
  } finally {
    rmSync(path, { force: true });
  }
}

// This home's server, started in the background when none runs. Two starts at once start one.
export async function ensureServer(
  home: string,
  options: StartOptions,
): Promise<{ state: Extract<ServerState, { kind: 'running' }>; started: boolean }> {
  return withStartLock(home, async () => {
    const state = await inspectServer(home);
    if (state.kind === 'running') return { state, started: false };
    if (state.kind === 'unresponsive') {
      throw new Error(unresponsiveText(state));
    }
    forgetStale(home, state);
    return { state: await startServer(home, options), started: true };
  });
}

const STOP_TIMEOUT_MS = 10_000;

// What ending a process asks of the system; a test gives its own table.
export type Processes = {
  alive: (pid: number) => boolean;
  // `sure`: read with more time, after a read that did not answer.
  startOf: (pid: number, sure?: boolean) => Promise<number | undefined>;
  signal: (pid: number, signal?: NodeJS.Signals) => void;
};

const SYSTEM: Processes = {
  alive: processAlive,
  // Linux says it in /proc, also where `ps` has no start (BusyBox) or there is no `ps`. Both reads of
  // an ending come from the same place.
  startOf: async (pid, sure) => {
    if (process.platform !== 'linux') return processStartAsync(pid, sure);
    try {
      return statStart(readFileSync(`/proc/${pid}/stat`, 'utf8'));
    } catch {
      return undefined;
    }
  },
  signal: (pid, signal) => {
    process.kill(pid, signal);
  },
};

// Runs `force` only on the very process that started at `began`, looked at again now: an id is
// another process's soon after the one that had it ended. `ended`: it is gone, or the id is another's;
// nothing was forced. `unsure`: a start could not be read, so nothing was forced either.
export async function forceIfSame(
  pid: number,
  began: number | undefined,
  force: () => void,
  processes: Processes = SYSTEM,
): Promise<'ended' | 'forced' | 'unsure'> {
  let now = await processes.startOf(pid);
  if (now === undefined && processes.alive(pid)) now = await processes.startOf(pid, true);
  if (!processes.alive(pid)) return 'ended';
  const identity = began === undefined ? 'unknown' : identityOf(now, began);
  if (identity === 'another') return 'ended';
  if (identity !== 'same') return 'unsure';
  force();
  return 'forced';
}

// `noted`: when the process under `pid` started, asked for while it was being identified.
// `gone`: it had ended before it was asked to, so nothing was stopped.
export async function endServerProcess(
  pid: number,
  home: string,
  processes: Processes = SYSTEM,
  timeoutMs = STOP_TIMEOUT_MS,
  noted: Promise<number | undefined> = processes.startOf(pid),
): Promise<'stopped' | 'gone'> {
  // Read before it is asked to end: afterwards there may be nothing to read, or another's.
  const began = await noted;
  // Looked at again just before, seconds may have passed and on Windows this request is already a
  // hard end. Only an id known to be another's is left alone.
  if (began !== undefined && identityOf(await processes.startOf(pid), began) === 'another') {
    removeServeFile(home, pid);
    return 'gone';
  }
  try {
    processes.signal(pid);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    // It ended by itself just now.
    removeServeFile(home, pid);
    return 'gone';
  }
  const deadline = Date.now() + timeoutMs;
  while (processes.alive(pid) && Date.now() < deadline) await pause(POLL_MS);
  if (processes.alive(pid)) {
    const force = () => {
      try {
        processes.signal(pid, 'SIGKILL');
      } catch {
        // It ended in between.
      }
    };
    const outcome = await forceIfSame(pid, began, force, processes);
    if (outcome === 'unsure') {
      throw new Error(
        `otea serve (pid ${pid}) did not end, and Otea could not tell that the process under that id is still the same one, so it was not forced: if it is, end process ${pid} yourself`,
      );
    }
    if (outcome === 'forced') {
      const forced = Date.now() + timeoutMs;
      while (processes.alive(pid) && Date.now() < forced) await pause(POLL_MS);
      // Still something under the id: it did not end, unless that is another process by now.
      const still = () => forceIfSame(pid, began, () => {}, processes);
      if (processes.alive(pid) && (await still()) !== 'ended') {
        throw new Error(`otea serve (pid ${pid}) did not end`);
      }
    }
  }
  removeServeFile(home, pid);
  return 'stopped';
}

// What is said of a server that had ended before anything was asked of it.
export const goneText = ({ pid, port }: Pick<ServeInfo, 'pid' | 'port'>): string =>
  `otea serve (pid ${pid}, port ${port}) had ended before it was asked to: nothing was stopped, and its record is removed`;

// Ends the server by its process id once it is known to be this home's, and forgets its record (a
// killed server cannot: Windows ends it outright). One that shows no proof of it (an older Otea, a
// busy one) is ended when the record names it and its command line is an otea serve of an install of
// Otea (serve-process.ts). A process that runs no `serve` at all is no server: only its record is
// forgotten, and it is not touched. Anything else alive keeps its record, and is named.
export async function stopServer(
  home: string,
  main: string,
): Promise<{ stopped: ServeInfo } | { gone: ServeInfo } | { stale: ServeInfo } | undefined> {
  // When the process recorded started, read beside the look at it rather than after: the id is noted
  // with its start before anything is ended, and no stop waits for it on its own.
  const record = readServeFile(home);
  const early = record && SYSTEM.startOf(record.pid);
  const end = (pid: number) =>
    endServerProcess(pid, home, SYSTEM, STOP_TIMEOUT_MS, pid === record?.pid ? early : undefined);
  const state = await inspectServer(home);
  if (state.kind === 'none') return undefined;
  if (state.kind === 'running') {
    const served = { pid: state.pid, port: state.port };
    return (await end(state.pid)) === 'gone' ? { gone: served } : { stopped: served };
  }
  const { info } = state;
  if (state.kind === 'stale' && state.ended) {
    forgetStale(home, state);
    return { stale: info };
  }
  const line = processCommand(info.pid);
  const verdict = line === undefined ? 'maybe' : serveCommand(line, main);
  if (verdict === 'no') {
    removeServeFile(home, info.pid);
    return { stale: info };
  }
  // `stale` here: what answers on its port is not it, so it may be another home's.
  if (verdict === 'ours' && state.kind === 'unresponsive') {
    return (await end(info.pid)) === 'gone' ? { gone: info } : { stopped: info };
  }
  throw new Error(
    `The process this home records as its otea serve (pid ${info.pid}, port ${info.port}) is running, and Otea could not confirm it is that server: nothing was ended and its record is kept. If it is yours, end process ${info.pid} yourself; if it is no Otea server, delete ${join(home, SERVE_FILE)}`,
  );
}
