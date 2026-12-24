// The messages of the person's on their way. Each stands in the thread from the press of Enviar,
// drawn from what was sent, and the server's own takes its place (the same row) once it is heard of,
// by the answer of the send or by a read of the conversation. It lives as long as the page, whatever
// view is open; what a reload would lose, the words, is also kept on the device until the send ends.

import { useSyncExternalStore } from 'react';
import type { Message } from '../../conversation.ts';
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
  // The newest message the page had when it went: the server's own comes after it.
  after: number;
  // The turn being written when it went: it stands below that answer.
  turn?: string | undefined;
  // `arrived`: the server has it under this key, and did not say which message it is.
  state: 'sending' | 'sent' | 'arrived' | 'failed';
  error?: string;
  // The server's message, until a read of the conversation holds it.
  sent?: Message | undefined;
  // Its number, once the server said.
  id?: number | undefined;
};

// A message not heard of yet is numbered after every other: it stands at the foot.
const UNSENT = Number.MAX_SAFE_INTEGER - 1_000_000;
let made = 0;
export const unsentId = (): number => {
  made += 1;
  return UNSENT + made;
};
export const isUnsent = (id: number): boolean => id >= UNSENT;

let all: readonly Outgoing[] = [];
// Where each send began, by its key: the same words sent again (their answer was lost) are matched
// with the message the first send left.
const began = new Map<string, number>();
const listeners = new Set<() => void>();

function change(next: readonly Outgoing[]): void {
  all = next;
  for (const tell of listeners) tell();
}

export const useOutbox = (): readonly Outgoing[] =>
  useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => listeners.delete(tell);
    },
    () => all,
    () => all,
  );

// What a reload keeps of the sends under way.
type Kept = { key: string; place: string; words: string };
const keptAt = (project: string) => `otea.sending.${project}`;

function kept(project: string): Kept[] {
  try {
    const list: unknown = JSON.parse(readDraft(draftStore(), keptAt(project)) || '[]');
    return Array.isArray(list) ? (list as Kept[]) : [];
  } catch {
    return [];
  }
}

function keep(project: string, list: readonly Kept[]): void {
  keepDraft(draftStore(), keptAt(project), list.length === 0 ? '' : JSON.stringify(list));
}

const unkeep = (project: string, key: string) =>
  keep(
    project,
    kept(project).filter((each) => each.key !== key),
  );

export function sendOff(entry: Omit<Outgoing, 'state'>): void {
  const after = began.get(entry.key) ?? entry.after;
  began.set(entry.key, after);
  const { project, place, key, words } = entry;
  if (words.trim() !== '')
    keep(project, [...kept(project).filter((each) => each.key !== key), { key, place, words }]);
  change([...all.filter((each) => each.key !== key), { ...entry, after, state: 'sending' }]);
}

const update = (key: string, how: Partial<Outgoing>) =>
  change(all.map((each) => (each.key === key ? { ...each, ...how } : each)));

// The send ended well: with the server's message, or with no whole message to draw (its key was
// taken, say).
export function landed(key: string, sent: Message | undefined): void {
  const entry = all.find((each) => each.key === key);
  if (!entry) return;
  unkeep(entry.project, key);
  began.delete(key);
  const whole = sent && Array.isArray(sent.attachments) ? sent : undefined;
  update(key, whole ? { state: 'sent', sent: whole, id: whole.id } : { state: 'arrived' });
}

// It did not go: its words wait here for their box to take them back (`giveBack`).
export function refused(key: string, error: string): void {
  update(key, { state: 'failed', error });
}

export function giveBack(key: string): void {
  const entry = all.find((each) => each.key === key);
  if (!entry) return;
  unkeep(entry.project, key);
  change(all.filter((each) => each.key !== key));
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

// The words of the sends a reload cut off, to put back in their box: not those this page still has
// under way.
export function cutOff(project: string, place: string): string[] {
  const lost = kept(project).filter(
    (each) => each.place === place && !all.some((entry) => entry.key === each.key),
  );
  if (lost.length === 0) return [];
  keep(
    project,
    kept(project).filter((each) => !lost.some(({ key }) => key === each.key)),
  );
  return lost.map(({ words }) => words);
}

// A page loaded anew has none of this (the tests, which load it many times).
export function forgetOutbox(): void {
  began.clear();
  change([]);
}

// Words put together as a box holds them: each on its own line, the empty ones left out.
export const joinWords = (...words: string[]): string =>
  words.filter((each) => each.trim() !== '').join('\n');

const same = (text: string) => text.replace(/\r\n?/g, '\n').trim();

// The message a send not yet answered made, among those a read brought.
const arrivedAs = (entry: Outgoing, loaded: readonly Message[], taken: ReadonlySet<number>) =>
  loaded.find(
    (each) =>
      each.id > entry.after &&
      each.author === 'person' &&
      !taken.has(each.id) &&
      same(each.text) === same(entry.message.text) &&
      each.attachments.length === entry.message.attachments.length,
  );

// The row of a send, before the server's message is heard of.
export function onItsWay(
  key: string,
  send: {
    text: string;
    files: readonly File[];
    at: string;
    context: Message['context'];
    topic?: string | undefined;
    cites?: number | undefined;
  },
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
  const extra: Message[] = [];
  const unnamed = mine.filter((each) => each.id === undefined);
  for (const entry of unnamed) {
    const found = arrivedAs(entry, loaded, taken);
    if (found) {
      known.set(found.id, entry);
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
      const entry = known.get(each.id);
      return entry ? asSent(each, entry) : each;
    }),
    ...extra,
  ].sort((a, b) => a.id - b.id);
}
