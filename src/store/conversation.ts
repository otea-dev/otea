import type { DatabaseSync } from 'node:sqlite';
import type {
  AnswerMode,
  KindBy,
  Message,
  MessageAction,
  MessageAsks,
  MessageAuthor,
  MessageChoice,
  MessageContext,
  MessageFile,
  MessageKind,
} from '../core/conversation.ts';
import { readMarks, storedMarks } from '../core/marks.ts';
import { topicRef } from '../core/topics.ts';
import { topicsOfRoots } from './topics.ts';

// The conversation's rows: messages, the files that came with them and the items each turn
// produced. A message's turn is its root (the person's message that began it, see
// core/conversation.ts); the kind and the links are kept on the root and read through it.

type MessageRow = {
  id: number;
  author: MessageAuthor;
  author_name: string;
  text: string;
  at: string;
  reply_to: number | null;
  root: number;
  read_at: string | null;
  options: string | null;
  recommended: number | null;
  choice: AnswerMode | null;
  choice_option: number | null;
  about: string | null;
  asked: string | null;
  heard_at: string | null;
  action: string | null;
  unverified: number;
  option_text: string | null;
  closed_at: string | null;
  closed_why: string | null;
  context: string | null;
  cites: number | null;
  answered_with: number | null;
  stopped: number;
  asks: MessageAsks | null;
};

const COLUMNS =
  'm.id, m.author, m.author_name, m.text, m.at, m.reply_to, m.root, m.read_at, m.options, m.recommended, m.choice, m.choice_option, m.about, m.asked, m.heard_at, m.action, m.unverified, m.option_text, m.closed_at, m.closed_why, m.context, m.cites, m.answered_with, m.stopped, m.asks';

export function setStopped(db: DatabaseSync, ids: readonly number[]): void {
  const update = db.prepare('UPDATE conversation_messages SET stopped = 1 WHERE id = ?');
  for (const id of ids) update.run(id);
}

// Messages of the person's handed over in one turn, answered by the reply to the last of them.
export function selectLastMessageId(db: DatabaseSync): number {
  const row = db.prepare('SELECT max(id) AS id FROM conversation_messages').get();
  return Number(row?.id ?? 0);
}

// The first card the assistant posted after that message: a question with options of its own.
export function selectCardAfter(db: DatabaseSync, id: number): number | undefined {
  const row = db
    .prepare(
      `SELECT id FROM conversation_messages
        WHERE id > ? AND author = 'assistant' AND options IS NOT NULL ORDER BY id LIMIT 1`,
    )
    .get(id);
  return row === undefined ? undefined : Number(row.id);
}

// Whether, after that message, the person answered a question of the assistant's with options.
export function selectChoiceAnsweredAfter(db: DatabaseSync, id: number): boolean {
  const row = db
    .prepare(
      `SELECT 1 FROM conversation_messages a JOIN conversation_messages q ON q.id = a.reply_to
        WHERE a.id > ? AND a.author = 'person' AND q.author = 'assistant' AND q.options IS NOT NULL LIMIT 1`,
    )
    .get(id);
  return row !== undefined;
}

export function setAnsweredWith(db: DatabaseSync, ids: readonly number[], reply: number): void {
  const update = db.prepare(
    "UPDATE conversation_messages SET answered_with = ? WHERE id = ? AND author = 'person'",
  );
  for (const id of ids) update.run(reply, id);
}

export type NewMessage = {
  author: MessageAuthor;
  name: string;
  text: string;
  at: string;
  replyTo?: number | undefined;
  // Who sent it (the device, or the desk's session), the key it sent it under and a digest of it.
  client?: { scope: string; key: string; digest: string } | undefined;
  // Already read: what is not the person's for the assistant to answer.
  read?: boolean;
  // A question with options to tap.
  options?: readonly string[] | undefined;
  recommended?: number | undefined;
  // What the first option does when the person taps it.
  action?: MessageAction | undefined;
  // What a question of Otea's own answers asks (its pictures and what a tap keeps).
  asks?: MessageAsks | undefined;
  // The assistant's message that Otea could not tie to the session noted for it.
  unverified?: boolean | undefined;
  // ...because the check timed out, not because it found another session (kept as 2 in the same
  // column, so no migration: 0 verified, 1 not tied to the session, 2 not checked in time).
  unchecked?: boolean | undefined;
  // The numbers (from 1) of the options that need the person's own words.
  optionText?: readonly number[] | undefined;
  // The person's answer to a question: how, and what it records when it is only a trace.
  choice?: { mode: AnswerMode; option?: number | undefined; about?: string; asked?: string };
  // What the person was looking at (already validated by app/conversation.ts).
  context?: MessageContext | undefined;
  // The message it cites (the person quoting an earlier one).
  cites?: number | undefined;
};

