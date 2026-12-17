import type { DatabaseSync } from 'node:sqlite';
import type { NameBy, TopicActKind, TopicHow } from '../core/topics.ts';

// The rows of the conversation's topics (core/topics.ts): the topics, the turns that stand in them
// and the person's acts with what an undo puts back.

export type TopicRow = {
  id: number;
  name: string;
  nameBy: NameBy;
  nameAt: string;
  createdAt: string;
  createdBy: NameBy;
  joinedInto: number | null;
  joinedAt: string | null;
};

type RawTopic = {
  id: number;
  name: string;
  name_by: NameBy;
  name_at: string;
  created_at: string;
  created_by: NameBy;
  joined_into: number | null;
  joined_at: string | null;
};

const topicOf = (row: RawTopic): TopicRow => ({
  id: row.id,
  name: row.name,
  nameBy: row.name_by,
  nameAt: row.name_at,
  createdAt: row.created_at,
  createdBy: row.created_by,
  joinedInto: row.joined_into,
  joinedAt: row.joined_at,
});

const COLUMNS = 'id, name, name_by, name_at, created_at, created_by, joined_into, joined_at';

export function insertTopic(
  db: DatabaseSync,
  topic: { name: string; by: NameBy; at: string },
): number {
  const result = db
    .prepare(
      `INSERT INTO talk_topics (name, name_by, name_at, created_at, created_by)
       VALUES (:name, :by, :at, :at, :by)`,
    )
    .run(topic);
  return Number(result.lastInsertRowid);
}

export function selectTopicRow(db: DatabaseSync, id: number): TopicRow | undefined {
  const row = db.prepare(`SELECT ${COLUMNS} FROM talk_topics WHERE id = ?`).get(id) as
    | RawTopic
    | undefined;
  return row === undefined ? undefined : topicOf(row);
}

// The topic an id stands for now: a topic that joined another is that other (and so on).
export function finalTopic(db: DatabaseSync, id: number): TopicRow | undefined {
  let row = selectTopicRow(db, id);
  for (let hops = 0; row?.joinedInto != null && hops < 100; hops += 1) {
    row = selectTopicRow(db, row.joinedInto);
  }
  return row;
}

// The topics that stand for themselves: not joined into another, and not empty (an empty topic
// disappears).
export function selectLiveTopics(db: DatabaseSync): TopicRow[] {
  const rows = db
    .prepare(
      `SELECT ${COLUMNS} FROM talk_topics t
       WHERE t.joined_into IS NULL AND EXISTS (SELECT 1 FROM talk_topic_turns u WHERE u.topic = t.id)
       ORDER BY t.id`,
    )
    .all() as RawTopic[];
  return rows.map(topicOf);
}

export function renameTopicRow(
  db: DatabaseSync,
  id: number,
  name: string,
  by: NameBy,
  at: string,
): void {
  db.prepare('UPDATE talk_topics SET name = ?, name_by = ?, name_at = ? WHERE id = ?').run(
    name,
    by,
    at,
    id,
  );
}

export function setJoinedInto(
  db: DatabaseSync,
  id: number,
  into: number | null,
  at: string | null,
): void {
  db.prepare('UPDATE talk_topics SET joined_into = ?, joined_at = ? WHERE id = ?').run(
    into,
    at,
    id,
  );
}

export type TurnRow = { root: number; topic: number; how: TopicHow; at: string };

export function selectTurnRows(db: DatabaseSync, root: number): TurnRow[] {
  return db
    .prepare('SELECT root, topic, how, at FROM talk_topic_turns WHERE root = ? ORDER BY rowid')
    .all(root) as TurnRow[];
}

export function selectTopicRows(db: DatabaseSync, topic: number): TurnRow[] {
  return db
    .prepare('SELECT root, topic, how, at FROM talk_topic_turns WHERE topic = ? ORDER BY root')
    .all(topic) as TurnRow[];
}

export function putTurn(db: DatabaseSync, row: TurnRow): void {
  db.prepare(
    `INSERT INTO talk_topic_turns (root, topic, how, at) VALUES (:root, :topic, :how, :at)
     ON CONFLICT (root, topic) DO UPDATE SET how = excluded.how, at = excluded.at`,
  ).run(row);
}

