import type { DatabaseSync } from 'node:sqlite';
import { type Message, STOPPED_MARK } from '../core/conversation.ts';
import { OteaError } from '../core/errors.ts';
import { drawingWord, withoutDrawings } from '../core/said-diagrams.ts';
import { searchWords, wordsHeld } from '../core/search-words.ts';
import { timeText } from '../core/time.ts';
import {
  CITED_MAX_CHARS,
  checkedName,
  cutText,
  groupOf,
  type NoteCode,
  nearEqual,
  SHORT_LIST_MAX_CHARS,
  SHORT_LIST_MAX_TOPICS,
  SHORT_LIST_RECENT,
  type Standing,
  TOPIC_CONTEXT_MAX_CHARS,
  TOUCHED_FOR_MS,
  type TopicActKind,
  type TopicGroup,
  type TopicHow,
  textOfStanding,
  topicIdOf,
  topicRef,
} from '../core/topics.ts';
import { isStuck, waitsForPerson } from '../core/waiting.ts';
import { selectMessage, selectMessagesByIds, selectSearchable } from '../store/conversation.ts';
import { joinTransaction } from '../store/database.ts';
import { isOlderTopic } from '../store/older.ts';
import {
  type ActRow,
  finalTopic,
  insertAct,
  insertTopic,
  markActUndone,
  putTurn,
  removeTurn,
  renameTopicRow,
  selectAct,
  selectActsAfter,
  selectItemsOfRoot,
  selectLiveTopics,
  selectTopicDays,
  selectTopicItems,
  selectTopicLastBy,
  selectTopicMessageIds,
  selectTopicRow,
  selectTopicRows,
  selectTopicStats,
  selectTopicsOfItem,
  selectTurnRows,
  setJoinedInto,
  type TopicRow,
  type TurnRow,
  topicsOfRoots,
} from '../store/topics.ts';
import type { Context } from './context.ts';
import { type Clock, type Item, listItems, systemClock } from './items.ts';
import { listAgents } from './presence.ts';
import { storedProjectLang } from './project-language.ts';

// Conversation topics (core/topics.ts), the facts. One function assigns a turn to a topic (the
// rule below, `placeTurn` and its callers), one function reads every topic (`readTopics`): its
// name, turns, counts, items, last date and where it stands are worked out here, on the server, and
// every surface says what this gives (docs/internal/shown-facts.md). Where a topic stands is never
// written: it is read from the state of its items by the judgements Otea already has (waitsForPerson,
// isStuck, agentStatus, item.notice), else from the topic's last message.
//
// How a turn gets its topic, the first that applies: the person said it (written in an open topic, or
// moved there); it cites (or answers) a message of a topic; the assistant says it in the same say;
// the one item it is about, when a topic holds that item; else none. What the person set is never
// changed by the assistant, and the refusal says so.

function invalid(message: string): never {
  throw new OteaError('invalid_fields', message);
}

// ---- the reading ----

export type TopicItemState = 'waits' | 'working' | 'queued' | 'waiting_on' | 'done' | 'discarded';

export type TopicView = {
  // «t12»: the id a person or an assistant writes.
  id: string;
  name: string;
  nameBy: TopicRow['nameBy'];
  nameAt: string;
  // How many turns it holds (a turn in two topics is in both) and how many messages those turns have.
  turns: number;
  messages: number;
  firstAt: string;
  // The date of its last message.
  lastAt: string;
  // Messages per day it was talked about, oldest first.
  days: { day: string; messages: number }[];
  items: { id: string; title: string; state: TopicItemState }[];
  standing: Standing;
  group: TopicGroup;
};

export type TopicTotals = {
  topics: number;
  // Each turn once, however many topics it stands in: the turns in some topic, and those in none.
  turns: number;
  messages: number;
  noTopic: number;
};

type ItemFact = {
  id: string;
  title: string;
  state: TopicItemState;
  at: string;
  standing: Standing;
};

function factOf(
  item: Item,
  now: number,
  statusOf: (agent: string) => string,
): ItemFact | undefined {
  const base = { item: item.id, count: 1, at: item.updatedAt };
  let state: TopicItemState;
  let standing: Standing;
  if (waitsForPerson(item, now)) {
    state = 'waits';
    standing = {
      key: 'waits',
      ...base,
      ...(item.turn === 'agent' && isStuck(item, now) ? { stuck: true as const } : {}),
      ...(item.asks === undefined ? {} : { asks: cutText(item.asks.text, 120) }),
    };
  } else if (item.turn === 'human' && item.waitingOn) {
    state = 'waiting_on';
    standing = { key: 'waiting_on', ...base, who: item.waitingOn.who };
  } else if (item.turn === 'none') {
    state = item.closes === 'discarded' ? 'discarded' : 'done';
    standing = { key: 'done', ...base, closes: item.closes === 'discarded' ? 'discarded' : 'done' };
  } else if (item.lease) {
    state = 'working';
    standing = {
      key: 'working',
      ...base,
      agent: item.lease.holder,
      status: statusOf(item.lease.holder),
    };
  } else {
    state = 'queued';
    standing = { key: 'queued', ...base };
  }
  return { id: item.id, title: item.title, state, at: item.updatedAt, standing };
}

const PRIORITY: Standing['key'][] = ['waits', 'working', 'queued', 'waiting_on', 'done'];

// Where a topic stands: its items' states in this order (what waits for the person, an agent at
// work, waiting for an agent, waiting on someone else, done), with the latest item of the winning
// state and how many share it; with no item, its last message.
function standingOf(
  facts: readonly ItemFact[],
  lastAt: string,
  last: { by: 'person' | 'assistant'; text: string },
  word: string,
): Standing {
  for (const key of PRIORITY) {
    const same = facts.filter(({ standing }) => standing.key === key);
    const [first] = [...same].sort((a, b) => b.at.localeCompare(a.at));
    if (first !== undefined) {
      // done: every item closed (else a state above won).
      return { ...first.standing, count: same.length } as Standing;
    }
  }
  return {
    key: 'said',
    at: lastAt,
    by: last.by,
    said: cutText(withoutDrawings(last.text, word).replace(/\s+/g, ' ').trim(), 160),
  };
}

