import type { Actor } from '../item.ts';

// Why an approved item came back to its doing step (field study rc18, t05 F2). The history said
// «conflicto» for every return, and one came back because the person changed their mind: nothing
// had conflicted. The cause is read from what happened between the approval and the return, never
// from the agent's free-text reason: the request rewritten, a note left, or neither (`returned`: a
// return after approval, for a conflict or a rebuild or anything else; Otea does not know which).
//
// Otea has no record of a conflict beyond the agent's return, so no cause says there was one, and
// `request`, `note` and `requestNote` say what it does know happened after the approval, never that
// nothing conflicted: the agent's own words (shown beside the cause) say why it came back.
export type BounceCause = 'returned' | 'request' | 'note' | 'requestNote';

type Event = { type: string; actor: Actor; at: string; data: Record<string, unknown> };

// `events`: the item's, oldest first; `index`: the agent's move back. `isRequest`: whether a field
// is what the person asked for (the title and the board's form).
export function bounceCauseAt(
  events: readonly Event[],
  index: number,
  isRequest: (field: string) => boolean,
): BounceCause {
  const back = events[index];
  if (back === undefined) return 'returned';
  let approvedAt = -1;
  for (let i = index - 1; i >= 0; i--) {
    if (events[i]?.type === 'transitioned') {
      approvedAt = i;
      break;
    }
  }
  const between = events.slice(approvedAt + 1, index);
  // Net, as requestChangedAfterApproval reads it: a field changed and put back is not a rewrite.
  const fields = new Map<string, { from: string | null; to: string | null }>();
  for (const event of between) {
    const changes = event.data.changes;
    if (event.type !== 'updated' || typeof changes !== 'object' || changes === null) continue;
    for (const [field, change] of Object.entries(changes)) {
      if (!isRequest(field)) continue;
      const { from, to } = change as { from?: unknown; to?: unknown };
      const known = fields.get(field);
      fields.set(field, { from: known ? known.from : text(from), to: text(to) });
    }
  }
  const rewrote = [...fields.values()].some(({ from, to }) => from !== to);
  const noted = between.some((event) => event.type === 'note_left');
  if (rewrote) return noted ? 'requestNote' : 'request';
  return noted ? 'note' : 'returned';
}

const text = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);
