// The captures made while the PC did not answer (the installed app over HTTPS): kept on the phone,
// photo included, and sent, in the order they were made, once the PC answers again. Each one keeps
// the id it was given when it was made and sends it as its Idempotency-Key, so a send that reached
// the PC but never came back cannot make a second item when it is sent again.
//
// Pure over a store and a sender: IndexedDB and fetch in the page and the service worker
// (idb-queue.ts, sendCapture), maps and fakes in the tests. Nothing in here is ever dropped but by
// a send the PC took, or by the person (Descartar).

import type { MarksInput } from '../../../src/core/marks.ts';
import { SURFACE_HEADER } from '../../../src/core/surface.ts';
import type { NoteAnchorInput } from '../api.ts';
import { apiUrl } from '../base.ts';
import { PROJECT } from './sw-routes.ts';

export type QueuedPhoto = {
  name: string;
  type: string;
  bytes: ArrayBuffer;
  role: string;
  // The part it goes to, when the board has several that take a photo.
  module?: string;
  marks?: MarksInput;
};

// A file that came with a quick note, with what was marked on it.
export type QueuedFile = { name: string; type: string; bytes: ArrayBuffer; marks?: MarksInput };

// A quick note (Nuevo ítem · Nota rápida): free text and files, sent to the Bandeja instead of
// being created on a board. Its board, type and fields are empty.
export type QueuedNote = { text: string; files: QueuedFile[] };

// The hand-in a note was written on, and whether it was a comment of its review or a note to the
// agent at work: the PC leaves it on that one only (src/app/notes.ts).
export type NoteStamp = { round: number; handoff: string; phase: 'review' | 'work' };

// A note left in a review on the phone: on an item, and on a place of one of its files. Its board,
// type and fields are empty too. `on` is null when the hand-in had not been read, so the PC never
// takes it unasked; `withdraw` is a note the person discarded that may have reached the PC.
export type QueuedReview = {
  item: string;
  text: string;
  anchor?: NoteAnchorInput;
  on?: NoteStamp | null;
  withdraw?: true;
};

export type QueuedCapture = {
  // Made on the phone; the Idempotency-Key of every send.
  id: string;
  // When it was captured (ms since the epoch): the queue sends the oldest first.
  at: number;
  board: string;
  type: string;
  fields: Record<string, string>;
  note?: QueuedNote;
  review?: QueuedReview;
  photo?: QueuedPhoto;
  // The project it was made for (its identity id): the PC refuses it when another project answers
  // on this address now.
  project?: string;
  // The PC took the send but refused the item (a board that changed meanwhile): why, in its words.
  // It stays until the person discards it.
  refused?: string;
  // The code of that refusal, for the page to word it.
  why?: string;
  // A review note's writing: 1, and one more each time the person changes or takes back its words.
  rev?: number;
  // A review note a send of which was started: the PC may have it.
  tried?: true;
};

export type QueueStore = {
  all(): Promise<QueuedCapture[]>;
  put(capture: QueuedCapture): Promise<void>;
  remove(id: string): Promise<void>;
};

// What one send came to: made (or made before: the same id), refused for good, or not heard.
export type Sent =
  | { kind: 'made'; item: string }
  | { kind: 'refused'; message: string; code?: string }
  | { kind: 'unheard' };

export type Sender = (capture: QueuedCapture) => Promise<Sent>;

// How much the queue keeps at most, photos included: past it a capture is not queued, and the
// sheet says so instead of losing it silently.
export const QUEUE_MAX_MB = 100;
export const QUEUE_MAX_BYTES = QUEUE_MAX_MB * 1024 * 1024;

export function sizeOf(capture: QueuedCapture): number {
  const note = capture.note;
  const noted = note
    ? note.text.length + note.files.reduce((n, f) => n + f.bytes.byteLength, 0)
    : 0;
  const reviewed = capture.review ? JSON.stringify(capture.review).length : 0;
  return (
    (capture.photo?.bytes.byteLength ?? 0) +
    JSON.stringify(capture.fields).length +
    noted +
    reviewed
  );
}

const firstLine = (text: string) => {
  const line = (text.trim().split(/\r?\n/)[0] ?? '').trim();
  return line.length <= 80 ? line : `${line.slice(0, 79).trimEnd()}…`;
};

// What names a capture to the person: an item's title, or a note's first line (or its files).
export function titleOf(capture: QueuedCapture): string {
  if (capture.review) return firstLine(capture.review.text);
  if (!capture.note) return capture.fields.title ?? '';
  const line = firstLine(capture.note.text);
  return line !== '' ? line : capture.note.files.map((file) => file.name).join(', ');
}

export function fits(queued: readonly QueuedCapture[], next: QueuedCapture): boolean {
  const used = queued.reduce((sum, capture) => sum + sizeOf(capture), 0);
  return used + sizeOf(next) <= QUEUE_MAX_BYTES;
}

