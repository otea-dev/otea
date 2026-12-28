import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import { promisify } from 'node:util';
import {
  type Proc,
  parseNvidia,
  parseProc,
  parsePs,
  parseWindows,
  type Snapshot,
} from './meter-read.ts';
import type { TurnRoots } from './meter-split.ts';
import { neutralDates, powershellProgram, psProgram } from './process-start.ts';

// Reads every process and the graphics cards, as this system allows. A collector that fails is
// closed and another made (app/meter.ts says when).
//
// What is counted as a process's memory, so that no page is counted twice and the agents' part fits
// in the total in use: on Windows its private working set, on Linux its resident anonymous memory
// (RssAnon); on macOS the resident size, which holds what it shares with others (no cheap way out).

// `turns`: the running turns with what each started. On Windows the programs under them are put in a
// job, so that those that live a few seconds are counted too.
export type Collector = { read(turns?: readonly TurnRoots[]): Promise<Snapshot>; close(): void };

// How long one reading may take: the first one on Windows loads the system's counters.
const READ_MS = 30_000;

// Lets a program that only measures stay behind everything else.
function lower(pid: number | undefined): void {
  try {
    if (pid !== undefined) setPriority(pid, constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // It runs at this process's priority.
  }
}

// One PowerShell kept open: for each line it is sent, it prints one reading and `END`. It ends when
// its input closes, so it never outlives who started it, however that one went. The counters are
// named in English, which .NET reads on a Windows in any language (Get-Counter does not). Reading
// them asks nothing of a card, so it does not wake one at rest. No double quote in here: it travels
// as one argument.
//
// A program that begins and ends between two readings is in no list. So the reader keeps a Windows
// job for each running turn it is told about (`read <turn>=<pid>@<start>,...;...`) and puts in it
// what runs under those: a job counts all that its programs and theirs ever used. It limits nothing
// and closing it ends nothing. Where this cannot be done, only the list is said. The job's code is
// compiled at the first turn; `~` stands for the double quote in it.
const WINDOWS_JOBS = `
$source = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public sealed class OteaJobs {
  [DllImport(~kernel32~)] static extern IntPtr CreateJobObject(IntPtr security, IntPtr name);
  [DllImport(~kernel32~)] static extern bool SetInformationJobObject(IntPtr job, int kind, long[] info, int length);
  [DllImport(~kernel32~)] static extern bool QueryInformationJobObject(IntPtr job, int kind, long[] info, int length, IntPtr returned);
  [DllImport(~kernel32~)] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
  [DllImport(~kernel32~)] static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool inside);
  [DllImport(~kernel32~)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport(~kernel32~)] static extern bool CloseHandle(IntPtr handle);
  // More than one where a program that runs already cannot join the first.
  readonly List<IntPtr> jobs = new List<IntPtr>();
  // What programs had used before they joined, which is not counted.
  long before;
  static long Time(IntPtr job) {
    long[] info = new long[6];
    return QueryInformationJobObject(job, 1, info, 48, IntPtr.Zero) ? info[0] + info[1] : 0;
  }
  bool Join(IntPtr job, IntPtr process) {
    long was = Time(job);
    if (!AssignProcessToJobObject(job, process)) return false;
    before += Time(job) - was;
    return true;
  }
  void Add(IntPtr process) {
    bool inside;
    foreach (IntPtr job in jobs) if (IsProcessInJob(process, job, out inside) && inside) return;
    foreach (IntPtr job in jobs) if (Join(job, process)) return;
    IntPtr made = CreateJobObject(IntPtr.Zero, IntPtr.Zero);
    // A program that asks to leave its job may.
    long[] limits = new long[8];
    limits[2] = 0x800;
    SetInformationJobObject(made, 2, limits, 64);
    if (Join(made, process)) jobs.Add(made); else CloseHandle(made);
  }
  public void Take(int pid) {
    IntPtr process = OpenProcess(0x1101, false, pid);
    if (process == IntPtr.Zero) return;
    Add(process);
    CloseHandle(process);
  }
  public long Total() {
    long sum = -before;
    foreach (IntPtr job in jobs) sum += Time(job);
    return sum;
  }
  public void Close() { foreach (IntPtr job in jobs) CloseHandle(job); }
}
'@
$jobs = @{}
$compiled = $false
`;

// Run after each list of processes: \`$births\` and \`$kids\` are of that list.
const WINDOWS_COUNT = `
  try {
    foreach ($id in @($jobs.Keys)) {
      if (-not $wanted.ContainsKey($id)) { $jobs[$id].Close(); $jobs.Remove($id) }
    }
    if ($wanted.Count -and -not $compiled) {
      $compiled = $true
      Add-Type -TypeDefinition $source.Replace('~', [string][char]34)
    }
    foreach ($id in $wanted.Keys) {
      if (-not $jobs.ContainsKey($id)) { $jobs[$id] = [OteaJobs]::new() }
      $next = [Collections.Generic.Queue[long]]::new()
      foreach ($root in $wanted[$id]) {
        $of, $start = $root.Split([char]64)
        $of = [long]$of
        # An id handed out again is a younger program's.
        if ($births.ContainsKey($of) -and ([long]$start -eq 0 -or $births[$of] / 10000 - 11644473600000 - [long]$start -le 2000)) { $next.Enqueue($of) }
      }
      $seen = @{}
      while ($next.Count) {
        $of = $next.Dequeue()
        if ($seen[$of]) { continue }
        $seen[$of] = $true
        $jobs[$id].Take($of)
        foreach ($kid in $kids[$of]) { if ($births[$kid] -ge $births[$of]) { $next.Enqueue($kid) } }
      }
      [void]$out.Append('J').Append($tab).Append($id).Append($tab).Append($jobs[$id].Total()).Append([char]10)
    }
  } catch {}
`;

const WINDOWS_READER = `
$ErrorActionPreference = 'Stop'
$tab = [char]9
$processes = [Diagnostics.PerformanceCounterCategory]::new('Process')
$cards = [Diagnostics.PerformanceCounterCategory]::new('GPU Engine')
${WINDOWS_JOBS}
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $out = [Text.StringBuilder]::new(65536)
  $wanted = @{}
  foreach ($turn in $line.Substring(4).Trim().Split([char]59)) {
    if ($turn) { $id, $roots = $turn.Split([char]61); $wanted[$id] = $roots.Split([char]44) }
  }
  $births = @{}
  $kids = @{}
  try {
    $data = $processes.ReadCategory()
    $ids = $data['ID Process']
    $parents = $data['Creating Process ID']
    $times = $data['% Processor Time']
    $memory = $data['Working Set - Private']
    $born = $data['Elapsed Time']
    $at = $null
    foreach ($name in $ids.Keys) {
      $id = $ids[$name].RawValue
      if ($id -eq 0) { continue }
      if ($null -eq $at) { $at = $ids[$name].Sample.TimeStamp100nSec }
      [void]$out.Append('P').Append($tab).Append($id).Append($tab).Append($parents[$name].RawValue).Append($tab).Append($times[$name].RawValue).Append($tab).Append($memory[$name].RawValue).Append($tab).Append($born[$name].RawValue).Append($tab).Append($name).Append([char]10)
      if ($wanted.Count) {
        $births[[long]$id] = $born[$name].RawValue
        $parent = [long]$parents[$name].RawValue
        if (-not $kids.ContainsKey($parent)) { $kids[$parent] = [Collections.Generic.List[long]]::new() }
        $kids[$parent].Add($id)
      }
    }
    [void]$out.Append('T').Append($tab).Append($at).Append([char]10)
  } catch {}
${WINDOWS_COUNT}
  try {
    $busy = $cards.ReadCategory()['Utilization Percentage']
    $at = $null
    foreach ($entry in $busy.Values) {
      if ($null -eq $at) { $at = $entry.Sample.TimeStamp100nSec }
      [void]$out.Append('G').Append($tab).Append($entry.RawValue).Append($tab).Append($entry.InstanceName).Append([char]10)
    }
    [void]$out.Append('U').Append($tab).Append($at).Append([char]10)
  } catch {}
  [void]$out.Append('END').Append([char]10)
  [Console]::Out.Write($out.ToString())
}
`;

// The turns as the reader is told them: ids and numbers only.
const askedOf = (turns: readonly TurnRoots[]): string =>
  turns
    .filter((turn) => turn.roots.length > 0)
    .map(({ id, roots }) => {
      const each = roots.map(({ pid, started }) => `${pid}@${Math.round(started ?? 0)}`);
      return `${id}=${each.join(',')}`;
    })
    .join(';');

export type WindowsReader = Collector & { pid: number | undefined };

export function windowsCollector(script = WINDOWS_READER): WindowsReader {
  const child: ChildProcessWithoutNullStreams = spawn(
    powershellProgram(),
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true },
  );
  lower(child.pid);
  let text = '';
  let ended: Error | undefined;
  let waiting: { done(snapshot: Snapshot): void; failed(error: Error): void } | undefined;
  const fail = (error: Error) => {
    ended = error;
    waiting?.failed(error);
  };
  child.on('error', fail);
  child.on('exit', () => fail(new Error('the reader of processes ended')));
  child.stdin.on('error', () => {});
  // What it says of its own failures is not kept: nothing reads it.
  child.stderr.resume();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    text += chunk;
    const lines = text.split('\n');
    const end = lines.findIndex((line) => line.trim() === 'END');
    if (end < 0) return;
    text = lines.slice(end + 1).join('\n');
    waiting?.done(parseWindows(lines.slice(0, end).map((line) => line.replace(/\r$/, ''))));
  });
  const close = () => {
    fail(new Error('the reader of processes was closed'));
    process.removeListener('exit', close);
    child.stdin.end();
    child.kill();
  };
  process.once('exit', close);
  return {
    pid: child.pid,
    close,
    read: (turns = []) =>
      new Promise<Snapshot>((resolve, reject) => {
        if (ended) return reject(ended);
        const settle = () => {
          clearTimeout(timer);
          waiting = undefined;
        };
        const timer = setTimeout(() => {
          settle();
          reject(new Error('the reader of processes did not answer'));
        }, READ_MS);
        timer.unref();
        waiting = {
          done: (snapshot) => {
            settle();
            resolve(snapshot);
          },
          failed: (error) => {
            settle();
            reject(error);
          },
        };
        child.stdin.write(`read ${askedOf(turns)}\n`);
      }),
  };
}

