// Runs one slot's share of the questions, each in both arms, one run at a time. A saved record is
// skipped; the file STOP in the results folder, a weekly share of 0.93 or a refusal stop before the
// next run; at 0.85 of the five-hour window it waits for the window to start again.
//   node run.mjs <slot> <question file> <runs folder name> [id ...]
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { endTree, lowPriority, OUT, sleep } from './lib.mjs';

const [slot, file, folder, ...only] = process.argv.slice(2);
const list = JSON.parse(readFileSync(file, 'utf8'));
const questions = list.questions ?? list;
const out = join(OUT, folder);
mkdirSync(out, { recursive: true });
const STOP = join(OUT, 'STOP');
const QUOTA = join(OUT, 'quota.json');
const WEEKLY = 0.93;
const FIVE_HOUR = 0.85;
lowPriority();
const note = (text) => {
  console.log(text);
  appendFileSync(join(out, `slot-${slot}.log`), `${new Date().toISOString()} ${text}\n`);
};

// Which slot takes a question, and which arm goes first: by its place in the file, in twos, so that
// neither slot holds one order.
const mine = questions
  .map((q, at) => ({ id: q.id, at }))
  .filter(({ id, at }) =>
    only.length ? only.includes(id) : (Math.floor(at / 2) % 2) + 1 === Number(slot),
  );

async function mayGo() {
  for (;;) {
    if (existsSync(STOP)) return 'STOP file';
    const quota = existsSync(QUOTA) ? JSON.parse(readFileSync(QUOTA, 'utf8')) : undefined;
    if (!quota) return undefined;
    if (quota.status === 'rejected' || quota.overage) return 'the program refuses or paid usage';
    if (quota.weekly >= WEEKLY) return `weekly quota ${quota.weekly}`;
    const reset = (quota.fiveHourResetsAt ?? 0) * 1000;
    if (!(quota.fiveHour >= FIVE_HOUR) || Date.now() > reset) return undefined;
    note(`five-hour window at ${quota.fiveHour}: waits until ${new Date(reset).toISOString()}`);
    while (Date.now() <= reset + 30_000 && !existsSync(STOP)) await sleep(15_000);
  }
}

function runOne(id, arm) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(import.meta.dirname, 'one.mjs'), file, id, out], {
      env: { ...process.env, ARM: arm, SLOT: slot },
      windowsHide: true,
    });
    let said = '';
    const keep = (data) => {
      said += data;
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    // Beyond the run's own watchdog: its tree ends by its PID.
    const guard = setTimeout(() => endTree(child.pid), 12 * 60_000);
    child.on('close', (code) => {
      clearTimeout(guard);
      done({ code, said });
    });
  });
}

let failed = 0;
outer: for (const { id, at } of mine) {
  for (const arm of at % 2 ? ['new', 'now'] : ['now', 'new']) {
    const saved = join(out, `${id}-${arm}.json`);
    if (existsSync(saved)) continue;
    const why = await mayGo();
    if (why) {
      note(`stopped before ${id}-${arm}: ${why}`);
      process.exitCode = 3;
      break outer;
    }
    note(`start ${id}-${arm}`);
    const { code, said } = await runOne(id, arm);
    note(said.trim().slice(-1500));
    if (existsSync(saved)) {
      failed = 0;
      const { quota } = JSON.parse(readFileSync(saved, 'utf8'));
      if (quota) writeFileSync(QUOTA, JSON.stringify(quota));
    } else {
      note(`${id}-${arm} NOT RUN, exit ${code}`);
      writeFileSync(join(out, `${id}-${arm}.failed-${Date.now()}.txt`), said);
      // Two runs in a row that fail stop the slot.
      if (++failed >= 2) {
        note('two runs in a row failed: stopped');
        process.exitCode = 4;
        break outer;
      }
    }
  }
}
note(`slot ${slot} ended`);
