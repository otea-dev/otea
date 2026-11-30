import type { Actor } from '../item.ts';

// A round that only merges main into work the person approved (src/app/merge-only.ts) is no
// send-back: nobody sent anything back, an agent took the approved item back to bring main in (or to
// merge a clash) and handed it off again. Otea records it on the handoff (`merge`, the commits the
// merge is worked out from) and the agent's return on the move (`waited`, the items that landed
// first); both are read from the item's own events, never stored again. This is the one reading of
// it: the server serves it as `item.mergeRound` for lists, and the desk reads it from the events
// for the pages that have them.

type Moved = { id: number; type: string; at: string; actor: Actor; data: Record<string, unknown> };

const isMerge = (value: unknown): value is { files: unknown[] } =>
  value !== null &&
  typeof value === 'object' &&
  Array.isArray((value as { files?: unknown }).files);

const byAgent = (e: Moved): boolean => e.actor.kind === 'agent' && typeof e.data.via !== 'string';

// Whether the round the item is in (`state`) only merges: its handoff recorded the merge, or the
// agent's return it followed named what landed first (`waited`), the reading the item page's route
// draws too (a handoff that recorded no merge must not read as the person's send-back).
export function handedAsMerge(events: readonly Moved[], state: string): boolean {
  return mergeRoundIn(events, state) !== null;
}

// The merge round the item is in: how many files the merge itself changed when Otea recorded it at
// the handoff (it checked, with git, that the round holds no commit of its own), or null when only
// the agent's return said it came back to merge: then nothing says the round holds no more than the
// merge, and the desk never says «only».
export type MergeRound = { files: number | null };

export function mergeRoundIn(events: readonly Moved[], state: string): MergeRound | null {
  const moves = events.filter((e) => e.type === 'transitioned').sort((a, b) => a.id - b.id);
  const at = moves.findLastIndex((e) => e.data.to === state);
  const last = moves[at];
  if (last === undefined) return null;
  if (isMerge(last.data.merge)) return { files: last.data.merge.files.length };
  const back = moves[at - 1];
  return back !== undefined &&
    byAgent(back) &&
    Array.isArray(back.data.waited) &&
    back.data.waited.length > 0
    ? { files: null }
    : null;
}

// The moments of the agent's returns that were a merge: the approved item taken back to bring in what
// landed first (`waited`), or the one that a handoff recording a merge-only round followed. The
// dips and rounds the route draws are keyed by these moments.
export function mergeReturnTimes(events: readonly Moved[]): Set<string> {
  const moves = events.filter((e) => e.type === 'transitioned').sort((a, b) => a.id - b.id);
  const out = new Set<string>();
  for (const [i, move] of moves.entries()) {
    if (byAgent(move) && Array.isArray(move.data.waited) && move.data.waited.length > 0)
      out.add(move.at);
    const back = moves[i - 1];
    if (isMerge(move.data.merge) && back && byAgent(back) && !isMerge(back.data.merge))
      out.add(back.at);
  }
  return out;
}
