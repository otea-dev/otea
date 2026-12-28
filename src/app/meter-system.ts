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
import { neutralDates, powershellProgram, psProgram } from './process-start.ts';

// Reads every process and the graphics cards, as this system allows. A collector that fails is
// closed and another made (app/meter.ts says when).
//
// What is counted as a process's memory, so that no page is counted twice and the agents' part fits
// in the total in use: on Windows its private working set, on Linux its resident anonymous memory
// (RssAnon); on macOS the resident size, which holds what it shares with others (no cheap way out).

export type Collector = { read(): Promise<Snapshot>; close(): void };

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
const WINDOWS_READER = `
$ErrorActionPreference = 'Stop'
$tab = [char]9
$processes = [Diagnostics.PerformanceCounterCategory]::new('Process')
$cards = [Diagnostics.PerformanceCounterCategory]::new('GPU Engine')
while ($null -ne [Console]::In.ReadLine()) {
  $out = [Text.StringBuilder]::new(65536)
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
    }
    [void]$out.Append('T').Append($tab).Append($at).Append([char]10)
  } catch {}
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
    read: () =>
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
        child.stdin.write('read\n');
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