// A person's message begins a turn; any other joins the turn of the message it answers, or begins
// its own when it answers none.
export function insertMessage(db: DatabaseSync, message: NewMessage): number {
  const above =
    message.author === 'person' || message.replyTo === undefined
      ? undefined
      : (
          db.prepare('SELECT root FROM conversation_messages WHERE id = ?').get(message.replyTo) as
            | { root: number }
            | undefined
        )?.root;
  const sql = `INSERT INTO conversation_messages
    (author, author_name, text, at, reply_to, root, read_at, client_scope, client_key, client_digest,
     options, recommended, choice, choice_option, about, asked, action, unverified, option_text, context, cites, asks)
    VALUES (:author, :name, :text, :at, :replyTo, :root, :readAt, :scope, :key, :digest,
     :options, :recommended, :choice, :choiceOption, :about, :asked, :action, :unverified, :optionText, :context, :cites, :asks)`;
  const result = db.prepare(sql).run({
    author: message.author,
    name: message.name,
    text: message.text,
    at: message.at,
    replyTo: message.replyTo ?? null,
    root: above ?? null,
    readAt: message.read ? message.at : null,
    scope: message.client?.scope ?? null,
    key: message.client?.key ?? null,
    digest: message.client?.digest ?? null,
    options:
      message.options === undefined || message.options.length === 0
        ? null
        : JSON.stringify(message.options),
    recommended: message.recommended ?? null,
    action: message.action === undefined ? null : JSON.stringify(message.action),
    unverified: message.unverified ? (message.unchecked ? 2 : 1) : 0,
    optionText:
      message.optionText === undefined || message.optionText.length === 0
        ? null
        : JSON.stringify(message.optionText),
    choice: message.choice?.mode ?? null,
    choiceOption: message.choice?.option ?? null,
    about: message.choice?.about ?? null,
    asked: message.choice?.asked ?? null,
    context: message.context === undefined ? null : JSON.stringify(message.context),
    cites: message.cites ?? null,
    asks: message.asks ?? null,
  });
  const id = Number(result.lastInsertRowid);
  if (above === undefined) {
    db.prepare('UPDATE conversation_messages SET root = id WHERE id = ?').run(id);
  }
  return id;
}

export type NewFile = Omit<MessageFile, 'id'>;

export function insertAttachment(db: DatabaseSync, messageId: number, file: NewFile): number {
  const sql = `INSERT INTO conversation_attachments
    (message_id, filename, content_type, kind, size, sha256, marks)
    VALUES (:messageId, :name, :contentType, :kind, :size, :sha256, :marks)`;
  const { marks, ...row } = file;
  const result = db.prepare(sql).run({ messageId, ...row, marks: storedMarks(marks) });
  return Number(result.lastInsertRowid);
}

// Links the turn `root` with an item: `made` when the item was made from the turn, not only
// mentioned by it. A link made once stays made.
export function insertLink(
  db: DatabaseSync,
  root: number,
  item: string,
  at: string,
  made = false,
): void {
  db.prepare(
    `INSERT INTO conversation_links (message_id, item_id, at, made) VALUES (?, ?, ?, ?)
     ON CONFLICT (message_id, item_id) DO UPDATE SET made = MAX(made, excluded.made)`,
  ).run(root, item, at, made ? 1 : 0);
}

// The items made from the turn `root`, in the order they were linked: the first is the one that
// takes the files the person sent in it.
export function itemsMadeFrom(db: DatabaseSync, root: number): string[] {
  const rows = db
    .prepare(
      'SELECT item_id AS item FROM conversation_links WHERE message_id = ? AND made = 1 ORDER BY rowid',
    )
    .all(root) as { item: string }[];
  return rows.map(({ item }) => item);
}

