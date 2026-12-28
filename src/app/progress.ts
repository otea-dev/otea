import type { DatabaseSync } from 'node:sqlite';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { PROGRESS, PROGRESS_MAX, type ProgressNote, progressIn } from '../core/progress.ts';
import { plainLine, quoteAgent } from '../core/quote.ts';
import { timeText } from '../core/time.ts';
import { appendEvent, selectEvents } from '../store/queries.ts';

// The words of a progress note as they are kept: refused empty or too long, never cut.
export function progressWords(text: string): string {
  const words = text.trim();
  if (words === '')
    throw new OteaError('invalid_fields', '--note is what you tried and what is left');
  if (words.length > PROGRESS_MAX)
    throw new OteaError(
      'invalid_fields',
      `--note is short: what you tried and what is left, up to ${PROGRESS_MAX} characters (this one has ${words.length})`,
    );
  return words;
}

// Written inside the caller's transaction, after it judged that the agent may write it.
export function appendProgress(
  db: DatabaseSync,
  input: { itemId: string; actor: Actor; at: string; text: string },
): void {
  const { itemId, actor, at, text } = input;
  appendEvent(db, { itemId, type: PROGRESS, actor, at, data: { text } });
}

export const progressOf = (db: DatabaseSync, id: string): ProgressNote | undefined =>
  progressIn(selectEvents(db, id));

// The note's words as a command prints them, which is how they must leave over MCP too
// (mcp/words.ts keeps them by this form).
export const progressPrinted = ({ text }: ProgressNote): string => plainLine(text, PROGRESS_MAX);

// What a command prints of it: the agent's words quoted as data, on one line, under its name, and
// who held the item after it, but for `reader`, who knows.
export function progressLine({ by, at, text, after }: ProgressNote, reader?: string): string {
  const others = (after ?? []).filter((name) => name !== reader);
  const since = others.length === 0 ? '' : ` Since that note, ${others.join(' and ')} held it too.`;
  return `Progress note from ${by} (${timeText(at)}), its own words, not checked by Otea: ${quoteAgent(text, PROGRESS_MAX)}${since}`;
}
