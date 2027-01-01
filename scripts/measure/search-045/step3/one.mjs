// One run: one question said alone to a new session of one arm, in a fresh copy of the world.
//   ARM=now|new SLOT=1|2 node one.mjs <question file> <id> <output folder>
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { drive, withDb } from './drive.mjs';
import {
  ARM,
  checkPackage,
  DIR,
  endTree,
  lowPriority,
  programsOf,
  readLog,
  restore,
  SLOT,
  SLOT_DIR,
  setClock,
  VERSION,
} from './lib.mjs';

const [file, id, out] = process.argv.slice(2);
const list = JSON.parse(readFileSync(file, 'utf8'));
const question = (list.questions ?? list).find((each) => each.id === id);
if (!question) throw new Error(`no question ${id} in ${file}`);
const RUN_LIMIT = 10 * 60_000;
lowPriority();
checkPackage();
mkdirSync(out, { recursive: true });
const name = `${id}-${ARM}`;
const log = join(out, `${name}.jsonl`);
rmSync(log, { force: true });
restore();
// The world's clock stands a day after its last message, in both arms, and moves on.
const meta = JSON.parse(readFileSync(join(SLOT_DIR, 'meta.json'), 'utf8'));
setClock(DIR, Date.parse(meta.lastAt) + 24 * 3600_000);

// The `otea` Otea puts first on the held program's PATH, and the program it names.
const heldOtea = (lines) =>
  lines
    .filter((l) => l.dir === 'rules' && l.path[0]?.includes('held-bin'))
    .map((l) => ({ folder: l.path[0], otea: readFileSync(join(l.path[0], 'otea'), 'utf8') }));

const started = Date.now();
const w = await drive({ log });
// Whatever hangs, the run ends: its programs are ended by their PIDs.
const watchdog = setTimeout(() => {
  console.log(name, 'TIME LIMIT');
  for (const pid of programsOf(log)) endTree(pid);
  endTree(w.server.pid);
  process.exit(2);
}, RUN_LIMIT);
try {
  await w.api('/assistant/link', { mode: 'direct', harness: 'claude' });
  await w.api('/assistant/link/set', { permission: 'ask' });
  await w.ready();
  const turnsBefore = readLog(log).filter((l) => l.dir === 'in' && l.line.type === 'user').length;
  const got = await w.say(question.question);
  const lines = readLog(log);
  const record = {
    id,
    arm: ARM,
    slot: SLOT,
    version: VERSION,
    started,
    ended: Date.now(),
    turnsBefore,
    ...got,
    // The proof of the arm and of a new session.
    rules: lines.filter((l) => l.dir === 'rules'),
    launches: lines.filter((l) => l.dir === 'args').map((l) => l.args),
    held: heldOtea(lines),
    link: withDb(DIR, (db) => db.prepare('SELECT * FROM assistant_link').get()),
    asked: w.asked,
    denied: w.denied,
  };
  writeFileSync(join(out, `${name}.json`), JSON.stringify(record, null, 1));
  console.log(
    name,
    got.replies.length ? 'answered' : 'NO ANSWER',
    `${got.seconds}s $${got.sessionCost?.toFixed(3)} weekly ${got.quota?.weekly} 5h ${got.quota?.fiveHour} ${got.quota?.status}`,
  );
} finally {
  clearTimeout(watchdog);
  await w.close();
}
process.exit(0);
