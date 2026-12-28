import { type MeterReading, readMeter } from './meter.ts';
import type { Env } from './project.ts';
import { readTurns, type TurnsSystem, turnsSettings } from './turns.ts';
import { type Computer, keptFor, type Mode, type Why } from './turns-judge.ts';

// What the desk and a paired phone read of this computer: the newest reading, the last 10 minutes
// and who works or waits, from one call, so that the percentages, the dots and the words come from
// one reading. Of another project only its name and the task's label are said: no command line, no
// folder, no process id. Nothing here is for an agent: no command or tool calls it.

export type ComputerTurn = {
  id: number;
  // The project's name; null when the command ran outside one, or in one this desk does not list.
  project: string | null;
  // It ran in a project this desk does not list (one kept in its own folder): not outside one.
  elsewhere?: true;
  // What the task is: its label, else the program's name.
  label: string;
  cpu: number;
  ram: number;
  gpu: boolean;
  // When it started working, or when it asked while it waits.
  since: number;
};

export type ComputerView =
  | { state: 'off' }
  // The turns file is there and cannot be read: nobody knows whether turns are on.
  | { state: 'unreadable' }
  | {
      state: 'on';
      mode: Mode;
      // When this was read, by this computer's clock.
      at: number;
      cores: number;
      ramGb: number;
      // The stretch the series covers.
      from: number;
      // The newest reading while it is recent; else nothing is said of now.
      now: MeterReading | null;
      series: MeterReading[];
      // The samples could not be read: there is no reading, and the queue is still told.
      meterFailed?: true;
      // In percent of the computer, in this mode: what agents may reach, and what is kept for the
      // person (0 where the mode keeps only what the computer needs to go on).
      agentsMost: { cpu: number; ram: number };
      kept: { cpu: number; ram: number };
      // `left`: whoever asked is gone and its programs still run; the person may free it.
      working: Array<ComputerTurn & { left?: true }>;
      // In the order they asked; no `why` before the first look. `unit`: what a `mode` reason's
      // numbers count, cores or GB.
      waiting: Array<
        ComputerTurn & { why: Why | null; needs?: number; has?: number; unit?: 'cpu' | 'ram' }
      >;
    };

type Said = { why: Why | null; needs?: number; has?: number; unit?: 'cpu' | 'ram' };

const MINUTES_10 = 10 * 60_000;

const percentOf = (part: number, whole: number) => Math.round((part / whole) * 100);

const shares = (computer: Computer, amount: { cpu: number; ram: number }) => ({
  cpu: percentOf(amount.cpu, computer.cores),
  ram: percentOf(amount.ram, computer.ramGb),
});

// The switch and the mode in one word, for the server's look at what changed (the switch may be
// set from another project's desk or another server).
export function turnsStamp(env: Env): string {
  try {
    const { enabled, mode } = turnsSettings(env);
    return enabled ? mode : 'off';
  } catch {
    return 'unreadable';
  }
}

// Reads the view. Throws only while the turns file is busy, for the page to keep what it had.
export async function computerView(
  env: Env,
  system: TurnsSystem,
  nameOf: (project: string) => string | null,
): Promise<ComputerView> {
  let state: Awaited<ReturnType<typeof readTurns>>;
  try {
    if (!turnsSettings(env).enabled) return { state: 'off' };
    state = await readTurns(env, system);
  } catch (error) {
    if (isBusy(error)) throw error;
    return { state: 'unreadable' };
  }
  if (!state.enabled) return { state: 'off' };
  const at = system.now();
  let meter: ReturnType<typeof readMeter> | undefined;
  try {
    meter = readMeter(env, at);
  } catch (error) {
    if (isBusy(error)) throw error;
  }
  const { computer, mode } = state;
  const most = keptFor(computer, mode);
  const limit = { cpu: computer.cores - most.cpu, ram: computer.ramGb - most.ram };
  // Why one waits, as its last look said it. A reason of the mode is said with the limit of the mode
  // that stands, and not at all where it now fits: the look may be from before the mode changed.
  const reasonOf = (each: (typeof state.waiting)[number]): Said => {
    if (each.why !== 'mode') {
      return {
        why: each.why,
        ...(each.needs === undefined ? {} : { needs: each.needs }),
        ...(each.has === undefined ? {} : { has: each.has }),
      };
    }
    // As the judge says it: the cores where they are over, else the memory.
    const unit = each.cpu > limit.cpu ? 'cpu' : each.ram > limit.ram ? 'ram' : undefined;
    if (unit === undefined) return { why: null };
    return { why: each.why, unit, needs: each[unit], has: Math.floor(limit[unit] * 10) / 10 };
  };
  const turn = (each: (typeof state.working)[number] | (typeof state.waiting)[number]) => {
    const name = each.project === null ? null : nameOf(each.project);
    return {
      id: each.id,
      project: name,
      ...(each.project !== null && name === null ? { elsewhere: true as const } : {}),
      label: each.label ?? each.program,
      cpu: each.cpu,
      ram: each.ram,
      gpu: each.gpu,
    };
  };
  return {
    state: 'on',
    mode,
    at,
    cores: computer.cores,
    ramGb: computer.ramGb,
    from: meter?.from ?? at - MINUTES_10,
    now: meter?.last ?? null,
    series: meter?.series ?? [],
    ...(meter ? {} : { meterFailed: true as const }),
    agentsMost: shares(computer, {
      cpu: computer.cores - most.cpu,
      ram: computer.ramGb - most.ram,
    }),
    kept: mode === 'present' ? shares(computer, most) : { cpu: 0, ram: 0 },
    working: state.working.map((each) => ({
      ...turn(each),
      since: each.startedAt ?? each.askedAt,
      ...(each.left ? { left: true as const } : {}),
    })),
    waiting: state.waiting.map((each) => ({
      ...turn(each),
      since: each.askedAt,
      ...reasonOf(each),
    })),
  };
}

// SQLite's «busy» and «locked»: nothing is wrong with the file.
function isBusy(error: unknown): boolean {
  const { errcode } = error as { errcode?: number };
  return errcode !== undefined && [5, 6].includes(errcode & 0xff);
}
