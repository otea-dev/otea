import { describe, expect, it } from 'vitest';
import {
  discardNote,
  flush,
  isWithdrawing,
  moveNote,
  type NoteStamp,
  type QueuedCapture,
  type QueueStore,
  rewriteNote,
  type Sent,
} from './capture-queue.ts';

// A note in the phone's queue, whatever state it is in when something happens to it, ends once: on
// the computer as last written, or kept here and visible, or discarded by the person.

const FIRST: NoteStamp = { round: 2, handoff: 'todo:9', phase: 'review' };
const NEXT: NoteStamp = { round: 3, handoff: 'todo:9', phase: 'review' };

function memory() {
  const map = new Map<string, QueuedCapture>();
  const store: QueueStore = {
    all: async () => [...map.values()].map((c) => structuredClone(c)),
    put: async (c) => void map.set(c.id, structuredClone(c)),
    remove: async (id) => void map.delete(id),
  };
  return { store, map };
}

// The computer's rules for a note sent with its writing number (src/server/note-once.ts, held by
// src/server/review-replay.test.ts).
function computer() {
  const notes = new Map<string, string>();
  const seen = new Map<string, { rev: number; withdrawn?: true }>();
  const state = { now: FIRST as NoteStamp, down: false, lose: false, refuse: false };
  const take = (c: QueuedCapture): Sent => {
    const review = c.review as NonNullable<QueuedCapture['review']>;
    const rev = c.rev ?? 1;
    const was = seen.get(c.id);
    if (was && (rev <= was.rev || was.withdrawn)) return { kind: 'made', item: review.item };
    // A review comment stays changeable only while its review is the one open.
    const stale = state.refuse || JSON.stringify(review.on) !== JSON.stringify(state.now);
    if ((notes.has(c.id) || !review.withdraw) && stale)
      return { kind: 'refused', message: 'moved', code: 'hand_in_moved' };
    if (review.withdraw) notes.delete(c.id);
    else notes.set(c.id, review.text);
    seen.set(c.id, { rev, ...(review.withdraw ? { withdrawn: true as const } : {}) });
    return { kind: 'made', item: review.item };
  };
  const send = async (c: QueuedCapture): Promise<Sent> => {
    if (state.down) return { kind: 'unheard' };
    const answer = take(c);
    if (!state.lose) return answer;
    state.lose = false;
    return { kind: 'unheard' };
  };
  return { send, notes, state };
}

type World = {
  store: QueueStore;
  map: Map<string, QueuedCapture>;
  pc: ReturnType<typeof computer>;
  // The capture as the screen last drew it: what the person presses on.
  row: QueuedCapture;
  words: string;
  discarded: boolean;
};

const written = (): QueuedCapture => ({
  id: 'cap-1',
  at: 1,
  board: '',
  type: '',
  fields: {},
  review: { item: 'CAM-3', text: 'primera', on: FIRST },
});

const STATES: Record<
  string,
  (w: World) => Promise<((event: () => Promise<void>) => Promise<void>) | void>
> = {
  'never sent': async () => undefined,
  // The event happens while its send is on the way.
  'being sent': async (w) => async (event) => {
    let happened = false;
    await flush(w.store, async (c) => {
      const answer = await w.pc.send(c);
      if (!happened) {
        happened = true;
        await event();
      }
      return answer;
    });
  },
  'sent, its answer lost': async (w) => {
    w.pc.state.lose = true;
    await flush(w.store, w.pc.send);
  },
  'sent and gone from the queue': async (w) => {
    await flush(w.store, w.pc.send);
  },
  'refused as the round moved': async (w) => {
    w.pc.state.now = NEXT;
    await flush(w.store, w.pc.send);
    w.row = (await w.store.all())[0] as QueuedCapture;
  },
};

const EVENTS: Record<string, (w: World) => Promise<void>> = {
  'the person edits it': async (w) => {
    w.words = 'segunda';
    await rewriteNote(w.store, w.row, w.words);
  },
  'the person discards it': async (w) => {
    w.discarded = true;
    await discardNote(w.store, w.row);
  },
  'the connection comes back': async (w) => {
    w.pc.state.down = false;
    await flush(w.store, w.pc.send);
  },
  'the computer refuses it': async (w) => {
    w.pc.state.refuse = true;
    await flush(w.store, w.pc.send);
  },
  'the round moves': async (w) => {
    w.pc.state.now = NEXT;
    await flush(w.store, w.pc.send);
  },
  // Nothing of the page is left: what stands is what was stored.
  'the page is closed': async () => undefined,
};

async function invariant(w: World) {
  const kept = await w.store.all();
  const visible = kept.filter((c) => !isWithdrawing(c));
  const onItsWay = kept.length > visible.length;
  const there = [...w.pc.notes.values()];
  expect(there.length, 'left once').toBeLessThanOrEqual(1);
  if (w.discarded) {
    // On its way to be taken back, gone, or said plainly to be on the computer still.
    if (onItsWay) return;
    if (there.length === 0) expect(visible).toEqual([]);
    else expect(visible).toMatchObject([{ review: { withdraw: true } }]);
    return;
  }
  if (there[0] === w.words && kept.length === 0) return;
  expect(visible.map((c) => c.review?.text)).toEqual([w.words]);
}

describe('a queued note ends once', () => {
  for (const [state, reach] of Object.entries(STATES))
    for (const [event, happen] of Object.entries(EVENTS))
      it(`${state}, ${event}`, async () => {
        const { store, map } = memory();
        const row = written();
        await store.put(row);
        const w: World = {
          store,
          map,
          pc: computer(),
          row,
          words: 'primera',
          discarded: false,
        };
        const during = await reach(w);
        if (during) await during(() => happen(w));
        else await happen(w);
        await invariant(w);
        // And once the computer answers, however many times it is tried.
        w.pc.state.down = false;
        await flush(w.store, w.pc.send);
        await flush(w.store, w.pc.send);
        await invariant(w);
        // Nothing is left on its way for good.
        expect((await w.store.all()).filter(isWithdrawing)).toEqual([]);
      });

  it('is put in the round on the screen when the person says so, and left there once', async () => {
    const { store } = memory();
    const pc = computer();
    await store.put(written());
    pc.state.now = NEXT;
    await flush(store, pc.send);
    const [refused] = await store.all();
    expect(refused).toMatchObject({ why: 'hand_in_moved', review: { text: 'primera' } });

    await moveNote(store, refused as QueuedCapture, NEXT);
    await flush(store, pc.send);

    expect([...pc.notes.values()]).toEqual(['primera']);
    expect(await store.all()).toEqual([]);
  });
});
