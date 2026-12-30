import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename } from 'node:path';
import { DATES, linuxStarts, powershellProgram, psEnv, psProgram } from '../app/process-start.ts';
import { STARTED_BY } from './started-by.ts';

// How the system is asked for its processes (owner.ts reads what it answers), and when. Nothing here
// is read as a judgement: it only runs the system's own programs and hands back their text. It is
// small on purpose: main.ts loads it before the commands, so the listing a command is sure to need
// runs while they load.

// The programs' text; owner.ts turns it into rows.
export type RawListing =
  | { kind: 'windows'; out: string }
  | { kind: 'posix'; out: string; commands: string | undefined; starts: string | undefined };

// Windows is asked through the kernel's own calls (one for every process with its parent, name and
// start; then each one's command line, and the program file of `start` and of what stands above it,
// which is where Git Bash's ps is looked for), declared from PowerShell
// with no module, no compiler and no file. WMI is not on this path: it answers one query at a time
// for the whole computer, and took over 10 s for four listings at once on a busy machine, so a
// command was refused for a table that never came. The last line says the table is whole.
// 116444736000000000: 1970 in the kernel's clock (100 ns since 1601).
const windowsTable = (start: number) => String.raw`$ErrorActionPreference = 'Stop'
$a = [AppDomain]::CurrentDomain.DefineDynamicAssembly([Reflection.AssemblyName]::new('o'), [Reflection.Emit.AssemblyBuilderAccess]::Run)
$t = $a.DefineDynamicModule('o').DefineType('N', 'Public')
function Add-Call($dll, $name, $ret, [type[]]$takes) {
  $t.DefinePInvokeMethod($name, $dll, 'Public,Static,PinvokeImpl', 'Standard', $ret, $takes, 'Winapi', 'Unicode').SetImplementationFlags('PreserveSig')
}
$int = [int].MakeByRefType()
Add-Call ntdll.dll NtQuerySystemInformation ([int]) @([int], [IntPtr], [int], $int)
Add-Call ntdll.dll NtQueryInformationProcess ([int]) @([IntPtr], [int], [IntPtr], [int], $int)
Add-Call kernel32.dll OpenProcess ([IntPtr]) @([int], [bool], [int])
Add-Call kernel32.dll CloseHandle ([bool]) @([IntPtr])
Add-Call kernel32.dll QueryFullProcessImageNameW ([bool]) @([IntPtr], [int], [Text.StringBuilder], $int)
$n = $t.CreateType()
$m = [Runtime.InteropServices.Marshal]
$size = 1MB
$need = 0
while ($true) {
  $buf = $m::AllocHGlobal($size)
  $status = $n::NtQuerySystemInformation(5, $buf, $size, [ref]$need)
  if ($status -eq 0) { break }
  $m::FreeHGlobal($buf)
  if ($status -ne -1073741820) { exit 1 }
  $size = [Math]::Max($need, $size) + 256KB
}
$wide = [IntPtr]::Size -eq 8
$at = $buf.ToInt64()
$text = [Text.StringBuilder]::new(2048)
$cmd = $m::AllocHGlobal(70000)
$out = [Text.StringBuilder]::new()
$rows = [Collections.Generic.List[object]]::new()
$parents = @{}
$tab = [char]9
$nl = [char]10
while ($true) {
  $p = [IntPtr]$at
  $next = $m::ReadInt32($p, 0)
  $created = $m::ReadInt64($p, 32)
  $length = $m::ReadInt16($p, 56) -band 0xffff
  if ($wide) {
    $namePtr = $m::ReadIntPtr($p, 64); $id = $m::ReadInt64($p, 80); $parent = $m::ReadInt64($p, 88)
  } else {
    $namePtr = $m::ReadIntPtr($p, 60); $id = $m::ReadInt32($p, 68); $parent = $m::ReadInt32($p, 72)
  }
  $name = if ($namePtr -eq [IntPtr]::Zero) { 'System Idle Process' } else { $m::PtrToStringUni($namePtr, $length / 2) }
  $line = ''
  if ($id -gt 4) {
    $h = $n::OpenProcess(0x1000, $false, $id)
    if ($h -ne [IntPtr]::Zero) {
      if ($n::NtQueryInformationProcess($h, 60, $cmd, 70000, [ref]$need) -eq 0) {
        $bytes = $m::ReadInt16($cmd) -band 0xffff
        if ($bytes) { $line = $m::PtrToStringUni($m::ReadIntPtr($cmd, [IntPtr]::Size), $bytes / 2) -replace '[\t\r\n]+', ' ' }
      }
      [void]$n::CloseHandle($h)
    }
  }
  $ms = if ($created -gt 0) { [long][Math]::Floor(($created - 116444736000000000) / 10000) } else { 0 }
  $parents[[long]$id] = [long]$parent
  $rows.Add(@([long]$id, "$id $parent $name$tab", "$tab$line$tab@$ms$nl"))
  if ($next -eq 0) { break }
  $at += $next
}
$chain = @{}
$up = [long]${Math.trunc(start)}
while ($up -gt 4 -and $chain.Count -lt 64 -and -not $chain.ContainsKey($up)) { $chain[$up] = $true; $up = [long]$parents[$up] }
foreach ($row in $rows) {
  $path = ''
  if ($chain.ContainsKey($row[0])) {
    $h = $n::OpenProcess(0x1000, $false, $row[0])
    if ($h -ne [IntPtr]::Zero) {
      $chars = $text.Capacity
      if ($n::QueryFullProcessImageNameW($h, 0, $text, [ref]$chars)) { $path = $text.ToString() }
      [void]$n::CloseHandle($h)
    }
  }
  [void]$out.Append($row[1]).Append($path).Append($row[2])
}
[void]$out.Append("end$nl")
$utf8 = [Text.Encoding]::UTF8.GetBytes($out.ToString())
[Console]::OpenStandardOutput().Write($utf8, 0, $utf8.Length)`;

