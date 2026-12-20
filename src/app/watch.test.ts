import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../store/database.ts';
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

  // The poll is an hour apart here, so only the database's files can tell it a commit came.
  it('finds a commit of another connection when its files change, not when the poll comes', async () => {
    const watching = watch(own, firstNote, { signal, intervalMs: HOUR });
    await delay(50);
    const wrote = Date.now();
    other.exec("INSERT INTO notes VALUES ('a')");

    expect(await watching).toEqual({ found: 'found' });
    expect(Date.now() - wrote).toBeLessThan(2000);
  });

  it('keeps a pace when the others commit all the time', async () => {
    const watching = watch(own, never, { signal, intervalMs: HOUR, timeoutMs: 600 });
    for (let n = 0; n < 60; n++) {
      other.exec("INSERT INTO notes VALUES ('a')");
      await delay(5);
    }

    expect(await watching).toEqual({ stopped: 'timeout' });
    // 60 commits in about 300 ms and more: looked at every 40 ms or so, never 60 times.
    expect(checks).toBeLessThan(25);
  });

  // A heavy look (the assistant's) keeps the pace of the poll under a stream of commits, unless what
  // can wake it is new: then it comes at once.
  it('spaces a heavy look to its own pace under a steady stream of commits', async () => {
    const watching = watch(own, never, {
      signal,
      intervalMs: HOUR,
      minGapMs: 200,
      urgent: () => 'same',
      timeoutMs: 900,
    });
    for (let n = 0; n < 100; n++) {
      other.exec("INSERT INTO notes VALUES ('a')");
      await delay(5);
    }

    expect(await watching).toEqual({ stopped: 'timeout' });
    // About 900 ms at one look per 200 ms: five or six, never one per commit.
    expect(checks).toBeLessThan(9);
  });

  it('looks at once when what can wake it is new, whatever its pace', async () => {
    const watching = watch(own, firstNote, {
      signal,
      intervalMs: HOUR,
      minGapMs: HOUR,
      urgent: () => String(notes()),
    });
    await delay(50);
    const wrote = Date.now();
    other.exec("INSERT INTO notes VALUES ('a')");

    expect(await watching).toEqual({ found: 'found' });
    expect(Date.now() - wrote).toBeLessThan(2000);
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
      expect(beats).toHaveLength(24);
      const gaps = beats.map((at, i) => at - (beats[i - 1] ?? 0));
      expect(Math.max(...gaps)).toBeLessThanOrEqual(5 * MINUTE + POLL_INTERVAL_MS);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops when the signal aborts', async () => {
    const controller = new AbortController();
    const watching = watch(own, never, { signal: controller.signal, intervalMs: 10 });
    await delay(30);
    controller.abort();

    expect(await watching).toEqual({ stopped: 'aborted' });
  });
});