// The message a client already sent under this key, for this device or session, and the digest of
// what it sent.
export function messageOfClientKey(
  db: DatabaseSync,
  scope: string,
  key: string,
): { id: number; digest: string | null } | undefined {
  return db
    .prepare(
      'SELECT id, client_digest AS digest FROM conversation_messages WHERE client_scope = ? AND client_key = ?',
    )
    .get(scope, key) as { id: number; digest: string | null } | undefined;
}

// Sets (or, with the same, keeps) the kind of the turn whose root is `root`, and who set it.
// `news`: the person changed it, and the assistant has not read that yet (a later setKind by anyone
// else keeps it until the assistant reads the turn).
export function setKind(
  db: DatabaseSync,
  root: number,
  kind: MessageKind,
  by: KindBy,
  news = false,
): void {
  db.prepare(
    'UPDATE conversation_messages SET kind = ?, kind_by = ?, kind_news = CASE WHEN ? THEN 1 ELSE kind_news END WHERE id = ?',
  ).run(kind, by, news ? 1 : 0, root);
}

// The turns whose kind the person changed and the assistant has not read yet, oldest first: the root
// and the words of the message that began each. `waking`: only those still worth a wake (not the
// ones already brought back KIND_WAKES times); a read takes them all.
export function selectKindNews(db: DatabaseSync, waking = false): { root: number; text: string }[] {
  return db
    .prepare(
      `SELECT id AS root, text FROM conversation_messages WHERE kind_news BETWEEN 1 AND ${waking ? KIND_WAKES : 1_000_000} ORDER BY id`,
    )
    .all() as { root: number; text: string }[];
}

// The assistant read these turns: their kind is no news any more.
export function clearKindNews(db: DatabaseSync, roots: readonly number[]): void {
  const clear = db.prepare('UPDATE conversation_messages SET kind_news = 0 WHERE id = ?');
  for (const root of roots) clear.run(root);
}

// The person's messages the assistant's wait returned and it has not read yet: noted once, the
// first time, so the desk can say it was heard. The ones this call marked.
export function markHeard(db: DatabaseSync, at: string): number {
  return Number(
    db
      .prepare(
        "UPDATE conversation_messages SET heard_at = ? WHERE author = 'person' AND read_at IS NULL AND heard_at IS NULL",
      )
      .run(at).changes,
  );
}

// How many times a message the assistant read and left unanswered is brought back to its waits.
export const OWED_RETURNS = 2;
// How long a message stays owed: an older one is no wait's business.
const OWED_FOR_MS = 24 * 60 * 60_000;

// The latest message of the person's the assistant read and has not answered, as selectOwed counts
// it (no message of the assistant's after it in its turn, nothing made from the turn, not a record
// nor a tap on a card), however many times a wait brought it back: what a say names as still unanswered
// (it answers nothing without --reply-to; field study 5, V4, field report 2). Undefined when there is none, or the latest read message is answered.
export function selectLatestUnanswered(
  db: DatabaseSync,
  at: string,
): { id: number; root: number; told: boolean } | undefined {
  const since = new Date(Date.parse(at) - OWED_FOR_MS).toISOString();
  const row = db
    .prepare(
      `SELECT m.id, m.root, m.unanswered_told_at IS NOT NULL AS told FROM conversation_messages m
       WHERE m.author = 'person' AND m.read_at IS NOT NULL AND m.at >= :since
         AND m.about IS NULL AND m.answered_with IS NULL AND m.stopped = 0
         AND NOT EXISTS (
           SELECT 1 FROM conversation_messages r
           WHERE r.root = m.root AND r.id > m.id AND r.author <> 'person')
         AND NOT EXISTS (SELECT 1 FROM conversation_links l WHERE l.message_id = m.root)
         AND NOT EXISTS (
           SELECT 1 FROM conversation_messages q
           WHERE q.id = m.reply_to AND q.action IS NOT NULL)
       ORDER BY m.id DESC LIMIT 1`,
    )
    .get({ since }) as { id: number; root: number; told: number } | undefined;
  return row === undefined ? undefined : { ...row, told: row.told === 1 };
}

// A say told the assistant this message is still unanswered: it is not told again by every news line.
export function markUnansweredTold(db: DatabaseSync, id: number, at: string): void {
  db.prepare('UPDATE conversation_messages SET unanswered_told_at = :at WHERE id = :id').run({
    id,
    at,
  });
}

