import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename } from 'node:path';
import { powershellProgram, psProgram } from '../app/process-start.ts';

// How the system is asked for its processes (owner.ts reads what it answers), and when. Nothing here
// is read as a judgement: it only runs the system's own programs and hands back their text. It is
// small on purpose: main.ts loads it before the commands, so the listing a command is sure to need
// runs while they load.

// The programs' text; owner.ts turns it into rows.
export type RawListing =
  | { kind: 'windows'; out: string }
  | { kind: 'posix'; out: string; commands: string | undefined; starts: string | undefined };

export const WINDOWS_LISTING =
  "Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,CreationDate | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.Name)`t$($_.ExecutablePath)`t$(($_.CommandLine -replace '[\\t\\r\\n]+', ' '))`t@$(if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 })\" }";

// The busy Windows runner answered WMI after 20 s; the owner check waits for it in the background.
const LISTING_TIMEOUT_MS = 60_000;

// A listing with the command line of every process runs past execFile's default 1 MB on a busy
// Windows machine.
const LISTING_MAX_BYTES = 16 * 1024 * 1024;

// How long a command waits for the process table to know its harness.
// OTEA_SESSION_READ_MS may raise it (a test on a slow runner: a listing that takes longer reads as
// unverified, which lets the command through), never lower it: the caller sets its own environment,
// and an impostor that could shorten the wait would make every listing time out and be let through.
export const MIN_READ_MS = 3000;
export const MAX_READ_MS = 120_000;
export function readMsOf(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const given = Number(env.OTEA_SESSION_READ_MS);
  return Number.isFinite(given) ? Math.min(MAX_READ_MS, Math.max(MIN_READ_MS, given)) : MIN_READ_MS;
}

// The date of a start, in the neutral language (macOS prints it in the person's).
const neutralDates = (): NodeJS.ProcessEnv => ({ ...process.env, LC_ALL: 'C' });

const warnListing = (line: string) => process.stderr.write(`${line}\n`);

// What a program prints, or undefined when it cannot be read; `warn` is told why, once (an aborted
// listing, one nobody waits for any more, is no trouble).
export function readListing(
  command: string,
  args: readonly string[],
  signal: AbortSignal,
  warn: (line: string) => void = warnListing,
  env?: NodeJS.ProcessEnv,
): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      command,
      args as string[],
      // From the temp folder: on Windows a process holds the folder it runs in, and the listing
      // may outlive this command for a moment; it must never keep the project's folder busy.
      {
        cwd: tmpdir(),
        encoding: 'utf8',
        timeout: LISTING_TIMEOUT_MS,
        windowsHide: true,
        signal,
        maxBuffer: LISTING_MAX_BYTES,
        ...(env ? { env } : {}),
      },
      (error, stdout) => {
        if (error && !signal.aborted) {
          warn(
            `Otea could not read the process table (${basename(command)}: ${error.message.split('\n')[0]}): it cannot tell when this agent's session ends`,
          );
        }
        resolve(error ? undefined : stdout);
      },
    );
  });
}

// The system's own listing of its processes, as text: PowerShell's on Windows; elsewhere `ps` three
// times, which run together (the rows, the command line of each, when each started). The command
// lines and the starts are left out when they cannot be read: the rows stand without them.
export async function readRaw(
  signal: AbortSignal,
  warn: (line: string) => void = warnListing,
): Promise<RawListing | undefined> {
  if (process.platform === 'win32') {
    const out = await readListing(
      powershellProgram(),
      ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_LISTING],
      signal,
      warn,
    );
    return out === undefined ? undefined : { kind: 'windows', out };
  }
  const ps = psProgram();
  if (ps === undefined) {
    warn(
      "Otea could not read the process table (no ps at /bin/ps or /usr/bin/ps): it cannot tell when this agent's session ends",
    );
    return undefined;
  }
  const [out, commands, starts] = await Promise.all([
    readListing(ps, ['-A', '-o', 'pid=,ppid=,comm='], signal, warn),
    readListing(ps, ['-A', '-o', 'pid=,args='], signal, () => {}),
    readListing(ps, ['-A', '-o', 'pid=,lstart='], signal, () => {}, neutralDates()),
  ]);
  return out === undefined ? undefined : { kind: 'posix', out, commands, starts };
}

// The commands that act as the assistant and so are judged from the process table before they do
// anything (session-guard.ts): their listing starts with the process, not when the guard asks.
const ASSISTANT_ONLY = new Set(['say', 'conversation', 'attend', 'advise', 'relay', 'sort-older']);

// What a listing started early could not say, kept to be said only if a command takes the listing: one
// that never needed it has nothing to warn of.
let early:
  | { done: Promise<RawListing | undefined>; stop: AbortController; warned: string[] }
  | undefined;

// Starts the listing a command is sure to need, when argv names one that is the assistant's own and
// an agent name: `say`, `conversation`, `attend`, `advise`, `relay`, `sort-older`, and `wait --assistant`. The
// guard (and nothing else) takes it with takeEarly; a command that ends without needing it drops it.
export function startEarly(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  if (early !== undefined || argv.includes('--help') || argv.includes('-h')) return;
  const named =
    argv.some((word) => word === '--as' || word.startsWith('--as=')) || !!env.OTEA_AGENT;
  if (!named) return;
  const words = argv.filter((word) => !word.startsWith('-'));
  const first = words[0] ?? '';
  const waits = first === 'wait' && argv.includes('--assistant');
  if (!ASSISTANT_ONLY.has(first) && !waits) return;
  const stop = new AbortController();
  const limit = AbortSignal.any([stop.signal, AbortSignal.timeout(readMsOf(env))]);
  const warned: string[] = [];
  early = { done: readRaw(limit, (line) => warned.push(line)), stop, warned };
}

// The listing started at the beginning of the process, once; undefined when none was started or it
// was taken already (then the caller reads the system itself). `signal` ends the wait for it. Only the
// session guard takes it. What it resolves with is the reading, or nothing when it failed or ran out of
// time: the taker does not read again, as a reading of its own that failed was not read again.
export function takeEarly(signal: AbortSignal): Promise<RawListing | undefined> | undefined {
  const taken = early;
  early = undefined;
  if (taken === undefined) return undefined;
  if (signal.aborted) {
    taken.stop.abort();
    return Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    const aborted = () => {
      taken.stop.abort();
      resolve(undefined);
    };
    signal.addEventListener('abort', aborted, { once: true });
    void taken.done.then((raw) => {
      signal.removeEventListener('abort', aborted);
      // The command that took it is told why it failed, once, as a reading of its own would have.
      if (raw === undefined) for (const line of taken.warned) warnListing(line);
      resolve(raw);
    });
  });
}

// The command ended without needing it: the listing stops, so it never holds the process.
export function dropEarly(): void {
  early?.stop.abort();
  early = undefined;
}
