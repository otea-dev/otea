import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMeter, type Meter, readMeter } from '../app/meter.ts';
import { type Snapshot, usage } from '../app/meter-read.ts';
import { systemCollector } from '../app/meter-system.ts';
import { processAlive } from '../app/presence.ts';
import { readTurns, setTurns, turnsPath } from '../app/turns.ts';
import { systemTurns } from '../app/turns-computer.ts';
import { openTurns, selectLive, selectMembers } from '../store/turns.ts';
import { until, untilWritten } from './testing.ts';

// The sampler on this computer's real processes. Every process here is the test's own, and only
// those are ended.

const WORKER = fileURLToPath(new URL('./turns-worker.ts', import.meta.url));

let dir: string;
let env: { OTEA_HOME: string };
let started: ChildProcess[];
// Ids the test's own scripts wrote.
let noted: number[];
let meters: Meter[];

beforeEach(() => {
  env = { OTEA_HOME: mkdtempSync(join(tmpdir(), 'otea-meter-home-')) };
  dir = mkdtempSync(join(tmpdir(), 'otea meter '));
  started = [];
  noted = [];
  meters = [];
});

afterEach(async () => {
  for (const meter of meters) meter.close();
  for (const child of started) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  for (const pid of noted) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Ended.
    }
  }
  await until(() => noted.every((pid) => !processAlive(pid)), 10_000);
  for (const folder of [env.OTEA_HOME, dir]) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10 });
  }
});

const script = (name: string, source: string): string => {
  const path = join(dir, name);
  writeFileSync(path, source);
  return path;
};

const run = (args: string[], options: { env?: NodeJS.ProcessEnv } = {}) => {
  const child = spawn(process.execPath, args, {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'inherit'],
    ...options,
  });
  started.push(child);
  return child;
};

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('the reader of this system', () => {
  it('says of a busy process its parent, the cores it keeps busy and its own memory', async () => {
    const busy = run([
      '-e',
      'const held = Buffer.alloc(100 * 2 ** 20, 1); const until = Date.now() + 120000; while (Date.now() < until) held[0]++;',
    ]);
    const collector = systemCollector();
    try {
      await until(() => busy.pid !== undefined);
      await pause(1000);
      const before: Snapshot = await collector.read();
      await pause(2000);
      const measured = usage(before, await collector.read());
      const mine = measured.processes?.find((each) => each.pid === busy.pid);
      expect(mine?.parent).toBe(process.pid);
      // One thread of its own, on a computer that may be busy.
      expect(mine?.cores).toBeGreaterThan(0.1);
      expect(mine?.cores).toBeLessThan(1.5);
      expect(mine?.ramGb).toBeGreaterThan(0.08);
      expect(mine?.ramGb).toBeLessThan(0.5);
    } finally {
      collector.close();
    }
  });

  it.skipIf(process.platform !== 'win32')(
    'ends with who started it, however that one ends',
    async () => {
      const module = pathToFileURL(
        fileURLToPath(new URL('../app/meter-system.ts', import.meta.url)),
      ).href;
      const out = join(dir, 'reader.txt');
      const holder = script(
        'holder.mjs',
        `import { writeFileSync } from 'node:fs';
        const { windowsCollector } = await import(${JSON.stringify(module)});
        const reader = windowsCollector();
        await reader.read();
        writeFileSync(${JSON.stringify(out)}, String(reader.pid));
        setInterval(() => {}, 1000);`,
      );
      const child = run(['--disable-warning=ExperimentalWarning', holder]);
      const reader = Number(await untilWritten(out, 40_000));
      expect(processAlive(reader)).toBe(true);
      child.kill('SIGKILL');
      await until(() => !processAlive(reader), 20_000);
    },
  );
});

// Starts a process of its own that outlives it: on a system with groups, in one of its own.
const LEAVES = `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore', detached: true, windowsHide: true });
writeFileSync(process.argv[2], JSON.stringify([process.pid, child.pid]));
setInterval(() => {}, 1000);
`;

const members = () => {
  const db = openTurns(turnsPath(env));
  try {
    return selectLive(db).flatMap((row) =>
      selectMembers(db, row.id).map((each) => ({ ...each, holder: row.pid, child: row.child_pid })),
    );
  } finally {
    db.close();
  }
};

describe('a turn and the sampler together', () => {
  it('holds the room of a dead holder while what it left runs, and keeps what was measured', async () => {
    setTurns(env, { enabled: true, mode: 'all' });
    const meter = createMeter({ env, projects: () => [], everyMs: 1000 });
    meters.push(meter);
    await meter.look();

    const out = join(dir, 'ids.json');
    const { OTEA_AGENT: _agent, OTEA_TURN: _turn, ...own } = process.env;
    const holder = run(
      [
        '--disable-warning=ExperimentalWarning',
        WORKER,
        'run',
        '--gpu',
        '--',
        process.execPath,
        script('leaves.cjs', LEAVES),
        out,
      ],
      { env: { ...own, OTEA_HOME: env.OTEA_HOME } },
    );
    const [command, left] = JSON.parse(await untilWritten(out, 60_000)) as [number, number];
    noted.push(command, left);
    await until(() => members().some((each) => each.pid === left), 60_000);
    await until(() => readMeter(env).last?.ram?.agents !== null, 30_000);
    const watchdog = members()[0]?.child;
    if (watchdog) noted.push(watchdog);

    // The holder, its watchdog and the command are ended at once; only what it left goes on. The
    // holder first, so that it cannot give the turn back.
    holder.kill('SIGKILL');
    for (const pid of [watchdog, command]) {
      try {
        if (pid) process.kill(pid, 'SIGKILL');
      } catch {
        // Ended with the one above it.
      }
    }
    await until(() => !processAlive(command), 20_000);
    expect(processAlive(left)).toBe(true);
    const system = systemTurns();
    await pause(3000);
    expect((await readTurns(env, system)).working).toHaveLength(1);
    process.kill(left, 'SIGKILL');
    await until(() => !processAlive(left), 10_000);
    expect((await readTurns(env, system)).working).toHaveLength(0);
  }, 180_000);
});
