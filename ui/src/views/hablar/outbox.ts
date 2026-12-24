// The messages of the person's on their way. Each stands in the thread from the press of Enviar,
// drawn from what was sent, and the server's own takes its place (the same row) once it is heard of,
// by the answer of the send or by a read of the conversation. It lives as long as the page, whatever
// view is open. What a reload would lose is also kept on the device: the words until the send ends,
// and the key of one whose answer was not heard until it goes again, so it is never two messages.

import { useSyncExternalStore } from 'react';
import type { Message, MessageContext } from '../../conversation.ts';
import { KEPT_MS } from '../../kept-files.ts';
import type { Left } from '../../live.ts';
import { draftStore, keepDraft, readDraft } from '../detail/note-draft.ts';

export type Outgoing = {
  // The key of the send (attempts.ts), and what names its row from then on.
  key: string;
  project: string;
  place: string;
  // What the row draws until the server's message is heard of.
  message: Message;
  // The box's own words, to give back.
  words: string;
  // The keys of the box's files that went with it.
  files: readonly string[];
  // The newest message the page had when it went: the server's own comes after it. None when the
  // thread was not read yet: no message can be told to be this one by what it says.
  after: number | undefined;
  // The turn being written when it went: it stands below that answer.
  turn?: string | undefined;
  // `arrived`: the server has it under this key, and did not say which message it is.
  state: 'sending' | 'sent' | 'arrived' | 'failed';
  error?: string;
  // Failed with no answer heard: the server may have it.
  unheard?: boolean;
  // The server's message, until a read of the conversation holds it.
  sent?: Message | undefined;
  // Its number, once the server said.
  id?: number | undefined;
};

// What a send is said about, besides its words and files.
export type About = {
  context: MessageContext | null;
  topic?: string | undefined;
  cites?: number | undefined;
};

// What the device keeps of a send.
export type Owed = {
  key: string;
  place: string;
  words: string;
  files: readonly string[];
  // What its files are, with their marks (sendSignature): other ones are another message.
  sig: string;
  about: About;
  after?: number | undefined;
  at: number;
  // When the page sending it last said it is alive; 0 once it said it is leaving.
  beat: number;
  // Its words are back in their box, and the server may have it: the same words and files go again
  // under the same key.
  back?: true | undefined;
};

// A page sending says so this often.
const BEAT_MS = 2_000;
// Silent this long, it is gone: longer than a browser holds back the timers of a hidden page.
const GONE_MS = 70_000;

// A message not heard of yet is numbered after every other: it stands at the foot.
const UNSENT = Number.MAX_SAFE_INTEGER - 1_000_000;
let made = 0;
export const unsentId = (): number => {
  made += 1;
  return UNSENT + made;
};
export const isUnsent = (id: number): boolean => id >= UNSENT;

let all: readonly Outgoing[] = [];
const listeners = new Set<() => void>();

const urlsOf = (entries: readonly Outgoing[]) =>
  new Set(entries.flatMap((each) => each.message.attachments.flatMap(({ url }) => url ?? [])));

function change(next: readonly Outgoing[]): void {
  const held = urlsOf(next);
  const freed = [...urlsOf(all)].filter((url) => !held.has(url));
  all = next;
  for (const url of freed) URL.revokeObjectURL(url);
  for (const tell of listeners) tell();
}

// With no page showing them, those the server has and a read holds are over.
function dropSettled(): void {
  const left = all.filter(
    (each) => !(each.state === 'arrived' || (each.state === 'sent' && each.sent === undefined)),
  );
  if (left.length < all.length) change(left);
}

function subscribe(tell: () => void): () => void {
  listeners.add(tell);
  return () => {
    listeners.delete(tell);
    // A view that gives way to another one is not the page without one.
    if (listeners.size === 0)
      queueMicrotask(() => {
        if (listeners.size === 0) dropSettled();
      });
  };
}

const snapshot = () => all;
export const useOutbox = (): readonly Outgoing[] =>
  useSyncExternalStore(subscribe, snapshot, snapshot);

const keptAt = (project: string) => `otea.sending.${project}`;

