import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Mode } from '../app/turns-judge.ts';
import { openWithSetup } from './database.ts';
import { applyMigrations } from './migrations.ts';

// The turns of this computer ($OTEA_HOME/turns.db): the switch and the mode, and who asked for room,
// holds it or held it. A file of its own: the machine database refuses an older `otea` when its
// version goes up, and turns are no reason for that.
export const TURNS_MIGRATIONS = [
  `
  CREATE TABLE settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    mode TEXT NOT NULL DEFAULT 'present' CHECK (mode IN ('present', 'all'))
  );
  INSERT INTO settings (id) VALUES (1);

  CREATE TABLE requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token TEXT NOT NULL UNIQUE,
    project TEXT,
    label TEXT,
    program TEXT NOT NULL,
    cpu REAL NOT NULL,
    ram REAL NOT NULL,
    gpu INTEGER NOT NULL CHECK (gpu IN (0, 1)),
    state TEXT NOT NULL CHECK (state IN ('waiting', 'running', 'ended')),
    asked INTEGER NOT NULL,
    started INTEGER,
    ended INTEGER,
    waited INTEGER NOT NULL DEFAULT 0,
    reason TEXT,
    pid INTEGER NOT NULL,
    pid_start INTEGER,
    child_pid INTEGER,
    child_start INTEGER,
    beat INTEGER NOT NULL
  );
  CREATE INDEX requests_state ON requests (state);
  `,
  // What the sampler measures (app/meter.ts): the last 10 minutes (percentages; NULL where it could
  // not be read), what each running turn takes, and what was seen under it, which holds its room
  // when those who held it are gone.
  `
  CREATE TABLE samples (
    at INTEGER PRIMARY KEY,
    cpu INTEGER,
    cpu_agents INTEGER,
    ram INTEGER,
    ram_agents INTEGER,
    gpu INTEGER,
    gpu_agents INTEGER
  );
  ALTER TABLE requests ADD COLUMN used_cpu REAL;
  ALTER TABLE requests ADD COLUMN used_ram REAL;
  ALTER TABLE requests ADD COLUMN used_at INTEGER;
  CREATE TABLE members (
    request INTEGER NOT NULL,
    pid INTEGER NOT NULL,
    start INTEGER,
    seen INTEGER NOT NULL,
    PRIMARY KEY (request, pid)
  );
  `,
  // The numbers a waiting one's reason was said with, for the desk.
  `
  ALTER TABLE requests ADD COLUMN reason_needs REAL;
  ALTER TABLE requests ADD COLUMN reason_has REAL;
  `,
  // The place of one that left the queue without getting in, kept for a while for the same request
  // asking again (`again`: a hash of what was asked, never the words of it).
  `
  ALTER TABLE requests ADD COLUMN again TEXT;
  CREATE TABLE places (
    request INTEGER PRIMARY KEY,
    again TEXT NOT NULL,
    asked INTEGER NOT NULL,
    waited INTEGER NOT NULL,
    left_at INTEGER NOT NULL
  );
  `,
  // How long before a sample the reading it is compared with was taken: on a loaded computer they are
  // far apart, and that is no time nobody measured.
  `
  ALTER TABLE samples ADD COLUMN covers INTEGER;
  `,
  // The smallest a request may be cut to where no turn can give it more; NULL: what it asks is exact.
  `
  ALTER TABLE requests ADD COLUMN least_cpu REAL;
  ALTER TABLE requests ADD COLUMN least_ram REAL;
  `,
];

export type TurnsSettings = { enabled: boolean; mode: Mode };

export type RequestRow = {
  id: number;
  token: string;
  project: string | null;
  label: string | null;
  program: string;
  cpu: number;
  ram: number;
  gpu: number;
  state: 'waiting' | 'running' | 'ended';
  asked: number;
  started: number | null;
  ended: number | null;
  waited: number;
  reason: string | null;
  pid: number;
  pid_start: number | null;
  child_pid: number | null;
  child_start: number | null;
  beat: number;
  // What its processes took when last measured (cores, GB).
  used_cpu: number | null;
  used_ram: number | null;
  used_at: number | null;
  used_covers?: number | null;
  reason_needs: number | null;
  reason_has: number | null;
  again: string | null;
  least_cpu: number | null;
  least_ram: number | null;
};

// A place kept in the queue: the order it had (`request`), when it asked and how long it waited.
export type PlaceRow = { request: number; asked: number; waited: number };

// A process seen under a running turn, and when last.
export type MemberRow = { pid: number; start: number | null; seen: number };

