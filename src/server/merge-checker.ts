import { randomUUID } from 'node:crypto';
import { runMergeChecks } from '../app/merge-carry.ts';
import type { Project } from '../app/project.ts';
import type { ChangeFeed } from './changes.ts';

// The desk's server checks the merges of main into approved work, in the background, so the check
// never runs inside an agent's call (a harness limit on `otea handoff` would cut it short with nothing
// recorded) and never in the agent's environment (src/app/merge-check.ts gives the command a clean
// one). It looks every few seconds, runs what waits one check at a time,
// and tells the desks when it wrote. Each run of the server has its own `boot`: a check begun by an
// earlier run that has no verdict was interrupted, and is begun again once (app/merge-carry.ts).

export type MergeChecker = {
  // Looks now for checks to run.
  scan(): void;
  // Every check begun so far has ended (tests).
  settled(): Promise<void>;
  close(): void;
};

const TICK_MS = 5000;

export function createMergeChecker(
  project: Project,
  feed: ChangeFeed,
  options: { tickMs?: number; boot?: string } = {},
): MergeChecker {
  const boot = options.boot ?? randomUUID();
  const running = new Set<string>();
  let current: Promise<void> | undefined;
  let again = false;
  let closed = false;

  const run = (): Promise<void> =>
    runMergeChecks(project, { boot, running })
      .then((done) => {
        // Own writes do not wake the feed (it watches other connections'): tell the desks.
        if (done > 0 && !closed) feed.notify();
      })
      .catch(() => {
        // A check that could not run leaves its round as it was: it is said «could not finish» by
        // the reading, never lost.
      })
      .finally(() => {
        current = undefined;
        if (again && !closed) {
          again = false;
          scan();
        }
      });

  const scan = () => {
    if (closed) return;
    if (current) {
      again = true;
      return;
    }
    current = run();
  };

  // It looks on a timer of its own and never holds the change feed open (an idle server stops
  // polling its database); it only tells the feed when it wrote.
  const timer = setInterval(scan, options.tickMs ?? TICK_MS);
  timer.unref?.();
  scan();

  return {
    scan,
    async settled() {
      while (current) await current;
    },
    close() {
      closed = true;
      clearInterval(timer);
    },
  };
}
