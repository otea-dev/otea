import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, win32 } from 'node:path';
import { promisify } from 'node:util';

// The system's own programs that tell what runs, by their own path and never through the caller's
// PATH: a process sets its own environment, so a fake `ps` or `powershell.exe` first on it (or in the
// folder the program runs from, where Windows looks first) would hand Otea a table of its making, a
// command «under the session», or on macOS a harness marked a zombie, which is then unbound.

let windows: string | undefined;

// The Windows folder as the kernel names it (\\?\GLOBALROOT\SystemRoot is its own link to it): no
// variable of the caller's says where it is.
export function windowsFolder(): string {
  if (windows === undefined) {
    try {
      windows = realpathSync.native('\\\\?\\GLOBALROOT\\SystemRoot');
    } catch {
      windows = 'C:\\Windows';
    }
  }
  return windows;
}

// One of Windows' own programs, by its whole path.
export const systemProgram = (...names: string[]) =>
  win32.join(windowsFolder(), 'System32', ...names);

// Windows PowerShell, from the system folder.
export const powershellProgram = (): string =>
  systemProgram('WindowsPowerShell', 'v1.0', 'powershell.exe');

// Where the system keeps `ps`: macOS and the BSDs in /bin, Linux (procps, busybox) in /bin or /usr/bin.
const PS_PROGRAMS = ['/bin/ps', '/usr/bin/ps'];

// The system's `ps`; undefined when there is none at the places the system keeps it (a container
// without procps): Otea then cannot read the processes, and says so.
export function psProgram(): string | undefined {
  return PS_PROGRAMS.find((path) => existsSync(path));
}

// When a process started (epoch ms), as the system says it, or undefined when it cannot be read.
// A harness session noted for an agent keeps its id and its start time; a process id handed out again
// (Windows does so within seconds) has another start time, so the pair says whether the process that
// runs now is the one that was noted.
export type StartProbe = (pid: number) => number | undefined;

// .NET says it for the person's own processes without asking WMI, which answers one query at a time
// for the whole computer and takes seconds on a busy one. WMI is asked for one .NET may not open
// (another user's), with its module named by the system's own folder, not found through
// PSModulePath, which the caller sets.
export const windowsStart = (pid: number): string => {
  const id = Math.trunc(pid);
  return `try { ([DateTimeOffset][Diagnostics.Process]::GetProcessById(${id}).get_StartTime()).ToUnixTimeMilliseconds() } catch { Import-Module "$PSHOME\\Modules\\CimCmdlets\\CimCmdlets.psd1"; ([DateTimeOffset](CimCmdlets\\Get-CimInstance Win32_Process -Filter 'ProcessId=${id}' -Property CreationDate).CreationDate).ToUnixTimeMilliseconds() }`;
};

// What `ps` is run with: without the caller's COLUMNS, which cuts its lines to that width (the calls
// that print a command line ask for unlimited width too, -ww, where ps knows it).
export function psEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const { COLUMNS: _width, ...env } = process.env;
  return { ...env, ...extra };
}

// macOS prints `lstart` in the person's language («vie 18 dic …»), which no date reads: it is asked
// for in the neutral one. And in UTC, so that two starts keep their order whatever the local time
// does (the change to and from summer time).
export const DATES = { LC_ALL: 'C', TZ: 'UTC0' };
export const neutralDates = (): NodeJS.ProcessEnv => psEnv(DATES);

// A `ps lstart` asked so, as epoch ms.
export const lstartMs = (out: string): number => Date.parse(`${out.trim()} UTC`);

// How long a read may take: a look of the desk's waits briefly, the one that decides who holds a name
// waits as long as a busy machine needs (a PowerShell answered after 20 s on a busy runner).
const SHORT_READ_MS = process.platform === 'win32' ? 5000 : 2000;
const SURE_READ_MS = process.platform === 'win32' ? 20_000 : 10_000;

// What Linux itself says, for a start that does not move with the clock.
export type Proc = {
  stat: (pid: number) => string | undefined;
  // The id of this boot.
  boot: () => string | undefined;
  // When the system booted (epoch s): the clock as it is now, less the time since the boot.
  btime: () => number | undefined;
};

const read = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
};

const PROC: Proc = {
  stat: (pid) => read(`/proc/${pid}/stat`),
  boot: () => read('/proc/sys/kernel/random/boot_id')?.trim(),
  btime: () => {
    const at = /^btime (\d+)/m.exec(read('/proc/stat') ?? '')?.[1];
    return at === undefined ? undefined : Number(at);
  },
};

