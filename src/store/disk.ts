import type { DatabaseSync } from 'node:sqlite';
import { type FreeAfter, type FreeAfterDays, TRASH_DAYS } from '../core/disk.ts';

// The person's choice (disk_policy, one row at most), the clock days are counted by, how long each
// closed item has been closed, and the record of the files freed (freed_files, by the file's
// bytes): written before anything moves (app/disk.ts).

export const TRASH_MS = TRASH_DAYS * 86_400_000;

export function selectFreeAfter(db: DatabaseSync): FreeAfter {
  const row = db.prepare('SELECT free_after_days FROM disk_policy').get();
  return (row?.free_after_days as FreeAfterDays | null | undefined) ?? 'never';
}

export function hasChosen(db: DatabaseSync): boolean {
  return db.prepare('SELECT 1 FROM disk_policy').get() !== undefined;
}

export function upsertFreeAfter(db: DatabaseSync, after: FreeAfter, at: string): void {
  db.prepare(
    `INSERT INTO disk_policy (one, free_after_days, chosen_at) VALUES (1, ?, ?)
     ON CONFLICT (one) DO UPDATE SET free_after_days = excluded.free_after_days,
       chosen_at = excluded.chosen_at`,
  ).run(after === 'never' ? null : after, at);
}

// The last look: the wall clock and the computer's uptime then.
export type DiskClock = { seen: number; uptime: number };

export function selectClock(db: DatabaseSync): DiskClock | undefined {
  return db.prepare('SELECT seen, uptime FROM disk_clock').get() as DiskClock | undefined;
}

export function upsertClock(db: DatabaseSync, { seen, uptime }: DiskClock): void {
  db.prepare(
    `INSERT INTO disk_clock (one, seen, uptime) VALUES (1, ?, ?)
     ON CONFLICT (one) DO UPDATE SET seen = excluded.seen, uptime = excluded.uptime`,
  ).run(seen, uptime);
}

// How long a closed item has been closed, as lived; `closedAt` names which closing it is.
export type Age = { closedAt: string; lived: number };

export function selectAges(db: DatabaseSync): Map<string, Age> {
  const rows = db
    .prepare('SELECT item_id AS id, closed_at AS closedAt, lived FROM disk_ages')
    .all() as unknown as (Age & { id: string })[];
  return new Map(rows.map(({ id, closedAt, lived }) => [id, { closedAt, lived }]));
}

export function selectAge(db: DatabaseSync, id: string): Age | undefined {
  return db
    .prepare('SELECT closed_at AS closedAt, lived FROM disk_ages WHERE item_id = ?')
    .get(id) as Age | undefined;
}

export function upsertAge(db: DatabaseSync, id: string, { closedAt, lived }: Age): void {
  db.prepare(
    `INSERT INTO disk_ages (item_id, closed_at, lived) VALUES (?, ?, ?)
     ON CONFLICT (item_id) DO UPDATE SET closed_at = excluded.closed_at, lived = excluded.lived`,
  ).run(id, closedAt, Math.round(lived));
}

export function deleteAge(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM disk_ages WHERE item_id = ?').run(id);
}

// Every file ever attached to an item, one row per entry (a detached one is in the history too).
export type EntryFile = {
  id: number;
  itemId: string;
  kind: string;
  filename: string;
  size: number;
  sha256: string;
};

const ENTRY = 'SELECT id, item_id AS itemId, kind, filename, size, sha256 FROM evidence';

export function selectEntryFiles(db: DatabaseSync): EntryFile[] {
  return db.prepare(`${ENTRY} ORDER BY id`).all() as unknown as EntryFile[];
}

export function selectEntriesOfFile(db: DatabaseSync, sha256: string): EntryFile[] {
  return db.prepare(`${ENTRY} WHERE sha256 = ?`).all(sha256) as unknown as EntryFile[];
}

// The files something other than an item holds: what was said in the conversation and what waits
// in the Bandeja. They are not a closed item's, so they stay.
export function selectHeldElsewhere(db: DatabaseSync): Set<string> {
  const rows = db
    .prepare(
      `SELECT sha256 FROM conversation_attachments
       UNION SELECT sha256 FROM bandeja_attachments`,
    )
    .all() as unknown as { sha256: string }[];
  return new Set(rows.map(({ sha256 }) => sha256));
}

// Where the copies read of each of those files are (files/<folder>/), with when it was said or
// noted.
export function selectAttachmentCopies(
  db: DatabaseSync,
): { folder: string; sha256: string; at: string }[] {
  return db
    .prepare(
      `SELECT 'm' || a.id AS folder, a.sha256, m.at FROM conversation_attachments a
         JOIN conversation_messages m ON m.id = a.message_id
       UNION ALL
       SELECT 'b' || a.id, a.sha256, e.at FROM bandeja_attachments a
         JOIN bandeja_entries e ON e.id = a.entry_id`,
    )
    .all() as unknown as { folder: string; sha256: string; at: string }[];
}

export type FreedRow = {
  sha256: string;
  bytes: number;
  at: string;
  done: string | null;
  lived: number;
  purged: string | null;
};

const FREED =
  'SELECT sha256, bytes, freed_at AS at, done_at AS done, lived, purged_at AS purged FROM freed_files';

export function selectFreed(db: DatabaseSync): FreedRow[] {
  return db.prepare(`${FREED} ORDER BY sha256`).all() as unknown as FreedRow[];
}

