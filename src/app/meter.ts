import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../store/database.ts';
import { selectListenerProcesses, selectProcessBeats } from '../store/queries.ts';
import {
  deleteStaleMembers,
  insertSample,
  openTurns,
  type RequestRow,
  readSamples,
  type SampleRow,
  selectLive,
  selectMembers,
  updateMeasured,
} from '../store/turns.ts';
import { oteaHome } from './home.ts';
import { type Snapshot, usage } from './meter-read.ts';
import {
  type KnownSession,
  type Share,
  type Shares,
  split,
  type TurnRoots,
} from './meter-split.ts';
import { type Collector, systemCollector } from './meter-system.ts';
import { LISTEN_WINDOW_MS, processAlive } from './presence.ts';
import { processStartAsync } from './process-start.ts';
import type { Env, Project } from './project.ts';
import { type LockEnv, type Taken, takeRepoLock } from './repo-lock.ts';
import { turnsPath, turnsSettings } from './turns.ts';
import { busyCores, type CpuTimes, cpuTimes, freeGb } from './turns-computer.ts';
import type { Computer } from './turns-judge.ts';

// The sampler: while the switch is on, the desk's server measures every 5 s how much of the
// computer is used and whose it is, keeps the last 10 minutes and notes what each running turn
// takes. One per Otea home, by a lock: a second server leaves it to the first. With the switch off it
// does nothing: no process, no file, no timer of its own (the server asks it to look on a timer it
// already has). A moment nobody measured (asleep, no server, a failure) stays a gap.

export const SAMPLE_MS = 5000;
// How much is kept.
export const KEPT_MS = 10 * 60_000;
// More than this between the end of a look and the next one: what lies between was not measured.
const GAP_MS = 12_000;
// A look that took longer than this had the computer asleep inside it, or is of no one moment.
const READ_MOST_MS = 60_000;
// The pause before a reader that failed is made again, doubled each time it fails.
const PAUSE_MS = 5000;
const LONGEST_PAUSE_MS = 5 * 60_000;
// So many good readings in a row and the next failure waits the shortest pause again.
const HEALED = 12;
// How long before one that found another sampler asks again.
const RETRY_MS = 15_000;
// A sampler that did not touch its lock for this long is gone.
const STALE_MS = 60_000;
const GIB = 2 ** 30;

export type MeterSystem = {
  now(): number;
  computer: Computer;
  cpuTimes(): CpuTimes;
  freeGb(): Promise<number | undefined>;
  collector(): Collector;
  lock: LockEnv;
};

const starts = new Map<number, { at: number; start: Promise<number | undefined> }>();

export function systemMeter(): MeterSystem {
  return {
    now: Date.now,
    computer: { cores: cpus().length, ramGb: totalmem() / GIB },
    cpuTimes,
    freeGb,
    collector: systemCollector,
    lock: {
      pid: process.pid,
      now: Date.now,
      alive: (pid) => processAlive(pid),
      // Asking costs a program on Windows: once a minute for each process.
      startOf: (pid) => {
        const kept = starts.get(pid);
        if (kept && Date.now() - kept.at < 60_000) return kept.start;
        const start = processStartAsync(pid);
        starts.set(pid, { at: Date.now(), start });
        return start;
      },
      staleMs: STALE_MS,
    },
  };
}

// What the projects noted of their agents' sessions, and which processes said lately they run.
export function knownSessions(
  projects: readonly Project[],
  now: number,
): { sessions: KnownSession[]; beating: (pid: number) => boolean } {
  const sessions: KnownSession[] = [];
  const beats = new Set<number>();
  for (const { db } of projects) {
    try {
      for (const noted of selectListenerProcesses(db).values()) {
        sessions.push({
          server: noted.session,
          harness: noted.harness,
          harnessStarted: noted.harnessStarted,
        });
      }
      for (const [pid, at] of selectProcessBeats(db)) {
        if (now - Date.parse(at) <= LISTEN_WINDOW_MS) beats.add(pid);
      }
    } catch {
      // A project that cannot be read now: its sessions are not known this time.
    }
  }
  return { sessions, beating: (pid) => beats.has(pid) };
}

export type Meter = {
  // Starts or stops with the switch. Never rejects.
  look(): Promise<void>;
  // One reading, while it samples. Never rejects.
  tick(): Promise<void>;
  close(): void;
};

