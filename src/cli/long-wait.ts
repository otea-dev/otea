// How long a wait for one item lasts when it is given no --timeout.

export const ITEM_WAIT_MS = 25 * 60_000;
export const LONG_WAIT_MS = 12 * 3_600_000;

export function itemWaitLimit(_: {
  given: number | undefined;
  channel: 'cli' | 'mcp';
  verified: boolean;
}): number {
  return ITEM_WAIT_MS;
}

export function durationText(ms: number): string {
  return `${Math.round(ms / 60_000)}m`;
}
