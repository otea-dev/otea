import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { constants, setPriority } from 'node:os';
import { StringDecoder } from 'node:string_decoder';
import { identityOf, systemProgram } from './process-start.ts';

// Runs one command of the project's, or of git, and answers with what it printed and how it ended,
// whatever it does: it never waits for input (standard input is closed), never keeps more than a
// bounded part of what it prints (the first lines and the last, with the number left out between),
// never runs past its time, and when the time is up it ends the whole tree it started, not only the
// shell that started it (on Windows a shell's children outlive it: `taskkill /T`; elsewhere the
// command is the leader of its own group and the group is signalled). It never throws: a command that
// cannot even start answers with `started: false` and why.
//
// No process of a project's command survives the one that started it, on any system and however that
// one ends: a signal (the harness' time limit, Ctrl-C) ends the tree before the process goes, and a
// process that is killed with no chance to say anything (SIGKILL, a crash) leaves a watchdog behind
// that sees its parent gone and ends the tree: the command runs under it (`WATCHDOG`).

export type Ran = {
  started: boolean;
  // The exit code; null when a signal or the time ended it, or when it never started.
  code: number | null;
  timedOut: boolean;
  // What it printed (stdout and stderr in the order they came), shaped by `shape`.
  output: string;
  // How many lines it printed in all and how many were left out of `output`.
  lines: number;
  omitted: number;
  ms: number;
  pid: number | undefined;
  // Why it could not start (the system's words).
  error?: string;
};

export type RunOptions = {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
  // The line is the person's own, run by the platform's shell; else `file` and `args` run as they are.
  shell?: boolean;
  // Lines kept from the start and from the end of what it printed.
  head?: number;
  tail?: number;
  // The most characters kept, in all (a line longer than this is cut).
  maxChars?: number;
  // Below normal priority, it and what it starts: a command that holds a turn of the computer.
  low?: boolean;
};

const LONGEST_LINE = 2_000;
// After the command ended, how long the pipes it left to others get to close before they are cut.
const PIPE_GRACE_MS = 2_000;

