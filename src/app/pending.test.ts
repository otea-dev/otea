import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sequenceIds } from '../core/board/ids.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { creatures } from '../core/board/testing.ts';
import { appendEvent, updateItemState } from '../store/queries.ts';
import { declareAssistant } from './assistant.ts';
import { answerBandeja, askOnBandeja, captureToBandeja, takeBandeja } from './bandeja.ts';
import { createBoard, publishBoard, saveDraft } from './boards.ts';
import { addCollection } from './collections.ts';
import { answerAssistantQuestion, postPersonMessage, sayAsAssistant } from './conversation.ts';
import { createItem } from './items.ts';
import { claimItem, releaseItem } from './leases.ts';
import { landWaitOf } from './next.ts';
import { pendingOf, pendingText } from './pending.ts';
import { listAgents, seeAgent, waitBeat } from './presence.ts';
import type { Project } from './project.ts';
import { askQuestion } from './questions.ts';
import { memoryContext, projectOf, publishAs, REVIEWS } from './testing.ts';

const T0 = Date.parse('2026-11-26T10:00:00.000Z');
const clock = (offsetMs: number) => () => new Date(T0 + offsetMs).toISOString();
const MIN = 60_000;
const you = { kind: 'human' as const, name: 'fede' };
const agent = (name: string) => ({ kind: 'agent' as const, name });

