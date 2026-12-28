import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer } from '../server/server.ts';
import { openDatabase } from '../store/database.ts';
import { migrate } from '../store/migrations.ts';
import { markListening, saveHarness } from '../store/queries.ts';
import { openTurns, selectByToken, selectMembers } from '../store/turns.ts';
import { createMeter, type Meter, type MeterSystem, readMeter } from './meter.ts';
import type { Proc, Snapshot } from './meter-read.ts';
import type { Project } from './project.ts';
import { lookTurn, newTicket, noteChild, setTurns, type TurnsSystem, turnsPath } from './turns.ts';

// The sampler over a computer of the test's own: a clock it moves, processes it lists and a reader
// it can break. No process is started.

const CORES = 16;
let env: { OTEA_HOME: string };
let meters: Meter[];
// What runs: each with the cores it keeps busy and its memory (GB).
let table: Array<Omit<Proc, 'cpuMs' | 'ramGb'> & { cores: number; ramGb: number }>;
let made: number;
let closed: number;
let broken: boolean;
let busy: number;
let pid: number;
// How long the reader takes, and when each of its reads began and ended.
let slow: number;
let reads: Array<{ began: number; ended?: number }>;
// The turns each reading was asked about.
let asked: unknown[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
  env = { OTEA_HOME: mkdtempSync(join(tmpdir(), 'otea-meter-')) };
  meters = [];
  table = [];
  made = 0;
  closed = 0;
  broken = false;
  busy = 8;
  pid = 9000;
  slow = 0;
  reads = [];
  asked = [];
});

afterEach(() => {
  for (const meter of meters) meter.close();
  vi.useRealTimers();
  rmSync(env.OTEA_HOME, { recursive: true, force: true, maxRetries: 10 });
});

const born = Date.parse('2027-01-01T00:00:00Z');

const process = (of: number, parent: number, cores = 0, ramGb = 0) => ({
  pid: of,
  parent,
  name: 'node',
  started: born,
  cores,
  ramGb,
});

const snapshot = (): Snapshot => ({
  processes: {
    at: Date.now(),
    list: table.map(({ cores, ramGb, ...each }) => ({
      ...each,
      ramGb,
      // What it has used since the test's clock began, at a steady pace.
      cpuMs: cores * (Date.now() - 1_800_000_000_000),
    })),
  },
  cards: [{ total: 40, byPid: new Map([[101, 30]]) }],
});

function system(): MeterSystem {
  const self = ++pid;
  return {
    now: Date.now,
    computer: { cores: CORES, ramGb: 32 },
    cpuTimes: () => {
      const passed = Date.now() - 1_800_000_000_000;
      return { total: CORES * passed, idle: (CORES - busy) * passed };
    },
    freeGb: async () => 24,
    collector: () => {
      made++;
      return {
        read: async (turns?: unknown) => {
          if (broken) throw new Error('gone');
          asked.push(turns);
          const read: (typeof reads)[number] = { began: Date.now() };
          reads.push(read);
          if (slow) await new Promise((resolve) => setTimeout(resolve, slow));
          read.ended = Date.now();
          return snapshot();
        },
        close: () => {
          closed++;
        },
      };
    },
    lock: {
      pid: self,
      now: Date.now,
      alive: () => true,
      startOf: async () => born,
      staleMs: 60_000,
    },
  };
}

function meterOn(projects: Project[] = []): Meter {
  const meter = createMeter({ env, projects: () => projects, system: system() });
  meters.push(meter);
  return meter;
}

// Time passing for a sampler that runs: its own timer does the reading.
const passes = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function started(meter: Meter): Promise<Meter> {
  await meter.look();
  await passes(0);
  return meter;
}

const on = () => setTurns(env, { enabled: true, mode: 'all' });