export function createMeter({
  env = process.env,
  projects,
  system = systemMeter(),
  everyMs = SAMPLE_MS,
}: {
  env?: Env;
  projects: () => readonly Project[];
  system?: MeterSystem;
  everyMs?: number;
}): Meter {
  let lock: Extract<Taken, { kind: 'held' }> | undefined;
  let starting: Promise<void> | undefined;
  let retryLockAt = 0;
  let closed = false;
  let timer: NodeJS.Timeout | undefined;
  // Grows each time it stops: what a reading begun before says is then dropped.
  let generation = 0;
  let busy = false;
  let collector: Collector | undefined;
  let failures = 0;
  let good = 0;
  let retryAt = 0;
  let before: Snapshot | undefined;
  let times: CpuTimes | undefined;
  // When the last look ended.
  let last: number | undefined;
  let db: DatabaseSync | undefined;

  const enabled = (): boolean => {
    try {
      return turnsSettings(env).enabled;
    } catch {
      // A file that cannot be read says nothing: nothing is measured.
      return false;
    }
  };

  const drop = () => {
    collector?.close();
    collector = undefined;
    before = undefined;
    good = 0;
  };

  const stop = () => {
    generation++;
    clearTimeout(timer);
    timer = undefined;
    drop();
    times = undefined;
    last = undefined;
    failures = 0;
    retryAt = 0;
    db?.close();
    db = undefined;
    lock?.release();
    lock = undefined;
  };

  const schedule = (ms: number) => {
    timer = setTimeout(async () => {
      const began = system.now();
      const mine = generation;
      await tick();
      // Stopped meanwhile (and perhaps started again, with a timer of its own): this one ends here.
      // A slow look is still followed by a rest: the computer is busy enough.
      if (mine === generation && lock) {
        schedule(Math.max(everyMs / 2, everyMs - (system.now() - began)));
      }
    }, ms);
    timer.unref();
  };

  // The running turns with what each started: otea run itself only waits for it.
  const startedByTurns = (): TurnRoots[] => {
    db ??= openTurns(turnsPath(env));
    const writing = db;
    return selectLive(writing)
      .filter((row) => row.state === 'running')
      .map((row) => {
        const { id, roots } = rootsOf(writing, row);
        return { id, roots: roots.filter((root) => root.pid !== row.pid) };
      });
  };

  // The processes and the cards; nothing while the reader failed and its pause runs.
  const read = async (): Promise<Snapshot | undefined> => {
    const mine = generation;
    try {
      if (!collector) {
        if (system.now() < retryAt) return undefined;
        collector = system.collector();
      }
      const snapshot = await collector.read(startedByTurns());
      if (mine !== generation) return undefined;
      if (++good >= HEALED) failures = 0;
      return snapshot;
    } catch {
      if (mine !== generation) return undefined;
      drop();
      retryAt = system.now() + Math.min(PAUSE_MS * 2 ** failures++, LONGEST_PAUSE_MS);
      return undefined;
    }
  };

  const record = (at: number, covers: number, shares: Shares): SampleRow => ({
    at,
    covers,
    cpu: shares.cpu?.total ?? null,
    cpu_agents: shares.cpu?.agents ?? null,
    ram: shares.ram?.total ?? null,
    ram_agents: shares.ram?.agents ?? null,
    gpu: shares.gpu?.total ?? null,
    gpu_agents: shares.gpu?.agents ?? null,
  });

  const measure = async (): Promise<void> => {
    const mine = generation;
    if (!enabled()) return stop();
    lock?.touch();
    if (!lock?.held()) return stop();
    const began = system.now();
    // The computer slept, or its clock moved: what is compared would span what was not measured.
    const idle = last === undefined ? 0 : began - last;
    const broken = () => {
      before = undefined;
      times = undefined;
    };
    if (idle > GAP_MS || idle < 0) broken();
    const snapshot = await read();
    const reading = system.cpuTimes();
    const free = await system.freeGb();
    if (mine !== generation) return;
    const now = system.now();
    if (now - began > READ_MOST_MS || now < began) broken();
    const { cores, ramGb } = system.computer;
    const cpuBusy = times ? busyCores(times, reading, cores) : undefined;
    const measured = snapshot ? usage(before, snapshot) : undefined;
    const covers = times === undefined || last === undefined ? undefined : now - last;
    before = snapshot;
    times = reading;
    last = now;
    // The first look only gives the next something to compare with.
    if (covers === undefined) return;

    db ??= openTurns(turnsPath(env));
    const running = selectLive(db).filter((row) => row.state === 'running');
    const turns = running.map((row) => rootsOf(db as DatabaseSync, row));
    const known = knownSessions(projects(), now);
    const { shares, used, under } = split(
      measured,
      {
        cores,
        ramGb,
        ...(cpuBusy === undefined ? {} : { cpuBusy }),
        ...(free === undefined ? {} : { ramUsedGb: ramGb - free }),
      },
      turns,
      known.sessions,
      known.beating,
    );
    const writing = db;
    transaction(writing, () => {
      deleteStaleMembers(writing);
      insertSample(writing, record(now, covers, shares), KEPT_MS);
      // Without the processes read nothing is known of what is under a turn: what was noted stands.
      if (!measured?.processes) return;
      for (const row of running) {
        const members = (under.get(row.id) ?? []).flatMap(({ pid, started }) =>
          pid === row.pid || pid === row.child_pid || started === undefined
            ? []
            : [{ pid, start: started }],
        );
        updateMeasured(writing, row.id, now, used.get(row.id), members);
      }
    });
  };

  const tick = async (): Promise<void> => {
    if (!lock || busy) return;
    busy = true;
    try {
      await measure();
    } catch {
      // A file too busy, a disk full: this moment is not measured.
    } finally {
      busy = false;
    }
  };

  const look = (): Promise<void> => {
    if (closed) return Promise.resolve();
    if (!enabled()) {
      if (lock) stop();
      return Promise.resolve();
    }
    if (starting) return starting;
    if (lock || system.now() < retryLockAt) return Promise.resolve();
    starting = (async () => {
      const taken = await takeRepoLock(join(oteaHome(env), 'meter-lock'), system.lock);
      if (taken.kind !== 'held') {
        retryLockAt = system.now() + RETRY_MS;
      } else if (closed || !enabled()) {
        taken.release();
      } else {
        lock = taken;
        schedule(0);
      }
    })()
      .catch(() => {
        retryLockAt = system.now() + RETRY_MS;
      })
      .finally(() => {
        starting = undefined;
      });
    return starting;
  };

  return {
    look,
    tick,
    close() {
      closed = true;
      stop();
    },
  };
}