function kept(project: string): Owed[] {
  try {
    const list: unknown = JSON.parse(readDraft(draftStore(), keptAt(project)) || '[]');
    return Array.isArray(list) ? (list as Owed[]) : [];
  } catch {
    return [];
  }
}

function keep(project: string, list: readonly Owed[]): void {
  keepDraft(draftStore(), keptAt(project), list.length === 0 ? '' : JSON.stringify(list));
}

const unkeep = (project: string, keys: ReadonlySet<string>) =>
  keep(
    project,
    kept(project).filter((each) => !keys.has(each.key)),
  );

// This page's own sends not ended, said alive (or leaving) on the device, where another page of
// this browser reads it: only what no living page is sending is that page's to take.
function beat(at: number): boolean {
  const mine = all.filter((each) => each.state === 'sending' || each.state === 'failed');
  for (const project of new Set(mine.map((each) => each.project))) {
    const keys = new Set(mine.filter((each) => each.project === project).map(({ key }) => key));
    keep(
      project,
      kept(project).map((each) => (keys.has(each.key) ? { ...each, beat: at } : each)),
    );
  }
  return mine.length > 0;
}

let beating: ReturnType<typeof setInterval> | undefined;
function stopBeating(): void {
  clearInterval(beating);
  beating = undefined;
}
function startBeating(): void {
  beating ??= setInterval(() => {
    if (!beat(Date.now())) stopBeating();
  }, BEAT_MS);
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => beat(0));
  window.addEventListener('pageshow', () => beat(Date.now()));
}

export function sendOff(entry: Omit<Outgoing, 'state'>, send: { sig: string; about: About }): void {
  const { project, place, key, words, files, after } = entry;
  const now = Date.now();
  keep(project, [
    ...kept(project).filter((each) => each.key !== key),
    { key, place, words, files, ...send, after, at: now, beat: now },
  ]);
  change([...all.filter((each) => each.key !== key), { ...entry, state: 'sending' }]);
  startBeating();
}

const update = (key: string, how: Partial<Outgoing>) =>
  change(all.map((each) => (each.key === key ? { ...each, ...how } : each)));

// The send ended well: with the server's message, or with no whole message to draw (its key was
// taken, say).
export function landed(key: string, sent: Message | undefined): void {
  const entry = all.find((each) => each.key === key);
  if (!entry) return;
  unkeep(entry.project, new Set([key]));
  const whole = sent && Array.isArray(sent.attachments) ? sent : undefined;
  update(key, whole ? { state: 'sent', sent: whole, id: whole.id } : { state: 'arrived' });
}

// These did not go: their words wait here for their box to take them back (`giveBack`).
export function refused(failed: readonly { key: string; unheard: boolean }[], error: string): void {
  change(
    all.map((each) => {
      const how = failed.find(({ key }) => key === each.key);
      if (!how) return each;
      // Its pictures are not shown any more.
      const message = { ...each.message, attachments: [] };
      return { ...each, state: 'failed', error, unheard: how.unheard, message };
    }),
  );
}

// The box has their words. One the server may have keeps its key for the next send.
export function giveBack(entries: readonly Outgoing[]): void {
  for (const entry of entries) {
    if (entry.unheard)
      keep(
        entry.project,
        kept(entry.project).map((each) =>
          each.key === entry.key ? { ...each, back: true } : each,
        ),
      );
    else unkeep(entry.project, new Set([entry.key]));
  }
  change(all.filter((each) => !entries.some(({ key }) => key === each.key)));
}

// A read of the conversation holds these: the server's copy kept here is not needed any more.
export function heardOf(ids: ReadonlySet<number>): void {
  if (!all.some((each) => each.sent && ids.has(each.sent.id))) return;
  change(
    all.map((each) => (each.sent && ids.has(each.sent.id) ? { ...each, sent: undefined } : each)),
  );
}

// One that arrived unnamed, after a read that began since: the thread says what there is.
export function forgetSend(key: string): void {
  change(all.filter((each) => each.key !== key));
}

