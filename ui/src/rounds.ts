import { pairRounds } from '../../src/core/pairing.ts';
import {
  type BoardRounds,
  type Round as CoreRound,
  roundsOf as coreRoundsOf,
} from '../../src/core/rounds.ts';
import type { FeedEvent } from './activity.ts';
import type { Evidence, Item, ItemEvent, State } from './types.ts';

// The round an item is in: the one reading every surface calls (Te toca's row, the board's rows
// and steps, Triage's card; docs/internal/shown-facts.md, fact 15). On a board it is the step
// engine's, which the server sends with the item (`item.round`); off a board it is one, plus every
// time the person sent the item back with notes.
export function roundOf(item: Pick<Item, 'id' | 'round'>, feed: readonly FeedEvent[]): number {
  if (item.round !== undefined) return item.round;
  return (
    1 +
    feed.filter(
      (e) =>
        e.itemId === item.id &&
        e.type === 'transitioned' &&
        e.actor.kind === 'human' &&
        typeof e.data.reason === 'string' &&
        e.data.reason.trim() !== '',
    ).length
  );
}

// Rounds are read from an item's history by src/core/rounds.ts (the server's hand-in reads them the
// same way); the desk gives it its own records.
export type { BoardRounds, Verdict } from '../../src/core/rounds.ts';
export type Round = CoreRound<Evidence>;

export function roundsOf(
  events: readonly ItemEvent[],
  evidence: readonly Evidence[],
  states: readonly State[],
  board?: BoardRounds,
): Round[] {
  return coreRoundsOf(events, evidence, states, board);
}

// The files of a round a module draws, newest first; with the same file in the round before, the
// comparison of the two.
export function roundFiles(round: Round | undefined, module: string): Evidence[] {
  return (round?.evidence ?? [])
    .filter((entry) => entry.module === module)
    .sort((a, b) => b.id - a.id);
}

// Whether a round holds the very bytes of the file it is compared with (P5-F1): an agent may meet a
// part new each round by attaching the same file again, so the review says nothing changed. A file
// with no known hash is never called the same.
export function sameBytes(before: Evidence | undefined, after: Evidence | undefined): boolean {
  return !!before && !!after && before.sha256 !== '' && before.sha256 === after.sha256;
}

// The two files of a module Comparar rondas shows for rounds A and B: the newest of B's with its
// counterpart in A (src/core/pairing.ts, the one pairing); with no counterpart, the newest of each,
// as a module with one file a round has.
export function comparedFiles(
  a: Round | undefined,
  b: Round | undefined,
  module: string,
): { a?: Evidence; b?: Evidence } {
  const was = roundFiles(a, module);
  const now = roundFiles(b, module);
  const pair = pairRounds(was, now).find(({ before, after }) => before && after);
  const fileA = pair?.before ?? was[0];
  const fileB = pair?.after ?? now[0];
  return { ...(fileA ? { a: fileA } : {}), ...(fileB ? { b: fileB } : {}) };
}

// The counterpart of the picture `shown` in the last round before its own that has files of its
// kind among `files`, by the one pairing (the phone's Comparar, #472): what the desk gallery compares
// it with. `roundOf` says the round of each file; `from` and `to` are the two rounds. Undefined in its
// first round, off a review (no round known), or when nothing of that round goes with it.
export function counterpartInEarlierRound(
  files: readonly Evidence[],
  roundOf: ReadonlyMap<number, number>,
  shown: Evidence,
): { before: Evidence; from: number; to: number } | undefined {
  const to = roundOf.get(shown.id);
  if (to === undefined) return undefined;
  const roundsBefore = files
    .map(({ id }) => roundOf.get(id))
    .filter((n): n is number => n !== undefined && n < to);
  if (roundsBefore.length === 0) return undefined;
  const from = Math.max(...roundsBefore);
  const of = (n: number) => files.filter(({ id }) => roundOf.get(id) === n);
  const before = pairRounds(of(from), of(to)).find(({ after }) => after === shown)?.before;
  return before ? { before, from, to } : undefined;
}