describe('the switch off', () => {
  it('makes no file, no reader and no timer, and keeps nothing to show', async () => {
    const meter = meterOn();
    await meter.look();
    await passes(60_000);
    await meter.tick();
    expect(readdirSync(env.OTEA_HOME)).toEqual([]);
    expect(made).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(readMeter(env)).toMatchObject({ enabled: false, last: null, series: [] });
    expect(existsSync(turnsPath(env))).toBe(false);
  });

  it('stops the reader and its timer when it is turned off', async () => {
    on();
    const meter = await started(meterOn());
    await passes(5000);
    setTurns(env, { enabled: false });
    await meter.look();
    expect(closed).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(readdirSync(join(env.OTEA_HOME, 'meter-lock'))).toEqual([]);
  });
});

describe('a sampler that runs', () => {
  beforeEach(() => {
    on();
  });

  it('keeps each moment with the agents’ part and the person’s, which add up', async () => {
    const db = openDatabase(':memory:');
    migrate(db);
    markListening(db, 'ana', new Date().toISOString());
    saveHarness(db, 'ana', 100, true, born);
    table = [process(100, 1, 1, 1), process(101, 100, 3, 3), process(200, 1, 4, 4)];
    await started(meterOn([{ db } as Project]));
    // The first look only gives the next something to compare with.
    expect(readMeter(env).series).toEqual([]);
    await passes(5000);
    const view = readMeter(env);
    expect(view.last).toEqual({
      at: Date.now(),
      cpu: { total: 50, agents: 25, you: 25 },
      ram: { total: 25, agents: 13, you: 12 },
      gpu: { total: 40, agents: 30, you: 10 },
    });
    db.close();
  });

  it('keeps ten minutes, and lets go of what is older', async () => {
    await started(meterOn());
    await passes(12 * 60_000);
    const view = readMeter(env);
    expect(view.series.length).toBeGreaterThanOrEqual(119);
    expect(view.series.every((each) => each.cpu !== null)).toBe(true);
    // Counted in the file: what is read is ten minutes whether or not anything was let go.
    const db = openTurns(turnsPath(env));
    const { rows } = db.prepare('SELECT count(*) AS rows FROM samples').get() as { rows: number };
    db.close();
    expect(rows).toBeLessThanOrEqual(121);
  });

  // A loaded computer is when listing its processes takes longest, and when the meter matters.
  it('records with a reader slower than the gap between looks, resting between reads', async () => {
    slow = 15_000;
    await started(meterOn());
    await passes(120_000);
    const view = readMeter(env);
    const shape = view.series.map((each) => (each.cpu === null ? '.' : 'x')).join('');
    // Whole from the first one: a slow reading is no time nobody measured.
    expect(shape).toMatch(/^\.x{4,}$/);
    expect(view.last).not.toBeNull();
    expect(reads.length).toBeGreaterThan(3);
    for (let at = 1; at < reads.length; at++) {
      const before = reads[at - 1]?.ended ?? 0;
      expect((reads[at]?.began ?? 0) - before).toBeGreaterThanOrEqual(2000);
    }
  });

  it('draws a gap where the computer slept in the middle of a read', async () => {
    slow = 15_000;
    await started(meterOn());
    await passes(60_000);
    expect(reads.at(-1)?.ended).toBeUndefined();
    vi.setSystemTime(Date.now() + 300_000);
    await passes(60_000);
    const shape = readMeter(env)
      .series.map((each) => (each.cpu === null ? '.' : 'x'))
      .join('');
    expect(shape).toMatch(/^\.x+\.x+$/);
  });

  it('leaves a moment nobody measured as a gap, never as nothing used', async () => {
    const meter = await started(meterOn());
    await passes(20_000);
    // The computer slept: the clock moves and no timer ran meanwhile.
    vi.setSystemTime(Date.now() + 120_000);
    await passes(15_000);
    // Measured, then broken, then measured again: one hole between the two stretches, and one
    // before the first (the ten minutes before the server started).
    const shape = readMeter(env)
      .series.map((each) => (each.cpu === null ? '.' : 'x'))
      .join('');
    expect(shape).toMatch(/^\.x+\.x+$/);
    // Closed: what is shown of now is nothing, and the curve ends broken.
    meter.close();
    vi.setSystemTime(Date.now() + 60_000);
    const view = readMeter(env);
    expect(view.last).toBeNull();
    expect(view.series.at(-1)).toMatchObject({ cpu: null, ram: null, gpu: null });
  });

  it('makes a reader that dies again, waiting longer each time, and still says the totals', async () => {
    broken = true;
    await started(meterOn());
    expect(made).toBe(1);
    await passes(5000);
    expect(made).toBe(2);
    await passes(5000);
    expect(made).toBe(2);
    await passes(5000);
    expect(made).toBe(3);
    await passes(20_000);
    expect(made).toBe(4);
    expect(closed).toBe(4);
    expect(readMeter(env).last).toMatchObject({
      cpu: { total: 50, agents: null, you: null },
      gpu: null,
    });
    broken = false;
    await passes(60_000);
    expect(readMeter(env).last?.gpu).not.toBeNull();
  });

  it('is one for the computer, and the next takes over when it goes', async () => {
    const first = await started(meterOn());
    const second = await started(meterOn());
    await passes(5000);
    expect(made).toBe(1);
    first.close();
    await passes(15_000);
    await second.look();
    await passes(5000);
    expect(made).toBe(2);
    expect(readMeter(env).last).not.toBeNull();
  });
});

