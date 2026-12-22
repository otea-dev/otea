import { describe, expect, it, vi } from 'vitest';
import type { QueuedCapture, Sent } from '../../../offline/capture-queue.ts';
import { leaveReviewNote, type NoteDoors } from './note-queue.ts';

const review = { item: 'CAM-3', text: 'El botón queda tapado' };

function doors(answer: Sent, over: Partial<NoteDoors> = {}) {
  const queued: QueuedCapture[] = [];
  const sent: QueuedCapture[] = [];
  const made: NoteDoors = {
    send: async (capture) => {
      sent.push(capture);
      return answer;
    },
    available: () => true,
    enqueue: async (capture) => {
      queued.push(capture);
      return { ok: true };
    },
    ...over,
  };
  return { made, queued, sent };
}
const where = { id: 'cap-1', project: 'p2', offline: false };

describe('a note left on the phone', () => {
  it('goes at once when the computer answers', async () => {
    const { made, queued } = doors({ kind: 'made', item: 'CAM-3' });
    expect(await leaveReviewNote(review, where, made)).toEqual({ kind: 'sent' });
    expect(queued).toEqual([]);
  });

  it('waits in the queue with no connection, without being sent', async () => {
    const { made, queued, sent } = doors({ kind: 'unheard' });
    expect(await leaveReviewNote(review, { ...where, offline: true }, made)).toEqual({
      kind: 'queued',
    });
    expect(sent).toEqual([]);
    expect(queued).toMatchObject([{ id: 'cap-1', project: 'p2', review }]);
  });

  it('waits under the same id when the send was not heard, so it is one note', async () => {
    const { made, queued, sent } = doors({ kind: 'unheard' });
    expect(await leaveReviewNote(review, where, made)).toEqual({ kind: 'queued' });
    expect(queued[0]?.id).toBe(sent[0]?.id);
  });

  it('keeps the words where there is no queue, and never says it was left', async () => {
    const { made } = doors({ kind: 'unheard' }, { available: () => false });
    expect(await leaveReviewNote(review, where, made)).toMatchObject({ kind: 'failed' });
    expect(await leaveReviewNote(review, { ...where, offline: true }, made)).toMatchObject({
      kind: 'failed',
    });
  });

  it('says the refusal of the server in its words, and a full queue as full', async () => {
    const refused = doors({ kind: 'refused', message: 'closed' });
    expect(await leaveReviewNote(review, where, refused.made)).toEqual({
      kind: 'refused',
      message: 'closed',
    });
    const enqueue = vi.fn(async () => ({ ok: false as const, reason: 'full' as const }));
    const full = doors({ kind: 'unheard' }, { enqueue });
    expect(await leaveReviewNote(review, where, full.made)).toEqual({
      kind: 'failed',
      why: 'full',
    });
  });
});
