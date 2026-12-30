import type { DatabaseSync } from 'node:sqlite';
import { deleteUnusedRenewal } from '../store/assistant.ts';
import { selectTurns } from '../store/assistant-turns.ts';
import { joinTransaction } from '../store/database.ts';
import { selectOlderTaken, selectTidy } from '../store/older.ts';
import { selectLogRows, selectReview } from '../store/rules.ts';
import { changeLink, type LinkRecord, linkRecord } from './assistant-link.ts';
import { held } from './older.ts';
import { REVIEW_HELD_MS } from './review-due.ts';
import { RULES_HELD_MS } from './rules-log.ts';

// When something arrives for the assistant Otea holds after an hour without a turn, a new session is
// begun instead of resuming the old one: past the life of the model's cache a resume writes the whole
// conversation again, and a new one is handed the rules, the last messages and where to look up the
// rest (server/direct-words.ts). Decided when a wake arrives (server/assistant-host.ts); what is
// read of the database for it is here.

export const RENEW_AFTER_MS = 60 * 60_000;
// Below this much more than a new session begins with, there is nothing to save.
const WORTH_TOKENS = 20_000;

// Whether the session kept is old and large enough to be left, by the clock and what was recorded.
// A clock that went back gives a negative time, which is never long enough.
export function idleLongEnough(db: DatabaseSync, record: LinkRecord, nowMs: number): boolean {
  const [last] = selectTurns(db, 1);
  if (last === undefined) return false;
  // A turn under way when Otea was ended left no row: the last sign of work says of it.
  const ended = Math.max(
    Date.parse(last.at),
    record.activeAt === undefined ? 0 : Date.parse(record.activeAt),
  );
  if (nowMs - ended < RENEW_AFTER_MS) return false;
  // One in any idle hour, also when the last one never got to a turn.
  if (record.renewedAt !== undefined && nowMs - Date.parse(record.renewedAt) < RENEW_AFTER_MS)
    return false;
  // A harness that says no usage is judged by the time alone.
  return (
    last.context === null ||
    record.start === undefined ||
    last.context >= record.start + WORTH_TOKENS
  );
}

// Whether a batch of the assistant's housekeeping (the older conversation, the tidy step, the
// person's comments, the rules review) was handed to a session that lives and is not answered.
export function batchOut(
  db: DatabaseSync,
  nowMs: number,
  alive: (pid: number) => boolean,
): boolean {
  const recent = (at: string | null, by: number | null, heldMs: number) =>
    at !== null && nowMs - Date.parse(at) < heldMs && (by === null || alive(by));
  const tidy = selectTidy(db);
  const review = selectReview(db);
  return (
    selectOlderTaken(db).some((turn) => held(turn.offeredAt, turn.takenBy, nowMs, alive)) ||
    (tidy.doneAt === null && held(tidy.offeredAt, tidy.takenBy, nowMs, alive)) ||
    recent(review.offered_at, review.taken_by, REVIEW_HELD_MS) ||
    [...selectLogRows(db).values()].some(
      (row) => row.outcome === null && recent(row.offered_at, row.taken_by, RULES_HELD_MS),
    )
  );
}

// A new session that has ended no turn is not yet the assistant's: the one before it is kept as the
// session to take up, and the line that said a new one began is taken out.
export function revertRenewal(db: DatabaseSync): void {
  joinTransaction(db, () => {
    const { pending, earlier } = linkRecord(db);
    if (!pending) return;
    if (earlier !== undefined)
      changeLink(db, { session: earlier.session, rules: earlier.rules ?? null });
    changeLink(db, { earlier: null, pending: false });
    deleteUnusedRenewal(db);
  });
}

// It ended a turn: it is the assistant's session now.
export function commitRenewal(db: DatabaseSync): void {
  if (linkRecord(db).pending) changeLink(db, { pending: false });
}