// What a drawing is called in a line the person reads of a topic.
const drawingWordOf = (db: DatabaseSync) => drawingWord(storedProjectLang(db) ?? 'en');

function itemFacts(project: Context, ids: ReadonlySet<string>, now: Clock): Map<string, ItemFact> {
  const facts = new Map<string, ItemFact>();
  if (ids.size === 0) return facts;
  const at = Date.parse(now());
  // Only the items the topics hold are read, however many the project has.
  const items = listItems(project, { ids: [...ids] }, now);
  const holders = new Set(items.flatMap(({ lease }) => (lease ? [lease.holder] : [])));
  const statuses = new Map(
    holders.size === 0 ? [] : listAgents(project.db, now).map(({ name, status }) => [name, status]),
  );
  for (const item of items) {
    const fact = factOf(item, at, (agent) => statuses.get(agent) ?? 'away');
    if (fact !== undefined) facts.set(item.id, fact);
  }
  return facts;
}

function totalsOf(db: DatabaseSync, topics: number): TopicTotals {
  const inTopics = db
    .prepare(
      `SELECT COUNT(DISTINCT u.root) AS turns FROM talk_topic_turns u
       JOIN talk_topics t ON t.id = u.topic AND t.joined_into IS NULL`,
    )
    .get() as { turns: number };
  const messages = db
    .prepare(
      `SELECT COUNT(*) AS n FROM conversation_messages WHERE root IN
       (SELECT u.root FROM talk_topic_turns u JOIN talk_topics t ON t.id = u.topic AND t.joined_into IS NULL)`,
    )
    .get() as { n: number };
  const all = db
    .prepare('SELECT COUNT(*) AS n FROM conversation_messages WHERE id = root')
    .get() as { n: number };
  return {
    topics,
    turns: Number(inTopics.turns),
    messages: Number(messages.n),
    noTopic: Number(all.n) - Number(inTopics.turns),
  };
}

// Every topic, the latest talked about first: the one reading the desk, the phone, the CLI and the
// assistant's short list use.
export function readTopics(
  project: Context,
  now: Clock = systemClock,
): { topics: TopicView[]; totals: TopicTotals } {
  const { db } = project;
  const rows = selectLiveTopics(db);
  const stats = selectTopicStats(db);
  const itemsOf = selectTopicItems(db);
  const days = selectTopicDays(db);
  const lastBy = selectTopicLastBy(db);
  const facts = itemFacts(project, new Set([...itemsOf.values()].flat()), now);
  const topics = rows.flatMap((row): TopicView[] => {
    const stat = stats.get(row.id);
    if (stat === undefined) return [];
    const held = (itemsOf.get(row.id) ?? []).flatMap((id) => {
      const fact = facts.get(id);
      return fact === undefined ? [] : [fact];
    });
    const standing = standingOf(
      held,
      stat.lastAt,
      lastBy.get(row.id) ?? { by: 'assistant', text: '' },
      drawingWordOf(db),
    );
    return [
      {
        id: topicRef(row.id),
        name: row.name,
        nameBy: row.nameBy,
        nameAt: row.nameAt,
        turns: Number(stat.turns),
        messages: Number(stat.messages),
        firstAt: stat.firstAt,
        lastAt: stat.lastAt,
        days: days.get(row.id) ?? [],
        items: held.map(({ id, title, state }) => ({ id, title, state })),
        standing,
        group: groupOf(standing),
      },
    ];
  });
  topics.sort((a, b) => b.lastAt.localeCompare(a.lastAt) || b.id.localeCompare(a.id));
  return { topics, totals: totalsOf(db, topics.length) };
}

export type TopicHit = { topic: string; message: number; by: string; at: string; said: string };

// A turn with no topic that holds the words searched: most of a conversation, before the assistant
// sorted it. `root` is the turn, which the desk opens in the whole conversation.
export type LooseHit = { root: number; message: number; by: string; at: string; said: string };

// How many turns with no topic a search lists at first, and the most it can list on ask.
const LOOSE_SHOWN = 8;
const LOOSE_MOST = 100;

// The topics that hold the words searched, in their name, their items or what was said in them,
// with up to three messages that hold them, and the turns with no topic that hold them (`loose`).
// The desk's search and `otea search` read this. `read` is the list when the caller has it already:
// the topics are read once for a page, never twice.
export function searchTopics(
  project: Context,
  search: string,
  now: Clock = systemClock,
  read?: { topics: TopicView[] },
  // All the turns with no topic (up to a most), not only the first few.
  looseAll = false,
): { topics: TopicView[]; hits: TopicHit[]; loose: LooseHit[]; looseTotal: number } {
  const words = searchWords(search);
  if (words.length === 0) return { topics: [], hits: [], loose: [], looseTotal: 0 };
  const { topics } = read ?? readTopics(project, now);
  const searchable = selectSearchable(project.db);
  const byRoot = topicsOfRoots(project.db, [...new Set(searchable.map(({ root }) => root))]);
  const hits = new Map<string, TopicHit[]>();
  const loose = new Map<number, LooseHit>();
  for (const message of searchable) {
    if (wordsHeld(message.text, words) < words.length) continue;
    const ids = byRoot.get(message.root) ?? [];
    if (ids.length === 0 && !loose.has(message.root)) {
      loose.set(message.root, {
        root: message.root,
        message: message.id,
        by: message.by,
        at: message.at,
        said: cutText(withoutDrawings(message.text, drawingWordOf(project.db)), 200),
      });
    }
    for (const id of ids) {
      const ref = topicRef(id);
      hits.set(ref, [
        ...(hits.get(ref) ?? []),
        {
          topic: ref,
          message: message.id,
          by: message.by,
          at: message.at,
          said: cutText(withoutDrawings(message.text, drawingWordOf(project.db)), 200),
        },
      ]);
    }
  }
  const found = topics.filter((topic) => {
    const named = `${topic.name} ${topic.items.map(({ id, title }) => `${id} ${title}`).join(' ')}`;
    return wordsHeld(named, words) === words.length || (hits.get(topic.id)?.length ?? 0) > 0;
  });
  return {
    topics: found,
    hits: found.flatMap(({ id }) => (hits.get(id) ?? []).slice(-3)),
    // The latest turns first, and how many there are in all.
    loose: [...loose.values()].slice(-(looseAll ? LOOSE_MOST : LOOSE_SHOWN)).reverse(),
    looseTotal: loose.size,
  };
}

