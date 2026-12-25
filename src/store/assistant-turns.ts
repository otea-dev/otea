import type { DatabaseSync } from 'node:sqlite';
import type { TurnUsage } from '../core/assistant-link.ts';
import { joinTransaction } from './database.ts';

// What each turn of the assistant Otea holds cost: when, and numbers only, never a word of anybody.
// NULL is what its program did not say. The newest ones are kept.
export const TURNS_KEPT = 500;

export type TurnRecord = {
  at: string;
  context: number | null;
  output: number | null;
  calls: number | null;
  compacted: boolean | null;
};

// What a program says is data: only a whole count is kept.
const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

export function recordTurn(db: DatabaseSync, at: string, usage: TurnUsage | undefined): void {
  joinTransaction(db, () => {
    const { compacted } = usage ?? {};
    db.prepare(
      `INSERT INTO assistant_turns (at, context, output, calls, compacted)
       VALUES (:at, :context, :output, :calls, :compacted)`,
    ).run({
      at,
      context: count(usage?.context),
      output: count(usage?.output),
      calls: count(usage?.calls),
      compacted: typeof compacted === 'boolean' ? Number(compacted) : null,
    });
    db.prepare(
      'DELETE FROM assistant_turns WHERE id <= (SELECT MAX(id) FROM assistant_turns) - :kept',
    ).run({ kept: TURNS_KEPT });
  });
}

// The newest first.
export function selectTurns(db: DatabaseSync, limit: number): TurnRecord[] {
  return db
    .prepare(
      'SELECT at, context, output, calls, compacted FROM assistant_turns ORDER BY id DESC LIMIT :limit',
    )
    .all({ limit })
    .map((row) => ({
      at: String(row.at),
      context: row.context as number | null,
      output: row.output as number | null,
      calls: row.calls as number | null,
      compacted: row.compacted === null ? null : row.compacted === 1,
    }));
}
