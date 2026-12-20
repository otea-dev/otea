import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ChangeFeed, createChangeFeed } from './changes.ts';
import { tempDatabase } from './testing.ts';

// The page hears of a commit by another process when the database's files change, not at the next
// poll: the poll is beneath, for where the system tells nothing (so an interval of a minute here
// makes the poll useless, and only the files can tell it in time).
describe('the change feed and the database files', () => {
  let temp: ReturnType<typeof tempDatabase>;
  let own: DatabaseSync;
  let other: DatabaseSync;
  let feed: ChangeFeed;

  beforeEach(() => {
    temp = tempDatabase();
    own = temp.open();
    own.exec('CREATE TABLE notes (text TEXT)');
    other = temp.open();
    feed = createChangeFeed(own, 60_000);
  });

  afterEach(() => {
    feed.close();
    own.close();
    other.close();
    temp.remove();
  });

  it('tells a subscriber of another connection’s commit within a moment, and not of its own', async () => {
    const listener = vi.fn();
    feed.subscribe(listener);

    own.exec("INSERT INTO notes VALUES ('mine')");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(listener).not.toHaveBeenCalled();

    other.exec("INSERT INTO notes VALUES ('theirs')");
    await vi.waitFor(() => expect(listener).toHaveBeenCalled(), { timeout: 2000 });
  });

  it('keeps a pace when another process commits all the time', async () => {
    const listener = vi.fn();
    feed.subscribe(listener);

    for (let n = 0; n < 40; n++) {
      other.exec("INSERT INTO notes VALUES ('x')");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(listener).toHaveBeenCalled();
    // 40 commits over about 200 ms and more: the page is told at most every 40 ms or so, never 40 times.
    expect(listener.mock.calls.length).toBeLessThan(20);
  });
});