// Characters that are no text anybody reads and some that mislead: the controls (but the line end, the
// tab and the return), and the ones that change how text is drawn or hide it (the bidirectional
// controls, zero-width characters, the byte order mark).
const dropped = (code: number): boolean =>
  (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
  (code >= 0x7f && code <= 0x9f) ||
  code === 0x061c ||
  code === 0x180e ||
  (code >= 0x200b && code <= 0x200f) ||
  (code >= 0x2028 && code <= 0x202e) ||
  (code >= 0x2060 && code <= 0x206f) ||
  code === 0xfeff;

// Takes every control sequence out of what a command prints, however the text was cut into chunks:
// colour and cursor sequences (CSI), operating-system commands such as a title or a clipboard write
// (OSC, ended by BEL or ST), the device and application strings (DCS, SOS, PM, APC), the two-character
// escapes, and the controls themselves. It keeps its state between chunks, so an escape split in two
// is taken out whole, never half.
const LONGEST_SEQUENCE = 8_192;

type Mode = 'text' | 'esc' | 'inter' | 'csi' | 'string' | 'stringEsc';

export class Sanitizer {
  private mode: Mode = 'text';
  private length = 0;

  push(text: string): string {
    let out = '';
    for (const ch of text) {
      const code = ch.codePointAt(0) ?? 0;
      switch (this.mode) {
        case 'text':
          if (code === 0x1b) this.mode = 'esc';
          else if (code === 0x9b) this.begin('csi');
          else if (
            code === 0x9d ||
            code === 0x90 ||
            code === 0x98 ||
            code === 0x9e ||
            code === 0x9f
          )
            this.begin('string');
          else if (!dropped(code)) out += ch;
          break;
        case 'esc':
          if (ch === '[') this.begin('csi');
          else if (ch === ']' || ch === 'P' || ch === 'X' || ch === '^' || ch === '_')
            this.begin('string');
          else if (code >= 0x20 && code <= 0x2f) this.mode = 'inter';
          else this.mode = 'text';
          break;
        case 'inter':
          // An escape with intermediate bytes (a character set) ends with one final byte.
          if (!(code >= 0x20 && code <= 0x2f)) this.mode = 'text';
          break;
        case 'csi':
          if (code >= 0x40 && code <= 0x7e) this.mode = 'text';
          else if (++this.length > 64) this.mode = 'text';
          break;
        case 'string':
          if (code === 0x07 || code === 0x9c) this.mode = 'text';
          else if (code === 0x1b) this.mode = 'stringEsc';
          else if (++this.length > LONGEST_SEQUENCE) this.mode = 'text';
          break;
        case 'stringEsc':
          // ESC \ ends it; any other escape begins another sequence.
          if (ch === '\\') this.mode = 'text';
          else {
            this.mode = 'esc';
            out += this.pushOne(ch);
          }
          break;
      }
    }
    return out;
  }

  private pushOne(ch: string): string {
    return this.push(ch);
  }

  private begin(mode: 'csi' | 'string'): void {
    this.mode = mode;
    this.length = 0;
  }
}

type Kill = (pid: number, signal: NodeJS.Signals) => void;
const systemKill: Kill = (pid, signal) => process.kill(pid, signal);

// Ends `child` and everything it started. `taskkill`: the program Windows does it with.
export function endTree(
  child: Pick<ChildProcess, 'pid' | 'kill'>,
  kill: Kill = systemKill,
  platform: NodeJS.Platform = process.platform,
  taskkill = 'taskkill',
): void {
  const { pid } = child;
  if (pid === undefined) return;
  const byHandle = () => {
    // A watchdog ended alone would leave its command with nobody to end it.
    if (!watchdogs.has(child)) child.kill();
  };
  endTreeOf(pid, byHandle, kill, platform, taskkill);
}

const watchdogs = new WeakSet<object>();

// endTree for a process known by its id and start time, with no handle of it. The id may be another
// process's by the time taskkill has failed: ended by id then only while it is still the one noted.
export function endNoted(
  pid: number,
  started: number,
  startOf: (pid: number) => number | undefined,
): void {
  const still = () => identityOf(startOf(pid), started) === 'same';
  endTree({ pid, kill: () => still() && process.kill(pid) });
}

// How often, and for how long at most, a group just ended is signalled again on macOS.
const AGAIN_MS = 5;
const AGAIN_FOR_MS = 500;

// macOS can miss a process that is being started while the signals go out, so the group is signalled
// again until none of it is left (the desktop app's endTree does the same, desktop/src/terminal.ts).
// Here it waits in place: it also runs as this process exits, when no timer would. Only macOS: there
// a group of processes already ended takes no signal, elsewhere it does until they are waited for,
// which cannot happen while this waits.
function endStragglers(pid: number, kill: Kill): void {
  const still = new Int32Array(new SharedArrayBuffer(4));
  const until = Date.now() + AGAIN_FOR_MS;
  while (Date.now() < until) {
    Atomics.wait(still, 0, 0, AGAIN_MS);
    try {
      kill(-pid, 'SIGKILL');
    } catch {
      return;
    }
  }
}

// What taskkill exits with when no process has the id: there is nothing to end.
const NO_SUCH_PROCESS = 128;

function endTreeOf(
  pid: number,
  fallback: () => void,
  kill: Kill,
  platform: NodeJS.Platform,
  taskkill: string,
): void {
  if (platform === 'win32') {
    // Synchronous: it is also what ends the tree of a process that is about to exit. It does not
    // throw when taskkill fails, cannot be run or takes too long: its answer says so.
    const { status } = spawnSync(taskkill, ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 10_000,
    });
    if (status !== 0 && status !== NO_SUCH_PROCESS) {
      try {
        fallback();
      } catch {
        // Ended meanwhile.
      }
    }
    return;
  }
  try {
    kill(-pid, 'SIGKILL');
  } catch {
    try {
      kill(pid, 'SIGKILL');
    } catch {
      fallback();
    }
    return;
  }
  if (platform === 'darwin') endStragglers(pid, kill);
}

// The part of a watchdog that ends the command's tree (`child`), and does so once `parent` is gone.
// `taskkill`: the expression for the program Windows does it with.
const watching = (taskkill: string): string => `
const endAll = () => {
  try {
    // The command's tree, not this one: taskkill is this process' child and would end itself half way.
    if (win) spawnSync(${taskkill}, ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else {
      // This signal ends the watchdog too, so on macOS, which can miss a process being started,
      // a shell outside the group signals it again until none is left (see endStragglers).
      if (process.platform === 'darwin') spawn('/bin/sh', ['-c', 'i=0; while [ "$i" -lt 50 ]; do sleep 0.01; kill -9 -- -' + process.pid + ' 2>/dev/null || exit 0; i=$((i+1)); done'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      process.kill(-process.pid, 'SIGKILL');
    }
  } catch {}
  process.exit(1);
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; } };
const watch = setInterval(() => { if (!alive(parent)) endAll(); }, 400);
`;