// The person's messages the assistant read before `readBefore` (an ISO time) and has not answered:
// no message of the assistant's after it in its turn, nothing made from the turn, and not a record
// (a tap on an agent's question) or a tap on a card that acts by itself. Oldest first.
export function selectOwed(
  db: DatabaseSync,
  readBefore: string,
): { id: number; text: string; readAt: string; context: MessageContext | null }[] {
  const since = new Date(Date.parse(readBefore) - OWED_FOR_MS).toISOString();
  const rows = db
    .prepare(
      `SELECT m.id, m.text, m.read_at, m.context FROM conversation_messages m
       WHERE m.author = 'person' AND m.read_at IS NOT NULL AND m.read_at < :readBefore
         AND m.at >= :since AND m.about IS NULL AND m.owed_returns < :max
         AND m.answered_with IS NULL AND m.stopped = 0
         AND NOT EXISTS (
           SELECT 1 FROM conversation_messages r
           WHERE r.root = m.root AND r.id > m.id AND r.author <> 'person')
         AND NOT EXISTS (SELECT 1 FROM conversation_links l WHERE l.message_id = m.root)
         AND NOT EXISTS (
           SELECT 1 FROM conversation_messages q
           WHERE q.id = m.reply_to AND q.action IS NOT NULL)
       ORDER BY m.id`,
    )
    .all({ readBefore, since, max: OWED_RETURNS }) as {
    id: number;
    text: string;
    read_at: string;
    context: string | null;
  }[];
  return rows.map((row) => ({
    id: row.id,
    text: row.text,
    readAt: row.read_at,
    context: row.context === null ? null : (JSON.parse(row.context) as MessageContext),
  }));
}

// An owed message was brought back to a wait: one return counted, and the desk's «heard» is now.
export function bumpOwed(db: DatabaseSync, id: number, at: string): void {
  db.prepare(
    'UPDATE conversation_messages SET owed_returns = owed_returns + 1, heard_at = ? WHERE id = ?',
  ).run(at, id);
}

// An assistant session begins: what the earlier one left unanswered is owed to it again.
export function resetOwed(db: DatabaseSync): void {
  db.prepare(
    "UPDATE conversation_messages SET owed_returns = 0 WHERE author = 'person' AND owed_returns > 0",
  ).run();
}

// Whether the person has answered this question of the assistant's: a message of theirs that replies
// to it. What else they say, or answer to other questions, leaves it open.
export function isAnswered(db: DatabaseSync, id: number): boolean {
  return (
    db
      .prepare(
        "SELECT 1 FROM conversation_messages WHERE author = 'person' AND reply_to = ? LIMIT 1",
      )
      .get(id) !== undefined
  );
}

// A wake for a changed kind is returned at most this many times when the assistant does nothing
// about it (the counter kind_news runs 1, 2, then it is let go).
export const KIND_WAKES = 2;

// The wait returned this turn's changed kind: one delivery counted.
export function bumpKindNews(db: DatabaseSync, root: number): void {
  db.prepare(
    'UPDATE conversation_messages SET kind_news = kind_news + 1 WHERE id = ? AND kind_news BETWEEN 1 AND ?',
  ).run(root, KIND_WAKES);
}

// The assistant's questions with options to tap that the person has not answered (no message of
// theirs replies to it; see isAnswered). Oldest first.
export function selectLastAssistantBefore(db: DatabaseSync, id: number): number | undefined {
  const row = db
    .prepare(
      // A line of news (it answers nothing and asks nothing) is not what the person was answering.
      `SELECT MAX(id) AS id FROM conversation_messages
       WHERE author = 'assistant' AND id < ? AND (reply_to IS NOT NULL OR options IS NOT NULL)`,
    )
    .get(id) as { id: number | null };
  return row.id ?? undefined;
}

export function selectOpenQuestions(db: DatabaseSync): Message[] {
  const rows = db
    .prepare(
      `SELECT ${COLUMNS} FROM conversation_messages m
       WHERE m.author = 'assistant' AND m.options IS NOT NULL AND m.closed_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM conversation_messages p
           WHERE p.author = 'person' AND p.reply_to = m.id)
       ORDER BY m.id`,
    )
    .all() as MessageRow[];
  return hydrate(db, rows);
}

