import type { DatabaseSync } from 'node:sqlite';
import type { FileFacts } from '../core/facts.ts';

// The rows of evidence_facts: what is known of a stored file, by its bytes (app/facts.ts).

export type StoredState = 'pending' | 'working' | 'ready' | 'failed';

export type FactsRow = {
  sha256: string;
  state: StoredState;
  facts: FileFacts;
  why: string | null;
  updatedAt: string | null;
  startedAt: string | null;
  worker: string | null;
  tries: number;
};

type Raw = {
  sha256: string;
  state: StoredState;
  facts: string;
  why: string | null;
  updated_at: string | null;
  started_at: string | null;
  worker: string | null;
  tries: number;
};

function toRow(raw: Raw): FactsRow {
  let facts: FileFacts = {};
  try {
    facts = JSON.parse(raw.facts) as FileFacts;
  } catch {
    // a row nobody can read is a row with nothing in it
  }
  return {
    sha256: raw.sha256,
    state: raw.state,
    facts,
    why: raw.why,
    updatedAt: raw.updated_at,
    startedAt: raw.started_at,
    worker: raw.worker,
    tries: raw.tries,
  };
}

export function selectFacts(db: DatabaseSync, sha256: string): FactsRow | undefined {
  const raw = db.prepare('SELECT * FROM evidence_facts WHERE sha256 = ?').get(sha256);
  return raw && toRow(raw as Raw);
}

// The first writer wins: a file attached again keeps what is known of it.
export function insertFacts(
  db: DatabaseSync,
  row: { sha256: string; state: StoredState; facts: FileFacts; why?: string; at: string },
): void {
  db.prepare(
    `INSERT OR IGNORE INTO evidence_facts (sha256, state, facts, why, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(row.sha256, row.state, JSON.stringify(row.facts), row.why ?? null, row.at);
}

// Rows for stored files that have none (written by an Otea that did not make them).
export function adoptFiles(db: DatabaseSync): number {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO evidence_facts (sha256, state)
       SELECT DISTINCT sha256, 'pending' FROM evidence WHERE sha256 <> ''`,
    )
    .run();
  return Number(result.changes);
}

// The oldest row that waits, or one whose worker is gone (it was taken long ago and never finished).
export function nextPending(db: DatabaseSync, staleBefore: string): FactsRow | undefined {
  const raw = db
    .prepare(
      `SELECT * FROM evidence_facts
       WHERE state = 'pending' OR (state = 'working' AND started_at < ?)
       ORDER BY rowid LIMIT 1`,
    )
    .get(staleBefore);
  return raw && toRow(raw as Raw);
}

// Takes a row for one worker; false when another took it first.
export function takeFacts(
  db: DatabaseSync,
  sha256: string,
  worker: string,
  at: string,
  staleBefore: string,
): boolean {
  const result = db
    .prepare(
      `UPDATE evidence_facts SET state = 'working', worker = ?, started_at = ?, tries = tries + 1
       WHERE sha256 = ? AND (state = 'pending' OR (state = 'working' AND started_at < ?))`,
    )
    .run(worker, at, sha256, staleBefore);
  return Number(result.changes) === 1;
}

export function finishFacts(
  db: DatabaseSync,
  row: {
    sha256: string;
    worker: string;
    state: 'ready' | 'failed';
    facts: FileFacts;
    why?: string;
    at: string;
  },
): void {
  db.prepare(
    `UPDATE evidence_facts SET state = ?, facts = ?, why = ?, updated_at = ?, worker = NULL
     WHERE sha256 = ? AND worker = ?`,
  ).run(row.state, JSON.stringify(row.facts), row.why ?? null, row.at, row.sha256, row.worker);
}

// A row that was made without a tool that has been installed since is made again.
export function requeueFacts(db: DatabaseSync, sha256: string, at: string): void {
  db.prepare(
    `UPDATE evidence_facts SET state = 'pending', worker = NULL, updated_at = ?
     WHERE sha256 = ? AND state = 'ready'`,
  ).run(at, sha256);
}

export function rowsWithMissingTools(db: DatabaseSync): FactsRow[] {
  return (
    db
      .prepare(
        `SELECT * FROM evidence_facts
         WHERE state IN ('ready', 'failed') AND json_extract(facts, '$.missing') IS NOT NULL`,
      )
      .all() as Raw[]
  ).map(toRow);
}

export function countPending(db: DatabaseSync): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM evidence_facts WHERE state IN ('pending', 'working')")
    .get() as { n: number };
  return Number(row.n);
}

// What the first entry that holds this file says it is: its kind, name and size.
export function entryOfFile(
  db: DatabaseSync,
  sha256: string,
): { kind: string; filename: string; size: number } | undefined {
  const raw = db
    .prepare('SELECT kind, filename, size FROM evidence WHERE sha256 = ? ORDER BY id LIMIT 1')
    .get(sha256);
  return raw && { kind: String(raw.kind), filename: String(raw.filename), size: Number(raw.size) };
}
