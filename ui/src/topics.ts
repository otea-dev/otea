import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Sorting } from '../../src/app/sorting.ts';
import type { Gap, LooseHit, TopicHit, TopicTotals, TopicView } from '../../src/app/topics.ts';
import type { NoteCode, Standing } from '../../src/core/topics.ts';
import { fetchConversation, fetchTopic, fetchTopics } from './api.ts';
import { useApp } from './app/context.tsx';
import type { Message } from './conversation.ts';
import { dateWords, formatTime } from './format.ts';
import { useRemote, useThrottled } from './hooks.ts';
import { language, t } from './i18n/i18n.ts';
import { share } from './share.ts';

// The conversation's topics as the desk and the phone read them. Names, counts, dates and where a
// topic stands come from the server's one reading (src/app/topics.ts, `readTopics`); nothing here
// counts or judges them again. What this file adds is how they are asked for and how they are said.

export type { Gap, LooseHit, TopicHit, TopicTotals, TopicView };

// `loose`: with words searched, the turns that hold them and stand in no topic («Sin tema»).
export type TopicList = {
  topics: TopicView[];
  totals: TopicTotals;
  hits: TopicHit[];
  loose: LooseHit[];
  // How many turns with no topic hold the words, of which `loose` lists the first few.
  looseTotal: number;
  // The server's one reading of the older conversation's sorting (src/app/sorting.ts): what the line
  // over the list says, or none. Never counted or judged here.
  sorting: Sorting | null;
};
export type TopicRead = { topic: TopicView; messages: Message[]; more: boolean; gaps: Gap[] };

// The list is read again at most this often as the project changes, as the conversation is.
const READ_MS = 1_500;
// A search waits for a pause in the typing.
const SEARCH_MS = 250;
// Messages of a topic read at once, and how many more each «earlier» brings.
export const TOPIC_PAGE = 100;

export type Loaded<T> =
  { status: 'loading' } | { status: 'failed'; message: string } | { status: 'ready'; value: T };

const NONE: TopicList = {
  topics: [],
  totals: { topics: 0, turns: 0, messages: 0, noTopic: 0 },
  hits: [],
  loose: [],
  looseTotal: 0,
  sorting: null,
};

// Every topic (for the picker, the tab's number and the names a turn shows), and the list the
// search shows: the topics that hold the words in their name or in what was said, a moment after
// the last key. While a search is on its way the last answer stays in sight.
export function useTopics(
  search: string,
  bump = 0,
  looseAll = false,
): { all: Loaded<TopicList>; shown: Loaded<TopicList>; searching: boolean } {
  const app = useApp();
  const version = useThrottled(app.version, READ_MS) + bump;
  const everything = useCallback((signal: AbortSignal) => fetchTopics('', signal), []);
  const all = useRemote(everything, version, app.connection);
  const words = search.trim();
  const [asked, setAsked] = useState(words);
  useEffect(() => {
    if (words === asked) return;
    const timer = setTimeout(() => setAsked(words), words === '' ? 0 : SEARCH_MS);
    return () => clearTimeout(timer);
  }, [words, asked]);
  // The answer says which words it is for: one that came for earlier words is not this search's.
  const find = useCallback(
    async (signal: AbortSignal) => ({
      for: asked,
      list: asked === '' ? NONE : await fetchTopics(asked, signal, looseAll),
    }),
    [asked, looseAll],
  );
  const found = useRemote(find, version, app.connection);
  const last = useRef<Loaded<TopicList> | undefined>(undefined);
  const plain = (remote: typeof all): Loaded<TopicList> =>
    remote.status === 'failed' ? { status: 'failed', message: remote.message } : remote;
  const wholeList = plain(all);
  if (words === '') {
    last.current = undefined;
    return { all: wholeList, shown: wholeList, searching: false };
  }
  if (found.status === 'failed' && asked === words) {
    return {
      all: wholeList,
      shown: { status: 'failed', message: found.message },
      searching: false,
    };
  }
  if (found.status === 'ready' && found.value.for === words) {
    last.current = { status: 'ready', value: found.value.list };
    return { all: wholeList, shown: last.current, searching: false };
  }
  return {
    all: wholeList,
    shown: last.current ?? { status: 'loading' },
    searching: true,
  };
}

// One topic with its latest `limit` messages, or as many as reach the message `reach`. A read that
// failed is the failure of its own topic (`for`): another topic's page never inherits it, nor is it
// kept as the answer of the topic before it.
type PageRead = { for: string; reach?: number | undefined; read?: TopicRead; failed?: string };

