import type { DatabaseSync } from 'node:sqlite';
import type { Channel } from '../core/authority.ts';
import type { Actor } from '../core/item.ts';
import { type PictureMarks, readMarks, storedMarks } from '../core/marks.ts';

// The marks put on files already stored (app/evidence-marks.ts): one row for each change, never
// rewritten, and which agent was given which.

export function insertEvidenceMarks(
  db: DatabaseSync,
  row: {
    evidence: number;
    marks: PictureMarks | undefined;
    actor: Actor;
    channel: Channel;
    at: string;
  },
): void {
  db.prepare(
    `INSERT INTO evidence_marks (evidence_id, marks, created_at, actor_name, channel)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(row.evidence, storedMarks(row.marks), row.at, row.actor.name, row.channel);
}

// The newest version of a file's marks, for each file that has any, detached files apart.
export type MarksVersion = {
  version: number;
  evidence: number;
  item: string;
  filename: string;
  // Undefined: they were taken off.
  marks: PictureMarks | undefined;
};

type VersionRow = {
  version: number;
  evidence: number;
  item: string;
  filename: string;
  marks: string | null;
};

export function selectLatestMarks(db: DatabaseSync): MarksVersion[] {
  const rows = db
    .prepare(
      `SELECT m.id AS version, e.id AS evidence, e.item_id AS item, e.filename AS filename,
          m.marks AS marks
        FROM evidence_marks m JOIN evidence e ON e.id = m.evidence_id
        WHERE m.id IN (SELECT max(id) FROM evidence_marks GROUP BY evidence_id)
          AND e.id NOT IN (
            SELECT json_extract(data, '$.evidenceId') FROM events WHERE type = 'evidence_detached')
        ORDER BY e.item_id, e.id`,
    )
    .all() as VersionRow[];
  return rows.map((row) => ({ ...row, marks: readMarks(row.marks) }));
}

// The agents given this version, the latest first.
export function selectMarksTold(db: DatabaseSync, version: number): string[] {
  const rows = db
    .prepare(
      'SELECT agent FROM evidence_marks_told WHERE marks_id = ? ORDER BY told_at DESC, rowid DESC',
    )
    .all(version) as { agent: string }[];
  return rows.map(({ agent }) => agent);
}

// Whether the agent was ever given marks of this file.
export function wasGivenMarks(db: DatabaseSync, evidence: number, agent: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM evidence_marks_told t JOIN evidence_marks m ON m.id = t.marks_id
         WHERE m.evidence_id = ? AND t.agent = ? AND m.marks IS NOT NULL`,
      )
      .get(evidence, agent) !== undefined
  );
}

export function insertMarksTold(
  db: DatabaseSync,
  version: number,
  agent: string,
  at: string,
): void {
  db.prepare(
    'INSERT OR IGNORE INTO evidence_marks_told (marks_id, agent, told_at) VALUES (?, ?, ?)',
  ).run(version, agent, at);
}
