import { createHash } from 'node:crypto';
import { readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A worker's harness is read from the process table by the command that starts its work, which on a
// busy machine may take seconds or fail. A lookup that failed (or timed out) is remembered for this
// long, per agent and folder, so the claims after it do not pay again: every command is its own
// process, so the memory is a file in the temp folder, never state of the process.
export const MISS_FOR_MS = 10 * 60_000;

// The commands of an agent whose session was never noted (a heartbeat, a next, an update) look
// again after this much, not after MISS_FOR_MS: an item must not turn red at 15 minutes, nor be
// taken by another agent, because one lookup at the claim was slow. The lookup runs after the
// command's answer, so the command is never kept waiting for it.
export const MISS_RETRY_MS = 60_000;

const PREFIX = 'otea-harness-miss-';

export const fileOf = (cwd: string, agent: string): string =>
  join(
    tmpdir(),
    `${PREFIX}${createHash('sha1').update(`${cwd}\0${agent}`).digest('hex').slice(0, 16)}`,
  );

// Whether a lookup for this agent in this folder failed within `within` (MISS_FOR_MS) of `now`.
export function missedLately(
  cwd: string,
  agent: string,
  now: number = Date.now(),
  within: number = MISS_FOR_MS,
): boolean {
  try {
    return now - statSync(fileOf(cwd, agent)).mtimeMs < within;
  } catch {
    return false;
  }
}

export function noteMiss(cwd: string, agent: string): void {
  try {
    writeFileSync(fileOf(cwd, agent), '');
  } catch {
    // Nothing to remember it in: the next claim looks again.
  }
  forgetOldMisses();
}

// Takes away the notes that say nothing any more: one for each agent and folder stayed in the person's
// temp folder for good.
function forgetOldMisses(now: number = Date.now()): void {
  try {
    for (const name of readdirSync(tmpdir())) {
      if (!name.startsWith(PREFIX)) continue;
      const file = join(tmpdir(), name);
      try {
        if (now - statSync(file).mtimeMs >= MISS_FOR_MS) rmSync(file, { force: true });
      } catch {
        // Another command took it away, or it is held: the next miss looks again.
      }
    }
  } catch {
    // A temp folder that cannot be listed keeps them.
  }
}
