import {
  type QueuedCapture,
  type QueuedReview,
  type Sender,
  sendWith,
} from '../../../offline/capture-queue.ts';
import { enqueue, type Queued, queueAvailable } from '../../../offline/queue-store.ts';

// Leaving a note of a review from the phone: sent at once when the computer answers, else kept in the
// phone's own queue (the one captures wait in) under the same id, so it is left once however often it
// is sent. Nothing is said to be left that is not.

export type NoteDoors = {
  send: Sender;
  available: () => boolean;
  enqueue: (capture: QueuedCapture) => Promise<Queued>;
};

export type NoteLeft =
  | { kind: 'sent' }
  | { kind: 'queued' }
  | { kind: 'refused'; message: string; code?: string }
  // Not sent and not kept: the words stay in the box.
  | { kind: 'failed'; why: 'unheard' | 'full' };

const doorsOfThisPage: NoteDoors = {
  send: (capture) => sendWith(fetch.bind(globalThis))(capture),
  available: queueAvailable,
  enqueue,
};

export async function leaveReviewNote(
  review: QueuedReview,
  at: { id: string; project: string | undefined; offline: boolean },
  doors: NoteDoors = doorsOfThisPage,
): Promise<NoteLeft> {
  const capture: QueuedCapture = {
    id: at.id,
    at: Date.now(),
    ...(at.project ? { project: at.project } : {}),
    board: '',
    type: '',
    fields: {},
    review,
  };
  // `tried`: a send of it was started, so the computer may have it.
  const keep = async (tried?: true): Promise<NoteLeft> => {
    if (!doors.available()) return { kind: 'failed', why: 'unheard' };
    const kept = await doors.enqueue(tried ? { ...capture, tried } : capture);
    if (kept.ok) return { kind: 'queued' };
    return { kind: 'failed', why: kept.reason === 'full' ? 'full' : 'unheard' };
  };
  if (at.offline && doors.available()) return keep();
  // Sent at once without the hand-in read: the computer puts it where it stands now, as the person
  // sees it. Kept for later it says it could not tell, and lands nowhere unasked.
  const { on, ...unread } = review;
  const sent = await doors.send(on === null ? { ...capture, review: unread } : capture);
  if (sent.kind === 'made') return { kind: 'sent' };
  if (sent.kind === 'refused')
    return {
      kind: 'refused',
      message: sent.message,
      ...(sent.code === undefined ? {} : { code: sent.code }),
    };
  return keep(true);
}
