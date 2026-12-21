import type { DatabaseSync } from 'node:sqlite';
import type { FactsKind, FileFacts } from '../core/facts.ts';

// The rows of evidence_facts: what is known of a stored file, by its bytes and the kind they are read as
// (app/facts.ts).

export type StoredState = 'pending' | 'working' | 'ready' | 'failed';

// A file taken this many times and never finished took its worker down each time: it is left failed.
export const MAX_TRIES = 3;

export type FactsRow = {
  sha256: string;
  kind: FactsKind;
  state: StoredState;
  facts: FileFacts;
  why: string | null;
  // The .gitattributes of the commit a diff belongs to: [{dir, text}] as JSON.
  attributes: string | null;
  updatedAt: string | null;
  startedAt: string | null;
  worker: string | null;
  tries: number;
};

type Raw = {
  sha256: string;
  kind: FactsKind;
  state: StoredState;
  facts: string;
  why: string | null;
  attributes: string | null;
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
    kind: raw.kind,
    state: raw.state,
    facts,
    why: raw.why,
    attributes: raw.attributes,
    updatedAt: raw.updated_at,
    startedAt: raw.started_at,
    worker: raw.worker,
    tries: raw.tries,
  };
}

export function selectFacts(
  db: DatabaseSync,
  sha256: string,
  kind: FactsKind,
): FactsRow | undefined {
  const raw = db
    .prepare('SELECT * FROM evidence_facts WHERE sha256 = ? AND kind = ?')
    .get(sha256, kind);
  return raw && toRow(raw as Raw);
}

// A pending row with nothing in it: the first writer wins, so a file attached again keeps what is known.
export function insertPending(
  db: DatabaseSync,
  row: { sha256: string; kind: FactsKind; at: string },
): void {
  db.prepare(
    `INSERT OR IGNORE INTO evidence_facts (sha256, kind, state, updated_at)
     VALUES (?, ?, 'pending', ?)`,
  ).run(row.sha256, row.kind, row.at);
}

// What the bytes said at once, written into a row that still waits (a worker that took it keeps its own).
export function setQuickFacts(
  db: DatabaseSync,
  row: { sha256: string; kind: FactsKind; facts: FileFacts; at: string },
): void {
  db.prepare(
    `UPDATE evidence_facts SET facts = ?, updated_at = ?
     WHERE sha256 = ? AND kind = ? AND state = 'pending' AND facts = '{}'`,
  ).run(JSON.stringify(row.facts), row.at, row.sha256, row.kind);
}

// The (bytes, kind) pairs of stored files that have no row, as the files said them.
export function filesWithoutFacts(
  db: DatabaseSync,
): { sha256: string; kind: string; filename: string }[] {
  return (
    db.prepare(`SELECT DISTINCT sha256, kind, filename FROM evidence WHERE sha256 <> ''`).all() as {
      sha256: string;
      kind: string;
      filename: string;
    }[]
  ).map((row) => ({
    sha256: String(row.sha256),
    kind: String(row.kind),
    filename: String(row.filename),
  }));
}

// The oldest row that waits, or one whose worker is gone (taken long ago and never finished), that has
// not been taken too many times.
export function nextPending(db: DatabaseSync, staleBefore: string): FactsRow | undefined {
  const raw = db
    .prepare(
      `SELECT * FROM evidence_facts
       WHERE tries < ? AND (state = 'pending' OR (state = 'working' AND started_at < ?))
       ORDER BY rowid LIMIT 1`,
    )
    .get(MAX_TRIES, staleBefore);
  return raw && toRow(raw as Raw);
}

// Rows taken too many times that never finished: each took its worker down, and is left failed.
export function failExhausted(db: DatabaseSync, staleBefore: string, at: string): number {
  const result = db
    .prepare(
      `UPDATE evidence_facts
       SET state = 'failed', worker = NULL, updated_at = ?,
           why = 'making its facts took the process down or ran out of time, so it was left'
       WHERE tries >= ? AND (state = 'pending' OR (state = 'working' AND started_at < ?))`,
    )
    .run(at, MAX_TRIES, staleBefore);
  return Number(result.changes);
}

// Takes a row for one worker; false when another took it first.
export function takeFacts(
  db: DatabaseSync,
  row: { sha256: string; kind: FactsKind },
  worker: string,
  at: string,
  staleBefore: string,
): boolean {
  const result = db
    .prepare(
      `UPDATE evidence_facts SET state = 'working', worker = ?, started_at = ?, tries = tries + 1
       WHERE sha256 = ? AND kind = ? AND tries < ?
         AND (state = 'pending' OR (state = 'working' AND started_at < ?))`,
    )
    .run(worker, at, row.sha256, row.kind, MAX_TRIES, staleBefore);
  return Number(result.changes) === 1;
}

export function finishFacts(
  db: DatabaseSync,
  row: {
    sha256: string;
    kind: FactsKind;
    worker: string;
    state: 'ready' | 'failed';
    facts: FileFacts;
    why?: string;
    attributes?: string;
    at: string;
  },
): void {
  db.prepare(
    `UPDATE evidence_facts
     SET state = ?, facts = ?, why = ?, attributes = ?, updated_at = ?, worker = NULL, tries = 0
     WHERE sha256 = ? AND kind = ? AND worker = ?`,
  ).run(
    row.state,
    JSON.stringify(row.facts),
    row.why ?? null,
    row.attributes ?? null,
    row.at,
    row.sha256,
    row.kind,
    row.worker,
  );
}

// A row a worker had taken goes back to waiting (the worker was stopped), and the take is not counted.
export function releaseFacts(
  db: DatabaseSync,
  row: { sha256: string; kind: FactsKind; worker: string },
): void {
  db.prepare(
    `UPDATE evidence_facts
     SET state = 'pending', worker = NULL, tries = MAX(tries - 1, 0)
     WHERE sha256 = ? AND kind = ? AND worker = ? AND state = 'working'`,
  ).run(row.sha256, row.kind, row.worker);
}

// A row that was made without a tool that has been installed since is made again.
export function requeueFacts(
  db: DatabaseSync,
  row: { sha256: string; kind: FactsKind },
  at: string,
): void {
  db.prepare(
    `UPDATE evidence_facts SET state = 'pending', worker = NULL, tries = 0, updated_at = ?
     WHERE sha256 = ? AND kind = ? AND state IN ('ready', 'failed')`,
  ).run(at, row.sha256, row.kind);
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
    .prepare(
      "SELECT COUNT(*) AS n FROM evidence_facts WHERE tries < ? AND state IN ('pending', 'working')",
    )
    .get(MAX_TRIES) as { n: number };
  return Number(row.n);
}

// Every entry that holds this file, as the files said them: its kind, name and size.
export function entriesOfFile(
  db: DatabaseSync,
  sha256: string,
): { id: number; kind: string; filename: string; size: number }[] {
  return (
    db
      .prepare('SELECT id, kind, filename, size FROM evidence WHERE sha256 = ? ORDER BY id')
      .all(sha256) as { id: number; kind: string; filename: string; size: number }[]
  ).map((raw) => ({
    id: Number(raw.id),
    kind: String(raw.kind),
    filename: String(raw.filename),
    size: Number(raw.size),
  }));
}