// The same table from WMI, for a PowerShell that may not declare the calls above (constrained
// language mode, a security tool that stops it). The module is named by the system's own folder:
// one found through PSModulePath, which the caller sets, would hand Otea a table of its making.
export const WINDOWS_CIM_LISTING =
  "Import-Module \"$PSHOME\\Modules\\CimCmdlets\\CimCmdlets.psd1\"; CimCmdlets\\Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine,CreationDate | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.Name)`t$($_.ExecutablePath)`t$(($_.CommandLine -replace '[\\t\\r\\n]+', ' '))`t@$(if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 })\" }; 'end'";

// A table that does not end with its mark was cut, and is no table.
export const isWholeListing = (out: string | undefined): out is string =>
  out !== undefined && /\nend\r?\n?$/.test(out);

// The busy Windows runner answered WMI after 20 s; the owner check waits for it in the background.
const LISTING_TIMEOUT_MS = 60_000;

// A listing with the command line of every process runs past execFile's default 1 MB on a busy
// Windows machine.
const LISTING_MAX_BYTES = 16 * 1024 * 1024;

// How long a command waits for the process table to know its harness. OTEA_SESSION_READ_MS raises
// it, up to MAX_READ_MS, for a machine slow to list its processes; it is never under MIN_READ_MS.
export const MIN_READ_MS = 3000;
export const MAX_READ_MS = 120_000;
export function readMsOf(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const given = Number(env.OTEA_SESSION_READ_MS);
  return Number.isFinite(given) ? Math.min(MAX_READ_MS, Math.max(MIN_READ_MS, given)) : MIN_READ_MS;
}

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

// Windows' listing: the kernel's calls, and WMI when that does not answer, within the same wait
// (`signal`). `read` is how a program is run.
export async function readWindows(
  signal: AbortSignal,
  warn: (line: string) => void,
  start: number,
  read: typeof readListing = readListing,
): Promise<string | undefined> {
  const program = powershellProgram();
  const ask = (script: string, say: (line: string) => void) =>
    read(program, ['-NoProfile', '-NonInteractive', '-Command', script], signal, say);
  const out = await ask(windowsTable(start), () => {});
  if (isWholeListing(out)) return out;
  if (signal.aborted) return undefined;
  const again = await ask(WINDOWS_CIM_LISTING, warn);
  if (isWholeListing(again)) return again;
  if (again !== undefined) warn('Otea could not read the process table: it came cut');
  return undefined;
}

