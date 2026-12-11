import { spawn } from 'node:child_process';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import { addCollection } from '../app/collections.ts';
import { createItem, moveItem } from '../app/items.ts';
import { noteHarness, seeAgent } from '../app/presence.ts';
import { catalogWith, projectOf } from '../app/testing.ts';
import { migrate } from '../store/migrations.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, request, SESSION_COOKIE, TOKEN, tempDatabase } from './testing.ts';

type Reader = ReadableStreamDefaultReader<Uint8Array>;

async function readUntil(reader: Reader, text: string): Promise<string> {
  const decoder = new TextDecoder();
  let received = '';
  while (!received.includes(text)) {
    const { done, value } = await reader.read();
    if (done) throw new Error(`Stream ended before "${text}"; got ${JSON.stringify(received)}`);
    received += decoder.decode(value, { stream: true });
  }
  return received;
}

describe('GET /api/stream', () => {
  let temp: ReturnType<typeof tempDatabase>;
  let db: DatabaseSync;
  let other: DatabaseSync;
  let server: OteaServer;

  const connect = async () => {
    const response = await request(server, '/p/memory-aaaaaa/api/stream');
    const reader = response.body?.getReader() as Reader;
    await readUntil(reader, 'event: ready');
    return { response, reader };
  };

  beforeEach(() => {
    temp = tempDatabase();
    db = temp.open();
    migrate(db);
    addCollection({ db, presets: catalogWith() }, { name: 'tasks' });
    other = temp.open();
    server = createServer(projectOf('/tmp', { db, presets: catalogWith() }), {
      pollIntervalMs: 10,
      livenessEveryMs: 20,
      token: TOKEN,
    });
  });

  afterEach(() => {
    server.close();
    vi.useRealTimers();
    db.close();
    other.close();
    temp.remove();
  });

  it('is an event stream', async () => {
    const { response, reader } = await connect();

    expect(response.headers.get('content-type')).toContain('text/event-stream');
    await reader.cancel();
  });

  it('emits change after another connection writes', async () => {
    const { reader } = await connect();

    createItem(
      { db: other, presets: catalogWith() },
      {
        collection: 'tasks',
        title: 'From elsewhere',
        actor: { kind: 'agent', name: 'a' },
      },
    );

    expect(await readUntil(reader, 'event: change')).toContain('event: change');
    await reader.cancel();
  });

  it('emits change to every open tab after a move from the ui', async () => {
    const ctx = { db, presets: catalogWith() };
    const actor = { kind: 'agent', name: 'a' } as const;
    createItem(ctx, { collection: 'tasks', title: 'Ship', fields: { description: 'x' }, actor });
    moveItem(ctx, { id: 'TASKS-1', to: 'in_progress', actor, channel: 'cli' });
    moveItem(ctx, { id: 'TASKS-1', to: 'review', actor, channel: 'cli' });
    const first = await connect();
    const second = await connect();

    const response = await server.app.request('/p/memory-aaaaaa/api/items/TASKS-1/move', {
      method: 'POST',
      body: JSON.stringify({ to: 'done' }),
      headers: {
        host: LOCAL_HOST,
        origin: `http://${LOCAL_HOST}`,
        cookie: SESSION_COOKIE,
        'content-type': 'application/json',
      },
    });

    expect(response.status).toBe(200);
    expect(await readUntil(first.reader, 'event: change')).toContain('event: change');
    expect(await readUntil(second.reader, 'event: change')).toContain('event: change');
    await first.reader.cancel();
    await second.reader.cancel();
  });

  it('emits change after an item is created from the ui', async () => {
    const { reader } = await connect();

    const response = await server.app.request('/p/memory-aaaaaa/api/items', {
      method: 'POST',
      body: JSON.stringify({ collection: 'tasks', fields: { title: 'From the form' } }),
      headers: {
        host: LOCAL_HOST,
        origin: `http://${LOCAL_HOST}`,
        cookie: SESSION_COOKIE,
        'content-type': 'application/json',
      },
    });

    expect(response.status).toBe(201);
    expect(await readUntil(reader, 'event: change')).toContain('event: change');
    await reader.cancel();
  });

  it('emits presence, besides change, when an agent is seen from another connection', async () => {
    const { reader } = await connect();

    seeAgent(other, { agent: 'claude', channel: 'mcp', harness: { name: 'claude-code' } });

    const received = await readUntil(reader, 'event: presence');
    expect(received).toContain('event: change');
    await reader.cancel();
  });

  // The person pastes the assistant's text and watches the Assistant view: the session that takes the
  // role (its own process, its own connection) must reach the open desk as a presence event, so the
  // card «Todavía no hay asistente» gives way with no reload (ui/src/app/assistant-arrives.test.tsx).
  it('emits change and presence when a session takes the assistant role', async () => {
    const { reader } = await connect();

    declareAssistant(other, 'sol');

    const received = await readUntil(reader, 'event: presence');
    expect(received).toContain('event: change');
    await reader.cancel();
  });

  // F2 (field study 3): an assistant killed with its session writes nothing, so no change ever told
  // the open desk its «conectado» was no longer true.
  it('emits change and presence when the assistant goes offline with nothing written', async () => {
    const dying = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
      stdio: 'ignore',
    });
    try {
      declareAssistant(other, 'sol');
      seeAgent(other, { agent: 'sol', channel: 'cli', call: true });
      // Two waits found it above them: it is the session.
      noteHarness(other, 'sol', dying.pid as number);
      noteHarness(other, 'sol', dying.pid as number);
      const { reader } = await connect();

      dying.kill();

      const received = await readUntil(reader, 'event: presence');
      expect(received).toContain('event: change');
      await reader.cancel();
    } finally {
      dying.kill();
    }
  });

  it('stops polling when the client disconnects', async () => {
    vi.useFakeTimers();
    const { reader } = await connect();
    expect(vi.getTimerCount()).toBe(1);

    await reader.cancel();

    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(0));
  });

  it('ends open streams when the server stops', async () => {
    vi.useFakeTimers();
    const { reader } = await connect();

    server.close();

    expect(await reader.read()).toMatchObject({ done: true });
    expect(vi.getTimerCount()).toBe(0);
  });
});
