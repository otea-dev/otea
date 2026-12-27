import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { processAlive } from './presence.ts';
import { powershellProgram, processStartAsync } from './process-start.ts';
import type { TurnsSystem } from './turns.ts';
import type { Load } from './turns-judge.ts';

// This computer, as the queue reads it: its cores and memory, how busy they are, and which processes
// run. Totals only: nothing is measured per process here.

const GIB = 2 ** 30;
const KIB_PER_GIB = 2 ** 20;

export type CpuTimes = { total: number; idle: number };

export const cpuTimes = (): CpuTimes =>
  cpus().reduce(
    (sum, { times: t }) => ({
      total: sum.total + t.user + t.nice + t.sys + t.idle + t.irq,
      idle: sum.idle + t.idle,
    }),
    { total: 0, idle: 0 },
  );

// Cores busy between two readings; nothing when no time passed between them.
export function busyCores(before: CpuTimes, after: CpuTimes, cores: number): number | undefined {
  const total = after.total - before.total;
  if (total <= 0) return undefined;
  return (1 - (after.idle - before.idle) / total) * cores;
}

// macOS keeps little memory empty: what it can give back at once counts as free.
export function freeFromVmStat(text: string): number | undefined {
  const page = Number(/page size of (\d+)/.exec(text)?.[1]);
  const pages = (name: string) => Number(new RegExp(`Pages ${name}:\\s+(\\d+)`).exec(text)?.[1]);
  const free = pages('free') + pages('inactive') + pages('speculative') + pages('purgeable');
  const bytes = free * page;
  return Number.isFinite(bytes) ? bytes / GIB : undefined;
}

// Linux holds programs to what they commit only with overcommit off (2); else the two numbers say
// nothing of what may still be asked for.
export function committableFrom(meminfo: string, overcommit: string): number | undefined {
  if (overcommit.trim() !== '2') return undefined;
  const value = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(meminfo)?.[1]);
  const left = (value('CommitLimit') - value('Committed_AS')) / KIB_PER_GIB;
  return Number.isFinite(left) ? Math.max(0, left) : undefined;
}

const run = promisify(execFile);

export async function freeGb(): Promise<number | undefined> {
  if (process.platform !== 'darwin') return freemem() / GIB;
  try {
    const { stdout } = await run('/usr/bin/vm_stat', [], { encoding: 'utf8', timeout: 5000 });
    return freeFromVmStat(stdout);
  } catch {
    return undefined;
  }
}

async function committable(): Promise<number | undefined> {
  try {
    if (process.platform === 'linux') {
      return committableFrom(
        readFileSync('/proc/meminfo', 'utf8'),
        readFileSync('/proc/sys/vm/overcommit_memory', 'utf8'),
      );
    }
    if (process.platform !== 'win32') return undefined;
    const { stdout } = await run(
      powershellProgram(),
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '(Get-CimInstance Win32_OperatingSystem -Property FreeVirtualMemory).FreeVirtualMemory',
      ],
      { encoding: 'utf8', timeout: 10_000, windowsHide: true },
    );
    const kib = Number(stdout.trim());
    return stdout.trim() !== '' && Number.isFinite(kib) ? kib / KIB_PER_GIB : undefined;
  } catch {
    return undefined;
  }
}

// How long the first reading of the processor takes, and how long a window the next ones span.
const FIRST_MS = 250;
const WINDOW_MS = 1000;
// How long the start of another process, once read, is taken as still its own.
const START_KEPT_MS = 30_000;

export function systemTurns(): TurnsSystem {
  const cores = cpus().length;
  let since: { at: number; times: CpuTimes } | undefined;
  let busy: number | undefined;
  const starts = new Map<number, { at: number; start: number | undefined }>();

  const load = async (): Promise<Load> => {
    if (since === undefined) {
      since = { at: Date.now(), times: cpuTimes() };
      await delay(FIRST_MS);
    }
    if (busy === undefined || Math.abs(Date.now() - since.at) >= WINDOW_MS) {
      const now = { at: Date.now(), times: cpuTimes() };
      busy = busyCores(since.times, now.times, cores);
      since = now;
    }
    const free = await freeGb();
    return {
      ...(busy === undefined ? {} : { cpuBusy: busy }),
      ...(free === undefined ? {} : { ramFreeGb: free }),
    };
  };

  return {
    now: Date.now,
    alive: (pid) => processAlive(pid),
    startOf: async (pid) => {
      const kept = starts.get(pid);
      if (kept?.start !== undefined && Date.now() - kept.at < START_KEPT_MS) return kept.start;
      const start = await processStartAsync(pid);
      starts.set(pid, { at: Date.now(), start });
      return start;
    },
    // Linux reads it as it reads every other process's. Elsewhere asking costs a program, and the
    // clock less the time this process has run is never earlier than the system's answer, so this
    // process is never taken for one that was handed its id later.
    self: async () => ({
      pid: process.pid,
      start:
        process.platform === 'linux'
          ? ((await processStartAsync(process.pid)) ?? null)
          : Math.round(Date.now() - process.uptime() * 1000),
    }),
    computer: () => ({ cores, ramGb: totalmem() / GIB }),
    load,
    committable,
  };
}