// The person's message that answers a question of the assistant's, if there is one.
export function selectAnswerOf(db: DatabaseSync, id: number): Message | undefined {
  const row = db
    .prepare(
      `SELECT ${COLUMNS} FROM conversation_messages m
       WHERE m.author = 'person' AND m.reply_to = ? ORDER BY m.id LIMIT 1`,
    )
    .get(id) as MessageRow | undefined;
  return row ? hydrate(db, [row])[0] : undefined;
}

// The latest trace of a tap on an option of an agent's question about `about` (CAM-1, B-3).
export function selectLastTraceOf(db: DatabaseSync, about: string): number | undefined {
  const row = db
    .prepare(
      `SELECT id FROM conversation_messages
        WHERE author = 'person' AND about = ? AND choice = 'option' ORDER BY id DESC LIMIT 1`,
    )
    .get(about) as { id: number } | undefined;
  return row?.id;
}

// When this agent last said something in the conversation, if it ever did.
export function selectLastSaidAt(db: DatabaseSync, name: string): string | null {
  const row = db
    .prepare(
      `SELECT MAX(at) AS at FROM conversation_messages WHERE author = 'assistant' AND author_name = ?`,
    )
    .get(name) as { at: string | null };
  return row.at;
}

// A message goes with the topic rows of its turn (it is the turn's root when the person's answer
// goes). A message that cited it keeps its `cites` and says the one it cited is gone.
export function deleteMessage(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM talk_topic_turns WHERE root = ?').run(id);
  db.prepare('DELETE FROM talk_older WHERE root = ?').run(id);
  db.prepare('DELETE FROM conversation_messages WHERE id = ?').run(id);
}

// Closes the assistant's open questions that what the person did settled (it sent the item back,
// the turn became an item), or that the assistant withdrew: they stop counting as waiting for the
// person and the desk says why. Returns how many closed. `item`: the questions about that item (the
// one their card acts on, or one their turn is linked to); `root`: the questions of that turn; `id`:
// that question alone.
export function closeQuestions(
  db: DatabaseSync,
  where: { item?: string; root?: number; id?: number; asks?: MessageAsks },
  at: string,
  why: string,
): number {
  const open = `m.author = 'assistant' AND m.options IS NOT NULL AND m.closed_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM conversation_messages p WHERE p.author = 'person' AND p.reply_to = m.id)`;
  const picks: string[] = [];
  const params: Record<string, string | number> = { at, why };
  if (where.item !== undefined) {
    picks.push(
      `json_extract(m.action, '$.item') = :item
       OR m.root IN (SELECT message_id FROM conversation_links WHERE item_id = :item)`,
    );
    params.item = where.item;
  }
  if (where.root !== undefined) {
    picks.push('m.root = :root');
    params.root = where.root;
  }
  if (where.id !== undefined) {
    picks.push('m.id = :id');
    params.id = where.id;
  }
  if (where.asks !== undefined) {
    picks.push('m.asks = :asks');
    params.asks = where.asks;
  }
  if (picks.length === 0) return 0;
  const result = db
    .prepare(
      `UPDATE conversation_messages AS m SET closed_at = :at, closed_why = :why
       WHERE ${open} AND (${picks.map((pick) => `(${pick})`).join(' OR ')})`,
    )
    .run(params);
  return Number(result.changes);
}

// Every message of a turn, in order.
export function selectTurn(db: DatabaseSync, root: number): Message[] {
  const rows = db
    .prepare(`SELECT ${COLUMNS} FROM conversation_messages m WHERE m.root = ? ORDER BY m.id`)
    .all(root) as MessageRow[];
  return hydrate(db, rows);
}

export function selectRootKind(
  db: DatabaseSync,
  root: number,
): { kind: MessageKind | null; by: KindBy | null } {
  const row = db
    .prepare('SELECT kind, kind_by FROM conversation_messages WHERE id = ?')
    .get(root) as { kind: MessageKind | null; kind_by: KindBy | null } | undefined;
  return { kind: row?.kind ?? null, by: row?.kind_by ?? null };
}

function filesOf(db: DatabaseSync, ids: readonly number[]): Map<number, MessageFile[]> {
  const files = new Map<number, MessageFile[]>();
  if (ids.length === 0) return files;
  const rows = db
    .prepare(
      `SELECT id, message_id AS messageId, filename AS name, content_type AS contentType, kind, size, sha256, marks
       FROM conversation_attachments WHERE message_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`,
    )
    .all(...ids) as (Omit<MessageFile, 'marks'> & { messageId: number; marks: string | null })[];
  for (const { messageId, marks: stored, ...file } of rows) {
    const marks = readMarks(stored);
    const read = marks ? { ...file, marks } : file;
    files.set(messageId, [...(files.get(messageId) ?? []), read]);
  }
  return files;
}

