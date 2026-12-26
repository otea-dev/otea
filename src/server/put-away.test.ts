import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import { createBoard, publishBoard, saveDraft } from '../app/boards.ts';
import { sayAsAssistant } from '../app/conversation.ts';
import { createItem } from '../app/items.ts';
import { dropItem } from '../app/next.ts';
import { pendingOf } from '../app/pending.ts';
import type { Project } from '../app/project.ts';
import { creatures } from '../core/board/testing.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// A question of the assistant's the person thinks settled (the item it names closed long ago): they
// put it away by the same route as a tapped option, as an answer of theirs, and can take it back.
const you = { kind: 'human' as const, name: 'fede' };

describe('putting a question of the assistant’s away', () => {
  let project: Project;
  let server: OteaServer;
  let item: string;

  const call = (path: string, body: unknown) =>
    Promise.resolve(
      server.app.request(
        `/p/memory-aaaaaa/api/conversation/messages/${path}`,
        {
          method: 'POST',
          headers: {
            host: LOCAL_HOST,
            origin: `http://${LOCAL_HOST}`,
            cookie: SESSION_COOKIE,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
        },
        { incoming: { socket: { remoteAddress: '127.0.0.1' } } },
      ),
    );
  const say = (extra: object = {}, options = ['Sí', 'No']) =>
    sayAsAssistant(project, {
      agent: 'sol',
      text: `Sobre ${item}: ¿lo encargo?`,
      options,
      ...extra,
    }).message.id;
  const asked = () => pendingOf(project).entries.filter((e) => e.kind === 'assistant');

  beforeEach(() => {
    project = memoryProject();
    const record = createBoard(project, { name: 'Criaturas', lang: 'es' });
    saveDraft(project, record.id, { definition: creatures(), baseVersion: null });
    publishBoard(project, record.id, { moves: {}, by: you });
    item = createItem(project, {
      collection: 'Criaturas',
      title: 'Tortuga',
      fields: { fdesc: 'Lenta' },
      actor: you,
    }).id;
    declareAssistant(project.db, 'sol');
    server = createServer(project, { token: TOKEN });
  });

  afterEach(() => {
    server.close();
    project.db.close();
  });

  it('records it as the person’s answer, takes it out of what waits, and can be undone', async () => {
    const id = say();

    const response = await call(`${id}/answer`, { dismiss: true });

    expect(response.status).toBe(201);
    expect(asked()).toEqual([]);
    const answer = project.db
      .prepare("SELECT text, choice FROM conversation_messages WHERE author = 'person'")
      .get();
    expect(answer).toMatchObject({ text: 'no longer needed', choice: 'dismissed' });

    expect((await call(`${id}/unanswer`, {})).status).toBe(200);
    expect(asked()).toHaveLength(1);
  });

  it('is refused on a card that acts on an item, and where an option already says it', async () => {
    const card = say({ action: { kind: 'drop', item, note: 'ya no va' } });
    const offered = say({}, ['Sí', 'No hace falta']);

    expect((await call(`${card}/answer`, { dismiss: true })).status).toBeGreaterThanOrEqual(400);
    expect((await call(`${offered}/answer`, { dismiss: true })).status).toBeGreaterThanOrEqual(400);
    expect(asked()).toHaveLength(2);
  });

  it('says when the item a question names is closed', () => {
    say();
    expect(asked()[0]?.aboutClosed).toBeUndefined();

    dropItem(project, { id: item, actor: you, channel: 'ui', reason: 'ya no va' });

    expect(asked()[0]).toMatchObject({ about: item, aboutClosed: 'discarded' });
  });
});