export type Gap = {
  // The two turns of the topic it lies between, the first message of what was said between them, how
  // many whole days apart, and how many other turns and other topics lie there.
  after: number;
  before: number;
  first: number;
  days: number;
  turns: number;
  topics: number;
};

// What the person talked about between two turns of a topic.
function gapsOf(db: DatabaseSync, roots: readonly number[]): Gap[] {
  const first = roots[0];
  const last = roots.at(-1);
  if (first === undefined || last === undefined || roots.length < 2) return [];
  const own = new Set(roots);
  const turns = db
    .prepare(
      'SELECT id, at FROM conversation_messages WHERE id = root AND id BETWEEN ? AND ? ORDER BY id',
    )
    .all(first, last) as { id: number; at: string }[];
  const at = new Map(turns.map((turn) => [turn.id, turn.at]));
  const others = topicsOfRoots(
    db,
    turns.map(({ id }) => id),
  );
  const gaps: Gap[] = [];
  for (let i = 1; i < roots.length; i += 1) {
    const [a, b] = [roots[i - 1] as number, roots[i] as number];
    const between = turns.filter(({ id }) => id > a && id < b && !own.has(id));
    if (between.length === 0) continue;
    const day = (id: number) => Date.parse(`${(at.get(id) ?? '').slice(0, 10)}T00:00:00Z`);
    gaps.push({
      after: a,
      before: b,
      first: between[0]?.id ?? a,
      days: Math.round((day(b) - day(a)) / 86_400_000),
      turns: between.length,
      topics: new Set(between.flatMap(({ id }) => others.get(id) ?? [])).size,
    });
  }
  return gaps;
}

export type TopicRead = {
  topic: TopicView;
  messages: Message[];
  more: boolean;
  // How many of the topic's earlier messages the limit left out.
  earlier: number;
  gaps: Gap[];
};

// One topic's messages as an agent reads them, saying where turns of the conversation that are not
// in the topic were left out, and how many: without it, what the assistant suggested and the person
// never took up reads as agreed.
export function withGaps(
  messages: readonly Message[],
  gaps: readonly Gap[],
  line: (message: Message) => string,
): string[] {
  const lines: string[] = [];
  // The latest turn shown so far: a late reply of an earlier one crosses nothing.
  let reached: number | undefined;
  for (const message of messages) {
    const from = reached;
    if (from !== undefined) {
      const skipped = gaps
        .filter(({ after, before }) => after >= from && before <= message.root)
        .reduce((sum, { turns }) => sum + turns, 0);
      if (skipped > 0)
        lines.push(
          skipped === 1
            ? '(1 turn of the conversation that is not in this topic is left out here)'
            : `(${skipped} turns of the conversation that are not in this topic are left out here)`,
        );
    }
    lines.push(line(message));
    reached = Math.max(from ?? message.root, message.root);
  }
  return lines;
}

// One topic with its messages (the latest `limit`, oldest first) and what lies between its turns.
export function readTopic(
  project: Context,
  ref: string,
  look: { limit?: number; reach?: number } = {},
  now: Clock = systemClock,
): TopicRead {
  const row = requireTopic(project.db, ref);
  const { topics } = readTopics(project, now);
  const topic = topics.find(({ id }) => id === topicRef(row.id));
  if (topic === undefined)
    throw new OteaError('not_found', `Topic ${ref} is empty: it has no turns`);
  const limit = look.limit ?? 200;
  const ids = selectTopicMessageIds(project.db, row.id);
  // `reach`: a page that goes back as far as that message, in one read (a search hit deep in it).
  const reaching =
    look.reach === undefined ? 0 : ids.filter((id) => id >= (look.reach ?? 0)).length;
  const kept = ids.slice(-Math.min(ids.length, Math.max(limit, reaching + 1)));
  const messages = selectMessagesByIds(project.db, kept);
  const roots = selectTopicRows(project.db, row.id).map(({ root }) => root);
  return {
    topic,
    messages,
    more: ids.length > kept.length,
    earlier: ids.length - kept.length,
    gaps: gapsOf(project.db, roots),
  };
}

// A topic as someone wrote it. One that joined another says where its turns are now.
export function requireTopic(db: DatabaseSync, ref: string): TopicRow {
  const id = topicIdOf(ref);
  const row = id === undefined ? undefined : selectTopicRow(db, id);
  if (row === undefined) throw new OteaError('not_found', `No topic ${ref}`);
  if (row.joinedInto !== null) {
    const now = finalTopic(db, row.id);
    throw new OteaError(
      'not_found',
      `Topic ${ref} was joined into ${now === undefined ? 'another' : `${topicRef(now.id)} «${now.name}»`}: use that one`,
    );
  }
  return row;
}

// ---- the assistant's short list ----

const day = (at: string) => at.slice(0, 10);

function itemsText(topic: TopicView): string {
  const ids = topic.items.map(({ id }) => id);
  return ids.length <= 3 ? ids.join(',') : `${ids.slice(0, 3).join(',')}+${ids.length - 3}`;
}

// A line of the short list is at most this long, so one long value (a name, an agent) never takes
// the room of the other topics.
const LINE_MAX = 150;