describe('the desk’s server', () => {
  const nothing = { list: () => [], get: () => undefined, close: () => {} };
  const served = () =>
    createServer(nothing, {
      token: 'key',
      env,
      livenessEveryMs: 2000,
      meter: (projects) => {
        const meter = createMeter({ env, projects, system: system() });
        meters.push(meter);
        return meter;
      },
    });

  it('starts and stops the sampler with the switch, and ends it when it closes', async () => {
    const server = served();
    // Off: the server's passes make nothing.
    await passes(30_000);
    expect(made).toBe(0);
    expect(readdirSync(env.OTEA_HOME)).toEqual([]);
    on();
    await passes(10_000);
    expect(made).toBe(1);
    setTurns(env, { enabled: false });
    await passes(5000);
    expect(closed).toBe(1);
    on();
    await passes(10_000);
    server.close();
    expect(closed).toBe(2);
  });
});

describe('what it notes of a running turn', () => {
  const turns: TurnsSystem = {
    now: Date.now,
    alive: (of) => table.some((each) => each.pid === of),
    startOf: async () => born,
    self: async () => ({ pid: 500, start: born }),
    computer: () => ({ cores: CORES, ramGb: 32 }),
    load: async () => ({ cpuBusy: 0, ramFreeGb: 32 }),
    committable: async () => undefined,
  };

  it('what it takes, for the queue to count, and what is under it, to hold its room', async () => {
    on();
    // otea run (500), its command (501) and what the command started (502).
    table = [process(500, 1), process(501, 500, 2, 1), process(502, 501, 4, 2)];
    const ticket = await newTicket(
      { project: null, label: null, program: 'node', cpu: 1, ram: 1, gpu: false },
      turns,
    );
    const db = openTurns(turnsPath(env));
    await lookTurn(db, ticket, turns);
    noteChild(db, ticket, 501, born);
    await started(meterOn());
    await passes(5000);
    const row = selectByToken(db, ticket.token);
    expect(row?.used_cpu).toBeCloseTo(6, 5);
    expect(row?.used_ram).toBeCloseTo(3, 5);
    expect(row?.used_at).toBe(Date.now());
    expect(selectMembers(db, row?.id ?? 0)).toEqual([{ pid: 502, start: born, seen: Date.now() }]);
    // The reader is told whose programs to count for the turn: what the turn started, not otea run.
    expect(asked.at(0)).toEqual([{ id: row?.id, roots: [{ pid: 501, started: born }] }]);
    // The holder and its command die: what was seen under them is what holds the turn.
    table = [process(502, 501, 4, 2)];
    await passes(5000);
    expect(selectMembers(db, row?.id ?? 0).map((each) => each.pid)).toEqual([502]);
    expect(selectByToken(db, ticket.token)?.used_cpu).toBeCloseTo(4, 5);
    db.close();
  });
});
