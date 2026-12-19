import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import {
  type AssistantWake,
  assistantWake,
  declareAssistant,
  startAssistantWait,
} from './assistant.ts';
import { createItem, getItem } from './items.ts';
import { claimItem } from './leases.ts';
import { nextFor } from './next.ts';
import { seeAgent, waitBeat } from './presence.ts';
import type { Project } from './project.ts';
import { answerQuestion, answerWaiting, askQuestion } from './questions.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const ana = { kind: 'agent' as const, name: 'ana' };
const bea = { kind: 'agent' as const, name: 'bea' };
const at = (mm: number, ss = 0) => Date.parse('2026-12-01T10:00:00.000Z') + (mm * 60 + ss) * 1000;

const board = () => {
  const def = creatures();
  def.name = 'Motor';
  def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};

// Field reproduction on 0.15.1: a worker asks with `otea ask` and ends its turn (or its wait runs
// out); the person answers; the item goes back to the agent that is gone, on a live lease, and the
// answer waits until the lease runs out (34 min). An answer always reaches someone: the asker has a
// minute to run any command of its own, and when it did not, the item is free, whoever takes it
// gets the question and the answer, and the assistant is told at once, in plain words.
describe('an answer nobody read', () => {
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

  // The assistant's wait, looking every 5 s from `from` to `to`; the unheard wakes with when each came.
  const watch = (from: number, to: number, each?: () => void) => {
    const wait = startAssistantWait(() => new Date(from - 1000).toISOString());
    const wakes: { at: number; wake: AssistantWake }[] = [];
    for (clock = from; clock <= to; clock += 5000) {
      each?.();
      const wake = assistantWake(project, wait, now, () => true);
      if (wake?.kind === 'unheard') wakes.push({ at: clock, wake });
    }
    return wakes;
  };

  it('is given to anyone, and told to the assistant at once, when the asker ran nothing in a minute', () => {
    clock = at(1, 20);
    answer();
    const answeredAt = clock;
    // Within the minute it is still the asker's: it may be reading it.
    clock = answeredAt + 30_000;
    expect(getItem(project, id, now).lease?.holder).toBe('ana');

    const wakes = watch(answeredAt + 31_000, answeredAt + 4 * 60_000);

    expect(wakes).toHaveLength(1);
    const [woke] = wakes;
    expect((woke?.at ?? 0) - answeredAt).toBeGreaterThanOrEqual(60_000);
    expect((woke?.at ?? 0) - answeredAt).toBeLessThanOrEqual(90_000);
    expect(woke?.wake.items).toEqual([id]);
    expect(woke?.wake.text).toContain(`${id} (board Motor)`);
    expect(woke?.wake.text).toContain('answered');
    expect(woke?.wake.text).toContain('ana');
    // The item is free: the lease is gone, and another agent's next offers it with both words.
    expect(getItem(project, id, now).lease).toBeNull();
    const offered = nextFor(project, 'bea', { collection: 'Motor' }, now);
    expect(JSON.stringify(offered)).toContain(id);
    expect(JSON.stringify(offered)).toContain('Scan every object?');
    expect(JSON.stringify(offered)).toContain('No');
    claimItem(project, { id, actor: bea }, now);
    expect(getItem(project, id, now).lease?.holder).toBe('bea');
  });

  it('is told the same when the person answers minutes later, the asker long quiet', () => {
    clock = at(5, 0);
    answer();
    const answeredAt = clock;

    const wakes = watch(answeredAt + 5000, answeredAt + 3 * 60_000);

    expect(wakes).toHaveLength(1);
    expect((wakes[0]?.at ?? 0) - answeredAt).toBeLessThanOrEqual(90_000);
    expect(getItem(project, id, now).lease).toBeNull();
  });

  it('stays the asker’s when it ran any command of its own within the minute', () => {
    clock = at(1, 20);
    answer();
    const answeredAt = clock;

    const wakes = watch(answeredAt + 5000, answeredAt + 4 * 60_000, () => {
      if (clock === answeredAt + 25_000)
        seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
    });

    expect(wakes).toEqual([]);
    expect(getItem(project, id, now).lease?.holder).toBe('ana');
  });

  it('stays the asker’s while a wait of its own runs', () => {
    clock = at(1, 20);
    const heard = { agent: 'ana', channel: 'cli' as const, waiter: process.pid };
    waitBeat(project.db, heard, now).run();
    answer();
    const answeredAt = clock;

    const wakes = watch(answeredAt + 5000, answeredAt + 2 * 60_000, () => {
      if (clock % 30_000 === 0) waitBeat(project.db, heard, now).run();
    });

    expect(wakes).toEqual([]);
    expect(getItem(project, id, now).lease?.holder).toBe('ana');
  });

  it('is never read by two: an asker that comes back is told, and may not take what another took', () => {
    clock = at(1, 20);
    answer();
    watch(clock + 5000, clock + 2 * 60_000);
    claimItem(project, { id, actor: bea }, now);

    // Back at last: its wait says nothing of an answer another agent has taken.
    seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
    expect(answerWaiting(project, 'ana', now)).toBeUndefined();
    expect(() => claimItem(project, { id, actor: ana }, now)).toThrowError(
      expect.objectContaining({ code: 'lease_held' }),
    );
  });

  it('an asker that comes back to a free item is told what happened and takes it again', () => {
    clock = at(1, 20);
    answer();
    watch(clock + 5000, clock + 2 * 60_000);
    expect(getItem(project, id, now).lease).toBeNull();

    seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
    const back = answerWaiting(project, 'ana', now);
    expect(back?.text).toContain('gave the item back to the queue');
    expect(back?.text).toContain('nobody has taken it yet');
    expect(back?.text).toContain(`otea claim ${id}`);
    claimItem(project, { id, actor: ana }, now);
    expect(getItem(project, id, now).lease?.holder).toBe('ana');
  });
});
