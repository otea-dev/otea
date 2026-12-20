import type { DatabaseSync } from 'node:sqlite';
import { applyMigrations } from './migrations.ts';

// What belongs to this computer's one Otea server rather than to a project ($OTEA_HOME/machine.db):
// the paired devices, how a phone reaches the server, who is told when something becomes yours, the
// local projects the server was asked to serve and the person's preferences. The tables of devices,
// phone and notify_targets are laid out as a project's used to be, so the use cases in app/ read
// them the same way.
export const MACHINE_MIGRATIONS = [
  `
  CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    paired_at TEXT NOT NULL,
    last_seen_at TEXT
  );

  CREATE TABLE phone (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    transport TEXT NOT NULL,
    tailscale_host TEXT,
    lan_open INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE notify_targets (
    id TEXT PRIMARY KEY,
    device TEXT UNIQUE REFERENCES devices (id) ON DELETE CASCADE,
    endpoint TEXT UNIQUE,
    p256dh TEXT,
    auth TEXT,
    lang TEXT NOT NULL,
    prefs TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE local_projects (
    id TEXT PRIMARY KEY,
    root TEXT NOT NULL,
    added_at TEXT NOT NULL
  );
  `,
  // How each paired device last reached Otea: 'tailscale' (HTTPS through tailscale serve) or
  // 'lan'; NULL until it is seen again. The Tailscale guide's last step reads it.
  `
  ALTER TABLE devices ADD COLUMN via TEXT;
  `,
  // What the person chose, not a device: today the language of the desk, which everything Otea
  // makes without a desk to ask (otea init, otea board add) is written in.
  `
  CREATE TABLE preferences (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // The assistant was "the secretary" while 0.8 was built: the two notice switches a device chose
  // under that word keep their choice under the new one.
  `
  UPDATE notify_targets
     SET prefs = replace(replace(prefs, '"secretary_reply"', '"assistant_reply"'),
                         '"secretary_offline"', '"assistant_offline"')
   WHERE prefs LIKE '%"secretary_%';
  `,
  // The on-screen guide (G1): what the person has seen of it and whether it is on, kept for this
  // computer so every tab, project, the app and a paired phone share one answer. `guide` is one row
  // (on, when and which moment was last told, and whether the computer had projects in use when the
  // guide first looked); `guide_seen` has a row per moment seen, told or known from the history;
  // `guide_judged` has a row per moment whose history was read, once.
  `
  CREATE TABLE guide (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    last_told_at TEXT,
    last_told_id TEXT,
    updated INTEGER NOT NULL DEFAULT 0 CHECK (updated IN (0, 1))
  );
  INSERT INTO guide (id) VALUES (1);

  CREATE TABLE guide_seen (
    moment TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    how TEXT NOT NULL CHECK (how IN ('told', 'known'))
  );

  CREATE TABLE guide_judged (
    moment TEXT PRIMARY KEY,
    at TEXT NOT NULL
  );
  `,
];

export function migrateMachine(db: DatabaseSync): void {
  applyMigrations(db, MACHINE_MIGRATIONS);
}

export function selectPreference(db: DatabaseSync, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM preferences WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function upsertPreference(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    `INSERT INTO preferences (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

export type GuideRow = {
  enabled: boolean;
  lastToldAt: string | null;
  lastToldId: string | null;
  updated: boolean;
};

export type GuideSeenRow = { moment: string; at: string; how: 'told' | 'known' };

export function selectGuide(db: DatabaseSync): GuideRow {
  const row = db
    .prepare('SELECT enabled, last_told_at, last_told_id, updated FROM guide WHERE id = 1')
    .get() as
    | { enabled: number; last_told_at: string | null; last_told_id: string | null; updated: number }
    | undefined;
  return {
    enabled: row ? row.enabled === 1 : true,
    lastToldAt: row?.last_told_at ?? null,
    lastToldId: row?.last_told_id ?? null,
    updated: row?.updated === 1,
  };
}

export function selectGuideSeen(db: DatabaseSync): GuideSeenRow[] {
  return db
    .prepare('SELECT moment, at, how FROM guide_seen ORDER BY at, rowid')
    .all() as GuideSeenRow[];
}

export function updateGuideEnabled(db: DatabaseSync, enabled: boolean): void {
  db.prepare('UPDATE guide SET enabled = ? WHERE id = 1').run(enabled ? 1 : 0);
}

export function updateGuideUpdated(db: DatabaseSync, updated: boolean): void {
  db.prepare('UPDATE guide SET updated = ? WHERE id = 1').run(updated ? 1 : 0);
}

export function updateGuideTold(db: DatabaseSync, moment: string, at: string): void {
  db.prepare('UPDATE guide SET last_told_at = ?, last_told_id = ? WHERE id = 1').run(at, moment);
}

// One row per moment: the first writer wins, so two pages that decide at once cannot both tell it.
export function insertGuideSeen(
  db: DatabaseSync,
  moment: string,
  at: string,
  how: 'told' | 'known',
): boolean {
  const done = db
    .prepare('INSERT OR IGNORE INTO guide_seen (moment, at, how) VALUES (?, ?, ?)')
    .run(moment, at, how);
  return Number(done.changes) > 0;
}

// «Que vuelvan a salir»: nothing is seen any more and none was told last. What was judged from the
// history stays judged (the history is not read again).
export function clearGuideSeen(db: DatabaseSync): void {
  db.exec('DELETE FROM guide_seen');
  db.exec('UPDATE guide SET last_told_at = NULL, last_told_id = NULL WHERE id = 1');
}

export function selectGuideJudged(db: DatabaseSync): string[] {
  return (db.prepare('SELECT moment FROM guide_judged').all() as { moment: string }[]).map(
    ({ moment }) => moment,
  );
}

export function insertGuideJudged(db: DatabaseSync, moment: string, at: string): void {
  db.prepare('INSERT OR IGNORE INTO guide_judged (moment, at) VALUES (?, ?)').run(moment, at);
}

// A local project (.otea/ in its folder) the server serves beside the registered ones.
export type LocalProjectRow = { id: string; root: string };

export function upsertLocalProject(db: DatabaseSync, project: LocalProjectRow, at: string): void {
  db.prepare(
    `INSERT INTO local_projects (id, root, added_at) VALUES (?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET root = excluded.root`,
  ).run(project.id, project.root, at);
}

export function selectLocalProjects(db: DatabaseSync): LocalProjectRow[] {
  return db
    .prepare('SELECT id, root FROM local_projects ORDER BY added_at, rowid')
    .all() as LocalProjectRow[];
}

export function deleteLocalProject(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM local_projects WHERE id = ?').run(id);
}
