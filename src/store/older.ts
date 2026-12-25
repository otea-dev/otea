import type { DatabaseSync } from 'node:sqlite';

// The older turns (migrations 72 and 73): the conversation that existed before topics, which the
// assistant sorts once, by itself. A row is a turn that stood in no topic at the upgrade; nothing said
// later is ever one. See src/app/older.ts for the rules.

// How often a turn is offered in a batch (once, and again to a session that ended or after a while if
// it was not answered) and how often an answer may leave it out (once, and it is offered once more).
// Past either, it stays as it is: no topic, and no wake for it.
export const OLDER_OFFERS = 3;
export const OLDER_LEFT_OUT = 2;

export type OlderTurn = {
  root: number;
  at: string;
  author: 'person' | 'assistant';
  text: string;
  items: string[];
  // When and by which session it was offered last, and not answered since.
  offeredAt: string | null;
  takenBy: number | null;
  // The words just before it in the conversation (said only for a turn with hardly any words).
  before: string | null;
};

// Whether the person has acted on this turn (put it somewhere, moved it, put it also elsewhere, even
// if they undid it): theirs, and never offered.
const TOUCHED = `EXISTS (
  SELECT 1 FROM talk_topic_acts a, json_each(a.data, '$.touches') j WHERE j.value = 'root:' || o.root)`;

// The turns that may be offered, oldest first: not done, not offered or left out past the limits,
// standing in no topic and never acted on by the person. Whether a batch already offered is still held
// by the session that took it is the caller's judgement (it needs the process table).
export function selectOlderToOffer(db: DatabaseSync): OlderTurn[] {
  const rows = db
    .prepare(
      `SELECT m.id AS root, m.at AS at, m.author AS author, m.text AS text,
              o.offered_at AS offeredAt, o.taken_by AS takenBy,
              (SELECT p.text FROM conversation_messages p WHERE p.id < m.id ORDER BY p.id DESC LIMIT 1)
                AS before
       FROM talk_older o JOIN conversation_messages m ON m.id = o.root
       WHERE o.done_at IS NULL AND o.offers < :offers AND o.left_out < :out
         AND NOT EXISTS (SELECT 1 FROM talk_topic_turns u WHERE u.root = o.root)
         AND NOT ${TOUCHED}
       ORDER BY o.root`,
    )
    .all({ offers: OLDER_OFFERS, out: OLDER_LEFT_OUT }) as Omit<OlderTurn, 'items'>[];
  const items = new Map<number, string[]>();
  if (rows.length > 0) {
    const links = db
      .prepare(
        `SELECT message_id AS root, item_id AS item FROM conversation_links
         WHERE message_id IN (SELECT value FROM json_each(?)) ORDER BY rowid`,
      )
      .all(JSON.stringify(rows.map(({ root }) => root))) as { root: number; item: string }[];
    for (const { root, item } of links) {
      const held = items.get(root) ?? [];
      if (!held.includes(item)) items.set(root, [...held, item]);
    }
  }
  return rows.map((row) => ({ ...row, items: items.get(row.root) ?? [] }));
}

export function markOffered(
  db: DatabaseSync,
  roots: readonly number[],
  at: string,
  takenBy: number | null,
): void {
  const mark = db.prepare(
    `UPDATE talk_older SET offers = offers + 1, offered_at = ?, taken_by = ?
     WHERE root = ? AND done_at IS NULL`,
  );
  for (const root of roots) mark.run(at, takenBy, root);
}

// An offer whose turn Otea let go (no roots: the tidy step's) is not spent. What was answered
// meanwhile is no longer offered and stays as it is.
export function unmarkOffered(db: DatabaseSync, roots: readonly number[]): void {
  const back = 'offers = offers - 1, offered_at = NULL, taken_by = NULL';
  if (roots.length === 0)
    db.prepare(
      `UPDATE talk_tidy SET ${back} WHERE id = 1 AND done_at IS NULL AND offered_at IS NOT NULL`,
    ).run();
  const unmark = db.prepare(
    `UPDATE talk_older SET ${back} WHERE root = ? AND done_at IS NULL AND offered_at IS NOT NULL`,
  );
  for (const root of roots) unmark.run(root);
}

export type OlderRow = { root: number; offers: number; offeredAt: string | null; at: string };

// The older turns not done that were offered at least once: the ones an answer may name.
export function selectOlderOpen(db: DatabaseSync): Map<number, OlderRow> {
  const rows = db
    .prepare(
      `SELECT o.root AS root, o.offers AS offers, o.offered_at AS offeredAt, m.at AS at
       FROM talk_older o JOIN conversation_messages m ON m.id = o.root
       WHERE o.done_at IS NULL AND o.offers > 0`,
    )
    .all() as OlderRow[];
  return new Map(rows.map((row) => [row.root, row]));
}

// The older turns offered and not answered (done or not offered are not): what the page's line reads
// to say a batch is taken. Past the offer limits too, as the last offer is still being worked on.
export function selectOlderTaken(
  db: DatabaseSync,
): { offeredAt: string; takenBy: number | null }[] {
  return db
    .prepare(
      `SELECT offered_at AS offeredAt, taken_by AS takenBy FROM talk_older
       WHERE done_at IS NULL AND offered_at IS NOT NULL`,
    )
    .all() as { offeredAt: string; takenBy: number | null }[];
}

