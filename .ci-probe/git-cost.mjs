// What a test's git work costs on this runner: init, commit, a bare origin and a push, N times, four at a
// time (the processes project's four workers), with the slowest and the failures with their stderr.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const label = process.argv[2] ?? '';
const git = (cwd, ...args) =>
  new Promise((resolve) => {
    const started = performance.now();
    const child = spawn('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      windowsHide: true,
    });
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => resolve({ code, err, ms: performance.now() - started, args }));
  });
const failures = [];
const times = [];
async function one(i) {
  const dir = mkdtempSync(join(tmpdir(), 'probe-'));
  const origin = mkdtempSync(join(tmpdir(), 'probe-origin-'));
  const steps = [
    [dir, 'init', '--quiet', '-b', 'main'],
    [origin, 'init', '--bare', '-q', '-b', 'main'],
  ];
  for (const [cwd, ...args] of steps) {
    const r = await git(cwd, ...args);
    times.push(r.ms);
    if (r.code !== 0) failures.push({ i, args: r.args.join(' '), code: r.code, err: r.err.trim() });
  }
  for (let f = 0; f < 3; f++) {
    mkdirSync(join(dir, 'd'), { recursive: true });
    writeFileSync(join(dir, 'd', `f${f}.txt`), `${i} ${f}\n`.repeat(50));
    for (const args of [
      ['add', '.'],
      ['commit', '-q', '-m', `c${f}`],
    ]) {
      const r = await git(dir, ...args);
      times.push(r.ms);
      if (r.code !== 0)
        failures.push({ i, args: r.args.join(' '), code: r.code, err: r.err.trim() });
    }
  }
  for (const args of [
    ['remote', 'add', 'origin', origin],
    ['push', '-q', 'origin', 'main'],
    ['rev-parse', 'main'],
  ]) {
    const r = await git(dir, ...args);
    times.push(r.ms);
    if (r.code !== 0) failures.push({ i, args: r.args.join(' '), code: r.code, err: r.err.trim() });
  }
}
const total = performance.now();
let next = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (next < 60) await one(next++);
  }),
);
times.sort((a, b) => a - b);
const q = (p) => times[Math.min(times.length - 1, Math.floor(times.length * p))].toFixed(0);
console.log(
  `[${label}] 60 repos x ${times.length / 60} git calls: ${((performance.now() - total) / 1000).toFixed(1)} s; per call median ${q(0.5)} ms, p95 ${q(0.95)} ms, p99 ${q(0.99)} ms, max ${q(1)} ms; failures ${failures.length}`,
);
for (const f of failures.slice(0, 10)) console.log('FAIL', JSON.stringify(f));
