import { OteaError } from '../core/errors.ts';
import { type MarkRow, markKey, type Verdict } from '../core/hand-in.ts';
import type { Actor } from '../core/item.ts';
import { joinTransaction } from '../store/database.ts';
import { findEvidence } from '../store/queries.ts';
import type { Context } from './context.ts';
import { handInIdOf, newestRound } from './hand-in-rounds.ts';
import { requireItem, systemClock } from './items.ts';

// What the person judged of each file of a hand-in (seen, ok, has to change), on the desk or the
// phone: kept so it holds after a reload and from one device to another, by the file's bytes so a file
// that came back unchanged keeps it. Like the files opened (app/opened.ts) it is the reader's
// bookkeeping, not an act on the item: no event, no change of turn, and nothing here stops an approval.

export function marksOf(ctx: Context, id: string): MarkRow[] {
  const rows = ctx.db
    .prepare(
      'SELECT evidence_key, round, seen_at, verdict, verdict_at FROM review_marks WHERE item_id = ?',
    )
    .all(id) as unknown as {
    evidence_key: string;
    round: number;
    seen_at: string | null;
    verdict: Verdict | null;
    verdict_at: string | null;
  }[];
  return rows.map((row) => ({
    key: row.evidence_key,
    round: row.round,
    seenAt: row.seen_at,
    verdict: row.verdict,
    verdictAt: row.verdict_at,
  }));
}

export type MarkInput = {
  id: string;
  evidence: number;
  // The round it is said in; the newest by default.
  round?: number;
  seen?: boolean;
  // ok or fix; null takes it back.
  verdict?: Verdict | null;
  // Said by a phone, which may have written it long before it arrives: when the verdict it had read
  // was given (null for none). A «needs a change» given since is not replaced.
  knownAt?: string | null;
  // The hand-off a phone said it on, for one it sends late: refused, with its round, on any other.
  handoff?: string;
  actor: Actor;
  surface?: string;
};

export function setReviewMark(ctx: Context, input: MarkInput, now = systemClock): void {
  if (input.actor.kind !== 'human')
    throw new OteaError('forbidden', 'Only the person marks files in a review');
  joinTransaction(ctx.db, () => {
    const item = requireItem(ctx.db, input.id);
    const round = input.round ?? newestRound(ctx, item);
    if (
      input.handoff !== undefined &&
      (input.handoff !== handInIdOf(ctx, item) || round !== newestRound(ctx, item))
    )
      throw new OteaError(
        'hand_in_moved',
        `${item.id}: evidence #${input.evidence} was judged on another hand-in than the one on it now`,
      );
    const file = findEvidence(ctx.db, input.evidence);
    if (!file || file.itemId !== item.id)
      throw new OteaError('not_found', `${item.id} has no evidence #${input.evidence}`);
    const key = markKey(file);
    const at = now();
    const was = marksOf(ctx, item.id)
      .filter((row) => row.key === key && row.round <= round)
      .sort((a, b) => b.round - a.round)[0];
    const seenAt = was?.seenAt ?? null;
    const verdict = input.verdict === undefined ? (was?.verdict ?? null) : input.verdict;
    const replaces = was?.verdict === 'fix' && verdict !== 'fix';
    if (replaces && input.knownAt !== undefined && was.verdictAt !== input.knownAt)
      throw new OteaError(
        'mark_moved_on',
        `${item.id}: evidence #${input.evidence} was marked «needs a change» since it was read`,
      );
    // An OK says the file was looked at; a change asked of it does not.
    const looked = input.seen === true || verdict === 'ok' || seenAt !== null;
    const next = {
      seenAt: looked ? (seenAt ?? at) : null,
      verdict,
    };
    ctx.db
      .prepare(
        `INSERT INTO review_marks (item_id, evidence_key, round, seen_at, verdict, verdict_at, surface)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (item_id, evidence_key, round)
         DO UPDATE SET seen_at = excluded.seen_at, verdict = excluded.verdict,
           verdict_at = excluded.verdict_at, surface = excluded.surface`,
      )
      .run(
        item.id,
        key,
        round,
        next.seenAt,
        next.verdict,
        verdict === (was?.verdict ?? null)
          ? (was?.verdictAt ?? null)
          : verdict === null
            ? null
            : at,
        input.surface ?? null,
      );
  });
}
