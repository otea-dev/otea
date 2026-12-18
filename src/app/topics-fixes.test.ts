import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nearEqual } from '../core/topics.ts';
import { insertTopic, putTurn } from '../store/topics.ts';
import { declareAssistant } from './assistant.ts';
import { addCollection } from './collections.ts';
import {
  answerAssistantQuestion,
  conversationText,
  listConversation,
  postPersonMessage,
  readAsAssistant,
  retractAnswer,
  sayAsAssistant,
} from './conversation.ts';
import { createItem } from './items.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf } from './testing.ts';
import { joinTopics, moveTurn, readTopics, shortList, undoTopicAct } from './topics.ts';

const T0 = Date.parse('2026-12-16T10:00:00.000Z');
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const clock = (minutes: number) => () => at(minutes);

// The second round on topics (review of M1): the person's words always go in, an undo ends in a live
// topic, names that differ by a digit are other names, and a retry sent twice is done once.
describe('conversation topics, the review', () => {
  let root: string;
  let project: Project;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-topics-fixes-'));
    project = projectOf(root, memoryContext());
    addCollection(project, { name: 'tasks' });
    declareAssistant(project.db, 'sol', clock(0));
  });

  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  const person = (text: string, minutes: number, extra: Record<string, unknown> = {}) =>
    postPersonMessage(project, { text, ...extra }, clock(minutes));
  const say = (text: string, minutes: number, extra: Record<string, unknown> = {}) =>
    sayAsAssistant(project, { agent: 'sol', text, ...extra }, clock(minutes));
  const topicsOf = (id: number) =>
    listConversation(project, { limit: 200 }).messages.find((message) => message.id === id)?.topics;
  const startTopic = (name: string, minutes: number) => {
    const turn = person(`About ${name}`, minutes).message;
    say('Ok.', minutes + 0.5, { replyTo: turn.id, newTopics: [name] });
    return turn;
  };

  // 1. Deshacer on a tap, in a topic, with a message that cites the tap.
  it('takes back an answer to a question that stands in a topic, and what cited it says it is gone', () => {
    const asked = person('Which one?', 1).message;
    const question = say('Pick one.', 2, {
      replyTo: asked.id,
      newTopics: ['Choices'],
      options: ['A', 'B'],
    }).message;
    const answer = answerAssistantQuestion(project, question.id, { option: 1 }, clock(3));
    expect(topicsOf(answer.id)).toEqual(['t1']);
    const quoting = person('And about that tap?', 3.5, { cites: answer.id }).message;

    retractAnswer(project, question.id, clock(3.2));

    const left = listConversation(project, { limit: 200 }).messages;
    expect(left.map(({ id }) => id)).not.toContain(answer.id);
    expect(left.find(({ id }) => id === quoting.id)).toMatchObject({
      text: 'And about that tap?',
      citesGone: true,
    });
    const read = conversationText('sol', readAsAssistant(project, { agent: 'sol' }, clock(5)));
    expect(read).toContain(`cites [${answer.id}], which is gone`);
    expect(readTopics(project).topics.map(({ id }) => id)).toEqual(['t1']);
  });

  // 2. The person's words always go in.
  it('puts a message in the topic that took the one it was sent in, and leaves out what is gone, saying so', () => {
    startTopic('Alpha', 1);
    startTopic('Beta', 3);
    joinTopics(project, 't1', 't2', 'human', clock(5));

    const followed = person('Sent from the phone queue', 6, { topic: 't1' });
    expect(followed.notes.join(' ')).toContain('joined into t2');
    expect(topicsOf(followed.message.id)).toEqual(['t2']);

    const lost = person('Into a topic that never was', 7, { topic: 't99' });
    expect(lost.message.text).toBe('Into a topic that never was');
    expect(topicsOf(lost.message.id)).toEqual([]);
    expect(lost.notes.join(' ')).toContain('t99');

    const cut = person('Citing what is gone', 8, { cites: 4242 });
    expect(cut.message.cites).toBeNull();
    expect(cut.notes.join(' ')).toContain('4242');
  });

  // 3. An undo ends in a live topic.
  it('puts a turn back in the topic that took the one it left, never in a joined one', () => {
    const first = startTopic('Alpha', 1);
    startTopic('Beta', 3);
    startTopic('Gamma', 5);
    const moved = moveTurn(project, { message: first.id, to: 't2' }, 'human', clock(7));
    // t1 (where the turn stood) joins t3 afterwards: the join does not touch this turn.
    joinTopics(project, 't1', 't3', 'human', clock(8));

    undoTopicAct(project, moved.undo.act, clock(9));

    expect(topicsOf(first.id)).toEqual(['t3']);
    const live = new Set(readTopics(project).topics.map(({ id }) => id));
    expect(topicsOf(first.id)?.every((id) => live.has(id))).toBe(true);
  });

  // 4. Names.
  it('tells a name from a near-equal one by its digits and its short words', () => {
    expect(nearEqual('Fase 1', 'Fase 2')).toBe(false);
    expect(nearEqual('Gato rojo', 'Gato roto')).toBe(false);
    expect(nearEqual('Fase 1', 'fase 1')).toBe(true);
    expect(nearEqual('Mapas del bosque', 'Mapa del bosque')).toBe(true);
    expect(nearEqual('Música del río', 'Musica del rio')).toBe(true);
    expect(nearEqual('Combate rojos', 'Rojos del combate')).toBe(true);
    expect(nearEqual('Creature naming', 'Creature namimg')).toBe(true);
  });

  it('makes the topic a person names, and only the same name goes to the one that exists', () => {
    const one = person('One', 1).message;
    const two = person('Two', 2).message;
    const three = person('Three', 3).message;
    say('Ok.', 4, { replyTo: one.id, newTopics: ['Fase 1'] });
    const phase = say('Ok.', 5, { replyTo: two.id, newTopics: ['Fase 2'] });
    expect(phase.topics.map(({ name }) => name)).toEqual(['Fase 2']);

    const made = moveTurn(project, { message: three.id, name: 'Fase 3' }, 'human', clock(6));
    expect(made.reused).toBe(false);
    const same = moveTurn(project, { message: three.id, name: 'fase 1' }, 'human', clock(7));
    expect(same.reused).toBe(true);
    expect(same.topic?.id).toBe('t1');
    // Close, not the same: theirs.
    const close = moveTurn(project, { message: three.id, name: 'Fases 1' }, 'human', clock(8));
    expect(close.reused).toBe(false);
  });

  // 6. A `from` that does not hold the turn.
  it('refuses a move out of a topic that does not hold the turn, after following joins', () => {
    const first = startTopic('Alpha', 1);
    startTopic('Beta', 3);
    startTopic('Gamma', 5);
    expect(() =>
      moveTurn(project, { message: first.id, to: 't2', from: 't3' }, 'human', clock(7)),
    ).toThrow(/does not stand in t3/);
    expect(topicsOf(first.id)).toEqual(['t1']);
    joinTopics(project, 't1', 't3', 'human', clock(8));
    const moved = moveTurn(project, { message: first.id, to: 't2', from: 't1' }, 'human', clock(9));
    expect(moved.topic?.id).toBe('t2');
    expect(topicsOf(first.id)).toEqual(['t2']);
  });

  const task = (title: string, minutes: number) =>
    createItem(
      project,
      {
        collection: 'tasks',
        title,
        fields: { description: 'x' },
        actor: { kind: 'agent', name: 'sol' },
      },
      clock(minutes),
    ).id;

  // 8. A turn that names two items through two says is as one that named both at once.
  it('takes a turn the item rule placed back to none when a second say names a second item', () => {
    const a = task('A', 1);
    const b = task('B', 1);
    const held = person('About A', 2).message;
    say('Ok.', 3, { replyTo: held.id, newTopics: ['Matter A'], links: [a] });

    const turn = person('More about A', 4).message;
    say('On it.', 5, { replyTo: turn.id, links: [a] });
    expect(topicsOf(turn.id)).toEqual(['t1']);
    say('And B.', 6, { replyTo: turn.id, links: [b] });
    expect(topicsOf(turn.id)).toEqual([]);
    // What the assistant said itself stays, however many items it names after.
    const said = person('Said by it', 7).message;
    say('Ok.', 8, { replyTo: said.id, topics: ['t1'], links: [a] });
    say('Ok.', 9, { replyTo: said.id, links: [b] });
    expect(topicsOf(said.id)).toEqual(['t1']);
  });

  it('takes the topic talked about last when two topics hold the item', () => {
    const a = task('A', 1);
    const first = person('Early', 2).message;
    say('Ok.', 3, { replyTo: first.id, newTopics: ['Early matter'], links: [a] });
    const second = person('Late', 4).message;
    say('Ok.', 5, { replyTo: second.id, newTopics: ['Late matter'], links: [a] });
    const news = say('A is ready.', 6, { links: [a] });
    expect(news.topics.map(({ id }) => id)).toEqual(['t2']);
  });

  // 9. The names Otea gave at the upgrade are nobody's choice.
  it('lets the assistant rename a name Otea gave from an item, and then it is the assistant’s', () => {
    const turn = person('Old talk', 1).message;
    insertTopic(project.db, { name: 'Cloud save', by: 'otea', at: at(1) });
    putTurn(project.db, { root: turn.id, topic: 1, how: 'upgrade', at: at(1) });
    const renamed = say('Ok.', 2, {
      replyTo: turn.id,
      topics: ['t1'],
      name: 'Saving in the cloud',
    });
    expect(renamed.warnings).toEqual([]);
    expect(readTopics(project).topics[0]).toMatchObject({
      name: 'Saving in the cloud',
      nameBy: 'assistant',
    });
  });

  // 7. Whole ids, and one long value never hides the rest.
  it('matches an item id whole and cuts long names in the short list', () => {
    for (let n = 1; n <= 12; n += 1) {
      createItem(
        project,
        {
          collection: 'tasks',
          title: `Task ${n}`,
          fields: { description: 'x' },
          actor: { kind: 'agent', name: 'sol' },
        },
        clock(n),
      );
    }
    const a = person('About one', 22).message;
    say('Ok.', 23, { replyTo: a.id, newTopics: ['One'], links: ['TASKS-1'] });
    const b = person('About twelve', 20).message;
    say('Ok.', 21, { replyTo: b.id, newTopics: ['Twelve'], links: ['TASKS-12'] });
    const list = shortList(project, { text: 'what about TASKS-12?' }, clock(30));
    const lines = list.split('\n').filter((line) => /^t\d+ /.test(line));
    expect(lines[0]).toContain('«Twelve»');
    const first = shortList(project, { text: 'TASKS-1 again' }, clock(30));
    expect(first.split('\n').find((line) => /^t\d+ /.test(line))).toContain('«One»');
  });
});