function linksOf(
  db: DatabaseSync,
  roots: readonly number[],
): { links: Map<number, string[]>; made: Map<number, string[]> } {
  const links = new Map<number, string[]>();
  const made = new Map<number, string[]>();
  if (roots.length === 0) return { links, made };
  const rows = db
    .prepare(
      `SELECT message_id AS root, item_id AS item, made FROM conversation_links
       WHERE message_id IN (${roots.map(() => '?').join(',')}) ORDER BY rowid`,
    )
    .all(...roots) as { root: number; item: string; made: number }[];
  for (const { root, item, made: was } of rows) {
    links.set(root, [...(links.get(root) ?? []), item]);
    if (was === 1) made.set(root, [...(made.get(root) ?? []), item]);
  }
  return { links, made };
}

function hydrate(db: DatabaseSync, rows: readonly MessageRow[]): Message[] {
  if (rows.length === 0) return [];
  const attachments = filesOf(
    db,
    rows.map(({ id }) => id),
  );
  const roots = [...new Set(rows.map(({ root }) => root))];
  const heads = new Map(
    (
      db
        .prepare(
          `SELECT id, kind, kind_by, kind_news FROM conversation_messages WHERE id IN (${roots.map(() => '?').join(',')})`,
        )
        .all(...roots) as {
        id: number;
        kind: MessageKind | null;
        kind_by: KindBy | null;
        kind_news: number;
      }[]
    ).map((row) => [row.id, row]),
  );
  const { links, made } = linksOf(db, roots);
  const topics = topicsOfRoots(db, roots);
  const cited = [...new Set(rows.flatMap(({ cites }) => (cites === null ? [] : [cites])))];
  const there = new Set(
    cited.length === 0
      ? []
      : (
          db
            .prepare(
              `SELECT id FROM conversation_messages WHERE id IN (${cited.map(() => '?').join(',')})`,
            )
            .all(...cited) as { id: number }[]
        ).map(({ id }) => id),
  );
  return rows.map((row) => {
    const head = heads.get(row.root);
    return {
      id: row.id,
      author: row.author,
      by: row.author_name,
      text: row.text,
      at: row.at,
      replyTo: row.reply_to,
      ...(row.answered_with === null ? {} : { answeredWith: row.answered_with }),
      ...(row.stopped ? { stopped: true as const } : {}),
      root: row.root,
      kind: head?.kind ?? null,
      kindBy: head?.kind_by ?? null,
      links: links.get(row.root) ?? [],
      made: made.get(row.root) ?? [],
      attachments: attachments.get(row.id) ?? [],
      delivery: row.author === 'person' ? (row.read_at === null ? 'pending' : 'read') : null,
      readAt: row.read_at,
      options: row.options === null ? [] : (JSON.parse(row.options) as string[]),
      recommended: row.recommended,
      action: row.action === null ? null : (JSON.parse(row.action) as MessageAction),
      unverified: row.unverified >= 1,
      unchecked: row.unverified === 2,
      optionText: row.option_text === null ? [] : (JSON.parse(row.option_text) as number[]),
      closed:
        row.closed_at === null ? null : { at: row.closed_at, why: row.closed_why ?? 'closed' },
      choice: choiceOf(row),
      heardAt: row.heard_at,
      kindNews: (head?.kind_news ?? 0) > 0,
      context: row.context === null ? null : (JSON.parse(row.context) as MessageContext),
      topics: (topics.get(row.root) ?? []).map(topicRef),
      cites: row.cites,
      citesGone: row.cites !== null && !there.has(row.cites),
      ...(row.asks === null ? {} : { asks: row.asks }),
    };
  });
}

function choiceOf(row: MessageRow): MessageChoice | null {
  return row.choice === null
    ? null
    : { mode: row.choice, option: row.choice_option, about: row.about, asked: row.asked };
}

