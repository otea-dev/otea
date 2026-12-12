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
import { createItem, getItem } from './items.ts';
import { claimItem } from './leases.ts';
import { approveItem, handoffItem, nextFor } from './next.ts';
import { pendingOf, pendingText } from './pending.ts';
import { seeAgent, waitBeat } from './presence.ts';
import type { Project } from './project.ts';
import { askQuestion } from './questions.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';
import { CLAIM_GRACE_MS } from './wake-hearing.ts';

const you = { kind: 'human' as const, name: 'human' };
const motorw = { kind: 'agent' as const, name: 'motorw' };
const tienda = { kind: 'agent' as const, name: 'tienda' };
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

  // The assistant's wait from 23:20, looking every 5 s; the person approves at 23:32:24; another
  // agent ('tienda') waits (for a board, or any board with null) and beats once a minute. Goes on
  // until `seconds` after the approval and returns every unheard wake and when it came.
  const run = (
    listensFor?: string | null,
    { seconds = 15 * 60, onTick }: { seconds?: number; onTick?: (afterMs: number) => void } = {},
  ) => {
    clock = at(23, 20);
    const wait = startAssistantWait(now);
    let approved = false;
    const wakes: { after: number; wake: AssistantWake }[] = [];
    const approveAt = at(23, 32, 24);
    for (; clock <= approveAt + seconds * 1000; clock += 5000) {
      if (!approved && clock >= approveAt) {
        approveItem(project, { id, actor: you, channel: 'ui' }, now);
        approved = true;
      }
      if (listensFor !== undefined && clock % 60_000 === 0) {
        const heard = { agent: 'tienda', channel: 'cli' as const, waiter: 202 };
        waitBeat(project.db, heard, now, true, listensFor ?? undefined).run();
      }
      if (approved) onTick?.(clock - approveAt);
      const wake = assistantWake(project, wait, now, () => true);
      if (wake?.kind === 'unheard') wakes.push({ after: clock - approveAt, wake });
    }
    return wakes;
  };

  it('wakes the assistant within seconds, naming the item and the board, and once', () => {
    const wakes = run(undefined, { seconds: 300 });

    expect(wakes).toHaveLength(1);
    expect(wakes[0]?.after).toBeLessThanOrEqual(15_000);
    expect(wakes[0]?.wake.items).toEqual([id]);
    expect(wakes[0]?.wake.text).toContain(`${id} (board Motor)`);
    expect(wakes[0]?.wake.text).toContain('otea prompt --role worker --board Motor');
  });

  it('wakes it although a worker of another board waits and beats every minute', () => {
    const [woke] = run('Tienda', { seconds: 60 });

    expect(woke?.after).toBeLessThanOrEqual(15_000);
    expect(woke?.wake.items).toEqual([id]);
  });

  // A worker waiting for the board is woken by the approval and counts as coming: it has a moment to
  // claim; if it did not, the assistant is told, once.
  describe('with a worker waiting for the board', () => {
    it('gives it time to claim, and says it did not once it had', () => {
      const wakes = run('Motor', { seconds: 300 });

      expect(wakes).toHaveLength(1);
      expect(wakes[0]?.after).toBeGreaterThanOrEqual(CLAIM_GRACE_MS);
      expect(wakes[0]?.after).toBeLessThanOrEqual(CLAIM_GRACE_MS + 30_000);
      expect(wakes[0]?.wake.text).toContain('tienda waited for it and did not claim it');
    });

    it('is no wake at all when it claims in time', () => {
      const wakes = run('Motor', {
        seconds: 300,
        onTick: (after) => {
          if (after >= 20_000 && getItem(project, id).lease === null)
            claimItem(project, { id, actor: tienda }, now);
        },
      });

      expect(wakes).toEqual([]);
    });

    it('hears the board whatever way its name was typed (--collection motor)', () => {
      expect(run('motor', { seconds: 60 })).toEqual([]);
    });

    it('is the same for a worker waiting for any board, and the record says who', () => {
      const wakes = run(null, { seconds: 60 });

      expect(wakes).toEqual([]);
      expect(selectWakeHolds(project.db)).toEqual([
        expect.objectContaining({ item: id, why: 'tienda waits for any board' }),
      ]);
    });

    it('is told to the assistant in `otea pending` only once the hold is past the grace and still current', () => {
      let early = '';
      run('Motor', {
        seconds: 4 * 60,
        onTick: (after) => {
          if (after > 55_000 && after <= 60_000)
            early = pendingText(pendingOf(project, now, { held: true }));
        },
      });
      expect(early).not.toContain('tienda waits for board Motor');

      // Two minutes on, still unclaimed, the scan still finds it.
      const late = pendingText(pendingOf(project, now, { held: true }));
      expect(late).toContain(`${id} (tienda waits for board Motor)`);
      // Never on the desk's or the phone's reading, only the assistant's.
      expect(pendingText(pendingOf(project, now))).not.toContain('tienda waits for board Motor');
      // And not once the scan stopped finding it.
      clock += 10 * 60_000;
      expect(pendingText(pendingOf(project, now, { held: true }))).not.toContain(
        'tienda waits for board Motor',
      );
    });
  });

  describe('a waiter the item would not wake does not count as hearing it', () => {
    it('one waiting for the person’s turn (wait --turn human) is no listener for agent work', () => {
      const wakes = run(undefined, {
        seconds: 60,
        onTick: (after) => {
          if (after % 30_000 === 0) {
            const heard = { agent: 'tienda', channel: 'cli' as const, waiter: 202 };
            waitBeat(project.db, heard, now, true, undefined, 'human').run();
          }
        },
      });

      expect(wakes).toHaveLength(1);
    });

    it('one whose own question waits and that the item was already free for does not either', () => {
      const second = board();
      second.name = 'Tienda';
      publishAs(project, second, 'btie', now);
      const other = createItem(
        project,
        { collection: 'Tienda', title: 'Otra', fields: { fdesc: 'y' }, actor: you },
        now,
      ).id;
      // The approval comes first, then it asks (its board is another one: Motor is tended by no
      // worker): work already free when it asked does not wake it.
      let asked = false;
      const wakes = run(null, {
        seconds: 60,
        onTick: () => {
          if (asked) return;
          asked = true;
          claimItem(project, { id: other, actor: tienda }, now);
          askQuestion(project, { id: other, actor: tienda, channel: 'cli', text: '¿Cómo?' }, now);
        },
      });

      expect(wakes.map(({ wake }) => wake.items)).toEqual([[id]]);
    });

    it('one whose filter leaves the item out (it was offered to another agent a moment ago)', () => {
      let offered = false;
      const wakes = run(null, {
        seconds: 60,
        onTick: () => {
          if (offered) return;
          offered = true;
          nextFor(project, 'motorw', {}, now);
        },
      });

      expect(wakes).toHaveLength(1);
      expect(wakes[0]?.after).toBeLessThanOrEqual(15_000);
    });
  });

  it('keeps no record of an item that is not held back any more', () => {
    run('Motor', { seconds: 60 });
    expect(selectWakeHolds(project.db)).toHaveLength(1);

    claimItem(project, { id, actor: motorw }, now);
    handoffItem(project, { id, actor: motorw, channel: 'cli' }, now);
    // The landing notice comes first: the assistant is returned it, tells the person, then looks again.
    for (let n = 0; n < 6; n++) assistantWake(project, startAssistantWait(now), now, () => true);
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
