import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueuedCapture } from '../../offline/capture-queue.ts';
import { editMarks, marksKey } from '../../offline/marks-queue.ts';
import { discard, enqueue } from '../../offline/queue-store.ts';
import { changeDrafts, forgetDrafts, forgetDraftsForTests, unsentIn } from './unsent.ts';

const kept = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../../offline/idb-queue.ts', () => ({
  hasIndexedDb: () => true,
  idbQueue: {
    all: async () => [...kept.values()],
    put: async (capture: { id: string }) => void kept.set(capture.id, capture),
    remove: async (id: string) => void kept.delete(id),
  },
}));
vi.mock('../../offline/register.ts', () => ({
  here: () => undefined,
  offlineCapable: () => true,
  askBackgroundSync: async () => undefined,
}));

const note = (id: string, item: string, project: string, refused?: string): QueuedCapture => ({
  id,
  at: 1,
  board: '',
  type: '',
  fields: {},
  review: { item, text: id },
  project,
  ...(refused ? { refused } : {}),
});

afterEach(async () => {
  forgetDraftsForTests();
  for (const id of [...kept.keys()]) await discard(id);
});

describe('what a review holds that no send took', () => {
  it('counts the notes and the verdicts still waiting on the phone', async () => {
    await enqueue(note('waiting', 'CAM-3', 'p1'));
    editMarks(marksKey('p1', 'CAM-3'), (waiting) =>
      waiting.set(3, { verdict: 'fix', round: 2, held: true }),
    );

    expect(unsentIn('p1', 'CAM-3')).toMatchObject({ waiting: 1, verdicts: 1 });
    expect(unsentIn('p1', 'CAM-4')).toMatchObject({ waiting: 0, verdicts: 0 });
  });

  it('counts the words typed and the notes refused, of this item in this project only', async () => {
    changeDrafts('p1', 'CAM-3', (d) => {
      d.set('a', { text: 'half a sentence' });
      d.set('b', { text: '   ' });
    });
    changeDrafts('p2', 'CAM-3', (d) => d.set('c', { text: 'another project' }));
    await enqueue(note('refused', 'CAM-3', 'p1', 'no'));
    await enqueue(note('waiting', 'CAM-3', 'p1'));
    await enqueue(note('other-item', 'CAM-4', 'p1', 'no'));
    await enqueue(note('other-project', 'CAM-3', 'p2', 'no'));

    expect(unsentIn('p1', 'CAM-3')).toMatchObject({ drafts: 1, refused: 1 });
    forgetDrafts('p1', 'CAM-3');
    expect(unsentIn('p1', 'CAM-3')).toMatchObject({ drafts: 0, refused: 1 });
    expect(unsentIn('p2', 'CAM-3')).toMatchObject({ drafts: 1, refused: 1 });
  });
});
