import type { DatabaseSync } from 'node:sqlite';
import type { BandejaQuestion } from '../core/bandeja.ts';
import type { MessageFile } from '../core/conversation.ts';
import { readMarks, storedMarks } from '../core/marks.ts';

// The Bandeja's rows (core/bandeja.ts): the entries, the files that came with them and the
// questions a refiner asked on them. What state an entry is in is worked out by app/bandeja.ts
// from these rows and the time.

export type EntryRow = {
  id: number;
  author_name: string;
  text: string;
  at: string;
  claimed_by: string | null;
  claim_until: string | null;
  item_id: string | null;
  filed_by: string | null;
  filed_at: string | null;
  closed_at: string | null;
  closed_by: string | null;
  close_reason: string | null;
  orders: string | null;
  orders_at: string | null;
};

const COLUMNS =
  'id, author_name, text, at, claimed_by, claim_until, item_id, filed_by, filed_at, closed_at, closed_by, close_reason, orders, orders_at';

// What a note ordered the agents that only the person may do, as the refiner said it when it filed
// or closed the note (D-b46846). One per note: said again, it replaces the words and keeps the time
// of the first, so Talk's one line never doubles.
export function setOrders(db: DatabaseSync, id: number, orders: string, at: string): void {
  db.prepare(
    `UPDATE bandeja_entries SET orders = :orders, orders_at = COALESCE(orders_at, :at) WHERE id = :id`,
  ).run({ id, orders, at });
}

// The notes that carried such orders, oldest first.
export function selectOrders(db: DatabaseSync): { id: number; orders: string; at: string }[] {
  return db
    .prepare(
      `SELECT id, orders, orders_at AS at FROM bandeja_entries
       WHERE orders IS NOT NULL AND orders_at IS NOT NULL ORDER BY orders_at, id`,
    )
    .all() as { id: number; orders: string; at: string }[];
}

export type NewEntry = {
  name: string;
  text: string;
  at: string;
  // Who sent it (the device, or the desk's session), the key it sent it under and a digest of it.
  client?: { scope: string; key: string; digest: string } | undefined;
};

export function insertEntry(db: DatabaseSync, entry: NewEntry): number {
  const sql = `INSERT INTO bandeja_entries (author_name, text, at, client_scope, client_key, client_digest)
    VALUES (:name, :text, :at, :scope, :key, :digest)`;
  const result = db.prepare(sql).run({
    name: entry.name,
    text: entry.text,
    at: entry.at,
    scope: entry.client?.scope ?? null,
    key: entry.client?.key ?? null,
    digest: entry.client?.digest ?? null,
  });
  return Number(result.lastInsertRowid);
}

export type NewEntryFile = Omit<MessageFile, 'id'>;

export function insertEntryFile(db: DatabaseSync, entry: number, file: NewEntryFile): number {
  const sql = `INSERT INTO bandeja_attachments (entry_id, filename, content_type, kind, size, sha256, marks)
    VALUES (:entry, :name, :contentType, :kind, :size, :sha256, :marks)`;
  const { marks, ...row } = file;
  const run = db.prepare(sql).run({ entry, ...row, marks: storedMarks(marks) });
  return Number(run.lastInsertRowid);
}

// The entry a client already sent under this key, for this device or session, and the digest of
// what it sent.
export function entryOfClientKey(
  db: DatabaseSync,
  scope: string,
  key: string,
): { id: number; digest: string | null } | undefined {
  return db
    .prepare(
      'SELECT id, client_digest AS digest FROM bandeja_entries WHERE client_scope = ? AND client_key = ?',
    )
    .get(scope, key) as { id: number; digest: string | null } | undefined;
}

export function selectEntryRow(db: DatabaseSync, id: number): EntryRow | undefined {
  return db.prepare(`SELECT ${COLUMNS} FROM bandeja_entries WHERE id = ?`).get(id) as
    | EntryRow
    | undefined;
}

// The entries not filed or closed yet, oldest first, and the filed and closed ones, newest first up
// to `filed`.
export function selectEntryRows(db: DatabaseSync, filed: number): EntryRow[] {
  const open = db
    .prepare(
      `SELECT ${COLUMNS} FROM bandeja_entries WHERE filed_at IS NULL AND closed_at IS NULL ORDER BY id`,
    )
    .all() as EntryRow[];
  if (filed <= 0) return open;
  const done = db
    .prepare(
      `SELECT ${COLUMNS} FROM bandeja_entries
       WHERE filed_at IS NOT NULL OR closed_at IS NOT NULL ORDER BY id DESC LIMIT ?`,
    )
    .all(filed) as EntryRow[];
  return [...open, ...done];
}

export function filesOfEntries(
  db: DatabaseSync,
  ids: readonly number[],
): Map<number, MessageFile[]> {
  const files = new Map<number, MessageFile[]>();
  if (ids.length === 0) return files;
  const rows = db
    .prepare(
      `SELECT id, entry_id AS entryId, filename AS name, content_type AS contentType, kind, size, sha256, marks
       FROM bandeja_attachments WHERE entry_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`,
    )
    .all(...ids) as (Omit<MessageFile, 'marks'> & { entryId: number; marks: string | null })[];
  for (const { entryId, marks: stored, ...file } of rows) {
    const marks = readMarks(stored);
    const read = marks ? { ...file, marks } : file;
    files.set(entryId, [...(files.get(entryId) ?? []), read]);
  }
  return files;
}

