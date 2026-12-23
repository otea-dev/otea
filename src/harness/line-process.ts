import { type ChildProcess, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { endTree, Sanitizer } from '../app/run-tree.ts';
import { readRaw } from '../cli/listing.ts';
import { type ProcessRow, readProcessTable } from '../cli/owner.ts';
import { dismissGuard, startGuard } from './guard.ts';

// One harness program that speaks one JSON object per line on its stdin and stdout. It is started
// with no shell, so the process noted is the program's own, and neither it nor anything it started
// outlives the server that holds it: one left alone goes on spending. A server that ends with no
// chance to do it leaves that to the guard (guard.ts).

export type LineProcess = {
  // 0 when it never started.
  pid: number;
  write(message: unknown): void;
  // Ends the program and everything below it, and waits until it has gone.
  end(): Promise<void>;
};

export type LineProcessInput = {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  onLine: (line: Record<string, unknown>) => void;
  // Once, when it has gone or never started. `said` is the end of what it wrote to stderr.
  onEnd: (end: { missing: boolean; code: number | null; said: string }) => void;
};

// After it exits, how long a child of its own may hold the pipes before the end is told anyway.
const PIPE_GRACE_MS = 1_000;
// How long it has to end by itself once its input is closed.
const CLOSE_GRACE_MS = 1_000;
const LISTING_MS = 10_000;
const win = process.platform === 'win32';
const END_WAIT_MS = 10_000;
const KEPT_ERRORS = 4_000;

const alive = new Set<ChildProcess>();
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
let guarding = false;

// Ended because the server is on its way out: their guard stays, for what endTree does not reach (a
// command in a group of its own).
const leftToGuard = new WeakSet<ChildProcess>();

const endAll = () => {
  for (const child of alive) {
    leftToGuard.add(child);
    endTree(child);
  }
};

// A signal ends the programs first. Whoever else listens decides what the process does; with nobody
// else, the signal is sent again so that its default (ending) still happens.
const onSignal = (signal: NodeJS.Signals) => {
  endAll();
  if (process.listenerCount(signal) > 1) return;
  process.removeListener(signal, onSignal);
  process.kill(process.pid, signal);
};

function track(child: ChildProcess): void {
  alive.add(child);
  if (guarding) return;
  guarding = true;
  process.on('exit', endAll);
  for (const signal of SIGNALS) process.on(signal, onSignal);
}

function release(child: ChildProcess): void {
  alive.delete(child);
  if (alive.size > 0 || !guarding) return;
  guarding = false;
  process.removeListener('exit', endAll);
  for (const signal of SIGNALS) process.removeListener(signal, onSignal);
}

// The system's processes, read once for all who ask while a reading is under way.
let waiting: Promise<ProcessRow[]> | undefined;
let reading: Promise<unknown> = Promise.resolve();
const processes = (): Promise<ProcessRow[]> => {
  waiting ??= reading.then(() => {
    waiting = undefined;
    const read = readRaw(AbortSignal.timeout(LISTING_MS)).then(
      (raw) => (raw ? readProcessTable(raw.out) : []),
      () => [],
    );
    reading = read;
    return read;
  });
  return waiting;
};

// Everything below `root`, by who started each: a group of its own does not hide a process, and
// Windows still names a parent that has gone. `since`: when the program started; an older process is
// another's, and so is what a later holder of its id started (`gone`: when the program ended).
function below(rows: ProcessRow[], root: number, since: number, gone?: number): number[] {
  const holder = rows.find((each) => each.pid === root)?.started ?? 0;
  const later = gone !== undefined && holder > gone ? holder : Number.POSITIVE_INFINITY;
  const found = [root];
  for (const parent of found)
    for (const { pid, parent: of, started = since } of rows)
      if (of === parent && !found.includes(pid) && started >= since)
        if (parent !== root || started < later) found.push(pid);
  return found.slice(1);
}

const kill = (pids: number[]) => {
  for (const pid of pids)
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Gone already.
    }
};

