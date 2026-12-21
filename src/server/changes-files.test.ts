import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { onWrites } from '../store/database.ts';
import { type ChangeFeed, createChangeFeed } from './changes.ts';
import { tempDatabase } from './testing.ts';

// The page hears of a commit by another process when the database's files change, and in any case at
// the next poll. How quick the system's watcher is differs (inotify and Windows' change notifications
// fire within milliseconds; macOS's FSEvents may come late, coalesced or under another name), so what a
// poke does is tested with a watcher the test rings itself, what the poll guarantees with none, and the
// system's own only where it is known to be quick.
describe('the change feed and the database files', () => {
  let temp: ReturnType<typeof tempDatabase>;
  let own: DatabaseSync;
  let other: DatabaseSync;
  let feed: ChangeFeed | undefined;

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
  const waitMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  beforeEach(() => {
    temp = tempDatabase();
    own = temp.open();
    own.exec('CREATE TABLE notes (text TEXT)');
    other = temp.open();
  });

  afterEach(() => {
    feed?.close();
    feed = undefined;
    own.close();
    other.close();
    temp.remove();
  });

  it('tells a subscriber of another connection’s commit when the watcher rings, and not of its own', async () => {
    const { watchFiles, ring } = ringing();
    // A poll of a minute: only the watcher can tell it in time.
    feed = createChangeFeed(own, 60_000, undefined, watchFiles);
    const listener = vi.fn();
    feed.subscribe(listener);

    own.exec("INSERT INTO notes VALUES ('mine')");
    ring();
    await waitMs(300);
    expect(listener).not.toHaveBeenCalled();

    other.exec("INSERT INTO notes VALUES ('theirs')");
    ring();
    await vi.waitFor(() => expect(listener).toHaveBeenCalled(), { timeout: 2000 });
  });

  it('tells it within the poll’s period whatever the watcher does (here, nothing)', async () => {
    feed = createChangeFeed(own, 100, undefined, nobody);
    const listener = vi.fn();
    feed.subscribe(listener);

    other.exec("INSERT INTO notes VALUES ('theirs')");

    // One period at worst, with room for a busy machine.
    await vi.waitFor(() => expect(listener).toHaveBeenCalled(), { timeout: 2000 });
  });

  it('keeps a pace when another process commits all the time', async () => {
    const { watchFiles, ring } = ringing();
    feed = createChangeFeed(own, 60_000, undefined, watchFiles);
    const listener = vi.fn();
    feed.subscribe(listener);

    for (let n = 0; n < 40; n++) {
      other.exec("INSERT INTO notes VALUES ('x')");
      ring();
      await waitMs(5);
    }
    await waitMs(200);

    expect(listener).toHaveBeenCalled();
    // 40 commits over about 200 ms and more: the page is told at most every 40 ms or so, never 40 times.
    expect(listener.mock.calls.length).toBeLessThan(20);
  });

  // inotify and ReadDirectoryChangesW are quick and reliable; FSEvents makes no promise of when.
  it.skipIf(process.platform === 'darwin')(
    'with the system’s own watcher the page is told far sooner than the poll',
    async () => {
      feed = createChangeFeed(own, 60_000);
      const listener = vi.fn();
      feed.subscribe(listener);

      other.exec("INSERT INTO notes VALUES ('theirs')");

      await vi.waitFor(() => expect(listener).toHaveBeenCalled(), { timeout: 2000 });
    },
  );
});