// What stands between a project's command and the process that started it: it runs the command, and
// ends its whole tree when it ends, when it is told to, and when its parent is gone (a parent that
// was killed with no chance to end anything). It is the leader of the group the parent ends.
const WATCHDOG = `
const { spawn, spawnSync } = require('node:child_process');
const parent = Number(process.argv[1]);
const line = process.argv[2];
const win = process.platform === 'win32';
const env = { ...process.env };
// Under the desktop app the watchdog runs as plain node by a variable the command must not inherit.
if (env.OTEA_WATCHDOG_ELECTRON) { delete env.ELECTRON_RUN_AS_NODE; delete env.OTEA_WATCHDOG_ELECTRON; }
const child = spawn(line, { shell: true, env, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
${watching("'taskkill'")}
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, endAll);
child.on('error', (e) => { console.error(String(e && e.message || e)); process.exit(127); });
child.on('exit', (code, signal) => { clearInterval(watch); process.exit(code === null ? (signal ? 128 : 1) : code); });
`;

// The same for a command of `otea run`: no shell, the arguments as they are, this process's own input
// and output, and its own exit. Signals are the command's to answer: they are passed to its group,
// and this process waits for it to end. A program that dies of a signal is followed by this one.
const RUN_WATCHDOG = `
const { spawn, spawnSync } = require('node:child_process');
const { constants } = require('node:os');
const [starter, taskkill, electron, verbatim, name, file, ...args] = process.argv.slice(1);
const parent = Number(starter);
const win = process.platform === 'win32';
// '' outside the desktop app; else '-' where the command had no ELECTRON_RUN_AS_NODE, or '=' and it.
let env;
if (electron !== '') {
  env = { ...process.env };
  if (electron === '-') delete env.ELECTRON_RUN_AS_NODE;
  else env.ELECTRON_RUN_AS_NODE = electron.slice(1);
}
const failed = (e) => {
  console.error('"' + name + '" could not be started (' + (e && e.code) + ')');
  process.exit(e && e.code === 'ENOENT' ? 127 : 126);
};
let child;
try {
  child = spawn(file, args, { env, stdio: 'inherit', windowsHide: true, windowsVerbatimArguments: verbatim === '1' });
} catch (error) {
  failed(error);
}
${watching('taskkill')}
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(signal, () => {});
child.on('error', failed);
child.on('exit', (code, signal) => {
  clearInterval(watch);
  if (code !== null) process.exit(code);
  process.removeAllListeners(signal);
  process.kill(process.pid, signal);
  setTimeout(() => process.exit(128 + (constants.signals[signal] || 0)), 1000);
});
`;

// Starts a command that has this process's input and output under a watchdog of its own, which ends
// its tree once this process is gone, however it goes. The watchdog is apart from this process's
// group and console: a signal reaches the command only when it is passed to the watchdog's group, so
// this is for a command whose input and output are no terminal.
export function spawnWatched(
  file: string,
  args: readonly string[],
  {
    cwd,
    env,
    name,
    verbatim = false,
    electron = process.versions.electron !== undefined,
  }: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    // The program as an error names it.
    name: string;
    verbatim?: boolean;
    electron?: boolean;
  },
): ChildProcess {
  const own = env.ELECTRON_RUN_AS_NODE;
  const child = spawn(
    process.execPath,
    [
      '-e',
      RUN_WATCHDOG,
      '--',
      String(process.pid),
      process.platform === 'win32' ? systemProgram('taskkill.exe') : '',
      electron ? (own === undefined ? '-' : `=${own}`) : '',
      verbatim ? '1' : '',
      name,
      file,
      ...args,
    ],
    {
      cwd,
      env: electron ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env,
      // As the other: on Windows the system would end it with this process, before it ends the tree.
      detached: true,
      windowsHide: true,
      stdio: 'inherit',
    },
  );
  watchdogs.add(child);
  return child;
}

// The commands that run now, so that a signal ends them before the process goes.
const live = new Set<ChildProcess>();
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
let guarding = false;
const endAllLive = () => {
  for (const child of live) endTree(child);
};
const onSignal = (signal: NodeJS.Signals) => {
  endAllLive();
  // The signal goes on to whoever else would have had it: the default is to end the process.
  for (const each of SIGNALS) process.removeListener(each, onSignal);
  guarding = false;
  process.kill(process.pid, signal);
};

function track(child: ChildProcess): void {
  live.add(child);
  if (guarding) return;
  guarding = true;
  for (const each of SIGNALS) process.on(each, onSignal);
  process.once('exit', endAllLive);
}

function release(child: ChildProcess): void {
  live.delete(child);
  if (live.size > 0 || !guarding) return;
  for (const each of SIGNALS) process.removeListener(each, onSignal);
  process.removeListener('exit', endAllLive);
  guarding = false;
}

// What a command printed, kept bounded: the first `head` lines, the last `tail` lines, how many
// lines it was in all.
class Shaped {
  private readonly first: string[] = [];
  private readonly last: string[] = [];
  private partial = '';
  total = 0;
  private readonly head: number;
  private readonly tail: number;
  constructor(head: number, tail: number) {
    this.head = head;
    this.tail = tail;
  }