// Kept in the Otea home (app/home.ts says where), so every process of it reads one boot time.
const bootFile = (): string =>
  join(
    process.env.OTEA_HOME ? resolve(process.env.OTEA_HOME) : join(homedir(), '.otea'),
    'boot.json',
  );

// The boot time (epoch ms) as first read in this boot.
function bootedAt(boot: string, proc: Proc, file: string): number | undefined {
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as { boot?: unknown; at?: unknown };
    if (kept.boot === boot && typeof kept.at === 'number') return kept.at;
  } catch {
    // None kept yet.
  }
  const btime = proc.btime();
  if (btime === undefined) return undefined;
  const at = btime * 1000;
  try {
    const temp = `${file}.${process.pid}`;
    writeFileSync(temp, JSON.stringify({ boot, at }), { mode: 0o600 });
    renameSync(temp, file);
  } catch {
    // No Otea home yet, or one that cannot be written: this read's boot time.
  }
  return at;
}

// When a process started (epoch ms, to the second, as `ps lstart` says it, which is how older rows
// were noted): field 22 of its stat after the boot time of this boot, whatever the clock did since.
export function startFromProc(pid: number, proc: Proc, file: string): number | undefined {
  const line = proc.stat(pid);
  const since = line === undefined ? undefined : statStart(line);
  const boot = proc.boot();
  if (since === undefined || !boot) return undefined;
  const at = bootedAt(boot, proc, file);
  return at === undefined ? undefined : Math.floor((at + since) / 1000) * 1000;
}

const linuxStart = (pid: number): number | undefined =>
  process.platform === 'linux' ? startFromProc(pid, PROC, bootFile()) : undefined;

// The starts of the processes a `ps` table names (its first column), as lines `withStarts` reads
// (cli/owner.ts); undefined where /proc says none.
export function linuxStarts(table: string): string | undefined {
  const lines = table.split('\n').flatMap((row) => {
    const pid = Number(/^\s*(\d+)/.exec(row)?.[1]);
    const at = pid > 0 ? linuxStart(pid) : undefined;
    return at === undefined ? [] : [`${pid} ${new Date(at).toISOString()}`];
  });
  return lines.length > 0 ? lines.join('\n') : undefined;
}

function readStart(pid: number, timeoutMs: number = SHORT_READ_MS): number | undefined {
  const own = linuxStart(pid);
  if (own !== undefined) return own;
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        powershellProgram(),
        ['-NoProfile', '-NonInteractive', '-Command', windowsStart(pid)],
        {
          encoding: 'utf8',
          timeout: timeoutMs,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
        },
      );
      const at = Number(out.trim());
      return Number.isFinite(at) && at > 0 ? at : undefined;
    }
    const ps = psProgram();
    if (ps === undefined) return undefined;
    const out = execFileSync(ps, ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      env: neutralDates(),
      timeout: timeoutMs,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const at = lstartMs(out);
    return Number.isNaN(at) ? undefined : Math.floor(at / 1000) * 1000;
  } catch {
    return undefined;
  }
}

// What a look costs a process spawned, so the desk's timer does not spawn one every 2 s per agent.
const KEPT_MS = 60_000;
// A start that could not be read (a slow PowerShell) is asked for again soon: kept for long, it would
// read a session as ended for a minute.
const UNREAD_KEPT_MS = 5000;
// One asked for surely, twice and with time, and still not given: kept longer. Who reads it takes it as
// unknown, so nothing is done on it, and a desk whose looks need it does not stand both reads again
// and again while the system does not answer.
const UNREAD_SURE_KEPT_MS = 60_000;
const kept = new Map<number, { at: number; started: number | undefined; sure?: boolean }>();
let probe: StartProbe | undefined;

// Tests give their own reading, and take it back with no argument.
export function useStartProbe(given?: StartProbe): void {
  probe = given;
  kept.clear();
}

function startOf(pid: number): number | undefined {
  const now = Date.now();
  if (probe) {
    const started = probe(pid);
    kept.set(pid, { at: now, started });
    return started;
  }
  const known = kept.get(pid);
  const keep = known?.started === undefined ? UNREAD_KEPT_MS : KEPT_MS;
  if (known && now - known.at < keep) return known.started;
  const started = readStart(pid);
  kept.set(pid, { at: now, started });
  return started;
}

