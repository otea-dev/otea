import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BANDEJA_LEASE_MS } from '../core/bandeja.ts';
import { assistantWake, declareAssistant, startAssistantWait } from './assistant.ts';
import { assistantWaiting } from './assistant-waiting.ts';
import {
  answerBandeja,
  askOnBandeja,
  captureToBandeja,
  closeBandeja,
  fileBandeja,
  keepHeldEntries,
  listBandeja,
  reopenBandeja,
  requireEntry,
  takeBandeja,
  takeNextBandeja,
} from './bandeja.ts';
import { addCollection } from './collections.ts';
import { createItem } from './items.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf } from './testing.ts';

// The Bandeja when no refiner is there (field study 3, S4/S5): a note taken for a refiner that
// never shows must come back to the assistant, a duplicate must be closable, and one refiner takes
// the notes in turn instead of one launched per note.
const T0 = Date.parse('2026-11-26T10:00:00.000Z');
const clock = (offsetMs: number) => () => new Date(T0 + offsetMs).toISOString();
const MIN = 60_000;

describe('the Bandeja without a refiner session', () => {
  let root: string;
  let project: Project;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-bandeja-keep-'));
    project = projectOf(root, memoryContext());
    addCollection(project, { name: 'tasks' });
    declareAssistant(project.db, 'sol', clock(0));
  });

  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  const capture = (text: string, at = 1000) => captureToBandeja(project, { text }, clock(at)).entry;
  const wake = (at: number) => assistantWake(project, startAssistantWait(clock(at)), clock(at));

  describe('a note the refiner holds', () => {
    it('is kept for the whole lease by any call of the refiner, and the assistant hears nothing meanwhile', () => {
      capture('an idea');
      takeBandeja(project, { id: 1, agent: 'sol-refiner' }, clock(1000));

      keepHeldEntries(project, 'sol-refiner', clock(MIN));

      expect(requireEntry(project, 1, clock(MIN)).claimUntil).toBe(
        new Date(T0 + MIN + BANDEJA_LEASE_MS).toISOString(),
      );
      expect(wake(MIN + BANDEJA_LEASE_MS - 1)).toBeUndefined();
    });

    it('lets the assistant refine it itself once the lease ran out', () => {
      capture('an idea');
      takeBandeja(project, { id: 1, agent: 'sol-refiner' }, clock(1000));

      const late = 1000 + BANDEJA_LEASE_MS;
      const mine = takeBandeja(project, { id: 1, agent: 'sol' }, clock(late));

      expect(mine.entry).toMatchObject({ state: 'refining', claimedBy: 'sol' });
    });
  });

  describe('one refiner for the whole Bandeja', () => {
    it('takes the oldest note nobody holds, one after another', () => {
      capture('first', 1000);
      capture('second', 2000);

      const one = takeNextBandeja(project, { agent: 'lia' }, clock(3000));
      expect(one?.entry).toMatchObject({ ref: 'B-1', claimedBy: 'lia' });
      // It still holds the first: that one comes back to it, not a second.
      expect(takeNextBandeja(project, { agent: 'lia' }, clock(3500))?.entry.ref).toBe('B-1');

      askOnBandeja(
        project,
        { id: 1, agent: 'lia', text: 'Which?', options: ['a', 'b'] },
        clock(4000),
      );
      const two = takeNextBandeja(project, { agent: 'lia' }, clock(5000));
      expect(two?.entry).toMatchObject({ ref: 'B-2', claimedBy: 'lia' });
    });

    it('takes a note again once the person answered its question, and nothing while none waits', () => {
      capture('make it better');
      takeNextBandeja(project, { agent: 'lia' }, clock(2000));
      askOnBandeja(
        project,
        { id: 1, agent: 'lia', text: 'Better how?', options: ['Faster', 'Prettier'] },
        clock(3000),
      );
      // Asked and not answered: nothing waits for it.
      expect(takeNextBandeja(project, { agent: 'lia' }, clock(4000))).toBeUndefined();

      // The person taps an option: the note waits again, and the refiner gets it back with the
      // answer, ahead of a note that came in meanwhile.
      capture('a newer note', 4500);
      answerBandeja(project, { id: 1, question: 1, option: 2 }, clock(5000));
      const back = takeNextBandeja(project, { agent: 'lia' }, clock(6000));
      expect(back?.entry).toMatchObject({ ref: 'B-1', state: 'refining', claimedBy: 'lia' });
      expect(back?.entry.questions[0]?.answer).toMatchObject({ text: 'Prettier', mode: 'option' });
      expect(takeNextBandeja(project, { agent: 'lia' }, clock(6500))?.entry.ref).toBe('B-1');
    });

    it('never takes a note another refiner holds, nor a closed or filed one', () => {
      capture('held', 1000);
      capture('free', 1100);
      takeBandeja(project, { id: 1, agent: 'max' }, clock(1200));

      const next = takeNextBandeja(project, { agent: 'lia' }, clock(1300));
      expect(next?.entry.ref).toBe('B-2');
      expect(takeNextBandeja(project, { agent: 'sol' }, clock(1400))).toBeUndefined();
    });
  });

  describe('closing a note', () => {
    it('is the assistant’s or the holder’s, with a reason, and ends the wait', () => {
      capture('a duplicate of CAM-1');

      expect(() =>
        closeBandeja(project, { id: 1, agent: 'lia', reason: 'dup' }, clock(2000)),
      ).toThrow(/assistant/);
      expect(() =>
        closeBandeja(project, { id: 1, agent: 'sol', reason: ' ' }, clock(2000)),
      ).toThrow(/reason/);

      const closed = closeBandeja(
        project,
        { id: 1, agent: 'sol', reason: 'the same as CAM-1' },
        clock(2000),
      );

      expect(closed).toMatchObject({
        state: 'closed',
        closeReason: 'the same as CAM-1',
        closedBy: 'sol',
      });
      expect(wake(3000)).toBeUndefined();
      expect(assistantWaiting(project.db).count).toBe(0);
      expect(listBandeja(project, {}, clock(3000))).toEqual([]);
      expect(listBandeja(project, { filed: 10 }, clock(3000))).toEqual([
        expect.objectContaining({ ref: 'B-1', state: 'closed' }),
      ]);
      expect(() => takeBandeja(project, { id: 1, agent: 'lia' }, clock(4000))).toThrow(/closed/);
    });

    it('is refused while a question waits for the person: it is closed after they answer', () => {
      capture('make it better');
      takeBandeja(project, { id: 1, agent: 'lia' }, clock(1500));
      askOnBandeja(
        project,
        { id: 1, agent: 'lia', text: 'Better how?', options: ['Faster', 'Prettier'] },
        clock(1600),
      );

      expect(() =>
        closeBandeja(project, { id: 1, agent: 'sol', reason: 'dup' }, clock(2000)),
      ).toThrow(/waits for the person's answer to «Better how\?»/);
      expect(requireEntry(project, 1, clock(2000)).state).toBe('asking');

      answerBandeja(project, { id: 1, question: 1, option: 1 }, clock(3000));
      expect(closeBandeja(project, { id: 1, agent: 'sol', reason: 'dup' }, clock(4000)).state).toBe(
        'closed',
      );
    });

    it('lets the refiner that holds it close it, and frees its hold', () => {
      capture('nothing to do');
      takeBandeja(project, { id: 1, agent: 'lia' }, clock(1500));

      const closed = closeBandeja(
        project,
        { id: 1, agent: 'lia', reason: 'not a task' },
        clock(2000),
      );

      expect(closed).toMatchObject({ state: 'closed', claimedBy: null });
    });

    it('is refused for a note already filed under an item', () => {
      capture('make it');
      takeBandeja(project, { id: 1, agent: 'lia' }, clock(1500));
      const item = createItem(project, {
        collection: 'tasks',
        title: 'Made',
        fields: { description: 'What I want: it. How I check it: so.' },
        actor: { kind: 'agent', name: 'lia' },
      });
      fileBandeja(project, { id: 1, agent: 'lia', item: item.id }, clock(1700));

      expect(() =>
        closeBandeja(project, { id: 1, agent: 'sol', reason: 'dup' }, clock(2000)),
      ).toThrow(/filed already/);
    });

    it('is reopened by the person: it waits for the assistant again', () => {
      capture('a duplicate of CAM-1');
      closeBandeja(project, { id: 1, agent: 'sol', reason: 'the same as CAM-1' }, clock(2000));

      const reopened = reopenBandeja(project, { id: 1 }, clock(3000));

      expect(reopened).toMatchObject({ state: 'waiting', closeReason: null, closedBy: null });
      expect(wake(4000)).toMatchObject({ kind: 'note_item', ref: 'B-1' });
      expect(() => reopenBandeja(project, { id: 1 }, clock(5000))).toThrow(/not closed/);
    });
  });
});