// The ones still to send, oldest first; refused ones wait for the person instead.
export function pending(queued: readonly QueuedCapture[]): QueuedCapture[] {
  return queued.filter((capture) => capture.refused === undefined).sort((a, b) => a.at - b.at);
}

// One change of the queue at a time, the page's and the worker's: what was read is what is
// written over.
let tail: Promise<unknown> = Promise.resolve();
function locked<T>(run: () => Promise<T>): Promise<T> {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (locks) return locks.request('otea-capture-queue', run) as Promise<T>;
  const next = tail.then(run, run);
  tail = next.catch(() => undefined);
  return next;
}

const revOf = (capture: QueuedCapture) => capture.rev ?? 1;
const find = async (store: QueueStore, id: string) => (await store.all()).find((c) => c.id === id);

// A note the person discarded, on its way to be taken back: no longer shown.
export const isWithdrawing = (capture: QueuedCapture): boolean =>
  !!capture.review?.withdraw && capture.refused === undefined;

// The same note as the person has it now: not refused, and one writing later.
const rewritten = (capture: QueuedCapture, review: QueuedReview): QueuedCapture => {
  const { refused: _refused, why: _why, ...rest } = capture;
  return { ...rest, review, rev: revOf(capture) + 1 };
};

// Other words for a queued note. `seen` is the note as the screen drew it: one that went meanwhile
// is queued again under its id, and the PC changes the note it made of it.
export function rewriteNote(store: QueueStore, seen: QueuedCapture, text: string): Promise<void> {
  return locked(async () => {
    const now = (await find(store, seen.id)) ?? { ...seen, tried: true as const };
    if (now.review) await store.put(rewritten(now, { ...now.review, text }));
  });
}

// The person discards a note. One no send of which reached the PC just goes; one that may be there
// is taken back there; one the PC would not take back goes from here once the person has read so.
export function discardNote(store: QueueStore, seen: QueuedCapture): Promise<void> {
  return locked(async () => {
    const now = (await find(store, seen.id)) ?? { ...seen, tried: true as const };
    const refused = now.refused !== undefined;
    const neverThere = !now.tried || (refused && (revOf(now) === 1 || !!now.review?.withdraw));
    if (!now.review || neverThere) await store.remove(now.id);
    else await store.put(rewritten(now, { ...now.review, withdraw: true }));
  });
}

// A note refused because the hand-in moved, put on the one the person is looking at: a note of its
// own there, and the old one goes only once that one is kept.
export function moveNote(
  store: QueueStore,
  seen: QueuedCapture,
  on: NoteStamp,
  id: string = captureId(),
): Promise<void> {
  return locked(async () => {
    const now = await find(store, seen.id);
    if (!now?.review) return;
    const { refused: _refused, why: _why, tried: _tried, ...rest } = now;
    await store.put({ ...rest, id, rev: 1, review: { ...now.review, on } });
    await store.remove(now.id);
  });
}

export type Flushed = {
  made: { capture: QueuedCapture; item: string }[];
  refused: QueuedCapture[];
  // The PC stopped answering partway: what is left waits for the next try.
  unheard: boolean;
};

// Sends what waits, oldest first, and stops at the first send the PC does not answer. The queue is
// read again before each send and after it: a note changed or discarded meanwhile is never put back
// as it was, and its newer writing goes in the same flush.
export async function flush(store: QueueStore, send: Sender): Promise<Flushed> {
  const out: Flushed = { made: [], refused: [], unheard: false };
  const gone = new Set<string>();
  const writing = (c: QueuedCapture) => `${c.id}:${revOf(c)}`;
  for (;;) {
    const capture = await locked(async () => {
      const next = pending(await store.all()).find((c) => !gone.has(writing(c)));
      if (!next?.review || next.tried) return next;
      const marked = { ...next, tried: true as const };
      await store.put(marked);
      return marked;
    });
    if (!capture) break;
    gone.add(writing(capture));
    let sent: Sent;
    try {
      sent = await send(capture);
    } catch {
      sent = { kind: 'unheard' };
    }
    if (sent.kind === 'unheard') {
      out.unheard = true;
      break;
    }
    const answer = sent;
    await locked(async () => {
      const now = await find(store, capture.id);
      if (!now || revOf(now) !== revOf(capture)) return;
      if (answer.kind === 'made') {
        await store.remove(capture.id);
        if (!capture.review?.withdraw) out.made.push({ capture, item: answer.item });
        return;
      }
      const kept = {
        ...now,
        refused: answer.message,
        ...(answer.code === undefined ? {} : { why: answer.code }),
      };
      await store.put(kept);
      out.refused.push(kept);
    });
  }
  return out;
}

// One flush at a time per page or worker: a second call while one runs gets the same result.
export function serialFlush(run: () => Promise<Flushed>): () => Promise<Flushed> {
  let running: Promise<Flushed> | null = null;
  return () => {
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  };
}

