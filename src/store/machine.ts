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
  // `guide_read` has a row per project and moment whose history was read, once.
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
  // A moment is reserved when a page claims it and seen only when the box was really up (or the
  // person acted on it): the reservation holds it for a short time so two pages do not show it at once,
  // and runs out by itself. The history is read once for each project and moment (`guide_read`), so a
  // project that is reachable or added later is read then, and one that could not be read is read
  // again (it replaces the one-for-the-computer `guide_judged`).
  `
  ALTER TABLE guide ADD COLUMN reserved_id TEXT;
  ALTER TABLE guide ADD COLUMN reserved_at TEXT;

  DROP TABLE guide_judged;
  CREATE TABLE guide_read (
    project TEXT NOT NULL,
    moment TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (project, moment)
  );
  `,
];

export function migrateMachine(db: DatabaseSync): void {
  applyMigrations(db, MACHINE_MIGRATIONS);
  db.exec(BROWSER_SESSIONS);
  db.exec(GENERAL_RULES);
  db.exec(ACCOUNTS);
}

// The accounts the person added (app/accounts.ts), outside the numbered migrations like the browsers
// below: an older `otea` still on the PATH opens the file as before and never reads this table. The
// folder of an account comes from its id, so a copied or moved Otea home keeps its own. The first
// account, the person's own folder, is no row.
const ACCOUNTS = `
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    harness TEXT NOT NULL,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    added_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS account_first (
    one INTEGER PRIMARY KEY CHECK (one = 1),
    folder TEXT NOT NULL,
    config_dir TEXT
  );
`;
// The trap of a table made here: the numbered migrations run before it, so on a fresh database a
// later numbered ALTER TABLE of it would find no table. A change to these is made here too.

export type AccountRow = { id: string; harness: string; name: string; added_at: string };

// The person's own configuration folder, the one every account is a clone of, recorded once for this
// computer. `configDir`: what the program's CLAUDE_CONFIG_DIR is for it, none for `~/.claude`.
export type FirstRow = { folder: string; configDir: string | null };

export function selectFirstFolder(db: DatabaseSync): FirstRow | undefined {
  const row = db.prepare('SELECT folder, config_dir FROM account_first').get() as
    | { folder: string; config_dir: string | null }
    | undefined;
  return row && { folder: row.folder, configDir: row.config_dir };
}

export function saveFirstFolder(db: DatabaseSync, { folder, configDir }: FirstRow): void {
  db.prepare('INSERT OR REPLACE INTO account_first (one, folder, config_dir) VALUES (1, ?, ?)').run(
    folder,
    configDir,
  );
}

export function selectAccounts(db: DatabaseSync): AccountRow[] {
  return db.prepare('SELECT * FROM accounts ORDER BY added_at, rowid').all() as AccountRow[];
}

// False when the name is taken, whatever its case.
export function insertAccount(db: DatabaseSync, row: AccountRow): boolean {
  const done = db
    .prepare(
      'INSERT INTO accounts (id, harness, name, added_at) VALUES (?, ?, ?, ?) ON CONFLICT (name) DO NOTHING',
    )
    .run(row.id, row.harness, row.name, row.added_at);
  return Number(done.changes) > 0;
}

export function deleteAccount(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
}

// The person's general rules (app/rules.ts), for every project of this computer: outside the
// numbered migrations for the same reason as the browsers below. The same two tables as a project's.
const GENERAL_RULES = `
  CREATE TABLE IF NOT EXISTS rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    where_kind TEXT NOT NULL CHECK (where_kind IN ('always', 'boards', 'topics')),
    where_values TEXT NOT NULL,
    added_at TEXT NOT NULL,
    added_kind TEXT NOT NULL,
    added_name TEXT NOT NULL,
    changed_at TEXT,
    changed_kind TEXT,
    changed_name TEXT,
    reworded INTEGER NOT NULL DEFAULT 0,
    sources TEXT NOT NULL DEFAULT '[]',
    removed_at TEXT,
    removed_why TEXT
  );
  CREATE TABLE IF NOT EXISTS rule_acts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id INTEGER NOT NULL,
    act TEXT NOT NULL,
    at TEXT NOT NULL,
    by_kind TEXT NOT NULL,
    by_name TEXT NOT NULL,
    before TEXT,
    other TEXT
  );
`;

// The browsers signed in on this computer (app/browser-sessions.ts), outside the numbered
// migrations: a higher version would make an older `otea` still on the PATH refuse the whole file,
// and nothing it does touches this table.
const BROWSER_SESSIONS = `
  CREATE TABLE IF NOT EXISTS browser_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL,
    browser TEXT NOT NULL,
    os TEXT NOT NULL,
    instance TEXT,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
  );
`;

