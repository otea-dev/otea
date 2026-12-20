// How long a wait for one item lasts when it is given no --timeout.
//
// An agent that is told when a background command ends has nothing to gain from a wait that ends by
// itself: each end is a turn it pays for. So on the command line the wait lasts about 12 hours, but
// only while Otea can see the session that started it and goes on seeing it (the owner watch:
// `verified`, `watchSession`), and it ends as soon as that session is gone. A session it cannot see
// (a process table it does not trust, a parent that is the system's own process) must not hold an
// item «worked» for hours, nor stop the rule that gives back an answer nobody read: that wait is as
// short as it always was. Over MCP the client holds the call open and keeps its own limit.

export const ITEM_WAIT_MS = 25 * 60_000;
export const LONG_WAIT_MS = 12 * 3_600_000;

export function itemWaitLimit({
  given,
  channel,
  verified,
}: {
  // What the agent asked for with --timeout, in milliseconds.
  given: number | undefined;
  channel: 'cli' | 'mcp';
  // Whether the session that started the wait was verified (OwnerWatch.verified).
  verified: boolean;
}): number {
  if (given !== undefined) return given;
  return channel === 'cli' && verified ? LONG_WAIT_MS : ITEM_WAIT_MS;
}

// A time as people read it in a line of the wait: 3s, 25m, 12h.
export function durationText(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms % 3_600_000 === 0 && ms >= 3_600_000 * 2) return `${ms / 3_600_000}h`;
  return `${Math.round(ms / 60_000)}m`;
}
