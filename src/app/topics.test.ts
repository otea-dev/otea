import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SHORT_LIST_MAX_CHARS, SHORT_LIST_MAX_TOPICS } from '../core/topics.ts';
import { insertLink, insertMessage } from '../store/conversation.ts';
import { insertTopic, putTurn } from '../store/topics.ts';
import { declareAssistant } from './assistant.ts';
import { addCollection } from './collections.ts';
import { listConversation, postPersonMessage, sayAsAssistant } from './conversation.ts';
import { createItem, moveItem } from './items.ts';
import type { Project } from './project.ts';
import { searchProject } from './search.ts';
import { memoryContext, projectOf, REVIEWS } from './testing.ts';
import {
  joinTopics,
  moveTurn,
  readTopic,
  readTopics,
  renameTopic,
  searchTopics,
  shortList,
  undoTopicAct,
  untouchedTopic,
} from './topics.ts';

const T0 = Date.parse('2026-12-16T10:00:00.000Z');
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const clock = (minutes: number) => () => at(minutes);

describe('conversation topics', () => {
  let root: string;
  let project: Project;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-topics-'));
    project = projectOf(root, memoryContext(REVIEWS));
    addCollection(project, { name: 'tasks' });
    addCollection(project, { name: 'reviews', preset: 'reviews' });
    declareAssistant(project.db, 'sol', clock(0));
  });

  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  const person = (text: string, minutes: number, extra: Record<string, unknown> = {}) =>
    postPersonMessage(project, { text, ...extra }, clock(minutes)).message;
  const say = (text: string, minutes: number, extra: Record<string, unknown> = {}) =>
    sayAsAssistant(project, { agent: 'sol', text, ...extra }, clock(minutes));
  const topicNamed = (name: string) =>
    readTopics(project).topics.find((topic) => topic.name === name);

  // After the upgrade most of a conversation has no topic: a search that looked only in topics said
  // «nothing found» of words that were said. Those turns come as a group of their own.
  it('finds what was said in a turn with no topic, as a loose hit that names the turn', () => {
    const trip = person('Quiero planear el viaje a Roma en mayo', 1);
    const other = person('Otra cosa distinta', 2);
    say('Hecho.', 3, { replyTo: other.id, newTopics: ['Otra cosa'] });
    const found = searchTopics(project, 'viaje', clock(4));
    expect(found.topics).toEqual([]);
    expect(found.loose).toEqual([
      expect.objectContaining({
        root: trip.id,
        message: trip.id,
        said: expect.stringContaining('viaje'),
      }),
    ]);
    // A turn in a topic is that topic's hit, never a loose one.
    expect(searchTopics(project, 'cosa', clock(4)).loose).toEqual([]);
  });

  it('lists the first turns with no topic and says how many there are in all, with the way to the rest', () => {
    for (let n = 1; n <= 10; n += 1) person(`Pensando en el viaje número ${n}`, n);
    const few = searchTopics(project, 'viaje', clock(20));
    expect(few.loose).toHaveLength(8);
    expect(few.looseTotal).toBe(10);
    const every = searchTopics(project, 'viaje', clock(20), undefined, true);
    expect(every.loose).toHaveLength(10);
    expect(every.looseTotal).toBe(10);
  });

  it('reads a page that reaches a message deep in a topic in one read', () => {
    const first = person('Primera palabra', 1);
    say('Ok.', 2, { replyTo: first.id, newTopics: ['Largo'] });
    for (let n = 3; n <= 14; n += 2) {
      const turn = person(`Palabra ${n}`, n, { topic: 't1' });
      say('Ok.', n + 1, { replyTo: turn.id, topics: ['t1'] });
    }
    const near = readTopic(project, 't1', { limit: 4 });
    expect(near.more).toBe(true);
    expect(near.messages.some((message) => message.id === first.id)).toBe(false);
    const reached = readTopic(project, 't1', { limit: 4, reach: first.id });
    expect(reached.messages.some((message) => message.id === first.id)).toBe(true);
  });

  it('says what it left out of a message as codes the desk can say in its language', () => {
    const sent = postPersonMessage(project, { text: 'Hola', topic: 't77', cites: 9999 }, clock(1));
    expect(sent.noteCodes).toEqual(
      expect.arrayContaining([
        { code: 'cite_gone', message: 9999 },
        { code: 'topic_gone', topic: 't77' },
      ]),
    );
    expect(sent.notes.length).toBe(sent.noteCodes.length);
  });

  // An item belongs to a topic when it was made from a turn of it, or a turn of it is about that item
  // alone; one of several a turn names is only mentioned, and never makes the topic wait for the person.
  it('holds an item only when it was made from the topic’s turns or a turn is about it alone', () => {
    const asked = person('Review the plans', 1);
    say('Ok.', 2, { replyTo: asked.id, newTopics: ['The plans'] });
    const mk = (title: string, minutes: number) =>
      createItem(
        project,
        { collection: 'reviews', title, actor: { kind: 'agent', name: 'sol' } },
        clock(minutes),
      );
    const [a, b, c] = [mk('Plan A', 3), mk('Plan B', 4), mk('Plan C', 5)];
    // A notice that names two items: both are only mentioned.
    say('Two plans are ready.', 6, { links: [a.id, b.id], topics: ['t1'] });
    expect(topicNamed('The plans')?.items).toEqual([]);
    expect(topicNamed('The plans')?.standing.key).toBe('said');
    expect(topicNamed('The plans')?.group).toBe('other');

    // A turn about one item alone holds it.
    say('Plan C is ready.', 7, { links: [c.id], topics: ['t1'] });
    expect(topicNamed('The plans')?.items.map(({ id }) => id)).toEqual([c.id]);
    expect(topicNamed('The plans')?.standing).toMatchObject({ key: 'waits', item: c.id });

    // An item made from a turn is held, even when that turn names others.
    insertLink(project.db, asked.id, b.id, at(8), true);
    insertLink(project.db, asked.id, a.id, at(8));
    expect(
      topicNamed('The plans')
        ?.items.map(({ id }) => id)
        .sort(),
    ).toEqual([b.id, c.id].sort());
  });

  // A summary that lists items the assistant made for other turns after this one began (a morning
  // summary naming a day's work) made none of them from this turn: it must not make its topic wait.
  it('does not hold the items a summary lists that were made from other turns', () => {
    const morning = person('Good morning', 1);
    const [one, two] = [person('Make the plan item', 2), person('Make the boss item', 3)];
    const mk = (title: string, minutes: number) =>
      createItem(
        project,
        { collection: 'reviews', title, actor: { kind: 'agent', name: 'sol' } },
        clock(minutes),
      );
    const [x, y] = [mk('Plan', 4), mk('Boss', 5)];
    say('Made it.', 6, { replyTo: one.id, links: [x.id], newTopics: ['Plans'] });
    say('Made it.', 7, { replyTo: two.id, links: [y.id], newTopics: ['Bosses'] });

    say('Today you have two items.', 20, {
      replyTo: morning.id,
      links: [x.id, y.id],
      newTopics: ['Morning'],
    });

    expect(topicNamed('Morning')?.items).toEqual([]);
    expect(topicNamed('Morning')?.standing.key).toBe('said');
    // What was made from a turn still belongs to its own topic.
    expect(topicNamed('Plans')?.items.map(({ id }) => id)).toEqual([x.id]);
  });

  it('does not hold them either when an older Otea wrote that the summary made them', () => {
    const [morning, one] = [person('Good morning', 1), person('Make the plan items', 2)];
    const [x, y] = [4, 5].map((minutes) =>
      createItem(
        project,
        { collection: 'reviews', title: `Plan ${minutes}`, actor: { kind: 'agent', name: 'sol' } },
        clock(minutes),
      ),
    ) as unknown as [{ id: string }, { id: string }];
    say('Made them.', 6, { replyTo: one.id, links: [x.id, y.id], newTopics: ['Plans'] });
    say('Today you have two.', 20, {
      replyTo: morning.id,
      links: [x.id, y.id],
      newTopics: ['Morning'],
    });
    project.db.prepare('UPDATE conversation_links SET made = 1').run();

    expect(topicNamed('Morning')?.items).toEqual([]);
    expect(topicNamed('Plans')?.items.map(({ id }) => id)).toEqual([x.id, y.id]);
  });

  // A topic the person touched stays theirs even when the touch was undone, and also the topic a
  // turn was moved out of; the undo's conflict rule is unchanged by it.
  it('reads a topic as touched when the person moved a turn out of it or into it, undone or not', () => {
    const [a, b] = [person('Alpha matter', 1), person('Beta matter', 2)];
    say('Ok.', 3, { replyTo: a.id, newTopics: ['Alpha'] });
    say('Ok.', 4, { replyTo: b.id, newTopics: ['Beta'] });
    expect(untouchedTopic(project.db, 1)).toBe(true);
    expect(untouchedTopic(project.db, 2)).toBe(true);

    const moved = moveTurn(project, { message: a.id, to: 't2' }, 'human', clock(5));
    expect(untouchedTopic(project.db, 1)).toBe(false);
    expect(untouchedTopic(project.db, 2)).toBe(false);

    undoTopicAct(project, moved.act.id, clock(6));
    expect(untouchedTopic(project.db, 1)).toBe(false);
    expect(untouchedTopic(project.db, 2)).toBe(false);
  });

  it('keeps undoing a move after the person renamed its target', () => {
    const [a, b] = [person('Gamma matter', 1), person('Delta matter', 2)];
    say('Ok.', 3, { replyTo: a.id, newTopics: ['Gamma'] });
    say('Ok.', 4, { replyTo: b.id, newTopics: ['Delta'] });
    const moved = moveTurn(project, { message: a.id, to: 't2' }, 'human', clock(5));
    renameTopic(project, 't2', 'Delta renamed', 'human', clock(6));

    expect(() => undoTopicAct(project, moved.act.id, clock(7))).not.toThrow();
  });

  // Where a topic stands is read from the state of its items by the judgements Otea already has,
  // never written, and says its date.
  it('reads where a topic stands from its items, else from its last message', () => {
    const asked = person('Review the plan', 1);
    say('Made it.', 2, { replyTo: asked.id, newTopics: ['The plan'] });
    const review = createItem(
      project,
      { collection: 'reviews', title: 'Plan review', actor: { kind: 'agent', name: 'sol' } },
      clock(3),
    );
    say('Ready for you.', 4, { links: [review.id], topics: ['t1'] });
    expect(topicNamed('The plan')?.standing).toMatchObject({ key: 'waits', item: review.id });
    expect(topicNamed('The plan')?.group).toBe('waits');

    moveItem(
      project,
      { id: review.id, to: 'closed', actor: { kind: 'human', name: 'human' }, channel: 'ui' },
      clock(5),
    );
    expect(topicNamed('The plan')?.standing).toMatchObject({
      key: 'done',
      item: review.id,
      closes: 'discarded',
    });

    const chat = person('Another matter', 6);
    say('Sure.', 7, { replyTo: chat.id, newTopics: ['Another matter'] });
    expect(topicNamed('Another matter')?.standing).toEqual({
      key: 'said',
      at: at(7),
      by: 'assistant',
      // What was said last, as it was said: the words, never a summary.
      said: 'Sure.',
    });
  });

  it('keeps the name the person gave, lets the assistant rename only its own, and undoes exactly', () => {
    const turn = person('Names', 1);
    say('Ok.', 2, { replyTo: turn.id, newTopics: ['Creature names'] });
    // Its own name: it may rename it.
    expect(
      say('Ok.', 3, { replyTo: turn.id, topics: ['t1'], name: 'Names of creatures' }).warnings,
    ).toEqual([]);
    expect(topicNamed('Names of creatures')).toBeDefined();

    const done = renameTopic(project, 't1', 'Bugs', 'human', clock(4));
    const refused = say('Ok.', 5, { replyTo: turn.id, topics: ['t1'], name: 'Critters' });
    expect(refused.warnings.join(' ')).toContain('the person named it');
    expect(topicNamed('Bugs')?.nameBy).toBe('person');

    undoTopicAct(project, done.undo.act, clock(6));
    expect(topicNamed('Names of creatures')?.nameBy).toBe('assistant');
  });

  it('puts back exactly what a move left, and refuses an undo a later act built on', () => {
    const one = person('One', 1);
    const two = person('Two', 2);
    say('Ok.', 3, { replyTo: one.id, newTopics: ['Alpha'] });
    say('Ok.', 4, { replyTo: two.id, topics: ['t1'] });
    const moved = moveTurn(project, { message: two.id, name: 'Beta' }, 'human', clock(5));
    expect(moved.topic?.id).toBe('t2');
    const again = moveTurn(project, { message: two.id, to: 't1', also: true }, 'human', clock(6));
    expect(() => undoTopicAct(project, moved.undo.act, clock(7))).toThrow(/undo that first/);
    undoTopicAct(project, again.undo.act, clock(8));
    undoTopicAct(project, moved.undo.act, clock(9));
    const rows = listConversation(project).messages.filter(({ root }) => root === two.id);
    expect(rows.map(({ topics }) => topics)).toEqual([['t1'], ['t1']]);
    // Beta was made by the act and is empty now: it disappears from the list.
    expect(readTopics(project).topics.map(({ id }) => id)).toEqual(['t1']);
  });

  it('joins a topic with its items, and the joined id answers with where it went', () => {
    const item = createItem(
      project,
      {
        collection: 'tasks',
        title: 'Cloud save',
        fields: { description: 'x' },
        actor: { kind: 'agent', name: 'sol' },
      },
      clock(1),
    );
    const a = person('Cloud?', 2);
    say('Yes.', 3, { replyTo: a.id, newTopics: ['Cloud'], links: [item.id] });
    const b = person('Names', 4);
    say('Ok.', 5, { replyTo: b.id, newTopics: ['Names of things'] });
    const done = joinTopics(project, 't1', 't2', 'human', clock(6));
    expect(done.topic?.items.map(({ id }) => id)).toEqual([item.id]);
    expect(done.emptied).toEqual(['t1']);
    expect(say('Hi.', 7, { replyTo: b.id, topics: ['t1'] }).warnings.join(' ')).toContain('Use t2');
  });

  it('finds a topic by its name in a search', () => {
    const a = person('Anything', 1);
    say('Ok.', 2, { replyTo: a.id, newTopics: ['Forest music'] });
    const found = searchProject(project, 'music', { conversation: true });
    expect(found.topics.map(({ id }) => id)).toEqual(['t1']);
    expect(searchProject(project, 'music', { conversation: false }).topics).toEqual([]);
  });

  describe('at the size of a long conversation', () => {
    // 200 topics, 1,000 turns (300 of them in one topic), 400 real items (100 wait for the person)
    // linked to turns, and long names.
    const fill = () => {
      const items = Array.from({ length: 400 }, (_, n) =>
        n % 4 === 0
          ? createItem(
              project,
              {
                collection: 'reviews',
                title: `Review ${n}`,
                actor: { kind: 'agent', name: 'sol' },
              },
              clock(1),
            ).id
          : createItem(
              project,
              {
                collection: 'tasks',
                title: `Task ${n}`,
                fields: { description: 'x' },
                actor: { kind: 'agent', name: 'sol' },
              },
              clock(1),
            ).id,
      );
      project.db.exec('BEGIN');
      for (let n = 1; n <= 200; n += 1) {
        insertTopic(project.db, {
          name: `Matter number ${n} of the long conversation`,
          by: 'assistant',
          at: at(n),
        });
      }
      for (let n = 1; n <= 1000; n += 1) {
        const id = insertMessage(project.db, {
          author: n % 2 === 0 ? 'assistant' : 'person',
          name: n % 2 === 0 ? 'sol' : 'human',
          text: `turn ${n} words`,
          at: at(n),
          read: true,
        });
        putTurn(project.db, {
          root: id,
          topic: n <= 300 ? 1 : 1 + (n % 200),
          how: 'assistant',
          at: at(n),
        });
        const item = items[Math.floor(n / 2) % 400];
        if (n % 2 === 1 && item !== undefined && n <= 800) insertLink(project.db, id, item, at(n));
      }
      project.db.exec('COMMIT');
    };

    // GitHub's Intel Mac runs at half its own pace on some days: 108 ms were seen there for a read of
    // a few ms elsewhere. Every other machine keeps the desk's own budget.
    const ROOM =
      process.env.CI && process.platform === 'darwin' && process.arch === 'x64' ? 400 : 100;

    // The fastest of ten: what the read costs. A busy runner only makes a run slower, so a read that
    // grew past its room is over it in every one, and a runner that was busy for a while is not.
    const fastest = (run: () => unknown) => {
      run();
      const times = Array.from({ length: 10 }, () => {
        const started = performance.now();
        run();
        return performance.now() - started;
      });
      return Math.min(...times);
    };

    it('lists them in under 100 ms, with the items they hold', () => {
      fill();
      const read = readTopics(project);
      expect(read.topics).toHaveLength(200);
      expect(read.topics.some(({ standing }) => standing.key === 'waits')).toBe(true);
      const time = fastest(() => readTopics(project));
      console.log(`topics: 1000 turns, 200 topics, 400 items, fastest ${time.toFixed(1)} ms`);
      // The desk's budget for this read: about 15 ms alone, 100 ms is the room for a slow machine.
      expect(time).toBeLessThan(ROOM);
    });

    // The desk reads a page (a topic of 300 messages, by 100) and a search on every keystroke pause.
    it('reads a topic’s page and a search in under 100 ms each', () => {
      fill();
      const page = fastest(() => readTopic(project, 't1', { limit: 100 }));
      const wide = readTopic(project, 't1', { limit: 300 });
      const search = fastest(() => searchTopics(project, 'turn 7 words'));
      console.log(
        `topic page: ${wide.messages.length} messages, fastest ${page.toFixed(1)} ms; search fastest ${search.toFixed(1)} ms`,
      );
      expect(wide.messages.length).toBeGreaterThan(100);
      expect(page).toBeLessThan(ROOM);
      expect(search).toBeLessThan(ROOM);
    });

    it('tells the assistant at most 12 topics and 1,400 characters, matching ones first', () => {
      fill();
      const text = 'what about matter number 3 of the long conversation';
      const list = shortList(project, { text }, clock(1000));
      const time = fastest(() => shortList(project, { text }, clock(1000)));
      console.log(`short list: ${list.length} characters, fastest ${time.toFixed(1)} ms`);
      expect(list.length).toBeLessThanOrEqual(SHORT_LIST_MAX_CHARS);
      const lines = list.split('\n').filter((line) => /^t\d+ /.test(line));
      expect(lines.length).toBeLessThanOrEqual(SHORT_LIST_MAX_TOPICS);
      expect(lines.some((line) => line.includes('number 3 of'))).toBe(true);
    });
  });
});
