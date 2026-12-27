import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { declareAssistant } from '../app/assistant.ts';
import { sayAsAssistant } from '../app/conversation.ts';
import { pairDevice } from '../app/devices.ts';
import { pendingOf } from '../app/pending.ts';
import type { Project } from '../app/project.ts';
import { selectMessage } from '../store/conversation.ts';
import { upsertPreference } from '../store/machine.ts';
import { createServer, type OteaServer } from './server.ts';
import { LOCAL_HOST, memoryProject, SESSION_COOKIE, TOKEN } from './testing.ts';

// How the person likes their diagrams: one answer for the computer, written only by the person (in
// Preferences, or with a tap on the assistant's one question), read by the desk and the phone.

const DESK = '192.168.1.24';
const PHONE = '192.168.1.50';
const sober = 'sober';

describe('the person’s diagram style', () => {
  let project: Project;
  let server: OteaServer;
  let phoneCookie: string;

  const call = (
    path: string,
    init: { body?: unknown; origin?: string; cookie?: string; post?: boolean } = {},
    from: 'desk' | 'phone' = 'desk',
  ) => {
    const host = from === 'desk' ? LOCAL_HOST : `${DESK}:4400`;
    const headers = {
      host,
      origin: init.origin ?? `http://${host}`,
      cookie: init.cookie ?? (from === 'desk' ? SESSION_COOKIE : phoneCookie),
      'content-type': 'application/json',
    };
    const post = init.post ?? init.body !== undefined;
    return Promise.resolve(
      server.app.request(
        `/p/memory-aaaaaa/api${path}`,
        {
          method: post ? 'POST' : 'GET',
          headers,
          ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        },
        { incoming: { socket: { remoteAddress: from === 'desk' ? '127.0.0.1' : PHONE } } },
      ),
    );
  };

  const style = async (from: 'desk' | 'phone' = 'desk') =>
    ((await (await call('/assistant', {}, from)).json()) as { diagramStyle?: unknown })
      .diagramStyle ?? null;
  // The one rule that counts what waits for the person.
  const waiting = async () => pendingOf(project).count;
  const ask = () =>
    sayAsAssistant(project, {
      agent: 'sol',
      text: 'How do you like your diagrams?',
      asks: 'diagram_style',
    }).message;
  const answer = (id: number, given: object, from: 'desk' | 'phone' = 'desk') =>
    call(`/conversation/messages/${id}/answer`, { body: given }, from);

  beforeEach(() => {
    project = memoryProject();
    declareAssistant(project.db, 'sol');
    server = createServer(project, { token: TOKEN, lan: { addresses: [DESK] } });
    phoneCookie = `otea_device_4400=${pairDevice(server.machine, 'Pixel · Chrome').token}`;
  });

  afterEach(() => {
    server.close();
    project.db.close();
  });

  it('is nothing until the person says it, on the desk or the phone, and they can forget it', async () => {
    expect(await style()).toBeNull();

    expect((await call('/diagram-style', { body: { style: sober } })).status).toBe(200);
    expect(await style('phone')).toEqual(sober);

    expect((await call('/diagram-style', { body: { style: 'agent' } }, 'phone')).status).toBe(200);
    expect(await style()).toBe('agent');

    await call('/diagram-style', { body: { style: null } });
    expect(await style()).toBeNull();
  });

  it('takes nothing from a page not signed in, another origin or a body that is no style', async () => {
    const body = { style: sober };
    expect((await call('/diagram-style', { body, cookie: '' })).status).toBeGreaterThanOrEqual(401);
    expect((await call('/diagram-style', { body, origin: 'http://evil.test' })).status).toBe(403);
    expect((await call('/diagram-style', { body: { style: 'loud' } })).status).toBe(400);
    expect((await call('/diagram-style', { body: {} })).status).toBe(400);
    expect(await style()).toBeNull();
  });

  // What this computer kept before there were likings, and what a question of that time asked.
  it.each([
    [{ colour: true, kinds: true, icons: true }, 'colour'],
    [{ colour: false, kinds: true, icons: true }, 'sober'],
    [{ colour: true, kinds: false, icons: true }, 'colour'],
    [{ colour: false, kinds: false, icons: false }, 'sober'],
  ])('reads the three switches %j kept before as the nearest answer', async (kept, liking) => {
    upsertPreference(server.machine, 'diagram_style', JSON.stringify(kept));

    expect(await style()).toBe(liking);
  });

  it.each([
    [1, 'colour'],
    [2, 'sober'],
    [3, 'colour'],
    [4, 'sober'],
  ])('reads answer %i of a question asked with four of them', async (option, liking) => {
    const question = ask();
    project.db
      .prepare('UPDATE conversation_messages SET options = ? WHERE id = ?')
      .run(
        JSON.stringify([
          'Con color',
          'Sobrio',
          'Con color, cajas iguales',
          'Sobrio, cajas iguales',
        ]),
        question.id,
      );

    expect((await answer(question.id, { option })).status).toBe(201);
    expect(await style()).toBe(liking);
  });

  it('asks with three answers of Otea’s, which wait like any question of the assistant’s', async () => {
    const before = await waiting();

    const question = ask();

    expect(question.asks).toBe('diagram_style');
    expect(question.options).toEqual(['Que elija el agente', 'Con color', 'Sobrio']);
    expect(await waiting()).toBe(before + 1);
  });

  it('keeps the style the person tapped, from the phone too, and Undo takes it back', async () => {
    const question = ask();
    const before = await waiting();

    expect((await answer(question.id, { option: 3 }, 'phone')).status).toBe(201);
    expect(await style()).toEqual(sober);
    expect(await waiting()).toBe(before - 1);

    const undone = await call(`/conversation/messages/${question.id}/unanswer`, { post: true });
    expect(undone.status).toBe(200);
    expect(await style()).toBeNull();
    expect(await waiting()).toBe(before);
  });

  it('keeps nothing from words of their own or from leaving it to the assistant', async () => {
    expect((await answer(ask().id, { text: 'whatever reads best' })).status).toBe(201);
    expect((await answer(ask().id, { delegate: true })).status).toBe(201);

    expect(await style()).toBeNull();
  });

  it('stops asking once the style is said somewhere else', async () => {
    const question = ask();
    const before = await waiting();

    await call('/diagram-style', { body: { style: sober } });

    expect(selectMessage(project.db, question.id)?.closed?.why).toBe('settled');
    expect(await waiting()).toBe(before - 1);
  });
});