function rootsOf(db: DatabaseSync, row: RequestRow): TurnRoots {
  return {
    id: row.id,
    roots: [
      { pid: row.pid, started: row.pid_start },
      ...(row.child_pid === null ? [] : [{ pid: row.child_pid, started: row.child_start }]),
      ...selectMembers(db, row.id).map(({ pid, start }) => ({ pid, started: start })),
    ],
  };
}

// One moment: each thing's share, or nothing where it was not read. All three absent is a moment
// not measured.
export type MeterReading = {
  at: number;
  cpu: Share | null;
  ram: Share | null;
  gpu: Share | null;
};

export type MeterView = {
  enabled: boolean;
  computer: Computer;
  // The stretch the series covers.
  from: number;
  to: number;
  // The newest reading while it is recent; else nothing is said of now.
  last: MeterReading | null;
  // Oldest first. Where time was not measured there is a reading with all three absent, so a curve
  // is drawn broken there.
  series: MeterReading[];
};

const shareOf = (total: number | null, agents: number | null): Share | null =>
  total === null ? null : { total, agents, you: agents === null ? null : total - agents };

const readingOf = (row: SampleRow): MeterReading => ({
  at: row.at,
  cpu: shareOf(row.cpu, row.cpu_agents),
  ram: shareOf(row.ram, row.ram_agents),
  gpu: shareOf(row.gpu, row.gpu_agents),
});

const hole = (at: number): MeterReading => ({ at, cpu: null, ram: null, gpu: null });

// The last reading and the last 10 minutes, for a page: one read of a file, no process. With the
// switch off there is nothing, and no file is made.
export function readMeter(env: Env = process.env, now: number = Date.now()): MeterView {
  const view: MeterView = {
    enabled: turnsSettings(env).enabled,
    computer: { cores: cpus().length, ramGb: totalmem() / GIB },
    from: now - KEPT_MS,
    to: now,
    last: null,
    series: [],
  };
  if (!view.enabled) return view;
  const rows = readSamples(turnsPath(env), view.from, now);
  const newest = rows.at(-1);
  if (!newest) return view;
  let after = view.from;
  for (const row of rows) {
    // What a row covers was measured, however long it took.
    if (row.at - (row.covers ?? 0) - after > GAP_MS)
      view.series.push(hole(after === view.from ? after : after + SAMPLE_MS));
    view.series.push(readingOf(row));
    after = row.at;
  }
  // The next is as far off as this one was: a slow reader's newest is still of now until then.
  const fresh = Math.max(GAP_MS, (newest.covers ?? 0) + SAMPLE_MS);
  if (now - newest.at > fresh) view.series.push(hole(newest.at + SAMPLE_MS));
  else view.last = readingOf(newest);
  return view;
}
