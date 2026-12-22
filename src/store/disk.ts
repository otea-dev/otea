import type { DatabaseSync } from 'node:sqlite';
import type { FreeAfter, FreeAfterDays } from '../core/disk.ts';

// The person's choice (disk_policy, one row at most) and the record of the files freed
// (freed_files, by the file's bytes): written before anything is deleted, with done_at set once the
// file is gone (app/disk.ts).

export function selectFreeAfter(db: DatabaseSync): FreeAfter {
  const row = db.prepare('SELECT free_after_days FROM disk_policy').get();
  return (row?.free_after_days as FreeAfterDays | null | undefined) ?? 'never';
}

export function upsertFreeAfter(db: DatabaseSync, after: FreeAfter, at: string): void {
  db.prepare(
    `INSERT INTO disk_policy (one, free_after_days, chosen_at) VALUES (1, ?, ?)
     ON CONFLICT (one) DO UPDATE SET free_after_days = excluded.free_after_days,
       chosen_at = excluded.chosen_at`,
  ).run(after === 'never' ? null : after, at);
}

// Every file ever attached to an item, one row per entry (a detached one is in the history too).
export type EntryFile = {
  id: number;
  itemId: string;
  kind: string;
  size: number;
  sha256: string;
};

const ENTRY = 'SELECT id, item_id AS itemId, kind, size, sha256 FROM evidence';

export function selectEntryFiles(db: DatabaseSync): EntryFile[] {
  return db.prepare(`${ENTRY} ORDER BY id`).all() as unknown as EntryFile[];
}

export function selectEntriesOfFile(db: DatabaseSync, sha256: string): EntryFile[] {
  return db.prepare(`${ENTRY} WHERE sha256 = ?`).all(sha256) as unknown as EntryFile[];
}

// Recorded to be freed and not gone yet.
export function selectPending(db: DatabaseSync): { sha256: string; bytes: number }[] {
  return db
    .prepare('SELECT sha256, bytes FROM freed_files WHERE done_at IS NULL ORDER BY sha256')
    .all() as unknown as { sha256: string; bytes: number }[];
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

export type FreedRow = { sha256: string; bytes: number; at: string; done: string | null };

export function selectFreed(db: DatabaseSync): FreedRow[] {
  return db
    .prepare(
      'SELECT sha256, bytes, freed_at AS at, done_at AS done FROM freed_files ORDER BY sha256',
    )
    .all() as unknown as FreedRow[];
}

export function insertFreed(db: DatabaseSync, sha256: string, bytes: number, at: string): void {
  db.prepare(
    `INSERT INTO freed_files (sha256, bytes, freed_at) VALUES (?, ?, ?)
     ON CONFLICT (sha256) DO UPDATE SET bytes = excluded.bytes, freed_at = excluded.freed_at,
       done_at = NULL`,
  ).run(sha256, bytes, at);
}

export function finishFreed(db: DatabaseSync, sha256: string, at: string): void {
  db.prepare('UPDATE freed_files SET done_at = ? WHERE sha256 = ?').run(at, sha256);
  // What was left to make of the file is never made now.
  db.prepare(`DELETE FROM evidence_facts WHERE sha256 = ? AND state IN ('pending', 'working')`).run(
    sha256,
  );
}

export function deleteFreed(db: DatabaseSync, sha256: string): void {
  db.prepare('DELETE FROM freed_files WHERE sha256 = ?').run(sha256);
}

// The same bytes are stored again (in the write that stored them): they are no longer freed, and
// what was read of them is made anew, their previews included.
export function unfree(db: DatabaseSync, sha256: string): void {
  const gone = db.prepare('DELETE FROM freed_files WHERE sha256 = ?').run(sha256);
  if (Number(gone.changes) > 0) {
    db.prepare('DELETE FROM evidence_facts WHERE sha256 = ?').run(sha256);
  }
}
