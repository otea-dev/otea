import type { DatabaseSync } from 'node:sqlite';

// What Otea has seen of the answer to a question that waits to be read by the agent it is for
// (app/answer-unread.ts). One row per item and question.
export type AnswerWatch = {
  item: string;
  question: number;
  // The agent the answer is for: the one that asked, or the holder an assistant asked for.
  asker: string;
  // The answer's time; null while the question is open (the row only says the holder was told).
  answeredAt: string | null;
  // The time watched, in ms: counted across looks that followed one another, never across a gap.
  observedMs: number;
  lookedAt: string;
  // The last sign of the asker that was counted: a newer one starts the count again.
  signAt: string | null;
  // When a wait of the asker returned the answer to it.
  deliveredAt: string | null;
  // Made at a look long after the answer (an answer given before Otea watched it).
  old: boolean;
  // When the holder was told that a question of the assistant's is open.
  toldAt: string | null;
};

type Row = {
  item_id: string;
  question: number;
  asker: string;
  answered_at: string | null;
  observed_ms: number;
  looked_at: string;
  sign_at: string | null;
  delivered_at: string | null;
  old: number;
  told_at: string | null;
};

const toWatch = (row: Row): AnswerWatch => ({
  item: row.item_id,
  question: row.question,
  asker: row.asker,
  answeredAt: row.answered_at,
  observedMs: row.observed_ms,
  lookedAt: row.looked_at,
  signAt: row.sign_at,
  deliveredAt: row.delivered_at,
  old: row.old === 1,
  toldAt: row.told_at,
});

export function selectWatches(db: DatabaseSync): AnswerWatch[] {
  return (db.prepare('SELECT * FROM answer_watch').all() as Row[]).map(toWatch);
}

export function findWatch(
  db: DatabaseSync,
  item: string,
  question: number,
): AnswerWatch | undefined {
  const row = db
    .prepare('SELECT * FROM answer_watch WHERE item_id = ? AND question = ?')
    .get(item, question) as Row | undefined;
  return row === undefined ? undefined : toWatch(row);
}

export function saveWatch(db: DatabaseSync, watch: AnswerWatch): void {
  db.prepare(
    `INSERT INTO answer_watch (item_id, question, asker, answered_at, observed_ms, looked_at,
        sign_at, delivered_at, old, told_at)
      VALUES (:item, :question, :asker, :answeredAt, :observedMs, :lookedAt, :signAt, :deliveredAt,
        :old, :toldAt)
      ON CONFLICT (item_id, question) DO UPDATE SET asker = excluded.asker,
        answered_at = excluded.answered_at, observed_ms = excluded.observed_ms,
        looked_at = excluded.looked_at, sign_at = excluded.sign_at,
        delivered_at = excluded.delivered_at, old = excluded.old, told_at = excluded.told_at`,
  ).run({ ...watch, old: watch.old ? 1 : 0 });
}

export function dropWatch(db: DatabaseSync, item: string, question: number): void {
  db.prepare('DELETE FROM answer_watch WHERE item_id = ? AND question = ?').run(item, question);
}
