// How soon does this machine hand a process id out again, with four spawn loops going (what four
// workers of the processes project do), and how many of those reuses fall in the same second.
import { spawn } from 'node:child_process';

const label = process.argv[2] ?? '';
const seen = new Map();
const gaps = [];
let spawned = 0;
const end = Date.now() + 25_000;
const once = () =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', '0'], { windowsHide: true, stdio: 'ignore' });
    const at = Date.now();
    child.on('close', () => resolve());
    spawned++;
    const pid = child.pid;
    if (pid !== undefined) {
      if (seen.has(pid)) gaps.push(at - seen.get(pid));
      seen.set(pid, at);
    }
  });
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (Date.now() < end) await once();
  }),
);
gaps.sort((a, b) => a - b);
const within = (ms) => gaps.filter((g) => g < ms).length;
console.log(
  `[${label}] spawned ${spawned} in 25 s (${(spawned / 25).toFixed(0)}/s); ids seen again ${gaps.length}; min gap ${gaps[0]} ms, median ${gaps[gaps.length >> 1]} ms; reused within 1 s: ${within(1000)}, within 250 ms: ${within(250)}`,
);
