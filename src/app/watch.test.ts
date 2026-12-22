import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type onWrites, openDatabase } from '../store/database.ts';
import { POLL_INTERVAL_MS, watch } from './watch.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('watch', () => {
  const path = join(tmpdir(), `otea-test-${randomUUID()}.db`);
  let own: DatabaseSync;
  let other: DatabaseSync;
  let checks: number;

  const notes = () => Number(own.prepare('SELECT count(*) AS n FROM notes').get()?.n);
  const firstNote = () => {
    checks += 1;
    return notes() > 0 ? 'found' : undefined;
  };
  const never = () => {
    checks += 1;
    return undefined;
  };
  const signal = new AbortController().signal;

  beforeEach(() => {
    own = openDatabase(path);
    other = openDatabase(path);
    own.exec('CREATE TABLE notes (text TEXT)');
    checks = 0;
  });

  afterEach(() => {
    own.close();
    other.close();
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${path}${suffix}`, { force: true });
  });

  it('returns at once what the first check finds', async () => {
    own.exec("INSERT INTO notes VALUES ('a')");

    expect(await watch(own, firstNote, { signal })).toEqual({ found: 'found' });
    expect(checks).toBe(1);
  });

  it('checks again when another connection commits', async () => {
    const watching = watch(own, firstNote, { signal, intervalMs: 10 });
    await delay(50);
    other.exec("INSERT INTO notes VALUES ('a')");

    expect(await watching).toEqual({ found: 'found' });
    expect(checks).toBe(2);
  });

  // What tells a watch the database's files changed is the system's, and how quick it is differs: inotify
  // and ReadDirectoryChangesW fire within milliseconds, FSEvents (macOS) may come late, coalesced or with
  // another name. So what a poke does is tested with a watcher the test rings itself, what the poll
  // guarantees with no watcher at all, and the system's own only where it is known to be quick.
  const ringing = () => {
    let poke: (() => void) | undefined;
    const watchFiles = ((_db, wake) => {
      poke = wake;
      return () => {
        poke = undefined;
      };
    }) as typeof onWrites;
    return { watchFiles, ring: () => poke?.() };
  };
  const nobody = (() => undefined) as typeof onWrites;

  it('finds a commit of another connection when the watcher rings, not when the poll comes', async () => {
    const { watchFiles, ring } = ringing();
    const watching = watch(own, firstNote, { signal, intervalMs: HOUR, watchFiles });
    await delay(50);
    const wrote = Date.now();
    other.exec("INSERT INTO notes VALUES ('a')");
    ring();

    expect(await watching).toEqual({ found: 'found' });
    // The poll is an hour: anything under ten seconds was the ring, and the room is for a runner
    // that pauses for seconds.
    expect(Date.now() - wrote).toBeLessThan(10_000);
  });

  it('finds every commit within the poll’s period, whatever the watcher does (here, nothing)', async () => {
    const watching = watch(own, firstNote, {
      signal,
      intervalMs: POLL_INTERVAL_MS,
      watchFiles: nobody,
    });
    await delay(50);
    const wrote = Date.now();
    other.exec("INSERT INTO notes VALUES ('a')");

    expect(await watching).toEqual({ found: 'found' });
    // One period at worst, with room for a busy machine.
    expect(Date.now() - wrote).toBeLessThan(POLL_INTERVAL_MS * 4);
  });

  // inotify and ReadDirectoryChangesW are quick and reliable; FSEvents makes no promise of when.
  it.skipIf(process.platform === 'darwin')(
    'with the system’s own watcher a commit is found far sooner than the poll',
    async () => {
      const watching = watch(own, firstNote, { signal, intervalMs: HOUR });
      await delay(50);
      const wrote = Date.now();
      other.exec("INSERT INTO notes VALUES ('a')");

      expect(await watching).toEqual({ found: 'found' });
      // The poll is an hour: found in under ten seconds is found by the watcher, not the poll.
      expect(Date.now() - wrote).toBeLessThan(10_000);
    },
  );

  it('keeps a pace when the others commit all the time', async () => {
    const { watchFiles, ring } = ringing();
    const watching = watch(own, never, { signal, intervalMs: HOUR, timeoutMs: 600, watchFiles });
    for (let n = 0; n < 60; n++) {
      other.exec("INSERT INTO notes VALUES ('a')");
      ring();
      await delay(5);
    }

    expect(await watching).toEqual({ stopped: 'timeout' });
    // 60 commits in about 300 ms and more: looked at every 40 ms or so, never 60 times.
    expect(checks).toBeLessThan(25);
  });

  // A heavy look (the assistant's) keeps the pace of the poll under a stream of commits, unless what
  // can wake it is new: then it comes at once.
  it('spaces a heavy look to its own pace under a steady stream of commits', async () => {
    const { watchFiles, ring } = ringing();
    const watching = watch(own, never, {
      signal,
      intervalMs: HOUR,
      minGapMs: 200,
      urgent: () => 'same',
      timeoutMs: 900,
      watchFiles,
    });
    for (let n = 0; n < 100; n++) {
      other.exec("INSERT INTO notes VALUES ('a')");
      ring();
      await delay(5);
    }

    expect(await watching).toEqual({ stopped: 'timeout' });
    // About 900 ms at one look per 200 ms: five or six, never one per commit.
    expect(checks).toBeLessThan(9);
  });

  it('looks at once when what can wake it is new, whatever its pace', async () => {
    const { watchFiles, ring } = ringing();
    const watching = watch(own, firstNote, {
      signal,
      intervalMs: HOUR,
      minGapMs: HOUR,
      urgent: () => String(notes()),
      watchFiles,
    });
    await delay(50);
    const wrote = Date.now();
    other.exec("INSERT INTO notes VALUES ('a')");
    ring();

    expect(await watching).toEqual({ found: 'found' });
    // Its pace is an hour: under ten seconds is the urgent look, and the room is for a loaded runner.
    expect(Date.now() - wrote).toBeLessThan(10_000);
  });

  it('waits for its pace when nothing that can wake it is new', async () => {
    const { watchFiles, ring } = ringing();
    const watching = watch(own, firstNote, {
      signal,
      intervalMs: HOUR,
      minGapMs: 600,
      urgent: () => 'same',
      watchFiles,
    });
    await delay(50);
    const wrote = Date.now();
    other.exec("INSERT INTO notes VALUES ('a')");
    ring();

    expect(await watching).toEqual({ found: 'found' });
    // Not before its pace (600 ms from its last look), and not much after.
    expect(Date.now() - wrote).toBeGreaterThanOrEqual(300);
    expect(Date.now() - wrote).toBeLessThan(3000);
  });

  it('does not check again while nothing commits', async () => {
    const result = await watch(own, never, { signal, intervalMs: 10, timeoutMs: 100 });

    expect(result).toEqual({ stopped: 'timeout' });
    expect(checks).toBe(1);
  });

  it('checks again every recheckMs even without a commit', async () => {
    await watch(own, never, { signal, intervalMs: 10, recheckMs: 30, timeoutMs: 200 });

    expect(checks).toBeGreaterThan(2);
  });

  it('goes on checking every recheckMs after the clock was set back', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const stop = new AbortController();
      const watching = watch(own, never, { signal: stop.signal, intervalMs: 10, recheckMs: 30 });
      vi.setSystemTime(Date.now() - HOUR);
      const before = checks;
      await vi.waitFor(() => expect(checks).toBeGreaterThan(before), { timeout: 2000 });
      stop.abort();
      await watching;
    } finally {
      vi.useRealTimers();
    }
  });

  it('beats while it waits, however long the wait, so the waiter is not taken for gone', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const beats: number[] = [];
      const start = Date.now();
      const watching = watch(own, never, {
        signal,
        timeoutMs: 2 * HOUR,
        beat: { everyMs: 5 * MINUTE, run: () => beats.push(Date.now() - start) },
      });
      await vi.advanceTimersByTimeAsync(2 * HOUR);

      expect(await watching).toEqual({ stopped: 'timeout' });
      // 2 hours of 5-minute beats: 24 when the clock is exact; a poke of the watcher, or the poll's tick,
      // moves them by a few ms, which may cost the last one. Never fewer than the window holds at the
      // longest spacing allowed below, never more than it holds at the shortest.
      expect(beats.length).toBeGreaterThanOrEqual(
        Math.floor((2 * HOUR) / (5 * MINUTE + POLL_INTERVAL_MS)),
      );
      expect(beats.length).toBeLessThanOrEqual(24);
      const gaps = beats.map((at, i) => at - (beats[i - 1] ?? 0));
      expect(Math.max(...gaps)).toBeLessThanOrEqual(5 * MINUTE + POLL_INTERVAL_MS);
    } finally {
      vi.useRealTimers();
    }
    // Two hours of polls, each a read of the database: over 5 s on the Intel Mac runner.
  }, 30_000);

  it('stops when the signal aborts', async () => {
    const controller = new AbortController();
    const watching = watch(own, never, { signal: controller.signal, intervalMs: 10 });
    await delay(30);
    controller.abort();

    expect(await watching).toEqual({ stopped: 'aborted' });
  });
});