// The request a capture becomes: the same create the sheet sends when the PC answers (a form when
// it has a photo), with its id as the Idempotency-Key.
export function captureRequest(capture: QueuedCapture): { init: RequestInit; url: string } {
  if (capture.review) return reviewRequest(capture, capture.review);
  if (capture.note) return noteRequest(capture, capture.note);
  const payload = { collection: capture.board, type: capture.type, fields: capture.fields };
  const headers: Record<string, string> = {
    accept: 'application/json',
    'idempotency-key': capture.id,
    ...(capture.project ? { [PROJECT]: capture.project } : {}),
  };
  // Sent to the project it was made for, wherever the app is now (the worker has no page).
  const url = capture.project
    ? `/p/${encodeURIComponent(capture.project)}/api/items`
    : apiUrl('/api/items');
  const { photo } = capture;
  if (!photo) {
    return {
      url,
      init: {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      },
    };
  }
  const form = new FormData();
  const place = {
    role: photo.role,
    ...(photo.module === undefined ? {} : { module: photo.module }),
    ...(photo.marks ? { marks: photo.marks } : {}),
  };
  form.append('item', JSON.stringify({ ...payload, evidence: [place] }));
  form.append('file', new Blob([photo.bytes], { type: photo.type }), photo.name);
  return { url, init: { method: 'POST', headers, body: form } };
}

// A review note's request: the item's notes, as the page sends one.
function reviewRequest(
  capture: QueuedCapture,
  review: QueuedReview,
): { init: RequestInit; url: string } {
  const path = `/api/items/${encodeURIComponent(review.item)}/notes`;
  return {
    url: capture.project ? `/p/${encodeURIComponent(capture.project)}${path}` : apiUrl(path),
    init: {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'idempotency-key': capture.id,
        [SURFACE_HEADER]: '1',
        ...(capture.project ? { [PROJECT]: capture.project } : {}),
      },
      body: JSON.stringify({
        text: review.text,
        ...(review.anchor ? { anchor: review.anchor } : {}),
        ...(review.on === undefined ? {} : { on: review.on }),
        ...(review.withdraw ? { withdraw: true } : {}),
        rev: capture.rev ?? 1,
      }),
    },
  };
}

// A quick note's request: the Bandeja's capture route, JSON or, with files, a form.
function noteRequest(capture: QueuedCapture, note: QueuedNote): { init: RequestInit; url: string } {
  const headers: Record<string, string> = {
    accept: 'application/json',
    'idempotency-key': capture.id,
    ...(capture.project ? { [PROJECT]: capture.project } : {}),
  };
  const url = capture.project
    ? `/p/${encodeURIComponent(capture.project)}/api/bandeja`
    : apiUrl('/api/bandeja');
  if (note.files.length === 0) {
    return {
      url,
      init: {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ text: note.text }),
      },
    };
  }
  const form = new FormData();
  const marks = note.files.map((file) => file.marks ?? null);
  form.append(
    'message',
    JSON.stringify({ text: note.text, ...(marks.some(Boolean) ? { marks } : {}) }),
  );
  for (const file of note.files)
    form.append('file', new Blob([file.bytes], { type: file.type }), file.name);
  return { url, init: { method: 'POST', headers, body: form } };
}

// Not heard: no answer, the door's own (nothing behind Tailscale serve), a timeout or too many
// requests, or a phone the PC no longer knows (paired again, it sends then). Anything else the PC
// said is its answer: a refusal kept with its words.
const UNHEARD = new Set([401, 408, 429, 500, 502, 503, 504]);

export function sendWith(fetcher: typeof fetch): Sender {
  return async (capture) => {
    const { url, init } = captureRequest(capture);
    let response: Response;
    try {
      response = await fetcher(url, init);
    } catch {
      return { kind: 'unheard' };
    }
    if (UNHEARD.has(response.status)) return { kind: 'unheard' };
    const body: unknown = await response.json().catch(() => undefined);
    if (response.ok) {
      // A review note answers with the item's thread, not with an id of its own.
      if (capture.review) return { kind: 'made', item: capture.review.item };
      const id = (body as { id?: unknown } | undefined)?.id;
      if (typeof id === 'string') return { kind: 'made', item: id };
      // A note made an entry of the Bandeja, numbered: B-3.
      return capture.note && typeof id === 'number'
        ? { kind: 'made', item: `B-${id}` }
        : { kind: 'unheard' };
    }
    const error = (body as { error?: { message?: unknown; code?: unknown } } | undefined)?.error;
    return {
      kind: 'refused',
      message: typeof error?.message === 'string' ? error.message : `HTTP ${response.status}`,
      ...(typeof error?.code === 'string' ? { code: error.code } : {}),
    };
  };
}

// A new capture's id: random, so two phones (or two tries) never share one. getRandomValues, not
// randomUUID: the local network's plain HTTP has no randomUUID.
type Fill = (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;

export function captureId(fill: Fill = (b) => crypto.getRandomValues(b)): string {
  const bytes = fill(new Uint8Array(16));
  return `cap-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}