type QuestionRow = {
  entry_id: number;
  n: number;
  text: string;
  options: string | null;
  recommended: number | null;
  option_text: string | null;
  asked_by: string;
  at: string;
  answer_text: string | null;
  answer_mode: 'option' | 'text' | 'delegated' | null;
  answer_option: number | null;
  answered_at: string | null;
};

function questionOf(row: QuestionRow): BandejaQuestion {
  const options = row.options === null ? [] : (JSON.parse(row.options) as string[]);
  const answered = row.answer_text !== null && row.answered_at !== null && row.answer_mode !== null;
  return {
    question: row.n,
    text: row.text,
    at: row.at,
    by: row.asked_by,
    ...(options.length === 0 ? {} : { options }),
    ...(row.recommended === null ? {} : { recommended: row.recommended }),
    ...(row.option_text === null ? {} : { optionText: JSON.parse(row.option_text) as number[] }),
    ...(answered
      ? {
          answer: {
            text: row.answer_text ?? '',
            at: row.answered_at ?? '',
            mode: row.answer_mode ?? 'text',
            ...(row.answer_option === null ? {} : { option: row.answer_option }),
          },
        }
      : {}),
  };
}

export function questionsOfEntries(
  db: DatabaseSync,
  ids: readonly number[],
): Map<number, BandejaQuestion[]> {
  const out = new Map<number, BandejaQuestion[]>();
  if (ids.length === 0) return out;
  const rows = db
    .prepare(
      `SELECT * FROM bandeja_questions WHERE entry_id IN (${ids.map(() => '?').join(',')}) ORDER BY entry_id, n`,
    )
    .all(...ids) as QuestionRow[];
  for (const row of rows) {
    out.set(row.entry_id, [...(out.get(row.entry_id) ?? []), questionOf(row)]);
  }
  return out;
}

export function insertQuestion(
  db: DatabaseSync,
  entry: number,
  question: {
    n: number;
    text: string;
    options: readonly string[];
    recommended?: number | undefined;
    optionText?: readonly number[] | undefined;
    by: string;
    at: string;
  },
): void {
  const sql = `INSERT INTO bandeja_questions (entry_id, n, text, options, recommended, option_text, asked_by, at)
    VALUES (:entry, :n, :text, :options, :recommended, :optionText, :by, :at)`;
  db.prepare(sql).run({
    entry,
    n: question.n,
    text: question.text,
    options: question.options.length === 0 ? null : JSON.stringify(question.options),
    recommended: question.recommended ?? null,
    optionText:
      question.optionText === undefined || question.optionText.length === 0
        ? null
        : JSON.stringify(question.optionText),
    by: question.by,
    at: question.at,
  });
}

// Records the answer on the question, only while it is still unanswered. True when this call did.
export function answerQuestionRow(
  db: DatabaseSync,
  entry: number,
  n: number,
  answer: { text: string; mode: 'option' | 'text' | 'delegated'; option?: number | undefined },
  at: string,
): boolean {
  const sql = `UPDATE bandeja_questions
    SET answer_text = :text, answer_mode = :mode, answer_option = :option, answered_at = :at
    WHERE entry_id = :entry AND n = :n AND answered_at IS NULL`;
  const result = db
    .prepare(sql)
    .run({ entry, n, text: answer.text, mode: answer.mode, option: answer.option ?? null, at });
  return Number(result.changes) === 1;
}

// Takes the answer back off the question (the person's Deshacer): only the answer given at
// `answeredAt`. True when this call did.
export function retractQuestionRow(
  db: DatabaseSync,
  entry: number,
  n: number,
  answeredAt: string,
): boolean {
  const sql = `UPDATE bandeja_questions
    SET answer_text = NULL, answer_mode = NULL, answer_option = NULL, answered_at = NULL
    WHERE entry_id = :entry AND n = :n AND answered_at = :answeredAt`;
  return Number(db.prepare(sql).run({ entry, n, answeredAt }).changes) === 1;
}

// When a refiner last took the entry (null when none did).
export function selectClaimedAt(db: DatabaseSync, id: number): string | null {
  const row = db.prepare('SELECT claimed_at FROM bandeja_entries WHERE id = ?').get(id) as
    | { claimed_at: string | null }
    | undefined;
  return row?.claimed_at ?? null;
}

// Holds the entry for `agent` until `until`, unless another holds it still (its lease not run out
// at `at`), it is filed, or `agent` asked and waits: atomic, so two refiners never both take it.
// True when this call took (or kept) it.
export function holdEntry(
  db: DatabaseSync,
  id: number,
  agent: string,
  at: string,
  until: string,
): boolean {
  const sql = `UPDATE bandeja_entries
    SET claimed_by = :agent, claimed_at = :at, claim_until = :until
    WHERE id = :id AND filed_at IS NULL AND closed_at IS NULL
      AND (claimed_by IS NULL OR claimed_by = :agent OR claim_until <= :at)`;
  return Number(db.prepare(sql).run({ id, agent, at, until }).changes) === 1;
}

