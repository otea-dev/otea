import type { Actor } from '../item.ts';

// Why an approved item came back to its doing step (field study rc18, t05 F2). The history said
// «conflicto» for every return, and one came back because the person changed their mind: nothing
// had conflicted. The cause is read from what happened between the approval and the return, never
// from the agent's free-text reason: the request rewritten, a note left, or neither (what remains is
// the case the return was made for: a change that landed first conflicted with it).
export type BounceCause = 'conflict' | 'request' | 'note';

type Event = { type: string; actor: Actor; at: string; data: Record<string, unknown> };

// `events`: the item's, oldest first; `index`: the agent's move back. `isRequest`: whether a field
// is what the person asked for (the title and the board's form).
export function bounceCauseAt(
  events: readonly Event[],
  index: number,
  isRequest: (field: string) => boolean,
): BounceCause {
  const back = events[index];
  if (back === undefined) return 'conflict';
  let approvedAt = -1;
  for (let i = index - 1; i >= 0; i--) {
    if (events[i]?.type === 'transitioned') {
      approvedAt = i;
      break;
    }
  }
  const between = events.slice(approvedAt + 1, index);
  const rewrote = between.some(
    (event) =>
      event.type === 'updated' &&
      typeof event.data.changes === 'object' &&
      event.data.changes !== null &&
      Object.keys(event.data.changes).some(isRequest),
  );
  if (rewrote) return 'request';
  return between.some((event) => event.type === 'note_left') ? 'note' : 'conflict';
}
