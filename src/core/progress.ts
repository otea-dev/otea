// The progress note: what the holder of an item tried and what is left, in its own words, left with
// `otea heartbeat <id> --note` or `otea release <id> --note`. Whoever takes the item over reads it
// (`otea next`, `claim`, `show`) and the item's page shows it under the agent's name, with its time.
// It is the agent's word, never a fact of Otea's, and it stands until the item is handed on.

export const PROGRESS = 'progress';

// Short on purpose: what was tried and what is left, not the work itself.
export const PROGRESS_MAX = 600;

export type ProgressNote = {
  by: string;
  at: string;
  text: string;
  // Who else held the item after the note: what it says may be behind what they did.
  after?: string[];
};

type ProgressEvent = {
  type: string;
  actor: { name: string };
  at: string;
  data: Record<string, unknown>;
};

// The note that stands: the latest one, unless the item moved on after it (a handoff, an approval,
// a send-back), which the move's own words cover.
export function progressIn(events: readonly ProgressEvent[]): ProgressNote | undefined {
  const claimed: string[] = [];
  for (let at = events.length - 1; at >= 0; at--) {
    const event = events[at] as ProgressEvent;
    if (event.type === 'transitioned') return undefined;
    if (event.type === 'claimed') claimed.unshift(event.actor.name);
    if (event.type === PROGRESS) {
      const by = event.actor.name;
      const after = [...new Set(claimed)].filter((name) => name !== by);
      return {
        by,
        at: event.at,
        text: String(event.data.text ?? ''),
        ...(after.length === 0 ? {} : { after }),
      };
    }
  }
  return undefined;
}