export type BrowserSessionRow = {
  id: string;
  token_hash: string;
  browser: string;
  os: string;
  // Which build of the desktop app, on its session; null on every other.
  instance: string | null;
  created_at: string;
  last_seen_at: string;
};

export function selectBrowserSession(db: DatabaseSync, id: string): BrowserSessionRow | undefined {
  return db.prepare('SELECT * FROM browser_sessions WHERE id = ?').get(id) as
    | BrowserSessionRow
    | undefined;
}

export function selectBrowserSessions(db: DatabaseSync): BrowserSessionRow[] {
  return db
    .prepare('SELECT * FROM browser_sessions ORDER BY last_seen_at DESC, rowid DESC')
    .all() as BrowserSessionRow[];
}

export function insertBrowserSession(db: DatabaseSync, row: BrowserSessionRow): void {
  db.prepare(
    'INSERT INTO browser_sessions (id, token_hash, browser, os, instance, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(
    row.id,
    row.token_hash,
    row.browser,
    row.os,
    row.instance,
    row.created_at,
    row.last_seen_at,
  );
}

export function updateBrowserTimes(
  db: DatabaseSync,
  id: string,
  createdAt: string,
  lastSeenAt: string,
): void {
  db.prepare('UPDATE browser_sessions SET created_at = ?, last_seen_at = ? WHERE id = ?').run(
    createdAt,
    lastSeenAt,
    id,
  );
}

export function deleteBrowserSession(db: DatabaseSync, id: string): boolean {
  return db.prepare('DELETE FROM browser_sessions WHERE id = ?').run(id).changes > 0;
}

// Returns a preference, first writing `value` where there is none.
export function keptPreference(db: DatabaseSync, key: string, value: string): string {
  db.prepare('INSERT OR IGNORE INTO preferences (key, value) VALUES (?, ?)').run(key, value);
  return selectPreference(db, key) ?? value;
}

export function selectPreference(db: DatabaseSync, key: string): string | undefined {
  const row = db.prepare('SELECT value FROM preferences WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value;
}

export function selectPreferencesUnder(
  db: DatabaseSync,
  prefix: string,
): { key: string; value: string }[] {
  return db
    .prepare('SELECT key, value FROM preferences WHERE substr(key, 1, ?) = ? ORDER BY key')
    .all(prefix.length, prefix) as { key: string; value: string }[];
}

export function upsertPreference(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    `INSERT INTO preferences (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

export function deletePreference(db: DatabaseSync, key: string): void {
  db.prepare('DELETE FROM preferences WHERE key = ?').run(key);
}

export type GuideRow = {
  enabled: boolean;
  lastToldAt: string | null;
  lastToldId: string | null;
  updated: boolean;
  // The moment a page holds while its box is up, and since when (it runs out by itself).
  reservedId: string | null;
  reservedAt: string | null;
};

export type GuideSeenRow = { moment: string; at: string; how: 'told' | 'known' };

export function selectGuide(db: DatabaseSync): GuideRow {
  const row = db
    .prepare(
      'SELECT enabled, last_told_at, last_told_id, updated, reserved_id, reserved_at FROM guide WHERE id = 1',
    )
    .get() as
    | {
        enabled: number;
        last_told_at: string | null;
        last_told_id: string | null;
        updated: number;
        reserved_id: string | null;
        reserved_at: string | null;
      }
    | undefined;
  return {
    enabled: row ? row.enabled === 1 : true,
    lastToldAt: row?.last_told_at ?? null,
    lastToldId: row?.last_told_id ?? null,
    updated: row?.updated === 1,
    reservedId: row?.reserved_id ?? null,
    reservedAt: row?.reserved_at ?? null,
  };
}

export function updateGuideReserved(db: DatabaseSync, moment: string | null, at: string | null) {
  db.prepare('UPDATE guide SET reserved_id = ?, reserved_at = ? WHERE id = 1').run(moment, at);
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

// «Mostrarlas de nuevo»: nothing is seen any more and none was told last. What was judged from the
// history stays judged (the history is not read again).
export function clearGuideSeen(db: DatabaseSync): void {
  db.exec('DELETE FROM guide_seen');
  db.exec(
    'UPDATE guide SET last_told_at = NULL, last_told_id = NULL, reserved_id = NULL, reserved_at = NULL WHERE id = 1',
  );
}

// The moments whose history was read in a project, each once (a project that could not be read has
// none, so it is read again when it can be).
export function selectGuideRead(db: DatabaseSync, project: string): string[] {
  return (
    db.prepare('SELECT moment FROM guide_read WHERE project = ?').all(project) as {
      moment: string;
    }[]
  ).map(({ moment }) => moment);
}

export function insertGuideRead(db: DatabaseSync, project: string, moment: string, at: string) {
  db.prepare('INSERT OR IGNORE INTO guide_read (project, moment, at) VALUES (?, ?, ?)').run(
    project,
    moment,
    at,
  );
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
