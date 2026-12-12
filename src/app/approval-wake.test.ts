import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { selectWakeHolds } from '../store/assistant.ts';
import {
  type AssistantWake,
  ackAssistantReturns,
  assistantWake,
  declareAssistant,
  startAssistantWait,
} from './assistant.ts';
import { createItem } from './items.ts';
import { claimItem } from './leases.ts';
import { approveItem, handoffItem } from './next.ts';
import { pendingOf, pendingText } from './pending.ts';
import { seeAgent, waitBeat } from './presence.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const motorw = { kind: 'agent' as const, name: 'motorw' };
const at = (hh: number, mm: number, ss = 0) =>
  Date.parse('2026-12-01T00:00:00.000Z') + ((hh * 60 + mm) * 60 + ss) * 1000;

// A board whose next step after the person's review is an agent's.
const board = () => {
  const def = creatures();
  def.name = 'Motor';
  def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};

// Field report 2, point 2: CAM-2 (board Motor) was approved at 23:32:24 with an assistant wait
// running; Motor's worker had handed off at 23:05:52 and was away. By the rules the assistant was
// to hear it after the 2 minute grace, and it had not by 23:37. A worker of ANOTHER board that
// waits for its own board beats every minute, and each beat ended every stretch of unheard work,
// so the grace of Motor's item never ran out.
describe('an approval nobody picks up', () => {
  let project: Project;
  let clock = at(23, 0);
  const now = () => new Date(clock).toISOString();
  let id: string;

  beforeEach(() => {
    clock = at(23, 0);
    const ctx = memoryContext();
    publishAs(ctx, board(), 'bmot', now);
    project = projectOf('/nowhere', ctx);
    declareAssistant(project.db, 'sol', now);
    id = createItem(
      project,
      { collection: 'Motor', title: 'Camera', fields: { fdesc: 'x' }, actor: you },
      now,
    ).id;
    claimItem(project, { id, actor: motorw }, now);
    seeAgent(project.db, { agent: 'motorw', channel: 'cli', call: true }, now);
    clock = at(23, 5, 52);
    handoffItem(project, { id, actor: motorw, channel: 'cli' }, now);
  });

  afterEach(() => project.db.close());

  // The assistant's wait from 23:20, looking every 5 s; the person approves at `approveAt`; another
  // worker waits (for `listensFor`: a board, or any board with null) and beats once a minute.
  const run = (listensFor?: string | null) => {
    clock = at(23, 20);
    const wait = startAssistantWait(now);
    let approved = false;
    let woke: { after: number; wake: AssistantWake } | undefined;
    const approveAt = at(23, 32, 24);
    for (; clock <= at(23, 45); clock += 5000) {
      if (!approved && clock >= approveAt) {
        approveItem(project, { id, actor: you, channel: 'ui' }, now);
        approved = true;
      }
      if (listensFor !== undefined && clock % 60_000 === 0) {
        const heard = { agent: 'tienda', channel: 'cli' as const, waiter: 202 };
        waitBeat(project.db, heard, now, true, listensFor ?? undefined).run();
      }
      const wake = assistantWake(project, wait, now, () => true);
      if (wake?.kind === 'unheard') {
        woke = { after: clock - approveAt, wake };
        break;
      }
    }
    return woke;
  };

  it('wakes the assistant within seconds, naming the item and the board', () => {
    const woke = run();

    expect(woke?.after).toBeLessThanOrEqual(15_000);
    expect(woke?.wake.items).toEqual([id]);
    expect(woke?.wake.text).toContain(`${id} (board Motor)`);
    expect(woke?.wake.text).toContain('otea prompt --role worker --board Motor');
  });

  it('wakes it although a worker of another board waits and beats every minute', () => {
    const woke = run('Tienda');

    expect(woke?.after).toBeLessThanOrEqual(15_000);
    expect(woke?.wake.items).toEqual([id]);
  });

  it('is not woken for a board a worker waits for, and the record says which', () => {
    expect(run('Motor')).toBeUndefined();

    expect(selectWakeHolds(project.db)).toEqual([
      expect.objectContaining({ item: id, why: 'tienda waits for board Motor' }),
    ]);
    // And `otea pending` says it to the assistant, beside the board's queue.
    expect(pendingText(pendingOf(project, now))).toContain(`${id} (tienda waits for board Motor)`);
  });

  it('is not woken while a worker waits for any board, and the record says so', () => {
    expect(run(null)).toBeUndefined();

    expect(selectWakeHolds(project.db)).toEqual([
      expect.objectContaining({ item: id, why: 'tienda waits for any board' }),
    ]);
  });

  it('keeps no record of an item that is not held back any more', () => {
    run('Motor');
    expect(selectWakeHolds(project.db)).toHaveLength(1);

    claimItem(project, { id, actor: motorw }, now);
    handoffItem(project, { id, actor: motorw, channel: 'cli' }, now);
    // The landing notice comes first: the assistant told the person, then looks again.
    ackAssistantReturns(project.db, 'sol', now, [id]);
    assistantWake(
      project,
      startAssistantWait(now),
      () => new Date(clock + 10_000).toISOString(),
      () => true,
    );

    expect(selectWakeHolds(project.db)).toEqual([]);
  });
});