const run = promisify(execFile);

const readText = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
};

function linuxProcesses(): Proc[] {
  const boot = Number(/^btime (\d+)/m.exec(readText('/proc/stat') ?? '')?.[1]) * 1000;
  if (!Number.isFinite(boot)) return [];
  return readdirSync('/proc').flatMap((entry) => {
    if (!/^\d+$/.test(entry)) return [];
    // Gone meanwhile: it is left out.
    const stat = readText(`/proc/${entry}/stat`);
    const status = readText(`/proc/${entry}/status`);
    const proc = stat && status ? parseProc(stat, status, boot) : undefined;
    return proc ? [proc] : [];
  });
}

const NVIDIA_PROGRAMS = [
  '/usr/bin/nvidia-smi',
  '/usr/local/bin/nvidia-smi',
  '/usr/lib/wsl/lib/nvidia-smi',
];

// Every NVIDIA card asleep: asking would wake it, and then it could not sleep while Otea looks.
function asleep(): boolean {
  const devices = '/sys/bus/pci/devices';
  try {
    const states = readdirSync(devices)
      .filter((id) => readText(`${devices}/${id}/vendor`)?.trim() === '0x10de')
      .filter((id) => readText(`${devices}/${id}/class`)?.startsWith('0x03'))
      .map((id) => readText(`${devices}/${id}/power/runtime_status`)?.trim());
    return states.length > 0 && states.every((state) => state === 'suspended');
  } catch {
    return false;
  }
}