// Whether a text names an item by its whole id: «D-12» is not «D-1», and «D-1» is in «see D-1.».
function namesItem(text: string, id: string): boolean {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}-])${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

// The line of a topic in the short list: id, name, where it stands, items, last date.
export function topicLine(topic: TopicView): string {
  return cutText(
    [
      `${topic.id} «${cutText(topic.name, 40)}»`,
      textOfStanding(topic.standing),
      ...(topic.items.length === 0 ? [] : [itemsText(topic)]),
      day(topic.lastAt),
    ].join(' | '),
    LINE_MAX,
  );
}

// How well a topic matches what was written: an item it holds is named, or its name's words are.
function scorer(about: { text: string; items?: readonly string[] }): (topic: TopicView) => number {
  const searched = searchWords(about.text);
  const mentioned = new Set((about.items ?? []).map((id) => id.toUpperCase()));
  return (topic) => {
    const named = topic.items.some(({ id }) => mentioned.has(id) || namesItem(about.text, id));
    const own = searched.length > 0 ? searchWords(topic.name) : [];
    const held = own.length > 0 ? wordsHeld(about.text, own) : 0;
    return (named ? 100 : 0) + (held >= Math.min(2, own.length) ? held : 0);
  };
}

// The topics the words are about (the best matches first, at most `max`), with the latest one for a
// short message that matches none: what a wake gives so the assistant needs no read of the talk.
export function topicsAbout(
  project: Context,
  about: { text: string; items?: readonly string[] },
  max: number,
  now: Clock = systemClock,
): { topics: TopicView[]; latest: boolean } {
  const { topics } = readTopics(project, now);
  const score = scorer(about);
  const matched = topics
    .filter((topic) => score(topic) > 0)
    .sort((a, b) => score(b) - score(a))
    .slice(0, max);
  if (matched.length > 0) return { topics: matched, latest: false };
  const [latest] = topics;
  return about.text.length <= SHORT_MESSAGE_CHARS && latest !== undefined
    ? { topics: [latest], latest: true }
    : { topics: [], latest: false };
}

const SHORT_MESSAGE_CHARS = 140;

// Which topics the assistant is told of: the ones with an item not closed or touched in the last 48
// hours, the 8 most recent, and those whose words or items match what the person wrote; at most 12
// and 1,400 characters, the matching ones first, then the latest talked about.
export function shortList(
  project: Context,
  about: { text: string; items?: readonly string[] } = { text: '' },
  now: Clock = systemClock,
  // What heads the list, when the one that comes with a message is not what it is read for, or
  // when whoever reads it names a topic another way (then with what to say while there is none).
  look?: string | { heading: string; none: string },
): string {
  const { topics } = readTopics(project, now);
  const header =
    (typeof look === 'string' ? look : look?.heading) ??
    'Topics (reuse one: say --topic <id>; --new-topic "<2-5 words>" only if I would not look for it under these):';
  if (topics.length === 0) {
    if (typeof look === 'string') return 'Topics: none yet.';
    return (
      look?.none ??
      'Topics: none yet. Group a turn with --new-topic "<2-5 words, my language>" in the same say.'
    );
  }
  const at = Date.parse(now());
  const score = scorer(about);
  const scores = new Map(topics.map((topic) => [topic.id, score(topic)]));
  const matches = (topic: TopicView) => (scores.get(topic.id) ?? 0) > 0;
  const open = (topic: TopicView) =>
    topic.items.some(({ state }) => state !== 'done' && state !== 'discarded') ||
    at - Date.parse(topic.lastAt) <= TOUCHED_FOR_MS;
  const recent = new Set(topics.slice(0, SHORT_LIST_RECENT).map(({ id }) => id));
  const chosen = [
    ...topics.filter(matches).sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0)),
    ...topics.filter((topic) => !matches(topic) && (open(topic) || recent.has(topic.id))),
  ].slice(0, SHORT_LIST_MAX_TOPICS);
  const lines: string[] = [];
  let size = header.length;
  for (const topic of chosen) {
    const line = topicLine(topic);
    const rest = topics.length - lines.length - 1;
    // Keep room for the closing line that says how many are left out.
    if (size + line.length + 1 + (rest > 0 ? 70 : 0) > SHORT_LIST_MAX_CHARS) break;
    lines.push(line);
    size += line.length + 1;
  }
  const left = topics.length - lines.length;
  return [
    header,
    ...lines,
    ...(left > 0 ? [`(${left} more: otea search "<words>" finds them by name)`] : []),
  ].join('\n');
}

// ---- assigning turns ----

type Placed = { id: string; name: string };

const placedOf = (db: DatabaseSync, topics: readonly number[]): Placed[] =>
  topics.flatMap((id) => {
    const row = selectTopicRow(db, id);
    return row === undefined ? [] : [{ id: topicRef(row.id), name: row.name }];
  });

// The topics a turn stands in now.
export function topicsOfTurn(db: DatabaseSync, root: number): Placed[] {
  return placedOf(
    db,
    selectTurnRows(db, root).map(({ topic }) => topic),
  );
}

// What the assistant says about topics in a say.
export type TopicSaid = {
  topics?: readonly string[];
  newTopics?: readonly string[];
  name?: string;
};

function recentRefs(db: DatabaseSync): string {
  const live = selectLiveTopics(db)
    .slice(-5)
    .reverse()
    .map((row) => `${topicRef(row.id)} «${cutText(row.name, 30)}»`);
  return live.length === 0 ? 'there are none yet' : live.join(', ');
}

const lockWords = (how: TopicHow) =>
  how === 'person' ? 'the person put it' : 'it follows the message it cites';

