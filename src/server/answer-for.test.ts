import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import { createItem } from '../app/items.ts';
import { claimItem } from '../app/leases.ts';
import { seeAgent } from '../app/presence.ts';
import type { Project } from '../app/project.ts';
import { answerQuestion, askQuestion } from '../app/questions.ts';
import { publishAs } from '../app/testing.ts';
import { creatures } from '../core/board/testing.ts';
import type { Actor } from '../core/item.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// B19: a question's page said «claude is working; it will see it when it waits again» of a question
// codex asked. The desk is told whom the answer is for, from the judgement that already decides it.

const codex: Actor = { kind: 'agent', name: 'codex' };
const you: Actor = { kind: 'human', name: 'fede' };
const HEADERS = { host: LOCAL_HOST, origin: `http://${LOCAL_HOST}`, cookie: SESSION_COOKIE };

describe('whom the answer to a question is for, on the desk', () => {
  let project: Project;
  let server: OteaServer;

  const get = async (path: string) =>
    (await server.app.request(`/p/memory-aaaaaa/api/${path}`, { headers: HEADERS })).json();
  type Told = { id: string; answerFor?: string; answerOpen?: { asked?: string } };
  const served = async (id: string) => [
    ((await get('items')) as Told[]).find((it) => it.id === id),
    (await get(`items/${id}`)) as Told,
  ];
  const both = async (id: string) => (await served(id)).map((it) => it?.answerFor);

  beforeEach(() => {
    project = memoryProject();
    publishAs(project, creatures(), 'bcri');
    const item = createItem(project, {
      collection: 'Criaturas',
      title: 'Tortuga',
      fields: { fdesc: 'Lenta' },
      actor: you,
    });
    claimItem(project, { id: item.id, actor: codex });
    // As every command does: without a sign of it, Otea keeps no answer for an agent.
    seeAgent(project.db, { agent: 'codex', channel: 'cli', call: true });
    server = createServer(project, { token: TOKEN });
  });

  afterEach(() => {
    server.close();
    project.db.close();
  });

  it('is the asker while the question waits and after the answer, and nobody before it asked', async () => {
    expect(await both('CRI-1')).toEqual([undefined, undefined]);

    askQuestion(project, { id: 'CRI-1', text: '¿Con musgo?', actor: codex, channel: 'cli' });
    expect(await both('CRI-1')).toEqual(['codex', 'codex']);

    answerQuestion(project, { id: 'CRI-1', text: 'Sí', actor: you, channel: 'ui' });
    expect(await both('CRI-1')).toEqual(['codex', 'codex']);
  });

  it('is the holder when the assistant asked for it, never the assistant', async () => {
    declareAssistant(project.db, 'desk');
    askQuestion(project, {
      id: 'CRI-1',
      text: '¿Con musgo?',
      actor: { kind: 'agent', name: 'desk' },
      channel: 'cli',
      provenAssistant: true,
    });

    expect(await both('CRI-1')).toEqual(['codex', 'codex']);
  });

  it('says it is for nobody in particular when the assistant asked on an item nobody holds', async () => {
    declareAssistant(project.db, 'desk');
    createItem(project, {
      collection: 'Criaturas',
      title: 'Liebre',
      fields: { fdesc: 'Rápida' },
      actor: you,
    });
    askQuestion(project, {
      id: 'CRI-2',
      text: '¿Con musgo?',
      actor: { kind: 'agent', name: 'desk' },
      channel: 'cli',
    });

    for (const told of await served('CRI-2')) {
      expect(told?.answerFor).toBeUndefined();
      expect(told?.answerOpen).toEqual({});
    }
  });
});
