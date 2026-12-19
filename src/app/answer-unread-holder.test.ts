import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { findAgent } from '../store/queries.ts';
import { freedUnread, freeUnreadAnswers } from './answer-unread.ts';
import { declareAssistant } from './assistant.ts';
import { createItem, getItem } from './items.ts';
import { claimItem, heartbeatItem, releaseItem } from './leases.ts';
import { nextFor } from './next.ts';
import { noteHarness, renewLeases, seeAgent } from './presence.ts';
import type { Project } from './project.ts';
import { answerQuestion, askQuestion } from './questions.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const ana = { kind: 'agent' as const, name: 'ana' };
const sol = { kind: 'agent' as const, name: 'sol' };
const MIN = 60_000;
const at = (mm: number, ss = 0) => Date.parse('2026-12-01T10:00:00.000Z') + (mm * 60 + ss) * 1000;

const board = () => {
  const def = creatures();
  def.name = 'Motor';
  def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};

// The assistant asks the person for a worker that holds an item, and the person answers: what
// Otea waits for before it takes the item from that worker. Freeing the item of an agent that is
// alive is worse than freeing a dead one's late.
describe('the answer to a question the assistant asked for the holder of an item', () => {
  let project: Project;
  let clock = at(0);
  const now = () => new Date(clock).toISOString();
  let id: string;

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
  });

  afterEach(() => project.db.close());

  const ask = (input: { returned?: boolean; text?: string } = {}) =>
    askQuestion(
      project,
      {
        id,
        text: input.text ?? 'Scan every object?',
        options: ['Yes', 'No'],
        actor: sol,
        channel: 'cli',
        provenAssistant: true,
        ...(input.returned === undefined ? {} : { returned: input.returned }),
      },
      now,
    );
  const answer = () => {
    answerQuestion(project, { id, option: 2, actor: you, channel: 'ui' }, now);
  };
  const holder = () => getItem(project, id, now).lease?.holder;

  // Every look, each 5 s, for `ms`; the holder's session keeps its lease, as a long step's does.
  const looking = (ms: number, each?: () => void, processes?: (pid: number) => boolean) => {
    for (const end = clock + ms; clock <= end; clock += 5000) {
      if (holder() === 'ana') renewLeases(project.db, 'ana', now);
      each?.();
      freeUnreadAnswers(project, now, processes);
    }
  };

  describe('a holder in a long silent step', () => {
    it('keeps the item through fourteen quiet minutes, and frees it only after the long time', () => {
      ask();
      clock = at(1, 30);
      answer();

      looking(14 * MIN);
      expect(holder()).toBe('ana');

      looking(30 * MIN);
      expect(holder()).toBeUndefined();
      // What Otea says of it is what it knows: no command for the long time, not «did not read it».
      expect(freedUnread(project, id)?.how).toBe('long');
    });

    it('is freed in a minute when the assistant says its worker came back and is gone', () => {
      ask({ returned: true });
      clock = at(1, 30);
      answer();

      looking(2 * MIN);

      expect(holder()).toBeUndefined();
    });

    it('is freed in a minute when its session is known to have ended', () => {
      noteHarness(project.db, 'ana', 4242, now, true, 1_700_000_000_000, () => true);
      ask();
      clock = at(1, 30);
      answer();

      looking(2 * MIN, undefined, () => false);

      expect(holder()).toBeUndefined();
    });

    it('keeps the item when it ran a command after the question and went on in silence', () => {
      ask();
      clock = at(1, 10);
      seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
      clock = at(1, 30);
      answer();

      looking(14 * MIN);
      expect(holder()).toBe('ana');

      looking(30 * MIN);
      expect(holder()).toBeUndefined();
    });

    it('keeps the item of a holder that said its step is long, whoever asked', () => {
      heartbeatItem(project, { id, actor: ana, ttlMs: 2 * 60 * MIN, doing: 'the build' }, now);
      ask({ returned: true });
      clock = at(1, 30);
      answer();

      // A notice for a session Otea knows nothing of holds 35 minutes at most.
      looking(30 * MIN);

      expect(holder()).toBe('ana');
    });
  });

  describe('--returned', () => {
    it('is refused on a question that is not for a holder: it says only what the assistant knows of one', () => {
      releaseItem(project, { id, actor: ana }, now);
      expect(() => ask({ returned: true })).toThrowError(
        expect.objectContaining({ code: 'invalid_fields' }),
      );
    });
  });

  describe('a holder that let the item go', () => {
    it('leaves the answer to nobody: the item is in the queue of any worker', () => {
      seeAgent(project.db, { agent: 'bea', channel: 'cli', call: true }, now);
      ask();
      clock = at(1, 20);
      releaseItem(project, { id, actor: ana }, now);
      clock = at(1, 30);
      answer();

      const offered = JSON.stringify(nextFor(project, 'bea', { collection: 'Motor' }, now));

      expect(offered).toContain('Scan every object?');
    });
  });

  describe('a command of the holder soon after its last one', () => {
    it('is noted as the sign that it read the answer, though only 10 s passed', () => {
      seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
      clock = at(1, 2);
      ask();
      clock = at(1, 5);
      answer();
      clock = at(1, 10);
      seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);

      expect(findAgent(project.db, 'ana')?.actedAt).toBe(now());
    });
  });

  describe('--later-option', () => {
    it('is refused on a question for a holder: its tap would clear the lease of a worker that is alive', () => {
      expect(() =>
        askQuestion(
          project,
          {
            id,
            text: 'Later?',
            options: ['Yes', 'No'],
            later: [1],
            actor: sol,
            channel: 'cli',
            provenAssistant: true,
          },
          now,
        ),
      ).toThrowError(expect.objectContaining({ code: 'invalid_fields' }));
      expect(holder()).toBe('ana');
    });
  });
});
