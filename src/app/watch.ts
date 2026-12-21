import type { DatabaseSync } from 'node:sqlite';
import { dataVersion, onWrites } from '../store/database.ts';

export const POLL_INTERVAL_MS = 250;

export type WatchOptions = {
  signal: AbortSignal;
  intervalMs?: number;
  // Checks again this often even without a commit, for changes no write announces (lease expiry). A
  // function is read at every pass: a wait with nothing timed due asks for a rarer look.
  recheckMs?: number | (() => number);
  // How long the wait lasts from its start. A function is read again at every look: a wait that
  // learns it may be long (its session was verified) lengthens the time it has.
  timeoutMs?: number | (() => number);
  // Runs `run` this often while it waits: a waiting agent says it is still there (otea wait).
  beat?: { everyMs: number; run: () => void };
  // The fewest ms between two looks that a write woke (default 40): a heavy look is kept to the pace
  // of the poll under a steady stream of commits.
  minGapMs?: number;
  // What is new that may not wait for that pace: a cheap reading (a message, a signal) that, when it
  // differs from the last look's, lets the next look come at once. Never drops a look, only spaces it.
  urgent?: () => string;
  // What tells it the database's files changed (onWrites by default): a test gives its own, to look at
  // what a poke does without relying on how quick the system's watcher is.
  watchFiles?: typeof onWrites;
};

export type Watched<T> = { found: T } | { stopped: 'aborted' | 'timeout' };

// The fewest ms between two looks that a write woke: a process that commits all the time is looked at
// at this pace, not at the pace of its commits.
const MIN_LOOK_GAP_MS = 40;

// A pause that a write of the database ends early: `wake` is what the writes call.
type Pause = {
  wait: (ms: number) => Promise<boolean>;
  wake: () => void;
  // Whether the last pause ended because of a wake and not because its time passed.
  woke: () => boolean;
};

// Resolves true after `ms` (or when woken), false at once when the signal aborts. On the global
// timers, so a test can run a long wait on fake time. A wake that comes while nothing pauses (the
// look is running) ends the next pause at once.
function pauser(signal: AbortSignal): Pause {
  let ring: (() => void) | undefined;
  let woken = false;
  let byWake = false;
  return {
    woke: () => byWake,
    wake: () => {
      if (ring) {
        byWake = true;
        ring();
      } else woken = true;
    },
    wait: (ms) => {
      byWake = false;
      if (signal.aborted) return Promise.resolve(false);
      if (woken) {
        woken = false;
        byWake = true;
        return Promise.resolve(true);
      }
      return new Promise((resolve) => {
        const end = (value: boolean) => {
          clearTimeout(timer);
          signal.removeEventListener('abort', aborted);
          ring = undefined;
          resolve(value);
        };
        const aborted = () => end(false);
        const timer = setTimeout(() => end(true), ms);
        ring = () => end(true);
        signal.addEventListener('abort', aborted, { once: true });
      });
    },
  };
}

// Runs `check` now and again whenever another connection or process commits, until it returns a
// value, the signal aborts or the timeout passes. The database's data_version is read every
// interval, and also the moment the database's files change (onWrites), so a commit is found at
// once; the poll stays beneath for where the system tells nothing.
export async function watch<T>(
  db: DatabaseSync,
  check: () => T | undefined,
  options: WatchOptions,
): Promise<Watched<T>> {
  const { signal, intervalMs = POLL_INTERVAL_MS, recheckMs = Infinity, beat } = options;
  const recheck = () => (typeof recheckMs === 'function' ? recheckMs() : recheckMs);
  const began = Date.now();
  const limit = () =>
    typeof options.timeoutMs === 'function' ? options.timeoutMs() : (options.timeoutMs ?? Infinity);
  const pause = pauser(signal);
  const stopWatching = (options.watchFiles ?? onWrites)(db, pause.wake);
  try {
    // Read before checking, so a commit landing during the check is seen on the next tick.
    let version = dataVersion(db);
    let checkedAt = began;
    let beatAt = checkedAt;
    let urgent = options.urgent?.();
    let found = check();
    while (found === undefined) {
      const left = began + limit() - Date.now();
      if (left <= 0) return { stopped: 'timeout' };
      if (!(await pause.wait(Math.min(intervalMs, left)))) return { stopped: 'aborted' };
      if (beat && Date.now() - beatAt >= beat.everyMs) {
        beatAt = Date.now();
        beat.run();
      }
      const current = dataVersion(db);
      // A clock that went back says nothing of how long it has been: it looks.
      const since = Date.now() - checkedAt;
      if (current === version && since >= 0 && since < recheck()) continue;
      // A write woke it: its looks keep a pace, however often the others commit.
      const gap = options.minGapMs ?? MIN_LOOK_GAP_MS;
      if (
        pause.woke() &&
        current !== version &&
        since >= 0 &&
        since < gap &&
        (options.urgent === undefined || options.urgent() === urgent)
      ) {
        await new Promise((resolve) => setTimeout(resolve, gap - since));
        if (signal.aborted) return { stopped: 'aborted' };
      }
      urgent = options.urgent?.();
      version = dataVersion(db);
      checkedAt = Date.now();
      found = check();
    }
    return { found };
  } finally {
    stopWatching?.();
  }
}
