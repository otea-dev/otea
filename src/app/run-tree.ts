import { type ChildProcess, spawn } from 'node:child_process';

// Runs one command of the project's, or of git, and answers with what it printed and how it ended,
// whatever it does: it never waits for input (standard input is closed), never keeps more than a
// bounded part of what it prints (the first lines and the last, with the number left out between),
// never runs past its time, and when the time is up it ends the whole tree it started, not only the
// shell that started it (on Windows a shell's children outlive it: `taskkill /T`; elsewhere the
// command is the leader of its own group and the group is signalled). It never throws: a command that
// cannot even start answers with `started: false` and why.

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
};

// ANSI colour and cursor sequences are text nobody reads.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the escape that starts one
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const LONGEST_LINE = 2_000;
// After the command ended, how long the pipes it left to others get to close before they are cut.
const PIPE_GRACE_MS = 2_000;

// Ends `child` and everything it started.
export function endTree(child: Pick<ChildProcess, 'pid' | 'kill'>): void {
  const { pid } = child;
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      child.kill();
    }
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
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
          ? spawn(commandOrFile, {
              cwd,
              env,
              shell: true,
              detached: process.platform !== 'win32',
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
    let timedOut = false;
    let settled = false;
    let exitCode: number | null = null;
    let failed: string | undefined;
    let pipes: NodeJS.Timeout | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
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
    const take = (chunk: Buffer) => shaped.add(chunk.toString('utf8').replace(ANSI, ''));
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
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
