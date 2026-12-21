import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { findWatch } from '../store/answer-watch.ts';
import { selectEvents } from '../store/queries.ts';
import { freeUnreadAnswers, noteDelivered, questionsToTell } from './answer-unread.ts';
import {
  type AssistantWake,
  assistantWake,
  declareAssistant,
  startAssistantWait,
} from './assistant.ts';
import { postPersonMessage } from './conversation.ts';
import { createItem, getItem, updateItem } from './items.ts';
import { claimItem } from './leases.ts';
import { nextFor } from './next.ts';
import { renewLeases, seeAgent } from './presence.ts';
import type { Project } from './project.ts';
import { answerQuestion, answerWaiting, askQuestion, noteChatAnswer } from './questions.ts';
import { restartItem } from './restart.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const ana = { kind: 'agent' as const, name: 'ana' };
const bea = { kind: 'agent' as const, name: 'bea' };
const sol = { kind: 'agent' as const, name: 'sol' };
const at = (mm: number, ss = 0) => Date.parse('2026-12-01T10:00:00.000Z') + (mm * 60 + ss) * 1000;

const board = () => {
  const def = creatures();
  def.name = 'Motor';
  def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};

// Freeing the item of an agent that is alive is worse than freeing a dead one's late: what Otea
// waits for, and counts only when it saw it, before it takes an item back for an answer nobody read.
describe('an answer waits for an agent that may be alive', () => {
  let project: Project;
  let clock = at(0);
  const now = () => new Date(clock).toISOString();
  let id: string;

  const lease = (item = id) => getItem(project, item, now).lease?.holder;

  beforeEach(() => {
    clock = at(0);
    const ctx = memoryContext();
    publishAs(ctx, board(), 'bmot', now);
    project = projectOf('/nowhere', ctx);
    declareAssistant(project.db, 'sol', now);
    id = createItem(
      project,
      { collection: 'Motor', title: 'Camera', fields: { fdesc: 'x' }, actor: you },
      now,
    ).id;
    claimItem(project, { id, actor: ana }, now);
    seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
    clock = at(1);
    askQuestion(
      project,
      { id, text: 'Scan every object?', options: ['Yes', 'No'], actor: ana, channel: 'cli' },
      now,
    );
    seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
  });

  afterEach(() => project.db.close());

  const answer = () => {
    answerQuestion(project, { id, option: 2, actor: you, channel: 'ui' }, now);
  };

  // Every look of the desk's clock and of the assistant's wait, every 5 s from now for `ms`. A
  // stretch of tens of minutes is looked at every `LONG_LOOK` instead: each look of the assistant's
  // wake costs about a millisecond (several times that on a CI runner), so five-second looks over
  // 40 minutes made a test run for seconds. A look is still inside `LOOK_GAP_MS` (30 s) of the
  // last, so the observed time is counted exactly as with five-second looks.
  const LONG_LOOK = 20_000;
  const looking = (ms: number, each?: () => void, every = ms >= 10 * 60_000 ? LONG_LOOK : 5000) => {
    const wait = startAssistantWait(() => new Date(clock - 1000).toISOString());
    const wakes: { at: number; wake: AssistantWake }[] = [];
    for (const end = clock + ms; clock <= end; clock += every) {
      // Its harness session runs, as a long step's does: the lease it holds is kept, not run out.
      if (lease() === 'ana') renewLeases(project.db, 'ana', now);
      each?.();
      const wake = assistantWake(project, wait, now, () => true);
      if (wake?.kind === 'unheard') wakes.push({ at: clock, wake });
    }
    return wakes;
  };

  describe('an answer the asker noted itself from its chat', () => {
    it('is no answer it has not read: its lease stays', () => {
      // With no assistant in the project the asker notes the answer given in its chat itself.
      project.db.exec('UPDATE agents SET role = NULL');
      clock = at(1, 20);
      const said = postPersonMessage(project, { text: 'No' }, now);
      noteChatAnswer(
        project,
        { id, text: 'No', actor: ana, channel: 'cli', fromMessage: said.message.id },
        now,
      );
      expect(answerWaiting(project, 'ana', now)).toBeUndefined();

      const wakes = looking(4 * 60_000);

      expect(wakes).toEqual([]);
      expect(lease()).toBe('ana');
    });
  });

  describe('an answer a wait returned to the asker', () => {
    it('keeps the item through twelve quiet minutes and frees it only after the long time with no command', () => {
      clock = at(1, 20);
      answer();
      // Its wait returned the answer; then it works a long step with no command at all.
      clock += 2000;
      noteDelivered(project, 'ana', id, now);
      const deliveredAt = clock;

      const early = looking(12 * 60_000);
      expect(early).toEqual([]);
      expect(lease()).toBe('ana');

      const late = looking(30 * 60_000);
      expect(late).toHaveLength(1);
      expect((late[0]?.at ?? 0) - deliveredAt).toBeGreaterThanOrEqual(35 * 60_000);
      expect(lease()).toBeUndefined();
    });

    it('any command of the asker after it ends the wait for good', () => {
      clock = at(1, 20);
      answer();
      noteDelivered(project, 'ana', id, now);
      looking(10 * 60_000);
      seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);

      expect(looking(60 * 60_000)).toEqual([]);
      expect(lease()).toBe('ana');
    });
  });

  describe('a computer that slept, a clock that jumped', () => {
    it('keeps what it counted before the gap and counts nothing across it', () => {
      clock = at(1, 20);
      answer();
      looking(20_000);
      expect(lease()).toBe('ana');
      // The computer slept ten minutes: nobody looked, and every beat of every agent is old.
      clock += 10 * 60_000;
      expect(lease()).toBe('ana');

      const wakes = looking(2 * 60_000);

      expect(wakes).toHaveLength(1);
      const woke = wakes[0]?.at ?? 0;
      // A minute of looks in all, the gap not one of them: the 20 s seen before it count.
      expect(woke - at(1, 20) - 10 * 60_000).toBeGreaterThanOrEqual(60_000);
      expect(woke - (at(1, 20) + 20_000 + 10 * 60_000)).toBeLessThan(60_000);
    });

    it('adds up the bursts of looks of a busy assistant: a gap between them never starts the count again', () => {
      clock = at(1, 20);
      answer();
      noteDelivered(project, 'ana', id, now);
      // Ten seconds of looks, then 40 s with none (the desk closed, the assistant busy), five times.
      for (let n = 0; n < 5; n += 1) {
        looking(10_000);
        clock += 40_000;
      }
      looking(0);

      expect(findWatch(project.db, id, 1)?.observedMs).toBeGreaterThanOrEqual(50_000);
    });

    it('a clock that went back adds nothing either', () => {
      clock = at(1, 20);
      answer();
      looking(40_000);
      clock -= 30 * 60_000;
      looking(40_000);
      expect(lease()).toBe('ana');
    });
  });

  describe('answers given before Otea watched them (the upgrade)', () => {
    const forget = () => project.db.exec('DELETE FROM answer_watch');

    // Nobody looked for a while (its session keeps the lease meanwhile), so the first look is long
    // after the answer.
    const unseen = (minutes: number) => {
      for (const end = clock + minutes * 60_000; clock < end; clock += LONG_LOOK)
        renewLeases(project.db, 'ana', now);
    };

    it('frees none at the first look, however old, while the asker gave a sign', () => {
      clock = at(1, 20);
      answer();
      forget();
      unseen(5);
      // It read it and went on, but an older Otea noted none of that: it is still around.
      const sign = (offset: number) => () => {
        if (clock % (10 * 60_000) === offset)
          seeAgent(project.db, { agent: 'ana', channel: 'cli' }, now);
      };

      const wakes = looking(34 * 60_000, sign(0));

      expect(wakes).toEqual([]);
      expect(lease()).toBe('ana');
    });

    it('frees them when nothing at all came from the asker for the long time, and tells the assistant once for all of them', () => {
      const second = createItem(
        project,
        { collection: 'Motor', title: 'Light', fields: { fdesc: 'y' }, actor: you },
        now,
      ).id;
      claimItem(project, { id: second, actor: ana }, now);
      askQuestion(project, { id: second, text: 'Bake it?', actor: ana, channel: 'cli' }, now);
      clock = at(1, 20);
      answer();
      answerQuestion(project, { id: second, text: 'Yes', actor: you, channel: 'ui' }, now);
      forget();
      unseen(5);

      const wakes = looking(40 * 60_000);

      expect(wakes).toHaveLength(1);
      expect([...(wakes[0]?.wake.items ?? [])].sort()).toEqual([id, second].sort());
      expect(lease()).toBeUndefined();
      expect(lease(second)).toBeUndefined();
    });
  });

  describe('a look whose clock was read before a newer one was saved', () => {
    const watched = () => {
      const row = findWatch(project.db, id, 1);
      if (!row) throw new Error('no watch');
      return row;
    };

    it('adds nothing and resets nothing when it is a few ms behind the saved one', () => {
      clock = at(1, 20);
      answer();
      noteDelivered(project, 'ana', id, now);
      looking(30_000);
      const saved = watched();
      expect(saved.observedMs).toBeGreaterThan(0);

      freeUnreadAnswers(project, () => new Date(Date.parse(saved.lookedAt) - 5).toISOString());

      expect(watched().observedMs).toBe(saved.observedMs);
    });

    it('still starts again after a large jump back', () => {
      clock = at(1, 20);
      answer();
      noteDelivered(project, 'ana', id, now);
      looking(30_000);
      const saved = watched();

      freeUnreadAnswers(project, () =>
        new Date(Date.parse(saved.lookedAt) - 10 * 60_000).toISOString(),
      );

      expect(watched().observedMs).toBe(0);
    });

    it('is judged with the clock read inside the transaction that writes it', () => {
      clock = at(1, 20);
      answer();
      noteDelivered(project, 'ana', id, now);
      looking(30_000);
      const saved = watched();
      const from = Date.parse(saved.lookedAt);
      // The first reading is early (before the lock); the one the write is made with is later.
      let reads = 0;
      freeUnreadAnswers(project, () =>
        new Date(from + (reads++ === 0 ? 6000 : 12_000)).toISOString(),
      );

      expect(watched().observedMs).toBe(saved.observedMs + 12_000);
    });
  });

  describe('two processes looking at once', () => {
    it('leave one event: a look clears only the lease it judged', () => {
      clock = at(1, 20);
      answer();
      looking(55_000);
      // The look that frees it, and one that read the same state before it and writes after it.
      clock += 10_000;
      getItem(project, id, now);
      getItem(project, id, now);
      const freed = selectEvents(project.db, id).filter(
        ({ data }) => data.cause === 'answer_unread',
      );
      expect(freed).toHaveLength(1);
    });
  });
});