// The assistant puts the turn `root` in topics it names (--topic), or in new ones (--new-topic). What
// the person set (where a turn stands, a name) is never changed, and the refusal says so; a topic
// that is wrong is refused with what to use, never the words of the say: that is already said.
export function placeAssistantTopics(
  project: Context,
  root: number,
  said: TopicSaid,
  at: string,
): { placed: Placed[]; notes: string[] } {
  const { db } = project;
  const notes: string[] = [];
  const wanted: number[] = [];
  const names = said.newTopics ?? [];
  if ((said.topics ?? []).length === 0 && names.length === 0 && said.name === undefined) {
    return { placed: [], notes };
  }
  for (const given of said.topics ?? []) {
    const id = topicIdOf(given);
    const row = id === undefined ? undefined : selectTopicRow(db, id);
    if (row === undefined || (row.joinedInto === null && !selectTopicRows(db, row.id).length)) {
      notes.push(
        `Not in topic "${given}": no such topic. Use one of ${recentRefs(db)}, or --new-topic "<name>"`,
      );
    } else if (row.joinedInto !== null) {
      const now = finalTopic(db, row.id);
      notes.push(
        `Not in topic ${topicRef(row.id)}: the person joined it into ${now === undefined ? 'another' : `${topicRef(now.id)} «${now.name}»`}. Use ${now === undefined ? 'another' : topicRef(now.id)}`,
      );
    } else if (!wanted.includes(row.id)) wanted.push(row.id);
  }
  const live = selectLiveTopics(db);
  const created: { name: string }[] = [];
  const fresh: string[] = [];
  for (const given of names) {
    const checked = checkedName(given);
    if ('problem' in checked) {
      notes.push(`Not created "${given.slice(0, 40)}": ${checked.problem}`);
      continue;
    }
    const near = live.find((row) => nearEqual(row.name, checked.name));
    if (near !== undefined) {
      notes.push(
        `Not created «${checked.name}»: it is close to ${topicRef(near.id)} «${near.name}». Use --topic ${topicRef(near.id)}`,
      );
    } else if (!created.some(({ name }) => nearEqual(name, checked.name))) {
      created.push({ name: checked.name });
      fresh.push(checked.name);
    }
  }
  const here = selectTurnRows(db, root);
  const locked = here.find(({ how }) => how === 'person' || how === 'cite');
  if (locked !== undefined && (wanted.length > 0 || fresh.length > 0)) {
    const stands = here.filter(({ how }) => how === 'person' || how === 'cite');
    const mismatch = wanted.some((id) => !stands.some(({ topic }) => topic === id));
    if (mismatch || fresh.length > 0) {
      notes.push(
        `Topic not changed: this turn stands in ${placedOf(
          db,
          stands.map(({ topic }) => topic),
        )
          .map(({ id, name }) => `${id} «${name}»`)
          .join(', ')} (${lockWords(locked.how)}), and that is final`,
      );
    }
  } else if (wanted.length > 0 || fresh.length > 0) {
    for (const row of here)
      if (row.how === 'item' || row.how === 'upgrade') removeTurn(db, root, row.topic);
    for (const name of fresh) wanted.push(insertTopic(db, { name, by: 'assistant', at }));
    for (const id of wanted) putTurn(db, { root, topic: id, how: 'assistant', at });
  }
  if (said.name !== undefined) renameByAssistant(db, wanted, said.name, at, notes);
  return { placed: topicsOfTurn(db, root), notes };
}

function renameByAssistant(
  db: DatabaseSync,
  targets: readonly number[],
  name: string,
  at: string,
  notes: string[],
): void {
  const [target] = targets;
  if (targets.length !== 1 || target === undefined) {
    notes.push('Not renamed: --topic-name goes with exactly one --topic');
    return;
  }
  const row = selectTopicRow(db, target);
  const checked = checkedName(name);
  if (row === undefined) return;
  if ('problem' in checked) {
    notes.push(`Not renamed ${topicRef(row.id)}: ${checked.problem}`);
  } else if (row.nameBy === 'person') {
    // A name Otea gave from an item's title at the upgrade is nobody's choice: the assistant may
    // rename it, and from then on the name is its own.
    notes.push(
      `Not renamed ${topicRef(row.id)}: the person named it, and their names stay. It stays «${row.name}»`,
    );
  } else if (
    selectLiveTopics(db).some((other) => other.id !== row.id && nearEqual(other.name, checked.name))
  ) {
    notes.push(
      `Not renamed ${topicRef(row.id)}: another topic has a name close to «${checked.name}»`,
    );
  } else renameTopicRow(db, row.id, checked.name, 'assistant', at);
}

// The rule's last step: a turn that is about exactly one item joins the topic that holds that item.
// A turn that names several items joins nothing by itself (in the trial that welded unrelated
// matters), however it came to name them: a turn the item rule alone had placed (nothing else said
// where it stands) goes back to none when a later say makes it name a second item, as if it had named
// both at once. It never moves a turn that stands somewhere by anyone's word.
// When two topics hold the item the one talked about last is taken: the matter being talked about
// now is the live one, an older one holds the item only because it was talked about before, and the
// person can move the turn at any time.
export function placeByItem(db: DatabaseSync, root: number, at: string): void {
  const here = selectTurnRows(db, root);
  const items = selectItemsOfRoot(db, root);
  if (here.length > 0) {
    if (items.length !== 1 && here.every(({ how }) => how === 'item' || how === 'upgrade')) {
      for (const row of here) removeTurn(db, root, row.topic);
    }
    return;
  }
  const [item] = items;
  if (items.length !== 1 || item === undefined) return;
  const [topic] = selectTopicsOfItem(db, item);
  if (topic !== undefined) putTurn(db, { root, topic, how: 'item', at });
}

// A message that answers or cites another stands where that turn stands (the person's word, if they
// said none).
function placeByCite(db: DatabaseSync, root: number, from: number, at: string): void {
  for (const row of selectTurnRows(db, from)) {
    const live = finalTopic(db, row.topic);
    if (live !== undefined) putTurn(db, { root, topic: live.id, how: 'cite', at });
  }
}

// Where the person's turn stands: the topic they wrote in (followed to the one that took it when it
// was joined meanwhile), else where the message it cites or answers stands. The words always go in:
// a topic that does not exist is left out, and the notes say so.
export function placePersonTurn(
  db: DatabaseSync,
  root: number,
  input: { topic?: string | undefined; cites?: number | undefined; replyTo?: number | undefined },
  at: string,
  // Out: the same notes as codes (see NoteCode), for a surface that says them in its own language.
  codes: NoteCode[] = [],
): string[] {
  const notes: string[] = [];
  if (input.topic !== undefined) {
    const id = topicIdOf(input.topic);
    const asked = id === undefined ? undefined : selectTopicRow(db, id);
    const live = asked === undefined ? undefined : finalTopic(db, asked.id);
    if (live !== undefined) {
      putTurn(db, { root, topic: live.id, how: 'person', at });
      if (asked !== undefined && live.id !== asked.id) {
        notes.push(
          `Topic ${input.topic} was joined into ${topicRef(live.id)}: the message went there`,
        );
        codes.push({ code: 'topic_joined', topic: input.topic, into: topicRef(live.id) });
      }
      return notes;
    }
    notes.push(`Topic ${input.topic} does not exist: the message was sent in no topic`);
    codes.push({ code: 'topic_gone', topic: input.topic });
  }
  for (const from of [input.cites, input.replyTo]) {
    const message = from === undefined ? undefined : selectMessage(db, from);
    if (message !== undefined) placeByCite(db, root, message.root, at);
  }
  return notes;
}