export function useTopicPage(
  id: string | undefined,
  limit: number,
  bump = 0,
  reach?: number,
): Loaded<TopicRead> & { reached?: number | undefined } {
  const app = useApp();
  const load = useCallback(
    async (signal: AbortSignal): Promise<PageRead> => {
      // No topic open: nothing is asked, and nothing answers.
      if (id === undefined) return new Promise<never>(() => undefined);
      try {
        return { for: id.toLowerCase(), reach, read: await fetchTopic(id, limit, signal, reach) };
      } catch (error) {
        if (signal.aborted) throw error;
        return {
          for: id.toLowerCase(),
          failed: error instanceof Error ? error.message : String(error),
        };
      }
    },
    [id, limit, reach],
  );
  const remote = useRemote(load, useThrottled(app.version, READ_MS) + bump, app.connection);
  if (remote.status === 'loading') return remote;
  if (remote.status === 'failed') return { status: 'failed', message: remote.message };
  // What was read for another topic is no answer for this one: the page is loading until its own
  // topic is read, so an address never draws, nor writes to, the topic before it.
  if (remote.value.for !== id?.toLowerCase()) return { status: 'loading' };
  if (remote.value.read === undefined)
    return { status: 'failed', message: remote.value.failed ?? '' };
  // `reached`: the reach this read was asked with, so a caller knows whether its own ask was answered.
  return { status: 'ready', value: remote.value.read, reached: remote.value.reach };
}

// ---- how a topic is said ----

// What the server left out of a message, in the person's language, from its code.
export function noteWords(note: NoteCode): string {
  switch (note.code) {
    case 'cite_gone':
      return t('topics.note.cite_gone');
    case 'topic_gone':
      return t('topics.note.topic_gone', { topic: note.topic });
    case 'topic_joined':
      return t('topics.note.topic_joined', { topic: note.topic, into: note.into });
  }
}

// Where a topic stands, in a sentence, from the key and the facts the server read.
export function standingWords(standing: Standing): string {
  const more = 'count' in standing && standing.count > 1 ? standing.count - 1 : 0;
  const tail = more > 0 ? t('topics.standing.more', { count: more }) : '';
  switch (standing.key) {
    case 'waits':
      if (standing.asks !== undefined)
        return t('topics.standing.waits.asks', { item: standing.item, asks: standing.asks }) + tail;
      return (
        t(standing.stuck ? 'topics.standing.waits.stuck' : 'topics.standing.waits', {
          item: standing.item,
        }) + tail
      );
    case 'working':
      return t('topics.standing.working', { agent: standing.agent, item: standing.item }) + tail;
    case 'queued':
      return t('topics.standing.queued', { item: standing.item }) + tail;
    case 'waiting_on':
      return t('topics.standing.waiting_on', { item: standing.item, who: standing.who }) + tail;
    case 'done':
      return (
        t(standing.closes === 'done' ? 'topics.standing.done' : 'topics.standing.discarded', {
          item: standing.item,
        }) + tail
      );
    case 'said':
      // The last words as they were said, cut by the server; with none (an attachment only) who said them.
      return standing.said === ''
        ? t(`topics.standing.said.${standing.by}.none`)
        : t(`topics.standing.said.${standing.by}`, { said: standing.said });
  }
}

const dayKey = (iso: string): string => formatTime(iso).slice(0, 10);

// Whole days from one moment to another, by the calendar of the person's own clock.
export function daysBetween(a: string, b: string): number {
  const [from, to] = [dayKey(a), dayKey(b)].map((day) => Date.parse(`${day}T00:00:00Z`));
  return Math.round(((to ?? 0) - (from ?? 0)) / 86_400_000);
}

function parts(iso: string, now: number, options: Intl.DateTimeFormatOptions): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const year = formatTime(iso).slice(0, 4) === formatTime(new Date(now).toISOString()).slice(0, 4);
  return dateWords(date, { ...options, ...(year ? {} : { year: 'numeric' }) });
}

// «14 dic» (with the year when it is not this one).
export function dateWord(iso: string, now: number): string {
  return parts(iso, now, { day: 'numeric', month: 'short' }).replace(/\.$/, '');
}

// The time of a clock: «13:56».
export function clockWord(iso: string): string {
  return formatTime(iso).slice(11, 16);
}

// The date a topic row ends its first line with: the hour today, «ayer», else the day.
export function lastWord(iso: string, now: number): string {
  const days = daysBetween(iso, new Date(now).toISOString());
  if (days === 0) return clockWord(iso);
  if (days === 1) return language() === 'es' ? 'ayer' : 'yesterday';
  return dateWord(iso, now);
}

// The closest two marks may stand, as a part of the line: a label is some 31 px of the list's 175.
const MARK_GAP = 0.18;