  private line(text: string): void {
    this.total++;
    const cut = text.length > LONGEST_LINE ? `${text.slice(0, LONGEST_LINE)}…` : text;
    if (this.first.length < this.head) this.first.push(cut);
    else {
      this.last.push(cut);
      if (this.last.length > this.tail) this.last.shift();
    }
  }

  add(chunk: string): void {
    const text = this.partial + chunk;
    const parts = text.split(/\r\n|\n|\r/);
    this.partial = parts.pop() ?? '';
    // A line that never ends is cut where it is, never kept whole in memory.
    if (this.partial.length > LONGEST_LINE * 4) {
      this.line(this.partial);
      this.partial = '';
    }
    for (const part of parts) this.line(part);
  }

  done(maxChars: number): { output: string; lines: number; omitted: number } {
    if (this.partial !== '') {
      this.line(this.partial);
      this.partial = '';
    }
    const omitted = this.total - this.first.length - this.last.length;
    const lines = [
      ...this.first,
      ...(omitted > 0 ? [`(${omitted} lines omitted)`] : []),
      ...this.last,
    ];
    let output = lines.join('\n');
    if (output.length > maxChars)
      output = `${output.slice(0, maxChars)}\n(cut at ${maxChars} characters)`;
    return { output, lines: this.total, omitted };
  }
}

export function runTree(
  commandOrFile: string,
  args: readonly string[],
  options: RunOptions,
): Promise<Ran> {
  const { cwd, env, timeoutMs, shell = false } = options;
  const shaped = new Shaped(options.head ?? 200, options.tail ?? 800);
  const started = Date.now();
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child =
        shell && args.length === 0
          ? // The project's own command line: run by the platform's shell under the watchdog.
            spawn(process.execPath, ['-e', WATCHDOG, String(process.pid), commandOrFile], {
              cwd,
              env: process.versions.electron
                ? {
                    ...(env ?? process.env),
                    ELECTRON_RUN_AS_NODE: '1',
                    OTEA_WATCHDOG_ELECTRON: '1',
                  }
                : env,
              // Detached everywhere: on Windows a child that is not is ended by the system with its
              // parent, before it could end the tree its parent never will (only its own children
              // are in the job; what they start is not).
              detached: true,
              windowsHide: true,
              stdio: ['ignore', 'pipe', 'pipe'],
            })
          : spawn(commandOrFile, [...args], {
              cwd,
              env,
              detached: process.platform !== 'win32',
              windowsHide: true,
              stdio: ['ignore', 'pipe', 'pipe'],
            });
    } catch (error) {
      resolve({
        started: false,
        code: null,
        timedOut: false,
        output: '',
        lines: 0,
        omitted: 0,
        ms: 0,
        pid: undefined,
        error: String((error as Error).message ?? error),
      });
      return;
    }
    if (shell && args.length === 0) watchdogs.add(child);
    track(child);
    if (options.low && child.pid !== undefined) {
      try {
        // Right after the start, before it starts anything of its own, which inherits it.
        setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        // It ended already, or the system will not: it runs as it is.
      }
    }
    let timedOut = false;
    let settled = false;
    let exitCode: number | null = null;
    let failed: string | undefined;
    let pipes: NodeJS.Timeout | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
      release(child);
      clearTimeout(clock);
      if (pipes) clearTimeout(pipes);
      const { output, lines, omitted } = shaped.done(options.maxChars ?? 1_000_000);
      resolve({
        started: failed === undefined,
        code: exitCode,
        timedOut,
        output,
        lines,
        omitted,
        ms: Date.now() - started,
        pid: child.pid,
        ...(failed === undefined ? {} : { error: failed }),
      });
    };
    const clock = setTimeout(() => {
      timedOut = true;
      endTree(child);
      // The pipes of what it started close with the tree; if they do not, the answer goes anyway.
      pipes = setTimeout(finish, PIPE_GRACE_MS);
    }, timeoutMs);
    // Each stream is decoded and cleaned on its own: a character or an escape cut between two chunks
    // is whole again when the next one comes.
    const take = () => {
      const decoder = new StringDecoder('utf8');
      const clean = new Sanitizer();
      return (chunk: Buffer) => shaped.add(clean.push(decoder.write(chunk)));
    };
    child.stdout?.on('data', take());
    child.stderr?.on('data', take());
    child.on('error', (error) => {
      failed = String(error.message ?? error);
      finish();
    });
    child.on('exit', (code) => {
      exitCode = code;
      // What it started and left running may hold the pipes: they get a moment, then the tree goes.
      if (pipes) clearTimeout(pipes);
      pipes = setTimeout(() => {
        endTree(child);
        finish();
      }, PIPE_GRACE_MS);
    });
    child.on('close', (code) => {
      if (exitCode === null) exitCode = code;
      finish();
    });
  });
}