// How many entries wait for the assistant at `at` (nobody holds them, none is filed, no question
// waits for the person), and since when the oldest does.
export function countWaitingEntries(
  db: DatabaseSync,
  at: string,
  // Refiners whose session ended: what they hold is held by nobody.
  gone: readonly string[] = [],
): { count: number; since: string | null } {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n, MIN(e.at) AS since FROM bandeja_entries e
       WHERE e.filed_at IS NULL AND e.closed_at IS NULL
         AND (e.claimed_by IS NULL OR e.claim_until <= :at
              OR e.claimed_by IN (SELECT value FROM json_each(:gone)))
         AND NOT EXISTS (SELECT 1 FROM bandeja_questions q WHERE q.entry_id = e.id AND q.answered_at IS NULL)`,
    )
    .get({ at, gone: JSON.stringify(gone) }) as { n: number; since: string | null };
  return { count: Number(row.n), since: row.since };
}

// The agents holding an entry at `at` (held, not run out, not filed or closed).
export function selectHolders(db: DatabaseSync, at: string): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT claimed_by FROM bandeja_entries
       WHERE claimed_by IS NOT NULL AND claim_until > :at AND filed_at IS NULL AND closed_at IS NULL`,
    )
    .all({ at }) as { claimed_by: string }[];
  return rows.map((row) => row.claimed_by);
}

// Any call of a refiner keeps the entries it holds (as it keeps its items' leases): their lease
// starts over. Only those still held at `at`; one that ran out is not taken back.
export function renewEntries(db: DatabaseSync, agent: string, at: string, until: string): void {
  db.prepare(
    `UPDATE bandeja_entries SET claim_until = :until
     WHERE claimed_by = :agent AND filed_at IS NULL AND closed_at IS NULL AND claim_until > :at`,
  ).run({ agent, at, until });
}

// Closes the entry for `agent`, with the reason, and ends any hold on it. True when this call did
// (not filed or closed already).
export function closeEntry(
  db: DatabaseSync,
  id: number,
  agent: string,
  reason: string,
  at: string,
): boolean {
  const sql = `UPDATE bandeja_entries
    SET closed_at = :at, closed_by = :agent, close_reason = :reason,
        claimed_by = NULL, claimed_at = NULL, claim_until = NULL
    WHERE id = :id AND filed_at IS NULL AND closed_at IS NULL`;
  return Number(db.prepare(sql).run({ id, agent, reason, at }).changes) === 1;
}

// Opens a closed entry again. True when it was closed.
export function reopenEntry(db: DatabaseSync, id: number): boolean {
  const sql = `UPDATE bandeja_entries
    SET closed_at = NULL, closed_by = NULL, close_reason = NULL
    WHERE id = :id AND closed_at IS NOT NULL`;
  return Number(db.prepare(sql).run({ id }).changes) === 1;
}

export function releaseEntry(db: DatabaseSync, id: number): void {
  db.prepare(
    'UPDATE bandeja_entries SET claimed_by = NULL, claimed_at = NULL, claim_until = NULL WHERE id = ?',
  ).run(id);
}

// Files the entry under the item it became, only while the agent holds it. True when this call did.
export function fileEntry(
  db: DatabaseSync,
  id: number,
  agent: string,
  item: string,
  at: string,
): boolean {
  const sql = `UPDATE bandeja_entries
    SET item_id = :item, filed_by = :agent, filed_at = :at, claimed_by = NULL, claimed_at = NULL, claim_until = NULL
    WHERE id = :id AND filed_at IS NULL AND closed_at IS NULL
      AND claimed_by = :agent AND claim_until > :at`;
  return Number(db.prepare(sql).run({ id, agent, item, at }).changes) === 1;
}

// The entry an item was filed from. An item's id is kept in capitals (a board's prefix is), so the
// id is made one and compared as it is: the `bandeja_item` index serves it, which a NOCASE
// comparison cannot use.
export function selectEntryOfItem(db: DatabaseSync, item: string): EntryRow | undefined {
  return db
    .prepare(`SELECT ${COLUMNS} FROM bandeja_entries WHERE item_id = ?`)
    .get(item.toUpperCase()) as EntryRow | undefined;
}

// A deleted item is no one's origin: the entries filed under it stay filed, with no item, so the id
// can be taken again (by a board of the same prefix) without a note claiming to be its source.
export function forgetEntriesOfItem(db: DatabaseSync, item: string): void {
  db.prepare('UPDATE bandeja_entries SET item_id = NULL WHERE item_id = ?').run(item.toUpperCase());
}

// Whether any entry file has this hash (a board's deletion keeps what the Bandeja holds).
export function entryFileKept(db: DatabaseSync, sha256: string): boolean {
  return (
    db.prepare('SELECT 1 FROM bandeja_attachments WHERE sha256 = ? LIMIT 1').get(sha256) !==
    undefined
  );
}