export type SampleRow = {
  at: number;
  cpu: number | null;
  cpu_agents: number | null;
  ram: number | null;
  ram_agents: number | null;
  gpu: number | null;
  gpu_agents: number | null;
  // Milliseconds since the reading it is compared with; absent where not noted.
  covers?: number | null;
};

// What a connection waits for a lock: short, since who waits for a turn tries again, and a wait here
// stops the process from hearing Ctrl+C.
const BUSY_MS = 1000;

export function openTurns(path: string): DatabaseSync {
  return openWithSetup(path, (db) => {
    applyMigrations(db, TURNS_MIGRATIONS);
    db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`);
    return db;
  });
}

const OFF: TurnsSettings = { enabled: false, mode: 'present' };

export function selectSettings(db: DatabaseSync): TurnsSettings {
  const row = db.prepare('SELECT enabled, mode FROM settings WHERE id = 1').get();
  return row === undefined ? OFF : { enabled: row.enabled === 1, mode: row.mode as Mode };
}

// The switch and the mode, without creating or changing anything: off where there is no file, or one
// whose making was cut short. Throws where a file is there and cannot be read: nobody knows then
// whether turns are on.
export function readSettings(path: string): TurnsSettings {
  if (!existsSync(path)) return OFF;
  const db = new DatabaseSync(path, { readOnly: true, timeout: BUSY_MS });
  try {
    return selectSettings(db);
  } catch (error) {
    if (/no such table/.test((error as Error).message)) return OFF;
    throw error;
  } finally {
    db.close();
  }
}

export function updateSettings(db: DatabaseSync, settings: TurnsSettings): void {
  db.prepare('UPDATE settings SET enabled = ?, mode = ? WHERE id = 1').run(
    settings.enabled ? 1 : 0,
    settings.mode,
  );
}

// Those that wait or hold, in the order they asked.
// With how long the reading each measure came from covers (the sample taken with it).
export function selectLive(db: DatabaseSync): RequestRow[] {
  return db
    .prepare(
      `SELECT requests.*, samples.covers AS used_covers FROM requests
        LEFT JOIN samples ON samples.at = requests.used_at
        WHERE state != 'ended' ORDER BY id`,
    )
    .all() as RequestRow[];
}

export function selectByToken(db: DatabaseSync, token: string): RequestRow | undefined {
  return db.prepare('SELECT * FROM requests WHERE token = ?').get(token) as RequestRow | undefined;
}

export type NewRequest = Pick<
  RequestRow,
  | 'token'
  | 'project'
  | 'label'
  | 'program'
  | 'cpu'
  | 'ram'
  | 'gpu'
  | 'asked'
  | 'waited'
  | 'pid'
  | 'pid_start'
  | 'again'
  | 'least_cpu'
  | 'least_ram'
> & {
  // The order of a place taken back; without one it goes last.
  id?: number;
};

export function insertRequest(db: DatabaseSync, row: NewRequest): void {
  db.prepare(
    `INSERT INTO requests (id, token, project, label, program, cpu, ram, gpu, state, asked, waited, pid, pid_start, beat, again, least_cpu, least_ram)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id ?? null,
    row.token,
    row.project,
    row.label,
    row.program,
    row.cpu,
    row.ram,
    row.gpu,
    row.asked,
    row.waited,
    row.pid,
    row.pid_start,
    row.asked,
    row.again,
    row.least_cpu,
    row.least_ram,
  );
}

// Its time counts from its last sign, not from when somebody found it gone.
export function insertPlace(db: DatabaseSync, row: RequestRow): void {
  if (row.again === null) return;
  db.prepare(
    'INSERT OR REPLACE INTO places (request, again, asked, waited, left_at) VALUES (?, ?, ?, ?, ?)',
  ).run(row.id, row.again, row.asked, row.waited, row.beat);
}

// The oldest place kept for this request, taken (it is given once), after forgetting those kept for
// longer than `keptMs`, on a clock that may have gone back.
export function takePlace(
  db: DatabaseSync,
  again: string,
  now: number,
  keptMs: number,
): PlaceRow | undefined {
  db.prepare('DELETE FROM places WHERE abs(? - left_at) > ?').run(now, keptMs);
  const place = db
    .prepare('SELECT request, asked, waited FROM places WHERE again = ? ORDER BY request LIMIT 1')
    .get(again) as PlaceRow | undefined;
  if (place) db.prepare('DELETE FROM places WHERE request = ?').run(place.request);
  return place;
}

export function updateWaiting(
  db: DatabaseSync,
  id: number,
  waited: number,
  reason: string | null,
  beat: number,
  numbers: { needs: number | null; has: number | null },
): void {
  db.prepare(
    `UPDATE requests SET waited = ?, reason = ?, reason_needs = ?, reason_has = ?, beat = ?
     WHERE id = ? AND state = 'waiting'`,
  ).run(waited, reason, numbers.needs, numbers.has, beat, id);
}

// `given`: what it enters with, where that is less than what it asked for.
export function updateStarted(
  db: DatabaseSync,
  id: number,
  waited: number,
  now: number,
  given?: { cpu: number; ram: number },
): void {
  db.prepare(
    `UPDATE requests SET state = 'running', waited = ?, reason = NULL, started = ?, beat = ?,
       cpu = coalesce(?, cpu), ram = coalesce(?, ram)
     WHERE id = ?`,
  ).run(waited, now, now, given?.cpu ?? null, given?.ram ?? null, id);
}

export function updateChild(
  db: DatabaseSync,
  id: number,
  pid: number,
  started: number | null,
): void {
  db.prepare('UPDATE requests SET child_pid = ?, child_start = ? WHERE id = ?').run(
    pid,
    started,
    id,
  );
}

export function updateBeat(db: DatabaseSync, id: number, beat: number): void {
  db.prepare('UPDATE requests SET beat = ? WHERE id = ?').run(beat, id);
}

export function updateEnded(db: DatabaseSync, id: number, now: number): void {
  db.prepare("UPDATE requests SET state = 'ended', ended = ?, reason = NULL WHERE id = ?").run(
    now,
    id,
  );
}

export function deleteRequest(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM requests WHERE id = ?').run(id);
}

// Turns that ended longer ago than `keptMs`, on a clock that may have gone back.
export function deleteOldEnded(db: DatabaseSync, now: number, keptMs: number): void {
  db.prepare("DELETE FROM requests WHERE state = 'ended' AND abs(? - ended) > ?").run(now, keptMs);
}

export function selectMembers(db: DatabaseSync, request: number): MemberRow[] {
  return db
    .prepare('SELECT pid, start, seen FROM members WHERE request = ?')
    .all(request) as MemberRow[];
}

// What was measured of one running turn: what it takes (when it could be read) and what is under it.
export function updateMeasured(
  db: DatabaseSync,
  id: number,
  at: number,
  used: { cpu: number; ram: number } | undefined,
  members: ReadonlyArray<{ pid: number; start: number | null }>,
): void {
  if (used) {
    db.prepare(
      "UPDATE requests SET used_cpu = ?, used_ram = ?, used_at = ? WHERE id = ? AND state = 'running'",
    ).run(used.cpu, used.ram, at, id);
  }
  db.prepare('DELETE FROM members WHERE request = ?').run(id);
  const add = db.prepare(
    'INSERT OR REPLACE INTO members (request, pid, start, seen) VALUES (?, ?, ?, ?)',
  );
  for (const { pid, start } of members) add.run(id, pid, start, at);
}

export function deleteStaleMembers(db: DatabaseSync): void {
  db.exec(
    "DELETE FROM members WHERE request NOT IN (SELECT id FROM requests WHERE state = 'running')",
  );
}

// Adds a sample and lets go of those older than `keptMs`, on a clock that may have gone back.
export function insertSample(db: DatabaseSync, row: SampleRow, keptMs: number): void {
  db.prepare('DELETE FROM samples WHERE abs(? - at) > ?').run(row.at, keptMs);
  db.prepare(
    `INSERT OR REPLACE INTO samples (at, cpu, cpu_agents, ram, ram_agents, gpu, gpu_agents, covers)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.at,
    row.cpu,
    row.cpu_agents,
    row.ram,
    row.ram_agents,
    row.gpu,
    row.gpu_agents,
    row.covers ?? null,
  );
}

// The samples kept in `path` from `from` to `to`, without creating or changing anything; none where
// there is no file or it holds none yet.
export function readSamples(path: string, from: number, to: number): SampleRow[] {
  if (!existsSync(path)) return [];
  const db = new DatabaseSync(path, { readOnly: true, timeout: BUSY_MS });
  try {
    return db
      .prepare('SELECT * FROM samples WHERE at >= ? AND at <= ? ORDER BY at')
      .all(from, to) as SampleRow[];
  } catch (error) {
    if (/no such table/.test((error as Error).message)) return [];
    throw error;
  } finally {
    db.close();
  }
}