// The asker whose lease Otea took back goes on writing: it is told what happened, and nothing it did
// is lost.
describe('an asker whose item was given back to the queue', () => {
  let project: Project;
  let clock = at(0);
  const now = () => new Date(clock).toISOString();
  let id: string;

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, board(), 'bmot', now);
    project = projectOf('/nowhere', ctx);
    declareAssistant(project.db, 'sol', now);
    clock = at(0);
    id = createItem(
      project,
      { collection: 'Motor', title: 'Camera', fields: { fdesc: 'x' }, actor: you },
      now,
    ).id;
    claimItem(project, { id, actor: ana }, now);
    clock = at(1);
    askQuestion(project, { id, text: 'Scan?', actor: ana, channel: 'cli' }, now);
    clock = at(1, 20);
    answerQuestion(project, { id, text: 'Yes', actor: you, channel: 'ui' }, now);
    for (const end = clock + 90_000; clock <= end; clock += 5000) getItem(project, id, now);
  });

  afterEach(() => project.db.close());

  const write = (actor = ana) =>
    updateItem(project, { id, actor, fields: { fdesc: 'changed' } }, now);

  it('is refused a write, told what happened and how to take the item again', () => {
    expect(getItem(project, id, now).lease).toBeNull();
    let refused: unknown;
    try {
      write();
    } catch (error) {
      refused = error;
    }
    expect(refused).toMatchObject({ code: 'not_lease_holder' });
    expect(String((refused as Error).message)).toContain('gave');
    expect(String((refused as Error).message)).toContain(`otea claim ${id}`);
  });

  it('writes again once it has claimed the item', () => {
    claimItem(project, { id, actor: ana }, now);
    expect(() => write()).not.toThrow();
  });

  it('is refused too when another agent took the item meanwhile: the item is theirs', () => {
    claimItem(project, { id, actor: bea }, now);
    expect(() => write()).toThrowError(expect.objectContaining({ code: 'lease_held' }));
  });
});