async function nvidiaCards(): Promise<Snapshot['cards']> {
  const program = NVIDIA_PROGRAMS.find((path) => existsSync(path));
  if (program === undefined || asleep()) return undefined;
  const ask = async (args: string[]) => {
    const running = run(program, args, { encoding: 'utf8', timeout: 5000 });
    lower(running.child.pid);
    return (await running).stdout;
  };
  try {
    const query = await ask(['--query-gpu=index,utilization.gpu', '--format=csv,noheader,nounits']);
    const pmon = await ask(['pmon', '-c', '1', '-s', 'u']).catch(() => undefined);
    return parseNvidia(query, pmon);
  } catch {
    return undefined;
  }
}

async function macProcesses(): Promise<Proc[]> {
  const ps = psProgram();
  if (ps === undefined) return [];
  const reading = run(ps, ['-A', '-o', 'pid=,ppid=,rss=,time=,lstart=,comm='], {
    encoding: 'utf8',
    env: neutralDates(),
    timeout: 10_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  lower(reading.child.pid);
  return parsePs((await reading).stdout);
}

const posixCollector = (): Collector => ({
  async read() {
    const list = process.platform === 'linux' ? linuxProcesses() : await macProcesses();
    const at = Date.now();
    const cards = await nvidiaCards();
    return {
      ...(list.length > 0 ? { processes: { at, list } } : {}),
      ...(cards ? { cards } : {}),
    };
  },
  close() {},
});

export const systemCollector = (): Collector =>
  process.platform === 'win32' ? windowsCollector() : posixCollector();
