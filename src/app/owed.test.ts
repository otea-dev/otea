import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assistantWake, declareAssistant, startAssistantWait } from './assistant.ts';
import { addCollection } from './collections.ts';
import {
  linkMessageToItem,
  postPersonMessage,
  readAsAssistant,
  sayAsAssistant,
} from './conversation.ts';
import { createItem } from './items.ts';
import { noteHarness } from './presence.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf } from './testing.ts';

const T0 = Date.parse('2026-11-27T10:00:00.000Z');
const clock = (offsetMs: number) => () => new Date(T0 + offsetMs).toISOString();

// U6 (field study 4, wave 2b): the assistant read a message, its reply was refused, and a restarted
// assistant's wait said «nothing reached the assistant» while Hablar read «escuchando» and «leído ·
// pensando…» for 20 minutes. Read is not answered: a message stays owed until the assistant replies
// to it or makes something from it.
describe('a message the assistant read and did not answer is owed', () => {
  let project: Project;

  beforeEach(() => {
    project = projectOf('/nowhere', memoryContext());
    addCollection(project, { name: 'tasks' });
    declareAssistant(project.db, 'sol', clock(0));
  });

  afterEach(() => project.db.close());

  // The person writes at `at`; the assistant's wait returns it and it reads it.
  const written = (text: string, at: number) => {
    const message = postPersonMessage(project, { text }, clock(at)).message;
    expect(assistantWake(project, startAssistantWait(clock(at + 1)), clock(at + 1))).toMatchObject({
      kind: 'person_message',
    });
    readAsAssistant(project, { agent: 'sol' }, clock(at + 2));
    return message;
  };

  // A wait that began at `at`.
  const waitAt = (at: number) => assistantWake(project, startAssistantWait(clock(at)), clock(at));

  it('comes back to the next wait, and to a restarted assistant, until it is answered', () => {
    const message = written('¿cuánto falta para la integración?', 1000);

    // Its reply is refused (a say that fails writes nothing): the next wait brings the message back.
    const again = waitAt(60_000);
    expect(again).toMatchObject({ kind: 'person_message', ref: String(message.id) });
    expect(again?.text).toContain('already read');

    // An assistant that restarts (it declares the role again) gets it on its first wait, however many
    // times the earlier session was told.
    for (let n = 0; n < 5; n++) waitAt(120_000 + n);
    declareAssistant(project.db, 'sol', clock(200_000));
    expect(waitAt(210_000)).toMatchObject({ kind: 'person_message', ref: String(message.id) });

    // Answered: it stops.
    sayAsAssistant(
      project,
      { agent: 'sol', text: 'Falta poco.', replyTo: message.id, kind: 'consultation' },
      clock(220_000),
    );
    expect(waitAt(230_000)).toBeUndefined();
  });

  // Field report 2, point 3: a plain say with no --reply-to used to become the answer to the person's
  // latest unanswered message, so a news line closed a question nobody had answered. Only --reply-to
  // (or --request / --consultation, which classify the turn they name) answers. Field study 5, V4
  // (the assistant answered with a plain say, which opened a turn of its own, so the message stayed
  // «not answered yet» under the very answer) is covered the other way: the say says which message
  // is still unanswered and the exact command to answer it, its wait brings the message back, and
  // the role text says to always answer with --reply-to.
  it('is not answered by a plain say with no --reply-to: it is news, and the say says what is still unanswered', () => {
    const message = written('Resúmeme lo que se hizo', 1000);

    const said = sayAsAssistant(
      project,
      { agent: 'sol', text: 'Se hicieron 9 cambios.' },
      clock(5000),
    );

    expect(said.message.replyTo).toBeNull();
    expect(said.message.root).not.toBe(message.root);
    expect(said.unanswered).toEqual({ id: message.id, text: 'Resúmeme lo que se hizo' });
    expect(waitAt(60_000)).toMatchObject({ kind: 'person_message', ref: String(message.id) });
  });

  it('says nothing is unanswered once the message was answered with --reply-to', () => {
    const message = written('uno', 1000);

    const said = sayAsAssistant(
      project,
      { agent: 'sol', text: 'Uno.', replyTo: message.id },
      clock(3000),
    );

    expect(said.unanswered).toBeUndefined();
    const news = sayAsAssistant(project, { agent: 'sol', text: 'Nada nuevo.' }, clock(4000));
    expect(news.unanswered).toBeUndefined();
  });

  // Field report 2 review: once per unanswered message is enough; the owed wakes still bring it back.
  it('says a message is unanswered once, not on every news line that follows', () => {
    const message = written('uno', 1000);

    const first = sayAsAssistant(project, { agent: 'sol', text: 'Novedad.' }, clock(3000));
    const second = sayAsAssistant(project, { agent: 'sol', text: 'Otra novedad.' }, clock(4000));

    expect(first.unanswered?.id).toBe(message.id);
    expect(second.unanswered).toBeUndefined();
    expect(waitAt(60_000)).toMatchObject({ kind: 'person_message', ref: String(message.id) });
    const next = written('dos', 70_000);
    expect(
      sayAsAssistant(project, { agent: 'sol', text: 'Y otra.' }, clock(75_000)).unanswered?.id,
    ).toBe(next.id);
  });

  it('names the latest message that waits, not one already answered', () => {
    const first = written('uno', 1000);
    sayAsAssistant(project, { agent: 'sol', text: 'Uno.', replyTo: first.id }, clock(3000));
    const second = written('dos', 10_000);

    const said = sayAsAssistant(project, { agent: 'sol', text: 'Dos.' }, clock(15_000));

    expect(said.message.replyTo).toBeNull();
    expect(said.unanswered?.id).toBe(second.id);
  });

  it('stays a notice of its own when it names items, asks, or nothing waits', () => {
    const item = createItem(project, {
      collection: 'tasks',
      title: 'Otro',
      fields: { description: 'x' },
      actor: { kind: 'human', name: 'p' },
    });
    const message = written('hola', 1000);

    const notice = sayAsAssistant(
      project,
      { agent: 'sol', text: 'Listo para revisar.', links: [item.id] },
      clock(5000),
    );
    const question = sayAsAssistant(
      project,
      { agent: 'sol', text: '¿Cuál?', options: ['A', 'B'] },
      clock(5001),
    );
    expect(notice.message.replyTo).toBeNull();
    expect(question.message.replyTo).toBeNull();
    // The message still waits for its own answer.
    expect(waitAt(60_000)).toMatchObject({ kind: 'person_message', ref: String(message.id) });

    sayAsAssistant(project, { agent: 'sol', text: 'Hola.', replyTo: message.id }, clock(61_000));
    const alone = sayAsAssistant(project, { agent: 'sol', text: 'Nada nuevo.' }, clock(62_000));
    expect(alone.message.replyTo).toBeNull();
  });

  it('is not brought back to the wait that was already running when it was read', () => {
    const running = startAssistantWait(clock(0));
    const message = postPersonMessage(project, { text: 'hola' }, clock(1000)).message;
    expect(assistantWake(project, running, clock(1001))).toMatchObject({ ref: String(message.id) });
    readAsAssistant(project, { agent: 'sol' }, clock(1002));
    expect(assistantWake(project, running, clock(30_000))).toBeUndefined();
  });

  it('stops once an item was made from it', () => {
    const message = written('haz un cambio', 1000);
    const item = createItem(project, {
      collection: 'tasks',
      title: 'Cambio',
      fields: { description: 'Now' },
      actor: { kind: 'agent', name: 'sol' },
    }).id;
    linkMessageToItem(project, 'sol', message.id, item, clock(5000));
    expect(waitAt(60_000)).toBeUndefined();
  });

  // T1a: a new session that never declares the role again (a harness restarted under the same name)
  // is the next one to be told, whatever the sessions before it were told: the one noted for the
  // assistant is another harness now.
  it('comes back to a new harness session even after the earlier ones used up the returns', () => {
    const message = written('gracias', 1000);
    noteHarness(project.db, 'sol', 4001, clock(1500), true, 1, () => true);
    for (let n = 0; n < 5; n++) waitAt(60_000 + n);
    expect(waitAt(120_000)).toBeUndefined();

    // Its harness is gone; a session under another one takes the name over.
    noteHarness(project.db, 'sol', 4002, clock(130_000), true, 2, () => false);
    expect(waitAt(140_000)).toMatchObject({ kind: 'person_message', ref: String(message.id) });
  });

  it('is let go after a few returns when the same session leaves it', () => {
    written('gracias', 1000);
    const returned = [60_000, 120_000, 180_000, 240_000, 300_000].map((at) => waitAt(at));
    expect(returned.filter((wake) => wake !== undefined).length).toBe(2);
  });
});