// A place joined into another: what was sent from it, and what comes back, is that one's.
export function moveSends(project: string, from: string, to: string): void {
  keep(
    project,
    kept(project).map((each) => {
      if (each.place !== from) return each;
      const about = each.about.topic === from ? { ...each.about, topic: to } : each.about;
      return { ...each, place: to, about };
    }),
  );
  change(
    all.map((each) =>
      each.project === project && each.place === from ? { ...each, place: to } : each,
    ),
  );
}

// Kept, not yet back in its box, and no send of this page's.
const elsewhere = (each: Owed) => !each.back && !all.some((entry) => entry.key === each.key);

// The words of the sends a page that is gone cut off, to put back in their box. `again`: how long
// until one another page still holds could be taken, if it falls silent.
export function cutOff(
  project: string,
  place: string,
): { words: string[]; again: number | undefined } {
  const now = Date.now();
  const list = kept(project);
  const theirs = list.filter((each) => each.place === place && elsewhere(each));
  const lost = theirs.filter((each) => now - each.beat >= GONE_MS);
  const waits = theirs
    .filter((each) => !lost.includes(each))
    .map((each) => each.beat + GONE_MS - now);
  if (lost.length > 0)
    keep(
      project,
      list.map((each) => (lost.includes(each) ? { ...each, back: true } : each)),
    );
  return {
    words: lost.map(({ words }) => words),
    again: waits.length > 0 ? Math.min(...waits) : undefined,
  };
}

// The files another living page is sending: kept on the device, and not this box's to show.
export function heldElsewhere(project: string): string[] {
  const now = Date.now();
  return kept(project)
    .filter((each) => elsewhere(each) && now - each.beat < GONE_MS)
    .flatMap(({ files }) => files);
}

const same = (text: string) => text.replace(/\r\n?/g, '\n').trim();

// The send given back to this box that what is in it now begins with: its words first, and its
// files among the box's, as they were (`sigOf`). `rest` is what was written besides.
export function owedFor(
  project: string,
  place: string,
  words: string,
  drafts: readonly string[],
  sigOf: (files: readonly string[]) => string,
): { owed: Owed; rest: string } | undefined {
  const text = same(words);
  for (const owed of kept(project).reverse()) {
    if (!owed.back || owed.place !== place || owed.at <= Date.now() - KEPT_MS) continue;
    if (!owed.files.every((key) => drafts.includes(key)) || sigOf(owed.files) !== owed.sig)
      continue;
    const first = same(owed.words);
    if (first === '' && owed.files.length > 0) return { owed, rest: text };
    if (text === first) return { owed, rest: '' };
    if (text.startsWith(`${first}\n`)) return { owed, rest: text.slice(first.length).trim() };
  }
  return undefined;
}

// What was given back to this box is another message now, or none.
export function dropOwed(project: string, place: string): void {
  const list = kept(project);
  const left = list.filter((each) => !(each.back && each.place === place));
  if (left.length < list.length) keep(project, left);
}

// A page loaded anew has none of this (the tests, which load it many times).
export function forgetOutbox(): void {
  stopBeating();
  change([]);
}

// Words put together as a box holds them: each on its own line, the empty ones left out.
export const joinWords = (...words: string[]): string =>
  words.filter((each) => each.trim() !== '').join('\n');

// Whether a message a read brought can be the one a send not yet answered made.
const mayBe = (entry: Outgoing, each: Message, taken: ReadonlySet<number>): boolean =>
  entry.after !== undefined &&
  each.id > entry.after &&
  each.author === 'person' &&
  !taken.has(each.id) &&
  same(each.text) === same(entry.message.text) &&
  each.attachments.length === entry.message.attachments.length;

// The row of a send, before the server's message is heard of.
export function onItsWay(
  key: string,
  send: About & { text: string; files: readonly File[]; at: string },
): Message {
  const id = unsentId();
  return {
    ...bare(id, 'person', send.text, send.at),
    attachments: send.files.map((file, index) => ({
      id: -(id - UNSENT) * 100 - index,
      name: file.name,
      contentType: file.type,
      kind: file.type.startsWith('image/') ? 'image' : 'file',
      size: file.size,
      sha256: '',
      url: URL.createObjectURL(file),
    })),
    delivery: 'pending',
    context: send.context,
    topics: send.topic ? [send.topic] : [],
    cites: send.cites ?? null,
    sending: true,
    rowKey: key,
  };
}