export function touchedByPerson(db: DatabaseSync, root: number): boolean {
  return (
    db.prepare(`SELECT 1 FROM talk_older o WHERE o.root = ? AND ${TOUCHED}`).get(root) !== undefined
  );
}

export function markOlderDone(db: DatabaseSync, root: number, at: string): void {
  db.prepare('UPDATE talk_older SET done_at = ?, offered_at = NULL WHERE root = ?').run(at, root);
}

// What an answer did not settle: the turns of the batch it left out count once, and the batch is
// closed (the next wait offers them again, once more at most). Returns each with whether it will come.
export function markLeftOut(db: DatabaseSync): { root: number; again: boolean }[] {
  const rows = db
    .prepare(
      `UPDATE talk_older SET left_out = left_out + 1, offered_at = NULL
       WHERE done_at IS NULL AND offered_at IS NOT NULL
       RETURNING root, left_out AS leftOut, offers`,
    )
    .all() as { root: number; leftOut: number; offers: number }[];
  return rows.map(({ root, leftOut, offers }) => ({
    root,
    again: leftOut < OLDER_LEFT_OUT && offers < OLDER_OFFERS,
  }));
}

// How many older turns may still be offered (not done, within the limits), for what an answer says.
export function countOlderLeft(db: DatabaseSync): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM talk_older o
       WHERE o.done_at IS NULL AND o.offers < :offers AND o.left_out < :out
         AND NOT EXISTS (SELECT 1 FROM talk_topic_turns u WHERE u.root = o.root)
         AND NOT ${TOUCHED}`,
    )
    .get({ offers: OLDER_OFFERS, out: OLDER_LEFT_OUT }) as { n: number };
  return Number(row.n);
}

// Whether any older turn was sorted: only then is there something to tidy.
export function olderWasSorted(db: DatabaseSync): boolean {
  return (
    db.prepare('SELECT 1 FROM talk_older WHERE done_at IS NOT NULL LIMIT 1').get() !== undefined
  );
}

// ---- the tidy step (once, after the last batch) ----

export type TidyRow = {
  offers: number;
  offeredAt: string | null;
  takenBy: number | null;
  doneAt: string | null;
};

// Read only (a look of an idle wait never writes): no row yet is a step never offered.
export function selectTidy(db: DatabaseSync): TidyRow {
  const row = db
    .prepare(
      'SELECT offers, offered_at AS offeredAt, taken_by AS takenBy, done_at AS doneAt FROM talk_tidy WHERE id = 1',
    )
    .get() as TidyRow | undefined;
  return row ?? { offers: 0, offeredAt: null, takenBy: null, doneAt: null };
}

// How long an offered step takes an answer: one nobody answered must not leave joins and names open.
const TIDY_OPEN_MS = 60 * 60_000;

// Whether the step is offered now and not done: the only time a join or a name is accepted.
export function tidyIsOffered(db: DatabaseSync, nowMs: number): boolean {
  const row = selectTidy(db);
  return (
    row.offeredAt !== null &&
    row.doneAt === null &&
    nowMs - Date.parse(row.offeredAt) < TIDY_OPEN_MS
  );
}

// Whether the topics may be worth a step at all, cheaply (no reading of the topics): two topics from the
// older conversation that were not joined, or one that Otea titled from an item.
export function tidyMayBeWorth(db: DatabaseSync): boolean {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(name_by = 'otea'), 0) AS titled FROM talk_topics
       WHERE older = 1 AND joined_into IS NULL`,
    )
    .get() as { n: number; titled: number };
  return Number(row.n) >= 2 || Number(row.titled) > 0;
}

export function markTidyOffered(db: DatabaseSync, at: string, takenBy: number | null): void {
  db.prepare('INSERT OR IGNORE INTO talk_tidy (id) VALUES (1)').run();
  db.prepare(
    'UPDATE talk_tidy SET offers = offers + 1, offered_at = ?, taken_by = ? WHERE id = 1',
  ).run(at, takenBy);
}

// The topics a sort-older answer made are from the older conversation (those above `after`).
export function markTopicsOlderAfter(db: DatabaseSync, after: number): void {
  db.prepare('UPDATE talk_topics SET older = 1 WHERE id > ?').run(after);
}

export function maxTopicId(db: DatabaseSync): number {
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM talk_topics').get() as {
    id: number;
  };
  return Number(row.id);
}

// Whether a topic comes from the older conversation (the upgrade made it, or a sort-older answer).
export function isOlderTopic(db: DatabaseSync, id: number): boolean {
  return db.prepare('SELECT 1 FROM talk_topics WHERE id = ? AND older = 1').get(id) !== undefined;
}

export function markTidyDone(db: DatabaseSync, at: string): void {
  db.prepare('UPDATE talk_tidy SET done_at = ?, offered_at = NULL WHERE id = 1').run(at);
}

export const TIDY_OFFERS = 3;