// ---- what the assistant reads of a topic ----

const MESSAGE_CUT = 300;

const stoppedMark = (message: Message): string => (message.stopped ? ` ${STOPPED_MARK}` : '');

function lineOf(message: Message): string {
  return `    [${message.id}] ${message.author === 'person' ? 'person' : message.by}, ${timeText(message.at)}: ${cutText(message.text, MESSAGE_CUT)}${stoppedMark(message)}`;
}

// The context a message carries to the assistant: the words it cites, who said them and when, and
// when it was sent in a topic (or answers into one) where that topic stands and its last messages
// (3,000 characters at most), so it needs no other read. A topic already told in this read is named.
export function topicNotes(
  project: Context,
  messages: readonly Message[],
  now: Clock = systemClock,
  // Messages the reader already had: a topic's are not said again.
  seen?: ReadonlySet<number>,
): Map<number, string> {
  const notes = new Map<number, string>();
  const told = new Map<number, number>();
  const { db } = project;
  let views: TopicView[] | undefined;
  for (const message of messages) {
    if (message.author !== 'person' || message.id !== message.root) continue;
    const lines: string[] = [];
    if (message.cites !== null) {
      const cited = selectMessage(db, message.cites);
      lines.push(
        cited === undefined
          ? `cites [${message.cites}], which is gone: the person took it back, so its words are not here`
          : `cites [${cited.id}] ${cited.author === 'person' ? 'person' : cited.by}, ${timeText(cited.at)}: "${cutText(cited.text, CITED_MAX_CHARS)}"${stoppedMark(cited)}`,
      );
    }
    const rows = selectTurnRows(db, message.root).filter(
      ({ how }) => how === 'person' || how === 'cite',
    );
    for (const row of rows) {
      views ??= readTopics(project, now).topics;
      const view = views.find(({ id }) => id === topicRef(row.topic));
      if (view === undefined) continue;
      const head = `in topic ${view.id} «${view.name}» (${textOfStanding(view.standing)})`;
      const before = told.get(row.topic);
      if (before !== undefined) {
        lines.push(`${head}: the last messages are above, at [${before}]`);
        continue;
      }
      told.set(row.topic, message.id);
      const ids = selectTopicMessageIds(db, row.topic).filter(
        (id) => id < message.id && !seen?.has(id),
      );
      const recent = selectMessagesByIds(db, ids.slice(-12)).map(lineOf);
      const kept: string[] = [];
      let size = 0;
      for (const line of recent.reverse()) {
        if (size + line.length > TOPIC_CONTEXT_MAX_CHARS) break;
        kept.unshift(line);
        size += line.length;
      }
      lines.push(`${head}${kept.length === 0 ? '' : `; its last messages:\n${kept.join('\n')}`}`);
    }
    if (lines.length > 0) notes.set(message.id, lines.join('\n  '));
  }
  return notes;
}

// ---- the person's acts: each leaves who and when, and what an undo puts back ----

export type TopicActResult = {
  act: { id: number; kind: TopicActKind; at: string; by: string };
  // What to send to undo it.
  undo: { act: number };
  topic: TopicView | undefined;
  // Topics this act left empty (they disappear from the list).
  emptied: string[];
};

type ActData = { touches: string[] } & Record<string, unknown>;

function record(
  db: DatabaseSync,
  kind: TopicActKind,
  by: string,
  at: string,
  data: ActData,
): { id: number; kind: TopicActKind; at: string; by: string } {
  return { id: insertAct(db, { kind, at, by, data }), kind, at, by };
}

function finish(
  project: Context,
  act: ReturnType<typeof record>,
  topic: number | undefined,
  before: readonly number[],
  now: Clock,
): TopicActResult {
  const { topics } = readTopics(project, now);
  const left = new Set(topics.map(({ id }) => id));
  return {
    act,
    undo: { act: act.id },
    topic: topic === undefined ? undefined : topics.find(({ id }) => id === topicRef(topic)),
    emptied: before.map(topicRef).filter((ref) => !left.has(ref)),
  };
}

// The person names a topic: their word, which the assistant never changes.
export function renameTopic(
  project: Context,
  ref: string,
  name: string,
  by: string,
  now: Clock = systemClock,
): TopicActResult {
  const checked = checkedName(name);
  if ('problem' in checked) invalid(`Not renamed: ${checked.problem}`);
  return joinTransaction(project.db, () => {
    const row = requireTopic(project.db, ref);
    const at = now();
    const act = record(project.db, 'rename', by, at, {
      touches: [`topic:${row.id}`],
      topic: row.id,
      before: { name: row.name, nameBy: row.nameBy, nameAt: row.nameAt },
    });
    renameTopicRow(project.db, row.id, checked.name, 'person', at);
    return finish(project, act, row.id, [], now);
  });
}

export type MoveInput = {
  // Any message of the turn.
  message: number;
  // The topic it goes to, or the name of a new one (a name close to an existing one reuses it).
  to?: string;
  name?: string;
  // Move it out of this topic only (a turn in two keeps the other); without it the turn leaves
  // every topic it stood in.
  from?: string;
  // Stand also in `to`, leaving where it stands.
  also?: boolean;
};