export function selectMessage(db: DatabaseSync, id: number): Message | undefined {
  const row = db.prepare(`SELECT ${COLUMNS} FROM conversation_messages m WHERE m.id = ?`).get(id) as
    | MessageRow
    | undefined;
  return row ? hydrate(db, [row])[0] : undefined;
}

// These messages, oldest first (hydrated in chunks, so a long topic stays within SQLite's limits).
export function selectMessagesByIds(db: DatabaseSync, ids: readonly number[]): Message[] {
  const out: Message[] = [];
  for (let at = 0; at < ids.length; at += 400) {
    const chunk = ids.slice(at, at + 400);
    const rows = db
      .prepare(
        `SELECT ${COLUMNS} FROM conversation_messages m WHERE m.id IN (${chunk.map(() => '?').join(',')}) ORDER BY m.id`,
      )
      .all(...chunk) as MessageRow[];
    out.push(...hydrate(db, rows));
  }
  return out;
}

export type Page = {
  // Only the messages after this one (the newest ones come last).
  since?: number | undefined;
  // Only the messages before this one: an earlier page.
  before?: number | undefined;
  limit: number;
  // The words a turn holds (any case): its messages whose turn has one that does.
  search?: string | undefined;
  // Only the turns of this kind.
  kind?: MessageKind | undefined;
};

const SEARCH_MAX_CHARS = 200;
const SEARCH_MAX_WORDS = 8;

// The words a search is read as: the first characters of what was typed, split on spaces, the first
// few words of them. A longer search costs a scan of the whole conversation per word.
export function searchWords(search: string): string[] {
  return search
    .slice(0, SEARCH_MAX_CHARS)
    .split(/\s+/)
    .filter((word) => word !== '')
    .slice(0, SEARCH_MAX_WORDS);
}

// SQLite's lower() and LIKE fold ASCII letters only: a function that lowers any letter (Á, Ñ), kept
// on the connection it is asked on.
const folding = new WeakSet<DatabaseSync>();
function foldCase(db: DatabaseSync): void {
  if (folding.has(db)) return;
  db.function('otea_lower', { deterministic: true }, (text) => String(text).toLowerCase());
  folding.add(db);
}