// The months named over the lines of the topics, from the oldest talk to now: each one while they
// fit, else every second, third or sixth, and then the years. January says its year.
export function monthMarks(from: string, to: string): { at: number; label: string }[] {
  const [start, end] = [new Date(from), new Date(to)];
  const total = (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth();
  const word = new Intl.DateTimeFormat(language(), { month: 'short' });
  const marked = (step: number) => {
    const out: { at: number; label: string }[] = [];
    for (let n = 1; n <= total; n++) {
      const month = new Date(start.getFullYear(), start.getMonth() + n, 1);
      if ((month.getFullYear() * 12 + month.getMonth()) % step !== 0) continue;
      out.push({
        at: placeOnLine(month.toISOString(), from, to),
        label:
          month.getMonth() === 0
            ? String(month.getFullYear())
            : word.format(month).replace(/\.$/, ''),
      });
    }
    return out;
  };
  const fits = (marks: { at: number }[]) =>
    marks.every(({ at }, i) => i === 0 || at - (marks[i - 1]?.at ?? 0) > MARK_GAP);
  for (const step of [1, 2, 3, 6]) {
    const marks = marked(step);
    if (fits(marks)) return marks;
  }
  let years = 1;
  while (!fits(marked(12 * years))) years += 1;
  return marked(12 * years);
}

// A day over the messages: «hoy», «ayer», «lun 14 dic».
export function dayWord(iso: string, now: number): string {
  const days = daysBetween(iso, new Date(now).toISOString());
  if (days === 0) return language() === 'es' ? 'hoy' : 'today';
  if (days === 1) return language() === 'es' ? 'ayer' : 'yesterday';
  return parts(iso, now, { weekday: 'short', day: 'numeric', month: 'short' }).replace(
    /\.(?=\s|$)/g,
    '',
  );
}

// The moment of a message in a topic, whole: the day and the time, always.
export function stampWord(iso: string, now: number): string {
  return `${dateWord(iso, now)}, ${clockWord(iso)}`;
}

// ---- what the thread needs to draw topics ----

// A message cited, as the thread quotes it.
export type Cited = {
  id: number;
  root: number;
  by: 'person' | 'assistant';
  at: string;
  text: string;
};

export function citedOf(message: Message): Cited {
  return {
    id: message.id,
    root: message.root,
    by: message.author === 'person' ? 'person' : 'assistant',
    at: message.at,
    text: message.text,
  };
}

// The tools the thread puts on a message when topics are shown; undefined where they are not (a
// thread of a Bandeja note, a test of the lanes).
export type TopicTools = {
  // The open topic, when the thread is one.
  inTopic: string | undefined;
  names: ReadonlyMap<string, string>;
  // The items the open topic holds (its head says them, so its replies do not draw them again).
  holds: ReadonlySet<string>;
  // Opens a topic in the place of the conversation.
  open: (topic: string) => void;
  // Goes to a turn: here when this thread holds it, else to its moment in the whole conversation.
  see: (root: number) => void;
  // Leaves the topic for the moment of the whole conversation a turn stands at.
  here: (root: number) => void;
  cite: (message: Message) => void;
  // Opens the picker to move a turn (or, with `also`, to stand it in another too).
  move: (message: Message, how: 'move' | 'also', anchor: HTMLElement) => void;
  // What a message cites, when it is known.
  quoted: (id: number) => Cited | undefined;
  // The topic of the message just sent is the assistant's to set: said until it answers.
  pendingTopic: (message: Message) => boolean;
};

export const TopicToolsContext = createContext<TopicTools | undefined>(undefined);
export const useTopicTools = (): TopicTools | undefined => useContext(TopicToolsContext);

// The messages that others cite and are not in what is loaded, read once each (an earlier page, or
// another topic): `since` the one before it, one message, as the conversation's own read gives.
export function useCitedMessages(messages: readonly Message[]): (id: number) => Cited | undefined {
  const [found, setFound] = useState<ReadonlyMap<number, Cited>>(new Map());
  const asked = useRef(new Set<number>());
  const known = useMemo(() => new Map(messages.map((m) => [m.id, citedOf(m)])), [messages]);
  const wanted = useMemo(
    () => [
      ...new Set(
        messages.flatMap(({ cites }) => (cites !== null && !known.has(cites) ? [cites] : [])),
      ),
    ],
    [messages, known],
  );
  // What is quoted on the page: the lookup is a new one only when this changes, so a message that
  // arrives does not draw every row again.
  const last = useRef<ReadonlyMap<number, Cited>>(new Map());
  const quotes = useMemo(() => {
    const next = new Map<number, Cited>();
    for (const { cites } of messages) {
      if (cites === null) continue;
      const cited = known.get(cites) ?? found.get(cites);
      if (cited) next.set(cites, cited);
    }
    const before = [...last.current];
    if (share<object>(before, [...next]) !== before) last.current = next;
    return last.current;
  }, [messages, known, found]);
  useEffect(() => {
    for (const id of wanted) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      fetchConversation({ since: id - 1, limit: 1 }, new AbortController().signal).then(
        (view) => {
          const message = view.messages.find((each) => each.id === id);
          if (message) setFound((was) => new Map(was).set(id, citedOf(message)));
        },
        () => asked.current.delete(id),
      );
    }
  }, [wanted]);
  return useCallback((id) => quotes.get(id), [quotes]);
}

// A point on the line of a topic's days, between the first and the last day of the whole
// conversation: where on a 0..1 line the day stands.
export function placeOnLine(day: string, from: string, to: string): number {
  const [a, b, c] = [from, to, day].map((d) => Date.parse(`${d.slice(0, 10)}T12:00:00Z`));
  if (a === undefined || b === undefined || c === undefined || b <= a) return 1;
  return Math.min(1, Math.max(0, (c - a) / (b - a)));
}

// The words typed after a «#» at the end of what is written: a topic is asked for.
export function endsWithHash(text: string): boolean {
  return /(^|\s)#$/.test(text);
}