// The person puts a turn in a topic (or moves it), final against what the assistant says later.
export function moveTurn(
  project: Context,
  input: MoveInput,
  by: string,
  now: Clock = systemClock,
): TopicActResult & { reused: boolean } {
  const { db } = project;
  if ((input.to === undefined) === (input.name === undefined))
    invalid('Give the topic to go to (to) or the name of a new one (name), not both');
  return joinTransaction(db, () => {
    const message = selectMessage(db, input.message);
    if (message === undefined) throw new OteaError('not_found', `No message ${input.message}`);
    const root = message.root;
    const at = now();
    const before = selectTurnRows(db, root);
    let reused = false;
    let target: number;
    let created: number | undefined;
    if (input.to !== undefined) {
      target = requireTopic(db, input.to).id;
    } else {
      const checked = checkedName(input.name ?? '');
      if ('problem' in checked) invalid(`Not moved: ${checked.problem}`);
      // A name the person types makes their topic, never one that only looks like another: only the
      // same name (case and spacing aside) goes to the one that exists, and `reused` says so.
      const same = selectLiveTopics(db).find((row) => sameName(row.name, checked.name));
      if (same === undefined) {
        created = insertTopic(db, { name: checked.name, by: 'person', at });
        target = created;
      } else {
        target = same.id;
        reused = true;
      }
    }
    // `from` is where the turn leaves, after following joins: a topic that does not hold it is
    // refused, so a move never becomes an «also».
    let out: number[];
    if (input.also === true) out = [];
    else if (input.from === undefined) out = before.map(({ topic }) => topic);
    else {
      const left = finalTopic(db, requireFrom(db, input.from));
      const stands = before.map(({ topic }) => topic);
      if (left === undefined || !stands.includes(left.id)) {
        const where = placedOf(db, stands).map(({ id }) => id);
        invalid(
          `Not moved: the turn does not stand in ${input.from}${where.length === 0 ? ' (it stands in no topic)' : ` (it stands in ${where.join(', ')})`}`,
        );
      }
      out = [left.id];
    }
    const act = record(db, input.also === true ? 'also' : 'move', by, at, {
      touches: [`root:${root}`, ...(created === undefined ? [] : [`topic:${created}`])],
      root,
      before,
      created: created ?? null,
      // The topics the move touched, apart from `touches` (which decides what an undo conflicts
      // with: a later rename of the target must not block it): where the turn went and the ones it
      // left. The tidy step reads them, so a topic the person moved a turn into or out of stays theirs
      // even when the move was undone.
      target,
      topics: [target, ...before.map(({ topic }) => topic)],
    });
    for (const topic of out) if (topic !== target) removeTurn(db, root, topic);
    putTurn(db, { root, topic: target, how: 'person', at });
    return {
      ...finish(
        project,
        act,
        target,
        before.map(({ topic }) => topic),
        now,
      ),
      reused,
    };
  });
}

const sameName = (a: string, b: string) =>
  a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

function requireFrom(db: DatabaseSync, ref: string): number {
  const id = topicIdOf(ref);
  if (id === undefined || selectTopicRow(db, id) === undefined) {
    throw new OteaError('not_found', `No topic ${ref}`);
  }
  return id;
}

// The person joins a topic into another: its turns (and so its items) stand in the other, and the
// joined id answers with where it went. The other topic keeps its name.
export function joinTopics(
  project: Context,
  ref: string,
  into: string,
  by: string,
  now: Clock = systemClock,
): TopicActResult {
  const { db } = project;
  return joinTransaction(db, () => {
    const from = requireTopic(db, ref);
    const target = finalTopic(db, requireFrom(db, into));
    if (target === undefined) throw new OteaError('not_found', `No topic ${into}`);
    if (target.id === from.id) invalid(`Not joined: ${ref} cannot join into itself`);
    const at = now();
    const moved = selectTopicRows(db, from.id);
    const overlapped = moved.flatMap(({ root }) =>
      selectTurnRows(db, root).filter(({ topic }) => topic === target.id),
    );
    const act = record(db, 'join', by, at, {
      touches: [
        `topic:${from.id}`,
        `topic:${target.id}`,
        ...moved.map(({ root }) => `root:${root}`),
      ],
      from: from.id,
      into: target.id,
      moved,
      overlapped,
    });
    for (const row of moved) {
      removeTurn(db, row.root, from.id);
      putTurn(db, { root: row.root, topic: target.id, how: 'person', at });
    }
    setJoinedInto(db, from.id, target.id, at);
    return finish(project, act, target.id, [from.id], now);
  });
}

// ---- what Otea tidies on its own (the older conversation, src/app/older.ts) ----

// A topic the person never touched: not named by them, no turn put in it by their hand (or cited),
// and none of their acts (a rename, a move, a join, even undone) on it. Only such a topic is joined
// or renamed by the assistant's tidy step; the person's word is final, and a topic they touched is theirs.
export function untouchedTopic(db: DatabaseSync, id: number): boolean {
  const row = selectTopicRow(db, id);
  if (row === undefined || row.nameBy === 'person') return false;
  const held = db
    .prepare("SELECT 1 FROM talk_topic_turns WHERE topic = ? AND how IN ('person', 'cite') LIMIT 1")
    .get(id);
  if (held !== undefined) return false;
  // Their acts on it, even undone: a rename, a join, or a move of a turn into it or out of it (`topics`,
  // `target` and `before` of the act, read apart from `touches`, which only decides what an undo
  // conflicts with, so a later rename of a move's target never blocks undoing the move).
  const acted = db
    .prepare(
      `SELECT 1 FROM talk_topic_acts a WHERE a.by <> 'otea' AND (
         EXISTS (SELECT 1 FROM json_each(a.data, '$.touches') j WHERE j.value = :key)
         OR EXISTS (SELECT 1 FROM json_each(a.data, '$.topics') j WHERE j.value = :id)
         OR json_extract(a.data, '$.target') = :id
         OR (a.kind IN ('move', 'also') AND EXISTS (
           SELECT 1 FROM json_each(a.data, '$.before') j WHERE json_extract(j.value, '$.topic') = :id))
       ) LIMIT 1`,
    )
    .get({ key: `topic:${id}`, id });
  return acted === undefined;
}