export function selectFreedRow(db: DatabaseSync, sha256: string): FreedRow | undefined {
  return db.prepare(`${FREED} WHERE sha256 = ?`).get(sha256) as FreedRow | undefined;
}

// The files with something left to do: to move to the trash, or waiting there.
export function selectUnsettled(db: DatabaseSync): string[] {
  return (
    db
      .prepare('SELECT sha256 FROM freed_files WHERE purged_at IS NULL ORDER BY sha256')
      .all() as unknown as { sha256: string }[]
  ).map(({ sha256 }) => sha256);
}

export function insertFreed(db: DatabaseSync, sha256: string, bytes: number, at: string): void {
  db.prepare(
    `INSERT INTO freed_files (sha256, bytes, freed_at) VALUES (?, ?, ?)
     ON CONFLICT (sha256) DO UPDATE SET bytes = excluded.bytes, freed_at = excluded.freed_at,
       done_at = NULL, lived = 0, purged_at = NULL`,
  ).run(sha256, bytes, at);
}

// The file is in the trash: said freed from now.
export function markTrashed(db: DatabaseSync, sha256: string, at: string): void {
  db.prepare('UPDATE freed_files SET done_at = ?, lived = 0 WHERE sha256 = ?').run(at, sha256);
}

export function markPurged(db: DatabaseSync, sha256: string, at: string): void {
  db.prepare(
    'UPDATE freed_files SET done_at = coalesce(done_at, ?), purged_at = ? WHERE sha256 = ?',
  ).run(at, at, sha256);
}

// The days the files waiting in the trash have lived there.
export function ageFreed(db: DatabaseSync, step: number): void {
  db.prepare(
    `UPDATE freed_files SET lived = max(0, lived + ?)
     WHERE done_at IS NOT NULL AND purged_at IS NULL`,
  ).run(Math.round(step));
}

export function deleteFreed(db: DatabaseSync, sha256: string): void {
  db.prepare('DELETE FROM freed_files WHERE sha256 = ?').run(sha256);
}

// What is left to make of the file is not made while it is away.
export function cancelFacts(db: DatabaseSync, sha256: string): void {
  db.prepare(`DELETE FROM evidence_facts WHERE sha256 = ? AND state IN ('pending', 'working')`).run(
    sha256,
  );
}

export function selectCleared(db: DatabaseSync): { sha256: string; bytes: number; at: string }[] {
  return db.prepare('SELECT sha256, bytes, at FROM cleared_previews').all() as unknown as {
    sha256: string;
    bytes: number;
    at: string;
  }[];
}

export function isCleared(db: DatabaseSync, sha256: string): boolean {
  return db.prepare('SELECT 1 FROM cleared_previews WHERE sha256 = ?').get(sha256) !== undefined;
}

export function addCleared(db: DatabaseSync, sha256: string, bytes: number, at: string): void {
  db.prepare(
    `INSERT INTO cleared_previews (sha256, bytes, at) VALUES (?, ?, ?)
     ON CONFLICT (sha256) DO UPDATE SET bytes = bytes + excluded.bytes, at = excluded.at`,
  ).run(sha256, bytes, at);
}

// Something cleared is on the disk again: it is no longer said freed.
export function uncountCleared(db: DatabaseSync, sha256: string, bytes: number): void {
  db.prepare('UPDATE cleared_previews SET bytes = max(0, bytes - ?) WHERE sha256 = ?').run(
    bytes,
    sha256,
  );
}

export function deleteCleared(db: DatabaseSync, sha256: string): void {
  db.prepare('DELETE FROM cleared_previews WHERE sha256 = ?').run(sha256);
}

export function selectKept(db: DatabaseSync): Set<string> {
  const rows = db.prepare('SELECT sha256 FROM kept_files').all() as unknown as { sha256: string }[];
  return new Set(rows.map(({ sha256 }) => sha256));
}

export function insertKept(db: DatabaseSync, sha256: string, at: string): void {
  db.prepare('INSERT OR IGNORE INTO kept_files (sha256, at) VALUES (?, ?)').run(sha256, at);
}

// The files of a deleted board: nothing of their record stays.
export function forgetFreed(db: DatabaseSync, sha256: string): void {
  for (const table of ['freed_files', 'cleared_previews', 'kept_files']) {
    db.prepare(`DELETE FROM ${table} WHERE sha256 = ?`).run(sha256);
  }
}

// Previews that were cleared are to be made again: nothing stays «ready» with no picture.
export function remakeFacts(db: DatabaseSync, sha256: string, at: string): void {
  db.prepare(
    `UPDATE evidence_facts SET state = 'pending', worker = NULL, tries = 0, updated_at = ?
     WHERE sha256 = ? AND state IN ('ready', 'failed')`,
  ).run(at, sha256);
}

// The same bytes are stored again (in the write that stored them): they are no longer freed, and
// their previews are made anew.
export function unfree(db: DatabaseSync, sha256: string, at = new Date().toISOString()): void {
  const gone = db.prepare('DELETE FROM freed_files WHERE sha256 = ?').run(sha256);
  const cleared = db.prepare('DELETE FROM cleared_previews WHERE sha256 = ?').run(sha256);
  if (Number(gone.changes) > 0 || Number(cleared.changes) > 0) remakeFacts(db, sha256, at);
}
