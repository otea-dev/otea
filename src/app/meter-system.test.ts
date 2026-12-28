import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { until } from '../cli/testing.ts';
import type { Snapshot } from './meter-read.ts';
import { windowsCollector } from './meter-system.ts';

// The reader of processes on the real Windows, over a program of the test's own.

// Keeps one core busy for a second, says it is ready and, when told, runs three workers one after
// the other that live half a second each; it says how much processor they used and stays.
const PARENT = `
const { spawnSync } = require('node:child_process');
const { existsSync, writeFileSync } = require('node:fs');
const [ready, go, done] = process.argv.slice(2);
// Keeps a core busy for that many microseconds of processor, and returns how many it used.
function burn(wanted) {
  const from = process.cpuUsage();
  let used = 0;
  while (used < wanted) {
    const now = process.cpuUsage(from);
    used = now.user + now.system;
  }
  return used;
}
const WORKER = burn.toString() + ' process.stdout.write(String(burn(500000)));';
burn(1000000);
writeFileSync(ready, '');
const timer = setInterval(() => {
  if (!existsSync(go)) return;
  clearInterval(timer);
  let used = 0;
  for (let i = 0; i < 3; i++) {
    used += Number(spawnSync(process.execPath, ['-e', WORKER], { encoding: 'utf8' }).stdout);
  }
  writeFileSync(done, String(used / 1000));
  setTimeout(() => {}, 60000);
}, 50);
`;

describe.runIf(process.platform === 'win32')('the reader on Windows', () => {
  it('counts for a turn the programs that began and ended between two readings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'otea-reader-'));
    const [script, ready, go, done] = ['parent.cjs', 'ready', 'go', 'done'].map((name) =>
      join(dir, name),
    ) as [string, string, string, string];
    writeFileSync(script, PARENT);
    const parent = spawn(process.execPath, [script, ready, go, done], { stdio: 'ignore' });
    const reader = windowsCollector();
    const turns = [{ id: 7, roots: [{ pid: parent.pid as number, started: null }] }];
    const ofTurn = (snapshot: Snapshot) => snapshot.jobs?.list.find((each) => each.turn === 7);
    try {
      await until(() => existsSync(ready), 30_000);
      const before = await reader.read(turns);
      // What it used before the turn's programs were counted is not counted now.
      expect(ofTurn(before)?.cpuMs).toBeLessThan(500);
      writeFileSync(go, '');
      await until(() => existsSync(done) && readFileSync(done, 'utf8') !== '', 30_000);
      const after = await reader.read(turns);
      const workers = Number(readFileSync(done, 'utf8'));
      expect(workers).toBeGreaterThan(1400);
      expect((ofTurn(after)?.cpuMs ?? 0) - (ofTurn(before)?.cpuMs ?? 0)).toBeGreaterThan(
        workers * 0.9,
      );
      // With no turn asked about, nothing is said of one.
      expect((await reader.read()).jobs).toBeUndefined();
    } finally {
      reader.close();
      parent.kill();
      await until(() => parent.exitCode !== null || parent.signalCode !== null, 10_000);
      rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    }
  });
});
