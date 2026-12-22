import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createItem } from '../app/items.ts';
import { OPEN_WORKER_AFTER_MS } from '../app/pending.ts';
import { catalogWith, projectOf, publishAs } from '../app/testing.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { migrate } from '../store/migrations.ts';
import { createServer, type OteaServer } from './server.ts';
import { request, TOKEN, tempDatabase } from './testing.ts';

// Truth audit nb5: at the third minute of a board nobody works, the server's count changed (the CLI
// and /api/pending agreed) but the stream sent nothing, so an open desk kept the old count (title,
// badge, Your turn) until an unrelated event or a reload. What time alone moves reaches an open desk
// as a change, within the liveness look.

type Reader = ReadableStreamDefaultReader<Uint8Array>;

const T0 = Date.parse('2026-11-30T10:00:00.000Z');
const LOOK_MS = 1_000;

describe('what time alone adds to what waits for the person reaches an open desk', () => {
  let temp: ReturnType<typeof tempDatabase>;
  let db: DatabaseSync;
  let server: OteaServer;
  let reader: Reader;
  let received = '';

  const pump = async () => {
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      received += decoder.decode(value, { stream: true });
    }
  };

  const pass = async (ms: number) => {
    for (let spent = 0; spent < ms; spent += LOOK_MS) await vi.advanceTimersByTimeAsync(LOOK_MS);
  };

  const pendingCount = async (): Promise<number> => {
    const response = await request(server, '/p/memory-aaaaaa/api/pending');
    return ((await response.json()) as { count: number }).count;
  };

  beforeEach(async () => {
    vi.useFakeTimers({ now: T0 });
    temp = tempDatabase();
    db = temp.open();
    migrate(db);
    const ctx = { db, presets: catalogWith() };
    const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bcam');
    for (const title of ['regar', 'podar']) {
      createItem(ctx, {
        collection: def.name,
        title,
        fields: { want: 'x', branch: `cambio/${title}` },
        actor: { kind: 'human', name: 'fede' },
      });
    }
    server = createServer(projectOf('/tmp', ctx), {
      pollIntervalMs: 50,
      livenessEveryMs: LOOK_MS,
      token: TOKEN,
    });
    const response = await request(server, '/p/memory-aaaaaa/api/stream');
    reader = response.body?.getReader() as Reader;
    received = '';
    void pump();
    await vi.advanceTimersByTimeAsync(0);
  });

  afterEach(() => {
    server.close();
    vi.useRealTimers();
    db.close();
    temp.remove();
  });

  it('tells the desk when a board nobody works becomes the person to open a worker', async () => {
    expect(received).toContain('event: ready');
    expect(await pendingCount()).toBe(0);

    await pass(OPEN_WORKER_AFTER_MS - 60_000);
    expect(received).not.toContain('event: change');
    expect(await pendingCount()).toBe(0);

    await pass(2 * 60_000);

    // The count the CLI gives and the one the desk will read after the event are the same one.
    expect(await pendingCount()).toBe(1);
    expect(received).toContain('event: change');
    // It waits for the desk's real clock looks: over 5 s on the Intel Mac runner.
  }, 30_000);
});