// The start of the process under `pid` for a judgement that hands a name over: the one the desk's
// look reads in a moment may fail on a busy machine (a PowerShell that failed or ran out its time),
// and no answer is never «there is none». A read that did not come is made again, with time for a busy
// machine, and never kept as unread; undefined only when the system did not answer twice, which the
// caller must take as unknown, not as another process nor as the same one.
export function processStartSurely(pid: number): number | undefined {
  const now = Date.now();
  if (!probe) {
    const known = kept.get(pid);
    if (known?.started !== undefined && now - known.at < KEPT_MS) return known.started;
    // Asked for twice a moment ago and no answer: the looks of a wait or a desk that follow do not
    // each stand the time of two reads.
    if (known?.started === undefined && known?.sure && now - known.at < UNREAD_SURE_KEPT_MS) {
      return undefined;
    }
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const started = probe ? probe(pid) : readStart(pid, SURE_READ_MS);
    if (started === undefined) continue;
    if (!probe) kept.set(pid, { at: now, started });
    return started;
  }
  if (!probe) kept.set(pid, { at: now, started: undefined, sure: true });
  return undefined;
}

// The start read from the system now, never one kept: asked right before a process is ended by its id.
export const processStartNow = (pid: number): number | undefined =>
  probe ? probe(pid) : readStart(pid, SURE_READ_MS);

// How much later than the noted start a process must have begun to be known as another. Windows
// says when a process was created, to the millisecond, and reuses ids within seconds. `ps lstart` is
// derived from the boot time, so a clock set forward moves the start of a process that never ended:
// there only a gap no clock correction makes says it is another one.
const YOUNGER_MS = process.platform === 'win32' ? 2000 : 10 * 60_000;

// What the process that started at `now` is against the start noted with an id: the same one (to the
// second or two sameProcess allows), known to be another (an id handed out again is always a younger
// process's, by more than YOUNGER_MS), neither of those, or unknown because the system did not say
// when it started. Unknown says nothing: it is neither the same nor another.
export type Identity = 'same' | 'another' | 'neither' | 'unknown';

export function identityOf(now: number | undefined, started: number): Identity {
  if (now === undefined) return 'unknown';
  if (Math.abs(now - started) <= 2000) return 'same';
  return now - started > YOUNGER_MS ? 'another' : 'neither';
}

// Whether the process under `pid` is known to be another than the one noted with `started`. Unknown on
// either side says nothing (false).
export const differentProcess = (pid: number, started: number | null): boolean =>
  started !== null && identityOf(startOf(pid), started) === 'another';

// The start already read for `pid`, asking the system nothing: for a look that must spawn no process.
export const processStartKnown = (pid: number): number | undefined => kept.get(pid)?.started;

// When the process under `pid` started, as the system says it (undefined when it cannot be read).
export const processStart = (pid: number): number | undefined => startOf(pid);

// When a process started, from its line in Linux's /proc/<pid>/stat: field 22, in clock ticks since
// the boot (100 a second), as milliseconds since the boot. No date: it is only to be compared with
// another reading of the same kind. The name (field 2) may hold spaces and parentheses.
export function statStart(line: string): number | undefined {
  const after = line.lastIndexOf(')');
  const ticks = Number(line.slice(after + 2).split(' ')[19]);
  return after >= 0 && Number.isFinite(ticks) && ticks > 0 ? ticks * 10 : undefined;
}

// The same reading without stopping the caller: the app's main process must not freeze its window
// for the seconds PowerShell can take. `sure`: with the time a busy machine needs.
export async function processStartAsync(pid: number, sure = false): Promise<number | undefined> {
  const own = linuxStart(pid);
  if (own !== undefined) return own;
  try {
    const run = promisify(execFile);
    if (process.platform === 'win32') {
      const { stdout } = await run(
        powershellProgram(),
        ['-NoProfile', '-NonInteractive', '-Command', windowsStart(pid)],
        { encoding: 'utf8', timeout: sure ? SURE_READ_MS : SHORT_READ_MS, windowsHide: true },
      );
      const at = Number(stdout.trim());
      return Number.isFinite(at) && at > 0 ? at : undefined;
    }
    const ps = psProgram();
    if (ps === undefined) return undefined;
    const { stdout } = await run(ps, ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      env: neutralDates(),
      timeout: sure ? SURE_READ_MS : SHORT_READ_MS,
      windowsHide: true,
    });
    const at = lstartMs(stdout);
    return Number.isNaN(at) ? undefined : Math.floor(at / 1000) * 1000;
  } catch {
    return undefined;
  }
}