// F4 (field study 3): four personas waited 15 to 40 minutes on a question of the Bandeja that Te
// toca never counted, and the assistant's «what waits for me» left a review out because it came
// from its memory. Otea says what waits for the person, from the records.
describe('what waits for the person', () => {
  let root: string;
  let project: Project;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-pending-'));
    project = projectOf(root, memoryContext(REVIEWS));
    addCollection(project, { name: 'reviews', preset: 'reviews' });
    declareAssistant(project.db, 'sol', clock(0));
  });

  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  const note = (text: string, at: number) =>
    captureToBandeja(project, { text }, clock(at)).entry.id;

  it('says nothing waits for a project with nothing in it', () => {
    expect(pendingOf(project, clock(MIN))).toMatchObject({ count: 0, entries: [], blocks: [] });
  });

  it('counts a question a refiner asked on a Bandeja note, with its options', () => {
    const id = note('the Aprobar button is hidden on the phone', 1000);
    takeBandeja(project, { id, agent: 'lia' }, clock(2000));
    askOnBandeja(
      project,
      {
        id,
        agent: 'lia',
        text: 'On which screen?',
        options: ['Te toca', 'Hablar'],
        recommended: 1,
      },
      clock(3000),
    );

    const pending = pendingOf(project, clock(MIN));
    expect(pending.count).toBe(1);
    expect(pending.entries).toEqual([
      expect.objectContaining({
        kind: 'note',
        ref: 'B-1',
        title: 'the Aprobar button is hidden on the phone',
        by: 'lia',
        text: 'On which screen?',
        options: ['Te toca', 'Hablar'],
        recommended: 1,
      }),
    ]);

    answerBandeja(project, { id, option: 1 }, clock(2 * MIN));
    expect(pendingOf(project, clock(3 * MIN)).count).toBe(0);
  });

  it('counts a question of the assistant with options until the person answers it', () => {
    const wrote = postPersonMessage(
      project,
      { text: 'should the idea of the boss wait?' },
      clock(1000),
    ).message;
    const said = sayAsAssistant(
      project,
      {
        agent: 'sol',
        text: 'What do I do with it?',
        replyTo: wrote.id,
        options: ['Write it down', 'Leave it as an idea'],
        recommended: 1,
      },
      clock(2000),
    ).message;

    const pending = pendingOf(project, clock(MIN));
    expect(pending.entries).toEqual([
      expect.objectContaining({
        kind: 'assistant',
        ref: String(said.id),
        by: 'sol',
        text: 'What do I do with it?',
        options: ['Write it down', 'Leave it as an idea'],
        recommended: 1,
        turn: wrote.root,
      }),
    ]);

    answerAssistantQuestion(project, said.id, { option: 1 }, clock(2 * MIN));
    expect(pendingOf(project, clock(3 * MIN)).count).toBe(0);
  });

  // D-0fe98a (field study s-real): "¿lo descarto con tu toque?" in «Te toca ahora» did not say which
  // item. A question of the assistant's about an item names it, in the data and in the text the
  // assistant reads back.
  it('names the item a question of the assistant is about', () => {
    const own = createItem(
      project,
      { collection: 'reviews', title: 'CSS review', actor: agent('kiln') },
      clock(500),
    ).id;
    const linked = sayAsAssistant(
      project,
      { agent: 'sol', text: 'Do I drop it?', links: [own], options: ['Drop it', 'No'] },
      clock(1000),
    ).message;
    const mentioned = sayAsAssistant(
      project,
      { agent: 'sol', text: `Is ${own} ready to go?`, options: ['Yes', 'No'] },
      clock(2000),
    ).message;
    const general = sayAsAssistant(
      project,
      { agent: 'sol', text: 'Which day suits you?', options: ['Mon', 'Tue'] },
      clock(3000),
    ).message;

    const pending = pendingOf(project, clock(MIN));
    const about = (id: number) => pending.entries.find(({ ref }) => ref === String(id))?.about;
    expect(about(linked.id)).toBe(own);
    expect(about(mentioned.id)).toBe(own);
    expect(about(general.id)).toBeUndefined();
    expect(pendingText(pending)).toContain(`your question in message ${linked.id} (about ${own})`);
  });

  // D-0b7af5 (batch rc10, n7): a question about a k8s timeout that only mentioned the parked FIX-2
  // in its explanation was labelled FIX-2, so the parked item looked back. The headline is the
  // question itself: only an item it names is what the question is about.
  it('does not take an item the question only mentions further down for its subject', () => {
    const parked = createItem(
      project,
      { collection: 'reviews', title: 'Liveness probe', actor: agent('kiln') },
      clock(500),
    ).id;
    const mention = sayAsAssistant(
      project,
      {
        agent: 'sol',
        text: `Which probe change?\nFor context, ${parked} is parked and stays so.`,
        options: ['Short', 'Long'],
      },
      clock(1000),
    ).message;

    const pending = pendingOf(project, clock(MIN));

    expect(pending.entries.find(({ ref }) => ref === String(mention.id))?.about).toBeUndefined();
  });

  it('takes for its headline the words after a drawing and an empty line', () => {
    const named = createItem(
      project,
      { collection: 'reviews', title: 'Liveness probe', actor: agent('kiln') },
      clock(500),
    ).id;
    const { message } = sayAsAssistant(
      project,
      {
        agent: 'sol',
        text: `\`\`\`diagram\n{"title": "The probe"}\n\`\`\`\n\nDo I drop ${named}?`,
        options: ['Drop it', 'No'],
      },
      clock(1000),
    );
    expect(
      pendingOf(project, clock(MIN)).entries.find(({ ref }) => ref === String(message.id))?.about,
    ).toBe(named);
  });

  it('counts a review and a step of the person apart, oldest first', () => {
    const make = (title: string, actor: typeof you | ReturnType<typeof agent>, at: number) =>
      createItem(project, { collection: 'reviews', title, actor }, clock(at)).id;
    const review = make('CSS review', agent('kiln'), 1000);
    const own = make('Call the bank', you, 2000);

    expect(pendingOf(project, clock(MIN)).entries.map(({ kind, ref }) => [kind, ref])).toEqual([
      ['review', review],
      ['step', own],
    ]);
  });

  it('counts the question an agent asked on an item, with its options', () => {
    const def = creatures();
    const record = createBoard(project, { name: def.name, lang: 'es' }, clock(1), sequenceIds());
    saveDraft(project, record.id, { definition: def, baseVersion: null }, clock(1));
    publishBoard(project, record.id, { moves: {}, by: you }, clock(1));
    const item = createItem(
      project,
      { collection: 'Criaturas', title: 'Tortuga', fields: { fdesc: 'Lenta' }, actor: you },
      clock(2),
    );
    claimItem(project, { id: item.id, actor: agent('kiln') }, clock(3));
    askQuestion(
      project,
      {
        id: item.id,
        text: 'Smooth or mossy?',
        options: ['Smooth', 'Mossy'],
        actor: agent('kiln'),
        channel: 'cli',
      },
      clock(4),
    );

    expect(pendingOf(project, clock(MIN)).entries).toEqual([
      expect.objectContaining({
        kind: 'question',
        ref: item.id,
        title: 'Tortuga',
        by: 'kiln',
        text: 'Smooth or mossy?',
        options: ['Smooth', 'Mossy'],
      }),
    ]);
  });

  it('lists the questions first, then what they decide', () => {
    createItem(
      project,
      { collection: 'reviews', title: 'old review', actor: agent('kiln') },
      clock(1000),
    );
    const id = note('a note', 2000);
    takeBandeja(project, { id, agent: 'lia' }, clock(3000));
    askOnBandeja(project, { id, agent: 'lia', text: 'Which one?' }, clock(4000));

    expect(pendingOf(project, clock(MIN)).entries.map(({ kind }) => kind)).toEqual([
      'note',
      'review',
    ]);
  });

  // The field: «CAM-2 listo; CAM-3, 4 y 5 se integran después» and nothing said in Hablar.
  it('says a review holds the rest of the queue of a board that works on main', () => {
    let tick = 0;
    const now = () => new Date(Date.UTC(2026, 10, 19, 9, 0, tick++)).toISOString();
    const def = instantiate(requireTemplate('mainline'), 'es', {}, undefined, { keep: true });
    publishAs(project, def, 'bmain', now);
    const doing = (title: string) => {
      const { id } = createItem(
        project,
        { collection: def.name, title, fields: { want: 'x' }, actor: you },
        now,
      );
      updateItemState(project.db, id, 'doit', now());
      return id;
    };
    const first = doing('first');
    const second = doing('second');
    const third = doing('third');
    appendEvent(project.db, {
      itemId: first,
      type: 'transitioned',
      actor: agent('claude-b'),
      at: now(),
      data: {
        to: 'doit__review',
        tip: { branch: 'main', commit: 'a'.repeat(40), tree: 'b'.repeat(40) },
      },
    });
    updateItemState(project.db, first, 'doit__review', now());

    const pending = pendingOf(project, now);
    expect(pending.entries.map(({ kind, ref }) => [kind, ref])).toEqual([['review', first]]);
    expect(pending.blocks).toEqual([
      expect.objectContaining({
        first,
        title: 'first',
        waitsFor: 'review',
        waiting: [second, third],
      }),
    ]);
    expect(pendingText(pending)).toContain(`${first} holds the queue`);
  });

  // F4 review round: the desk reads this on every change; git is asked about the branches once
  // while nothing that decides who waits for whom has changed.
  it('asks git which item the waiting ones wait for once, while nothing changed', () => {
    let tick = 0;
    const now = () => new Date(Date.UTC(2026, 10, 19, 9, 0, tick++)).toISOString();
    const def = instantiate(requireTemplate('mainline'), 'es', {}, undefined, { keep: true });
    publishAs(project, def, 'bmain', now);
    const make = (title: string) => {
      const { id } = createItem(
        project,
        { collection: def.name, title, fields: { want: 'x' }, actor: you },
        now,
      );
      updateItemState(project.db, id, 'doit', now());
      return id;
    };
    const first = make('first');
    make('second');
    updateItemState(project.db, first, 'doit__review', now());
    let asked = 0;
    const landWait: typeof landWaitOf = (ctx, item, at) => {
      asked += 1;
      return landWaitOf(ctx, item, at);
    };

    const one = pendingOf(project, now, { landWait });
    const after = asked;
    const two = pendingOf(project, now, { landWait });

    expect(one.blocks).toHaveLength(1);
    expect(after).toBeGreaterThan(0);
    expect(asked).toBe(after);
    expect(two.blocks).toEqual(one.blocks);
    // A change of what decides it (the review is settled) is a new look, not the kept one.
    updateItemState(project.db, first, 'done', now());
    expect(pendingOf(project, now, { landWait }).blocks).toEqual([]);
  });

  it('can leave the queue blocks out: the cheap count at the foot of a wait', () => {
    let asked = 0;
    createItem(project, { collection: 'reviews', title: 'CSS', actor: agent('kiln') }, clock(1000));

    const pending = pendingOf(project, clock(MIN), {
      blocks: false,
      landWait: () => {
        asked += 1;
        return undefined;
      },
    });

    expect(pending.count).toBe(1);
    expect(pending.blocks).toEqual([]);
    expect(asked).toBe(0);
  });

  // F3 left a question open until a message replies to it: the person's own words in reply close it.
  it('closes a question of the assistant the person answers in their own words', () => {
    const wrote = postPersonMessage(project, { text: 'idea?' }, clock(1000)).message;
    const said = sayAsAssistant(
      project,
      { agent: 'sol', text: 'Write it down?', replyTo: wrote.id, options: ['Yes', 'No'] },
      clock(2000),
    ).message;
    expect(pendingOf(project, clock(MIN)).count).toBe(1);

    answerAssistantQuestion(project, said.id, { text: 'Not now, maybe next week' }, clock(2 * MIN));

    expect(pendingOf(project, clock(3 * MIN)).count).toBe(0);
  });

  it('says the assistant is offline and how many things wait for it', () => {
    postPersonMessage(project, { text: 'hello?' }, clock(1000));
    const pending = pendingOf(project, clock(90 * MIN));
    expect(pending.assistant).toMatchObject({
      name: 'sol',
      state: 'offline',
      waiting: { count: 1 },
    });
  });

  it('reads as plain text for the assistant: what waits and how long', () => {
    const id = note('a note', 1000);
    takeBandeja(project, { id, agent: 'lia' }, clock(2000));
    askOnBandeja(
      project,
      { id, agent: 'lia', text: 'Which one?', options: ['a', 'b'] },
      clock(3000),
    );
    createItem(
      project,
      { collection: 'reviews', title: 'CSS review', actor: agent('kiln') },
      clock(4000),
    );

    const text = pendingText(pendingOf(project, clock(MIN)));
    expect(text).toContain('2 things wait for the person');
    expect(text).toContain('B-1');
    expect(text).toContain('Which one?');
    expect(text).toContain('CSS review');
  });

  it('says plainly that nothing waits', () => {
    expect(pendingText(pendingOf(project, clock(MIN)))).toContain('Nothing waits for the person');
  });

  // U4 (field study 4): with approved work waiting behind the only worker, the assistant started no
  // second one until asked. Otea says how many wait for an agent on each board, who works it and how
  // many the board takes, so the assistant reads it instead of guessing.
  describe('the queue of each board for a worker', () => {
    let tick = 0;
    const now = () => new Date(Date.UTC(2026, 10, 19, 9, 0, tick++)).toISOString();
    let board: string;
    const waiting = (title: string) => {
      const { id } = createItem(
        project,
        { collection: board, title, fields: { want: 'x' }, actor: you },
        now,
      );
      updateItemState(project.db, id, 'doit', now());
      return id;
    };

    beforeEach(() => {
      const def = instantiate(requireTemplate('mainline'), 'es', {}, undefined, { keep: true });
      publishAs(project, def, 'bmain', now);
      board = def.name;
    });

    it('lists the items waiting for an agent, the workers on the board and the room for another', () => {
      const first = waiting('first');
      const second = waiting('second');
      const third = waiting('third');
      claimItem(project, { id: first, actor: agent('ana') }, now);
      seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);

      const { queues } = pendingOf(project, now, { blocks: true });

      expect(queues).toEqual([
        { board, waiting: [second, third], workers: ['ana'], limit: expect.any(Number) },
      ]);
      const limit = queues[0]?.limit ?? 0;
      const text = pendingText(pendingOf(project, now, { blocks: true }));
      expect(text).toContain(`${board}: 2 waiting for an agent`);
      expect(text).toContain('ana');
      // The board takes a second worker only when it merges code: the text says to launch one then.
      expect(text.includes('Launch a second worker')).toBe(limit > 1);
    });

    // D-7e9322 (real-n2): `otea pending` said «1 waiting for an agent» of an item an agent had set
    // aside for later: no agent will take it, and a worker is not launched for it.
    it('leaves an item an agent set aside out of those that wait for an agent', () => {
      const aside = waiting('later');
      const open = waiting('open');
      claimItem(project, { id: aside, actor: agent('ana') }, now);
      releaseItem(project, { id: aside, actor: agent('ana'), later: true }, now);

      const { queues } = pendingOf(project, now, { blocks: true });

      expect(queues).toEqual([{ board, waiting: [open], workers: [], limit: expect.any(Number) }]);
    });

    // D-188b41 (rc11, u6): Your turn said «no agent works this board» while a worker named after
    // another agent (lead-fix, beside lead) waited: it had released an item and gone on within
    // seconds, an act Otea did not write down, so it read as a finished subagent and left the agents
    // list. The board's worker is the one the agents list shows.
    it('counts a worker that released an item and went on, as the agents list shows it', () => {
      const at = (seconds: number) => () =>
        new Date(Date.UTC(2026, 10, 19, 9, 0, seconds)).toISOString();
      const first = waiting('first');
      const second = waiting('second');
      seeAgent(project.db, { agent: 'lead', channel: 'cli', call: true }, at(0));
      seeAgent(project.db, { agent: 'lead-fix', channel: 'cli', call: true }, at(50));
      claimItem(project, { id: first, actor: agent('lead-fix') }, at(55));
      releaseItem(project, { id: first, actor: agent('lead-fix') }, at(60));
      seeAgent(project.db, { agent: 'lead-fix', channel: 'cli', call: true }, at(70));
      waitBeat(
        project.db,
        { agent: 'lead-fix', channel: 'cli', waiter: process.pid },
        at(180),
      ).run();

      const listed = listAgents(project.db, at(185)).filter(({ waiting: yes }) => yes);
      const { queues } = pendingOf(project, at(185), { blocks: true });

      expect(listed.map(({ name }) => name)).toEqual(['lead-fix']);
      expect(queues).toEqual([
        { board, waiting: [first, second], workers: ['lead-fix'], limit: expect.any(Number) },
      ]);
    });

    it('says nothing of a board nobody waits on, and leaves it out of the cheap count', () => {
      const only = waiting('only');
      claimItem(project, { id: only, actor: agent('ana') }, now);

      expect(pendingOf(project, now).queues).toEqual([]);
      expect(pendingOf(project, now, { blocks: false }).queues).toEqual([]);
    });

    // D-bbe4f3 (truth audit rc12, u6): `otea pending` said «BUG-1 worked by changes, changes-2» when
    // those two waited with --collection Changes, and went on saying «worked by bugs» of a Changes
    // item the Bugs worker had declined and left for its own board. A worker is on a board when it
    // listens for it (unscoped, or scoped to it) or holds an item of it: one board's worker is
    // never another's, and the board with work and nobody on it is told.
    describe('with a worker that waits for one board only', () => {
      const at = (seconds: number) => () =>
        new Date(Date.UTC(2026, 10, 19, 9, 0, seconds)).toISOString();
      let bugs: string;
      const waitingOn = (collection: string, title: string) => {
        const { id } = createItem(
          project,
          { collection, title, fields: { want: 'x' }, actor: you },
          at(0),
        );
        updateItemState(project.db, id, 'doit', at(0)());
        return id;
      };
      // A worker in `otea wait --turn agent --unclaimed [--collection <board>]`.
      const waits = (name: string, seconds: number, collection?: string) =>
        waitBeat(
          project.db,
          { agent: name, channel: 'cli', waiter: process.pid },
          at(seconds),
          true,
          collection,
        ).run();

      beforeEach(() => {
        const def = instantiate(requireTemplate('mainline'), 'es', {}, undefined, { keep: true });
        publishAs(project, { ...def, name: 'Bugs' }, 'bbugs', now);
        bugs = 'Bugs';
      });

      it('is no worker of another board: the board with work and nobody on it says so', () => {
        const mine = waitingOn(bugs, 'a bug');
        const elsewhere = waitingOn(board, 'a change');
        seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, at(0));
        waits('ana', 1, board);

        const { queues, entries } = pendingOf(project, at(2), { blocks: true });

        expect(queues.find((queue) => queue.board === bugs)).toMatchObject({
          waiting: [mine],
          workers: [],
        });
        expect(queues.find((queue) => queue.board === board)).toMatchObject({
          waiting: [elsewhere],
          workers: ['ana'],
        });
        // Three minutes on, the board nobody works is told to the person, which an unscoped
        // reading of ana would have kept quiet.
        waits('ana', 4 * 60 - 1, board);
        const later = pendingOf(project, at(4 * 60), { blocks: true });
        expect(later.entries.filter(({ kind }) => kind === 'worker').map(({ ref }) => ref)).toEqual(
          [bugs],
        );
        expect(entries.filter(({ kind }) => kind === 'worker')).toEqual([]);
      });

      it('is a worker of every board while it waits for none in particular', () => {
        const mine = waitingOn(bugs, 'a bug');
        seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, at(0));
        waits('ana', 1);

        const { queues } = pendingOf(project, at(2), { blocks: true });

        expect(queues).toEqual([
          { board: bugs, waiting: [mine], workers: ['ana'], limit: expect.any(Number) },
        ]);
      });

      it('stops being the worker of the board it just left once it waits for another', () => {
        const first = waitingOn(board, 'first');
        waitingOn(board, 'second');
        seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, at(0));
        claimItem(project, { id: first, actor: agent('ana') }, at(5));
        releaseItem(project, { id: first, actor: agent('ana') }, at(10));
        waits('ana', 20, bugs);

        const { queues } = pendingOf(project, at(30), { blocks: true });

        // It declined the item and waits for the other board: nobody is on this one.
        expect(queues.find((queue) => queue.board === board)?.workers).toEqual([]);
      });
    });
  });
});