// What ps prints, its lines whole whatever width the caller's terminal says (psEnv, -ww). A ps
// that knows no -ww (busybox without wide output) is asked plainly. `extra`: what it is run with.
export async function readPs(
  ps: string,
  args: readonly string[],
  signal: AbortSignal,
  warn: (line: string) => void,
  extra: NodeJS.ProcessEnv = {},
  read: typeof readListing = readListing,
): Promise<string | undefined> {
  const env = psEnv(extra);
  const wide = await read(ps, ['-ww', ...args], signal, () => {}, env);
  if (wide !== undefined || signal.aborted) return wide;
  return read(ps, args, signal, warn, env);
}

// Each `ps lstart` line ending in a year, said to be UTC (as it was asked, DATES).
const utcStarts = (out: string | undefined) => out?.replace(/(\d{4})[^\S\n]*$/gm, '$1 UTC');

// The system's own listing of its processes, as text: PowerShell's on Windows; elsewhere `ps` three
// times, which run together (the rows, the command line of each, when each started). The command
// lines and the starts are left out when they cannot be read: the rows stand without them. `start`:
// the process that started this one, from which Windows is asked for the program files.
export async function readRaw(
  signal: AbortSignal,
  warn: (line: string) => void = warnListing,
  start: number = STARTED_BY,
): Promise<RawListing | undefined> {
  if (process.platform === 'win32') {
    const out = await readWindows(signal, warn, start);
    return out === undefined ? undefined : { kind: 'windows', out };
  }
  const ps = psProgram();
  if (ps === undefined) {
    warn(
      "Otea could not read the process table (no ps at /bin/ps or /usr/bin/ps): it cannot tell when this agent's session ends",
    );
    return undefined;
  }
  // The date of a start, in the neutral language (macOS prints it in the person's) and in UTC.
  const lstart = async () =>
    utcStarts(await readPs(ps, ['-A', '-o', 'pid=,lstart='], signal, () => {}, DATES));
  const linux = process.platform === 'linux';
  const [out, commands, starts] = await Promise.all([
    readPs(ps, ['-A', '-o', 'pid=,ppid=,comm='], signal, warn),
    readPs(ps, ['-A', '-o', 'pid=,args='], signal, () => {}),
    linux ? undefined : lstart(),
  ]);
  if (out === undefined) return undefined;
  return { kind: 'posix', out, commands, starts: linux ? await startsOf(out, lstart) : starts };
}

// Linux's starts are read from /proc for the processes of `table`: `ps` moves its own with the
// clock. It is asked only where /proc gives none.
export async function startsOf(
  table: string,
  lstart: () => Promise<string | undefined>,
  own: (table: string) => string | undefined = linuxStarts,
): Promise<string | undefined> {
  return own(table) ?? lstart();
}

// The commands that act as the assistant and so are judged from the process table before they do
// anything (session-guard.ts): their listing starts with the process, not when the guard asks.
const ASSISTANT_ONLY = new Set(['say', 'conversation', 'advise', 'relay', 'sort-older']);
// The rules it writes; reading them (`otea rules`) lists no process.
const RULE_WRITES = new Set(['add', 'propose', 'settle', 'review']);

// What a listing started early could not say, kept to be said only if a command takes the listing: one
// that never needed it has nothing to warn of.
let early:
  | { done: Promise<RawListing | undefined>; stop: AbortController; warned: string[] }
  | undefined;

// Starts the listing a command is sure to need, when argv names one that is the assistant's own and
// an agent name: `say`, `conversation`, `advise`, `relay`, `sort-older`, and `wait --assistant`. The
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
  const writes = first === 'rules' && RULE_WRITES.has(words[1] ?? '');
  if (!ASSISTANT_ONLY.has(first) && !waits && !writes) return;
  // No time limit of its own: the guard's wait is the limit, from when it takes the reading. One
  // counted from here ran out while the commands loaded and blocked the event loop, and then won over
  // an answer already given: a table that came in time was thrown away and asked for again.
  const stop = new AbortController();
  const warned: string[] = [];
  early = { done: readRaw(stop.signal, (line) => warned.push(line)), stop, warned };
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