// The texts say what is true: only an item Otea freed is said to have gone back to the queue.
describe('what the asker is told when it comes back', () => {
  let project: Project;
  let clock = at(0);
  const now = () => new Date(clock).toISOString();
  let id: string;

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, board(), 'bmot', now);
    project = projectOf('/nowhere', ctx);
    declareAssistant(project.db, 'sol', now);
    clock = at(0);
    id = createItem(
      project,
      { collection: 'Motor', title: 'Camera', fields: { fdesc: 'x' }, actor: you },
      now,
    ).id;
    claimItem(project, { id, actor: ana }, now);
    seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
    clock = at(1);
    askQuestion(project, { id, text: 'Scan?', actor: ana, channel: 'cli' }, now);
  });

  afterEach(() => project.db.close());

  it('says nothing of the item after the person freed it, and never to take what was left for another', () => {
    // Its lease ran out while it was away; the person answered, then freed the item (Retomar).
    clock = at(40);
    seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
    answerQuestion(project, { id, text: 'Yes', actor: you, channel: 'ui' }, now);
    clock += 10_000;
    restartItem(project, { id, actor: you, channel: 'ui' }, now);
    clock += 120_000;

    expect(answerWaiting(project, 'ana', now)).toBeUndefined();
  });
});

// The wake the assistant gets for an answer nobody read is told by itself.
describe('the assistant is told of an answer nobody read', () => {
  let project: Project;
  let clock = at(0);
  const now = () => new Date(clock).toISOString();
  let id: string;
  let other: string;

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, board(), 'bmot', now);
    project = projectOf('/nowhere', ctx);
    declareAssistant(project.db, 'sol', now);
    clock = at(0);
    const make = (title: string) =>
      createItem(project, { collection: 'Motor', title, fields: { fdesc: 'x' }, actor: you }, now)
        .id;
    id = make('Camera');
    other = make('Light');
    claimItem(project, { id, actor: ana }, now);
    seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
    clock = at(1);
    askQuestion(project, { id, text: 'Scan?', actor: ana, channel: 'cli' }, now);
    clock = at(1, 20);
    answerQuestion(project, { id, text: 'Yes', actor: you, channel: 'ui' }, now);
  });

  afterEach(() => project.db.close());

  const watch = (ms: number, each?: () => void) => {
    const wait = startAssistantWait(() => new Date(clock - 1000).toISOString());
    const wakes: { at: number; wake: AssistantWake }[] = [];
    for (const end = clock + ms; clock <= end; clock += 5000) {
      each?.();
      const wake = assistantWake(project, wait, now, () => true);
      if (wake?.kind === 'unheard') wakes.push({ at: clock, wake });
    }
    return wakes;
  };

  // The desk's own look frees the item; the assistant's wait is not running at that moment (it is
  // between two waits) and takes up a few seconds later, after the asker did something else.
  const deskLooks = (seconds: number, each?: (since: number) => void) => {
    const from = clock;
    for (; clock <= from + seconds * 1000; clock += 5000) {
      each?.((clock - from) / 1000);
      getItem(project, id, now);
    }
  };

  it('even when the asker took something else on the board', () => {
    deskLooks(85, (since) => {
      // Right after Otea took the item back, the asker takes another one of the board.
      if (since === 70) claimItem(project, { id: other, actor: ana }, now);
    });

    const wakes = watch(3 * 60_000);

    expect(wakes.length).toBeGreaterThan(0);
    expect((wakes[0]?.at ?? 0) - at(1, 20)).toBeLessThanOrEqual(3 * 60_000);
    expect(wakes[0]?.wake.text).toContain('ana ran no command in the minute after the answer');
  });

  it('with the same words after the asker looked at the item without claiming it', () => {
    deskLooks(85, (since) => {
      if (since === 70) seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
    });

    const wakes = watch(3 * 60_000);

    expect(wakes.length).toBeGreaterThan(0);
    expect(wakes[0]?.wake.text).toContain('ana ran no command in the minute after the answer');
  });
});