// A message with its words and nothing else yet.
const bare = (id: number, author: Message['author'], text: string, at: string): Message => ({
  id,
  author,
  by: '',
  text,
  at,
  replyTo: null,
  root: id,
  kind: null,
  kindBy: null,
  links: [],
  made: [],
  attachments: [],
  delivery: null,
  readAt: null,
  options: [],
  recommended: null,
  action: null,
  unverified: false,
  optionText: [],
  closed: null,
  choice: null,
  heardAt: null,
  kindNews: false,
  context: null,
  topics: [],
  cites: null,
  citesGone: false,
});

// The thread with an answer it watched being written and has not read yet: the next turn took the
// live row, and the words stay where they were, under the message's own number, until a read holds
// it. `topic`: an open topic takes it only if it answers one of its messages.
export function withLeft(
  messages: Message[],
  left: Left | undefined,
  topic: string | undefined,
): Message[] {
  if (!left) return messages;
  const { message } = left;
  // Read already, or passed by the reading: the thread says what there is.
  if (messages.some(({ id }) => id === message || (id > message && !isUnsent(id)))) return messages;
  const { answers, text, since } = left.turn;
  if (topic !== undefined && !messages.some(({ id }) => answers.includes(id))) return messages;
  const answered = answers.at(-1);
  const reply: Message = {
    ...bare(left.message, 'assistant', text, since),
    replyTo: answered ?? null,
    root: messages.find(({ id }) => id === answered)?.root ?? left.message,
    ...(left.stopped ? { stopped: true } : {}),
  };
  return [...messages, reply].sort((a, b) => a.id - b.id);
}

// The server's message as the row already drawn: the same row, and its files shown from where the
// page holds them (a picture the person marked is shown as the server drew it).
const asSent = (message: Message, entry: Outgoing): Message => ({
  ...message,
  rowKey: entry.key,
  attachments: message.attachments.map((file, index) => {
    const url = entry.message.attachments[index]?.url;
    return url === undefined || file.marks ? file : { ...file, url };
  }),
});

// The messages a thread draws: those read, and the person's own that are on their way. `topic`: the
// thread of an open topic, which takes only what was written in it.
export function withOutgoing(
  loaded: readonly Message[],
  outbox: readonly Outgoing[],
  project: string,
  topic?: string,
): Message[] {
  const mine = outbox.filter((each) => each.project === project && each.state !== 'failed');
  if (mine.length === 0) return loaded as Message[];
  const known = new Map<number, Outgoing>();
  for (const entry of mine) if (entry.id !== undefined) known.set(entry.id, entry);
  const taken = new Set(known.keys());
  // Where a send not answered stands in for the message that may be its own.
  const standing = new Map<number, Outgoing>();
  const extra: Message[] = [];
  const unnamed = mine.filter((each) => each.id === undefined);
  for (const entry of unnamed) {
    const sending = entry.state === 'sending';
    // The newest, for one still on its way; the first, for one the server says it has.
    const among = sending ? [...loaded].reverse() : loaded;
    const found = among.find((each) => mayBe(entry, each, taken));
    if (found) {
      (sending ? standing : known).set(found.id, entry);
      taken.add(found.id);
      continue;
    }
    if (topic !== undefined && entry.place !== topic) continue;
    const { sending: _, ...quiet } = entry.message;
    extra.push(entry.state === 'arrived' ? quiet : entry.message);
  }
  for (const entry of mine) {
    const { sent } = entry;
    if (!sent || loaded.some((each) => each.id === sent.id)) continue;
    if (topic === undefined || entry.place === topic) extra.push(asSent(sent, entry));
  }
  return [
    ...loaded.map((each) => {
      const own = standing.get(each.id);
      // It reads as on its way, in that message's place, until the server answers.
      if (own) return { ...own.message, id: each.id, root: each.root };
      const entry = known.get(each.id);
      return entry ? asSent(each, entry) : each;
    }),
    ...extra,
  ].sort((a, b) => a.id - b.id);
}
