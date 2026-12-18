import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

// When a process started (epoch ms), as the system says it, or undefined when it cannot be read.
// A harness session noted for an agent keeps its id and its start time; a process id handed out again
// (Windows does so within seconds) has another start time, so the pair says whether the process that
// runs now is the one that was noted.
export type StartProbe = (pid: number) => number | undefined;

const WINDOWS_START =
  "([DateTimeOffset](Get-CimInstance Win32_Process -Filter 'ProcessId=PID' -Property CreationDate).CreationDate).ToUnixTimeMilliseconds()";

// macOS prints `lstart` in the person's language («vie 18 dic …»), which no date reads: it is asked
// for in the neutral one.
export const neutralDates = (): NodeJS.ProcessEnv => ({ ...process.env, LC_ALL: 'C' });

function readStart(pid: number): number | undefined {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_START.replace('PID', String(pid))],
        { encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      const at = Number(out.trim());
      return Number.isFinite(at) && at > 0 ? at : undefined;
    }
    const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      env: neutralDates(),
      timeout: 2000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const at = Date.parse(out.trim());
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
const kept = new Map<number, { at: number; started: number | undefined }>();
let probe: StartProbe | undefined;

// Tests give their own reading, and take it back with no argument.
export function useStartProbe(given?: StartProbe): void {
  probe = given;
  kept.clear();
}

function startOf(pid: number): number | undefined {
  if (probe) return probe(pid);
  const now = Date.now();
  const known = kept.get(pid);
  const keep = known?.started === undefined ? UNREAD_KEPT_MS : KEPT_MS;
  if (known && now - known.at < keep) return known.started;
  const started = readStart(pid);
  kept.set(pid, { at: now, started });
  return started;
}

// Whether the process now running under `pid` is the one that was noted with `started`: both known
// and the same to the second. With no start time noted, or none readable, nothing says it is.
// The second or two of slack is for `ps lstart` (macOS, Linux), which has a second's resolution and is
// derived from the boot time: a clock stepped by more than that after the process started reads the
// same process as another one, and a session as ended. That errs toward letting a new session take
// the role, never toward refusing it for a process that is not the session.
export function sameProcess(pid: number, started: number | null): boolean {
  if (started === null) return false;
  const now = startOf(pid);
  return now !== undefined && Math.abs(now - started) <= 2000;
}

// How much later than the noted start a process must have begun to be known as another. Windows
// says when a process was created, to the millisecond, and reuses ids within seconds. `ps lstart` is
// derived from the boot time, so a clock set forward moves the start of a process that never ended:
// there only a gap no clock correction makes says it is another one.
const YOUNGER_MS = process.platform === 'win32' ? 2000 : 10 * 60_000;

// Whether the process under `pid` is known to be another than the one noted with `started`: an id
// handed out again is always a younger process's. Unknown on either side says nothing (false),
// unlike sameProcess.
export function differentProcess(pid: number, started: number | null): boolean {
  if (started === null) return false;
  const now = startOf(pid);
  return now !== undefined && now - started > YOUNGER_MS;
}

// When the process under `pid` started, as the system says it (undefined when it cannot be read).
export const processStart = (pid: number): number | undefined => startOf(pid);

// The same reading without stopping the caller: the app's main process must not freeze its window
// for the seconds PowerShell can take.
export async function processStartAsync(pid: number): Promise<number | undefined> {
  try {
    const run = promisify(execFile);
    if (process.platform === 'win32') {
      const { stdout } = await run(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_START.replace('PID', String(pid))],
        { encoding: 'utf8', timeout: 5000, windowsHide: true },
      );
      const at = Number(stdout.trim());
      return Number.isFinite(at) && at > 0 ? at : undefined;
    }
    const { stdout } = await run('ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      env: neutralDates(),
      timeout: 2000,
      windowsHide: true,
    });
    const at = Date.parse(stdout.trim());
    return Number.isNaN(at) ? undefined : Math.floor(at / 1000) * 1000;
  } catch {
    return undefined;
  }
}