export function lineProcess(input: LineProcessInput): LineProcess {
  let child: ChildProcess;
  const since = Date.now() - 1_000;
  try {
    child = spawn(input.command, input.args, {
      cwd: input.cwd,
      env: input.env,
      shell: false,
      windowsHide: true,
      // Its own process group, so that ending it ends what it started too.
      detached: !win,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    queueMicrotask(() =>
      input.onEnd({ missing: false, code: null, said: (error as Error).message }),
    );
    return { pid: 0, write: () => {}, end: async () => {} };
  }
  track(child);
  const guard = child.pid ? startGuard(child.pid, since) : undefined;

  let errors = '';
  const clean = new Sanitizer();
  const errorText = new StringDecoder('utf8');
  child.stderr?.on('data', (data: Buffer) => {
    errors = `${errors}${clean.push(errorText.write(data))}`.slice(-KEPT_ERRORS);
  });
  // A program that closed its input or ended: what is written then is lost, and the end says why.
  child.stdin?.on('error', () => {});

  // Split on line ends by hand: readline also splits on U+2028, which JSON may carry inside a string.
  const text = new StringDecoder('utf8');
  let rest = '';
  child.stdout?.on('data', (data: Buffer) => {
    const chunk = text.write(data);
    if (!chunk.includes('\n')) {
      rest += chunk;
      return;
    }
    const parts = `${rest}${chunk}`.split('\n');
    rest = parts.pop() ?? '';
    for (const part of parts) {
      let line: unknown;
      try {
        line = JSON.parse(part);
      } catch {
        continue; // Not ours: a program may print a notice.
      }
      if (line !== null && typeof line === 'object') input.onLine(line as Record<string, unknown>);
    }
  });

  let told = false;
  let code: number | null = null;
  let pipes: NodeJS.Timeout | undefined;
  let gone: () => void = () => {};
  const ended = new Promise<void>((done) => {
    gone = done;
  });
  const tell = (missing: boolean, why: string) => {
    if (told) return;
    told = true;
    if (pipes) clearTimeout(pipes);
    child.stdout?.destroy();
    child.stderr?.destroy();
    release(child);
    gone();
    input.onEnd({ missing, code, said: why });
  };
  child.on('error', (error: NodeJS.ErrnoException) => {
    tell(error.code === 'ENOENT', error.message);
  });
  // Ends what is left below it. On macOS and Linux an orphan no longer says whose it was: there only
  // its group, and what was listed while it lived (`before`), can be found.
  let swept: Promise<void> | undefined;
  let exitedAt: number | undefined;
  const sweep = (before: number[]) => {
    swept ??= (async () => {
      // On Windows the tree of a process that has gone cannot be walked, and its id may be
      // another's by now: what it left is found in the listing.
      if (!win) endTree(child);
      kill(before);
      if (win && child.pid) kill(below(await processes(), child.pid, since, exitedAt));
      if (!leftToGuard.has(child)) dismissGuard(guard);
    })();
    return swept;
  };

  const exited = new Promise<void>((done) => child.once('exit', () => done()));
  let ending: Promise<void> | undefined;
  child.on('exit', (exit) => {
    code = exit;
    exitedAt = Date.now();
    // It ended by itself: what it left running goes with it.
    if (!ending) void sweep([]);
    pipes = setTimeout(() => tell(false, errors.trim()), PIPE_GRACE_MS);
  });
  child.on('close', (exit) => {
    code ??= exit;
    tell(false, errors.trim());
  });

  return {
    pid: child.pid ?? 0,
    write(message) {
      if (child.stdin?.writable) child.stdin.write(`${JSON.stringify(message)}\n`);
    },
    end() {
      ending ??= (async () => {
        if (told) return swept;
        const alive = () => child.exitCode === null && child.signalCode === null;
        const before =
          !win && child.pid && alive() ? below(await processes(), child.pid, since) : [];
        // Asked first, so that it ends in order; then whatever is left is ended.
        child.stdin?.end();
        let grace: NodeJS.Timeout | undefined;
        await Promise.race([
          exited,
          new Promise((done) => {
            grace = setTimeout(done, CLOSE_GRACE_MS);
          }),
        ]);
        clearTimeout(grace);
        // While it lives, Windows walks its tree by itself.
        if (alive()) endTree(child);
        const wait = setTimeout(() => tell(false, errors.trim()), END_WAIT_MS);
        await ended;
        clearTimeout(wait);
        await sweep(before);
      })();
      return ending;
    },
  };
}