export function removeTurn(db: DatabaseSync, root: number, topic: number): void {
  db.prepare('DELETE FROM talk_topic_turns WHERE root = ? AND topic = ?').run(root, topic);
}

// The topics (ids as stored, so possibly joined ones) of each of these turns.
export function topicsOfRoots(db: DatabaseSync, roots: readonly number[]): Map<number, number[]> {
  const found = new Map<number, number[]>();
  if (roots.length === 0) return found;
  const rows = db
    .prepare(
      `SELECT root, topic FROM talk_topic_turns WHERE root IN (${roots.map(() => '?').join(',')}) ORDER BY rowid`,
    )
    .all(...roots) as { root: number; topic: number }[];
  for (const { root, topic } of rows) found.set(root, [...(found.get(root) ?? []), topic]);
  return found;
}

export type TopicStats = {
  topic: number;
  turns: number;
  messages: number;
  firstAt: string;
  lastAt: string;
};

// One pass over every topic's turns: how many turns and messages, and when the first and the last
// message were said.
export function selectTopicStats(db: DatabaseSync): Map<number, TopicStats> {
  const rows = db
    .prepare(
      `SELECT u.topic AS topic, COUNT(DISTINCT u.root) AS turns, COUNT(m.id) AS messages,
              MIN(m.at) AS firstAt, MAX(m.at) AS lastAt
       FROM talk_topic_turns u JOIN conversation_messages m ON m.root = u.root
       GROUP BY u.topic`,
    )
    .all() as TopicStats[];
  return new Map(rows.map((row) => [row.topic, row]));
}

// The one rule for whether a topic holds an item (what decides where it stands, which items it lists
// and which topic an item's news joins): the item was made from a turn of the topic, or a turn of the
// topic is about that item alone. An item that is one of several a turn names is only mentioned: it
// never makes the topic wait for the person. `l` is the link of the turn `u.root` with the item.
// An item is made once: by the first turn that says so (an older Otea also wrote it of a later
// summary that listed the day's items).
const HOLDS = `((l.made = 1 AND NOT EXISTS (SELECT 1 FROM conversation_links f
    WHERE f.item_id = l.item_id AND f.made = 1 AND f.rowid < l.rowid)) OR (SELECT COUNT(DISTINCT x.item_id) FROM conversation_links x
  WHERE x.message_id = l.message_id) = 1)`;

// The items each topic holds (HOLDS), in the order they were linked.
export function selectTopicItems(db: DatabaseSync): Map<number, string[]> {
  const rows = db
    .prepare(
      `SELECT u.topic AS topic, l.item_id AS item FROM talk_topic_turns u
       JOIN conversation_links l ON l.message_id = u.root WHERE ${HOLDS} ORDER BY l.rowid`,
    )
    .all() as { topic: number; item: string }[];
  const items = new Map<number, string[]>();
  for (const { topic, item } of rows) {
    const held = items.get(topic) ?? [];
    if (!held.includes(item)) items.set(topic, [...held, item]);
  }
  return items;
}

// How many messages a topic has on each day it was talked about.
export function selectTopicDays(
  db: DatabaseSync,
): Map<number, { day: string; messages: number }[]> {
  const rows = db
    .prepare(
      `SELECT u.topic AS topic, substr(m.at, 1, 10) AS day, COUNT(*) AS messages
       FROM talk_topic_turns u JOIN conversation_messages m ON m.root = u.root
       GROUP BY u.topic, substr(m.at, 1, 10) ORDER BY u.topic, day`,
    )
    .all() as { topic: number; day: string; messages: number }[];
  const days = new Map<number, { day: string; messages: number }[]>();
  for (const { topic, ...rest } of rows) days.set(topic, [...(days.get(topic) ?? []), rest]);
  return days;
}