// Why the tidy step may not change this topic, or nothing when it may: it is a topic of its own, from
// the older conversation (the upgrade made it, or a sort-older answer: recorded, never guessed), and
// the person never touched it.
function tidyRefusal(db: DatabaseSync, id: number): string | undefined {
  const ref = topicRef(id);
  const row = selectTopicRow(db, id);
  if (row === undefined) return `${ref} is no topic there is`;
  if (row.joinedInto !== null)
    return `${ref} was joined into ${topicRef(row.joinedInto)}: it is no topic of its own`;
  if (!isOlderTopic(db, id))
    return `${ref} is not from the older conversation (it was made by a say or by the person), and the tidy step leaves it as it is`;
  if (!untouchedTopic(db, id))
    return `${ref} is one the person touched (named, joined, or moved a turn into it or out of it): their word is final`;
  return undefined;
}

// Otea (on the assistant's word) joins `from` into `into`: the turns keep their dates and how they got
// there (a join of the person's marks them as theirs; this one does not). The act is recorded as
// Otea's own (talk_topic_acts, by `otea`) with what an undo needs, so `undoTopicAct` can take it back
// by its number; the desk shows no button or list for it today. Returns why not, or nothing.
export function joinByOtea(
  project: Context,
  from: number,
  into: number,
  at: string,
): string | undefined {
  const { db } = project;
  const a = selectTopicRow(db, from);
  const b = finalTopic(db, into);
  if (a === undefined || b === undefined) return 'no such topic';
  if (a.id === b.id) return 'it is the same topic';
  for (const id of [a.id, b.id]) {
    const why = tidyRefusal(db, id);
    if (why !== undefined) return why;
  }
  const moved = selectTopicRows(db, a.id);
  const overlapped = moved.flatMap(({ root }) =>
    selectTurnRows(db, root).filter(({ topic }) => topic === b.id),
  );
  record(db, 'join', 'otea', at, {
    touches: [`topic:${a.id}`, `topic:${b.id}`, ...moved.map(({ root }) => `root:${root}`)],
    from: a.id,
    into: b.id,
    moved,
    overlapped,
  });
  for (const row of moved) {
    removeTurn(db, row.root, a.id);
    if (!overlapped.some(({ root }) => root === row.root)) putTurn(db, { ...row, topic: b.id });
  }
  setJoinedInto(db, a.id, b.id, at);
  return undefined;
}

// The same for a name: an untouched topic only, a name that says the matter and is not close to
// another topic's.
export function renameByOtea(
  project: Context,
  id: number,
  name: string,
  at: string,
): string | undefined {
  const { db } = project;
  const why = tidyRefusal(db, id);
  if (why !== undefined) return why;
  const row = selectTopicRow(db, id);
  if (row === undefined) return 'no such topic';
  const checked = checkedName(name);
  if ('problem' in checked) return checked.problem;
  if (
    selectLiveTopics(db).some((other) => other.id !== row.id && nearEqual(other.name, checked.name))
  )
    return `another topic has a name close to «${checked.name}»`;
  record(db, 'rename', 'otea', at, {
    touches: [`topic:${row.id}`],
    topic: row.id,
    before: { name: row.name, nameBy: row.nameBy, nameAt: row.nameAt },
  });
  renameTopicRow(db, row.id, checked.name, 'assistant', at);
  return undefined;
}

function conflict(act: ActRow, later: readonly ActRow[]): ActRow | undefined {
  const mine = new Set((act.data as ActData).touches);
  return later.find(({ data }) => (data as ActData).touches.some((key) => mine.has(key)));
}

// The person takes an act back: what was there is put back exactly (the turns, the name, the topic),
// and what the assistant added meanwhile stays. An act that a later one of theirs built on is undone
// after that one.
export function undoTopicAct(
  project: Context,
  id: number,
  now: Clock = systemClock,
): { undone: { id: number; kind: TopicActKind }; topic: TopicView | undefined; emptied: string[] } {
  const { db } = project;
  return joinTransaction(db, () => {
    const act = selectAct(db, id);
    if (act === undefined) throw new OteaError('not_found', `No act ${id}`);
    const refuse = (why: string): never => {
      throw new OteaError('not_undoable', `Act ${id}: ${why}`);
    };
    if (act.undoneAt !== null) return refuse('it was already undone');
    const later = conflict(act, selectActsAfter(db, id));
    if (later !== undefined)
      return refuse(`act ${later.id} changed the same thing: undo that first`);
    const at = now();
    const data = act.data as ActData;
    let shown: number | undefined;
    const touched: number[] = [];
    if (act.kind === 'rename') {
      const was = data.before as { name: string; nameBy: TopicRow['nameBy']; nameAt: string };
      shown = data.topic as number;
      renameTopicRow(db, shown, was.name, was.nameBy, was.nameAt);
    } else if (act.kind === 'join') {
      const [from, into] = [data.from as number, data.into as number];
      const moved = data.moved as TurnRow[];
      const overlapped = new Map((data.overlapped as TurnRow[]).map((row) => [row.root, row]));
      setJoinedInto(db, from, null, null);
      for (const row of moved) {
        removeTurn(db, row.root, into);
        const prior = overlapped.get(row.root);
        if (prior !== undefined) putTurn(db, prior);
        putTurn(db, row);
      }
      shown = from;
      touched.push(into);
    } else {
      const root = data.root as number;
      for (const row of selectTurnRows(db, root)) {
        touched.push(row.topic);
        removeTurn(db, root, row.topic);
      }
      // Back where it stood, following the joins since: a turn ends in a live topic or in none.
      for (const row of data.before as TurnRow[]) {
        const live = finalTopic(db, row.topic);
        if (live !== undefined) putTurn(db, { ...row, topic: live.id });
        shown ??= live?.id;
      }
    }
    markActUndone(db, id, at);
    const { topics } = readTopics(project, now);
    const left = new Set(topics.map(({ id: ref }) => ref));
    return {
      undone: { id, kind: act.kind },
      topic:
        shown === undefined ? undefined : topics.find(({ id: ref }) => ref === topicRef(shown)),
      emptied: touched.map(topicRef).filter((ref) => !left.has(ref)),
    };
  });
}