// A page of messages in order (oldest first), and whether more lie beyond it: after `since` the next
// ones, before `before` the earlier ones, else the newest. A kind or a search keeps the whole turns
// that match.
export function selectMessages(
  db: DatabaseSync,
  page: Page,
): { messages: Message[]; more: boolean } {
  const where: string[] = [];
  const params: Record<string, string | number> = { limit: page.limit + 1 };
  if (page.since !== undefined) {
    where.push('m.id > :since');
    params.since = page.since;
  }
  if (page.before !== undefined) {
    where.push('m.id < :before');
    params.before = page.before;
  }
  if (page.kind !== undefined) {
    where.push('m.root IN (SELECT id FROM conversation_messages WHERE kind = :kind)');
    params.kind = page.kind;
  }
  // Every word of a search must be in the turn (in any of its messages), wherever it stands, in any
  // case (accented letters too: SQLite's own LIKE folds ASCII only); a % or _ typed in one is only
  // that character. A search is read up to SEARCH_MAX_CHARS characters and SEARCH_MAX_WORDS words.
  const words = searchWords(page.search ?? '');
  if (words.length > 0) foldCase(db);
  words.forEach((word, at) => {
    where.push(
      `m.root IN (SELECT root FROM conversation_messages WHERE otea_lower(text) LIKE :w${at} ESCAPE '\\')`,
    );
    params[`w${at}`] = `%${word.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
  });
  const ascending = page.since !== undefined;
  const sql = `SELECT ${COLUMNS} FROM conversation_messages m
    ${where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`}
    ORDER BY m.id ${ascending ? 'ASC' : 'DESC'} LIMIT :limit`;
  const rows = db.prepare(sql).all(params) as MessageRow[];
  const more = rows.length > page.limit;
  const kept = rows.slice(0, page.limit);
  if (!ascending) kept.reverse();
  return { messages: hydrate(db, kept), more };
}

// The person's messages the assistant has not read, oldest first.
export function selectPending(
  db: DatabaseSync,
): { id: number; text: string; context: MessageContext | null }[] {
  const rows = db
    .prepare(
      "SELECT id, text, context FROM conversation_messages WHERE author = 'person' AND read_at IS NULL ORDER BY id",
    )
    .all() as { id: number; text: string; context: string | null }[];
  return rows.map((row) => ({
    id: row.id,
    text: row.text,
    context: row.context === null ? null : (JSON.parse(row.context) as MessageContext),
  }));
}

// The assistant's messages said in a turn the person began, from `since` (an ISO time), oldest first.
// What a notice about a reply reads.
export function selectRepliesSince(
  db: DatabaseSync,
  since: string,
): { id: number; root: number; by: string; text: string }[] {
  const rows = db
    .prepare(
      `SELECT m.id, m.root, m.author_name, m.text FROM conversation_messages m
       JOIN conversation_messages r ON r.id = m.root
       WHERE m.author = 'assistant' AND r.author = 'person' AND m.at >= ?
         AND m.options IS NULL
       ORDER BY m.id`,
    )
    .all(since) as { id: number; root: number; author_name: string; text: string }[];
  return rows.map((row) => ({ id: row.id, root: row.root, by: row.author_name, text: row.text }));
}

export function countPending(db: DatabaseSync): { count: number; since: string | null } {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS n, MIN(at) AS since FROM conversation_messages WHERE author = 'person' AND read_at IS NULL",
    )
    .get() as { n: number; since: string | null };
  return { count: Number(row.n), since: row.since };
}

// Marks the person's messages among `ids` as read; the ones this call marked.
export function markRead(db: DatabaseSync, ids: readonly number[], at: string): number[] {
  const marked: number[] = [];
  const mark = db.prepare(
    "UPDATE conversation_messages SET read_at = ? WHERE id = ? AND author = 'person' AND read_at IS NULL",
  );
  for (const id of ids) if (Number(mark.run(at, id).changes) === 1) marked.push(id);
  return marked;
}

// The turns an item came out of: the root of each, newest last. A message that only mentions the
// item (an agent made it, a later question named it) is no origin: the item page and `otea show`
// said «came out of Talk» for it (D-5e2ff2).
export function selectTurnsOfItem(db: DatabaseSync, item: string): Message[] {
  const rows = db
    .prepare(
      `SELECT ${COLUMNS} FROM conversation_messages m
       JOIN conversation_links l ON l.message_id = m.id
       WHERE l.item_id = ? AND l.made = 1 AND m.author <> 'assistant' ORDER BY m.id`,
    )
    // An item's id is kept in capitals, so the id is made one and compared as it is: the index on
    // item_id serves it, which a NOCASE comparison cannot use.
    .all(item.toUpperCase()) as MessageRow[];
  return hydrate(db, rows);
}

// The words of every message that says something (not the trace of a tap on an agent's question,
// which carries a choice about an item), oldest first, for a search that ranks them itself
// (app/search.ts).
export function selectSearchable(
  db: DatabaseSync,
): { id: number; root: number; by: string; text: string; at: string }[] {
  const rows = db
    .prepare(
      `SELECT id, COALESCE(root, id) AS root, author_name, text, at FROM conversation_messages
       WHERE choice IS NULL OR about IS NULL ORDER BY id`,
    )
    .all() as { id: number; root: number; author_name: string; text: string; at: string }[];
  return rows.map((row) => ({
    id: row.id,
    root: row.root,
    by: row.author_name,
    text: row.text,
    at: row.at,
  }));
}

// What a say that classifies or links with no --reply-to would aim at: the latest of the person's
// messages that the assistant already read, and what makes that a guess: messages not read yet, and
// other read turns not classified.
export function selectDefaultTurn(db: DatabaseSync): {
  latest: number | undefined;
  unread: number;
  otherUnclassified: number;
} {
  const latest = (
    db
      .prepare(
        "SELECT MAX(id) AS id FROM conversation_messages WHERE author = 'person' AND about IS NULL AND read_at IS NOT NULL",
      )
      .get() as { id: number | null }
  ).id;
  const unread = (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM conversation_messages WHERE author = 'person' AND about IS NULL AND read_at IS NULL",
      )
      .get() as { n: number }
  ).n;
  const others = (
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM conversation_messages
         WHERE author = 'person' AND about IS NULL AND read_at IS NOT NULL AND kind IS NULL AND id <> :latest`,
      )
      .get({ latest: latest ?? 0 }) as { n: number }
  ).n;
  return { latest: latest ?? undefined, unread: Number(unread), otherUnclassified: Number(others) };
}