// The question only in the worker's last words: the assistant, and only its proven session, puts it
// on the item another agent holds, for that holder. It takes nothing.
describe('the assistant asks on an item another agent holds', () => {
  let project: Project;
  let clock = at(0);
  const now = () => new Date(clock).toISOString();
  let id: string;

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, board(), 'bmot', now);
    project = projectOf('/nowhere', ctx);
    declareAssistant(project.db, 'sol', now);
    clock = at(0);
    id = createItem(
      project,
      { collection: 'Motor', title: 'Camera', fields: { fdesc: 'x' }, actor: you },
      now,
    ).id;
    claimItem(project, { id, actor: ana }, now);
    seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
    clock = at(1);
  });

  afterEach(() => project.db.close());

  const ask = (input: { actor?: typeof sol; provenAssistant?: boolean; returned?: boolean } = {}) =>
    askQuestion(
      project,
      {
        id,
        text: 'Scan every object?',
        options: ['Yes', 'No'],
        actor: input.actor ?? sol,
        channel: 'cli',
        ...(input.provenAssistant === false ? {} : { provenAssistant: true }),
        ...(input.returned === true ? { returned: true } : {}),
      },
      now,
    );

  it('asks for the holder, takes nothing, and the turn is the person’s', () => {
    const asked = ask();

    expect(asked.question).toMatchObject({ by: 'sol', for: 'ana', text: 'Scan every object?' });
    expect(asked.text).toContain('for ana');
    const item = getItem(project, id, now);
    expect(item.lease?.holder).toBe('ana');
    expect(item.turn).toBe('human');
    expect(item.asks).toMatchObject({ by: 'sol', for: 'ana' });
  });

  it('is refused to a command that was not proven to be the assistant’s session', () => {
    expect(() => ask({ provenAssistant: false })).toThrowError(
      expect.objectContaining({ code: 'lease_held' }),
    );
  });

  it('is refused to any agent that is not the assistant, proven or not', () => {
    expect(() => ask({ actor: bea as typeof sol })).toThrowError(
      expect.objectContaining({ code: 'lease_held' }),
    );
  });

  it('opens no way to take the item, or to write it', () => {
    ask();
    expect(() => claimItem(project, { id, actor: sol }, now)).toThrow();
    expect(() => updateItem(project, { id, actor: sol, fields: { fdesc: 'y' } }, now)).toThrowError(
      expect.objectContaining({ code: 'lease_held' }),
    );
    expect(getItem(project, id, now).lease?.holder).toBe('ana');
  });

  it('tells the holder once, at its next command, that a question is open', () => {
    ask();
    const first = questionsToTell(project, 'ana', now);
    expect(first.lines).toHaveLength(1);
    expect(first.lines[0]).toContain(id);
    expect(first.lines[0]).toContain('assistant asked');
    // Not counted as told until it was given: a command that failed tells it at the next one.
    expect(questionsToTell(project, 'ana', now).lines).toHaveLength(1);
    first.told();
    expect(questionsToTell(project, 'ana', now).lines).toEqual([]);
    expect(questionsToTell(project, 'bea', now).lines).toEqual([]);
  });

  it('gives the holder the answer in its wait', () => {
    ask();
    clock = at(1, 30);
    answerQuestion(project, { id, option: 2, actor: you, channel: 'ui' }, now);
    expect(answerWaiting(project, 'ana', now)).toMatchObject({ item: id });
  });

  it('frees the item for whoever takes it when the holder neither listens nor runs a command and the assistant said its worker came back, and they get the question and the answer', () => {
    ask({ returned: true });
    clock = at(1, 30);
    answerQuestion(project, { id, option: 2, actor: you, channel: 'ui' }, now);
    const wait = startAssistantWait(() => new Date(clock - 1000).toISOString());
    const wakes: number[] = [];
    for (const end = clock + 3 * 60_000; clock <= end; clock += 5000) {
      if (assistantWake(project, wait, now, () => true)?.kind === 'unheard') wakes.push(clock);
    }

    expect(wakes).toHaveLength(1);
    expect(getItem(project, id, now).lease).toBeNull();
    const offered = JSON.stringify(nextFor(project, 'bea', { collection: 'Motor' }, now));
    expect(offered).toContain('Scan every object?');
    expect(offered).toContain('No');
  });

  it('keeps the item of a holder that runs a command within the minute', () => {
    ask();
    clock = at(1, 30);
    answerQuestion(project, { id, option: 2, actor: you, channel: 'ui' }, now);
    for (const end = clock + 3 * 60_000; clock <= end; clock += 5000) {
      if (clock === at(1, 30) + 25_000)
        seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
      getItem(project, id, now);
    }
    expect(getItem(project, id, now).lease?.holder).toBe('ana');
  });
});
