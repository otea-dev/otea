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
    agent TEXT,
    item TEXT,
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
];

export type TurnsSettings = { enabled: boolean; mode: Mode };

export type RequestRow = {
  id: number;
  token: string;
  project: string | null;
  agent: string | null;
  item: string | null;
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
export function selectLive(db: DatabaseSync): RequestRow[] {
  return db
    .prepare("SELECT * FROM requests WHERE state != 'ended' ORDER BY id")
    .all() as RequestRow[];
}

export function selectByToken(db: DatabaseSync, token: string): RequestRow | undefined {
  return db.prepare('SELECT * FROM requests WHERE token = ?').get(token) as RequestRow | undefined;
}

export type NewRequest = Pick<
  RequestRow,
  | 'token'
  | 'project'
  | 'agent'
  | 'item'
  | 'label'
  | 'program'
  | 'cpu'
  | 'ram'
  | 'gpu'
  | 'asked'
  | 'waited'
  | 'pid'
  | 'pid_start'
>;

export function insertRequest(db: DatabaseSync, row: NewRequest): void {
  db.prepare(
    `INSERT INTO requests (token, project, agent, item, label, program, cpu, ram, gpu, state, asked, waited, pid, pid_start, beat)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?, ?, ?)`,
  ).run(
    row.token,
    row.project,
    row.agent,
    row.item,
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
  );
}

export function updateWaiting(
  db: DatabaseSync,
  id: number,
  waited: number,
  reason: string | null,
  beat: number,
): void {
  db.prepare(
    "UPDATE requests SET waited = ?, reason = ?, beat = ? WHERE id = ? AND state = 'waiting'",
  ).run(waited, reason, beat, id);
}

export function updateStarted(db: DatabaseSync, id: number, waited: number, now: number): void {
  db.prepare(
    "UPDATE requests SET state = 'running', waited = ?, reason = NULL, started = ?, beat = ? WHERE id = ?",
  ).run(waited, now, now, id);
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