// What each topic's last message was: who said it.
export function selectTopicLastBy(
  db: DatabaseSync,
): Map<number, { by: 'person' | 'assistant'; text: string }> {
  // Two plain reads (the last message of each topic, then who said those and what), not a lookup per row.
  const last = db
    .prepare(
      `SELECT u.topic AS topic, MAX(m.id) AS id FROM talk_topic_turns u
       JOIN conversation_messages m ON m.root = u.root GROUP BY u.topic`,
    )
    .all() as { topic: number; id: number }[];
  const said = new Map(
    (
      db
        .prepare(
          'SELECT id, author, text FROM conversation_messages WHERE id IN (SELECT value FROM json_each(?))',
        )
        .all(JSON.stringify(last.map(({ id }) => id))) as {
        id: number;
        author: string;
        text: string;
      }[]
    ).map(({ id, author, text }) => [
      id,
      { by: author === 'person' ? 'person' : 'assistant', text },
    ]),
  );
  return new Map(
    last.map(({ topic, id }) => [
      topic,
      (said.get(id) ?? { by: 'assistant', text: '' }) as {
        by: 'person' | 'assistant';
        text: string;
      },
    ]),
  );
}

// The topics (live, with their turns) that hold an item, the latest talked about first.
export function selectTopicsOfItem(db: DatabaseSync, item: string): number[] {
  const rows = db
    .prepare(
      `SELECT u.topic AS topic FROM talk_topic_turns u
       JOIN conversation_links l ON l.message_id = u.root
       JOIN talk_topics t ON t.id = u.topic AND t.joined_into IS NULL
       JOIN conversation_messages m ON m.root = u.root
       WHERE l.item_id = ? AND ${HOLDS} GROUP BY u.topic ORDER BY MAX(m.at) DESC, u.topic DESC`,
    )
    .all(item) as { topic: number }[];
  return rows.map(({ topic }) => topic);
}

// The items a turn is about.
export function selectItemsOfRoot(db: DatabaseSync, root: number): string[] {
  const rows = db
    .prepare('SELECT DISTINCT item_id AS item FROM conversation_links WHERE message_id = ?')
    .all(root) as { item: string }[];
  return rows.map(({ item }) => item);
}

// The turns of a topic with their messages, oldest first.
export function selectTopicMessageIds(db: DatabaseSync, topic: number): number[] {
  const rows = db
    .prepare(
      `SELECT m.id FROM conversation_messages m
       WHERE m.root IN (SELECT root FROM talk_topic_turns WHERE topic = ?) ORDER BY m.id`,
    )
    .all(topic) as { id: number }[];
  return rows.map(({ id }) => id);
}

export type ActRow = {
  id: number;
  kind: TopicActKind;
  at: string;
  by: string;
  data: unknown;
  undoneAt: string | null;
};

export function insertAct(
  db: DatabaseSync,
  act: { kind: TopicActKind; at: string; by: string; data: unknown },
): number {
  const result = db
    .prepare('INSERT INTO talk_topic_acts (kind, at, by, data) VALUES (?, ?, ?, ?)')
    .run(act.kind, act.at, act.by, JSON.stringify(act.data));
  return Number(result.lastInsertRowid);
}

type RawAct = {
  id: number;
  kind: TopicActKind;
  at: string;
  by: string;
  data: string;
  undone_at: string | null;
};

const actOf = (row: RawAct): ActRow => ({
  id: row.id,
  kind: row.kind,
  at: row.at,
  by: row.by,
  data: JSON.parse(row.data),
  undoneAt: row.undone_at,
});

export function selectAct(db: DatabaseSync, id: number): ActRow | undefined {
  const row = db.prepare('SELECT * FROM talk_topic_acts WHERE id = ?').get(id) as
    | RawAct
    | undefined;
  return row === undefined ? undefined : actOf(row);
}

// The acts after `id` that were not undone.
export function selectActsAfter(db: DatabaseSync, id: number): ActRow[] {
  const rows = db
    .prepare('SELECT * FROM talk_topic_acts WHERE id > ? AND undone_at IS NULL ORDER BY id')
    .all(id) as RawAct[];
  return rows.map(actOf);
}

export function markActUndone(db: DatabaseSync, id: number, at: string): void {
  db.prepare('UPDATE talk_topic_acts SET undone_at = ? WHERE id = ?').run(at, id);
}
