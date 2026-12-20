import { appendFileSync } from 'node:fs';
import { processAlive } from '../app/presence.ts';
import { processStartAsync } from '../app/process-start.ts';
import { takeRepoLock } from '../app/repo-lock.ts';

// A process of the tests of the repository lock: it takes the lock `times` times, and each time writes
// when it is in and out of what the lock keeps to one at a time.
const [dir = '', out = '', times = '1'] = process.argv.slice(2);

for (let n = 0; n < Number(times); n++) {
  const taken = await takeRepoLock(dir, {
    pid: process.pid,
    now: Date.now,
    startOf: processStartAsync,
    alive: processAlive,
    waitMs: 60_000,
    pollMs: 20,
  });
  if (taken.kind !== 'held') {
    appendFileSync(out, `${process.pid} not-held ${taken.kind}\n`);
    continue;
  }
  appendFileSync(out, `${process.pid} in\n`);
  await new Promise((resume) => setTimeout(resume, 30));
  appendFileSync(out, `${process.pid} out\n`);
  taken.release();
}
