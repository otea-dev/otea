import type { DatabaseSync } from 'node:sqlite';
import type { Channel } from '../core/authority.ts';
import { trashDaysLeft } from '../core/disk.ts';
import { OteaError } from '../core/errors.ts';
import type { EvidenceKind, EvidenceRole } from '../core/evidence.ts';
import type { Actor } from '../core/item.ts';
import type { Lease } from '../core/lease.ts';
import { type MarksSource, type PictureMarks, readMarks, storedMarks } from '../core/marks.ts';
import { modelFamily, type Profile } from '../core/profile.ts';
import type { Relation, RelationKind } from '../core/relations.ts';
import { joinTransaction } from './database.ts';

export type CollectionRecord = {
  name: string;
  prefix: string;
  preset: string;
  presetVersion: number;
  nextSeq: number;
  // The icon given to the collection itself, or null to show its preset's.
  icon: string | null;
};

type CollectionRow = {
  name: string;
  prefix: string;
  preset: string;
  preset_version: number;
  next_seq: number;
  icon: string | null;
};

function toCollection(row: CollectionRow): CollectionRecord {
  return {
    name: row.name,
    prefix: row.prefix,
    preset: row.preset,
    presetVersion: row.preset_version,
    nextSeq: row.next_seq,
    icon: row.icon,
  };
}

export function insertCollection(db: DatabaseSync, collection: CollectionRecord): void {
  db.prepare(
    'INSERT INTO collections (name, prefix, preset, preset_version, next_seq, icon) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    collection.name,
    collection.prefix,
    collection.preset,
    collection.presetVersion,
    collection.nextSeq,
    collection.icon,
  );
}

export function updateCollectionIcon(db: DatabaseSync, name: string, icon: string | null): void {
  db.prepare('UPDATE collections SET icon = ? WHERE name = ?').run(icon, name);
}

// A collection moves to another preset of the same types and states: its items are read under the
// new one from now on, as written under its current version.
export function setCollectionPreset(
  db: DatabaseSync,
  name: string,
  preset: string,
  version: number,
): void {
  db.prepare('UPDATE collections SET preset = ?, preset_version = ? WHERE name = ?').run(
    preset,
    version,
    name,
  );
  db.prepare('UPDATE items SET preset_version = ? WHERE collection = ?').run(version, name);
}

// A name as boards are matched by: in any case, without accents.
export const foldedName = (name: string) =>
  name
    .trim()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase();

// The shortest start of a board's name taken for the whole: shorter would be a guess.
const PREFIX_MIN = 3;

// A collection by its name, or by the same name in another case or without its accents: a
// collection is a board, whose name is unique whatever its case, so `tareas` is Tareas and
// `implementacion` is Implementación. Else the one board whose name starts so (`cambios` for
// Cambios de código), when only one does.
export function findCollection(db: DatabaseSync, name: string): CollectionRecord | undefined {
  const row = db.prepare('SELECT * FROM collections WHERE name = ?').get(name);
  if (row) return toCollection(row as CollectionRow);
  const folded = foldedName(name);
  const all = listCollections(db, { archived: true });
  const same = all.filter((each) => foldedName(each.name) === folded);
  if (same.length > 0) return same.length === 1 ? same[0] : undefined;
  if (folded.length < PREFIX_MIN) return undefined;
  const starting = listCollections(db).filter((each) => foldedName(each.name).startsWith(folded));
  return starting.length === 1 ? starting[0] : undefined;
}

// The collections of an archived board (app/board-archive.ts): left out of every list.
const ARCHIVED =
  'SELECT collection FROM boards WHERE archived_at IS NOT NULL AND collection IS NOT NULL';

export function collectionArchived(db: DatabaseSync, name: string): boolean {
  return db.prepare(`SELECT 1 FROM (${ARCHIVED}) WHERE collection = ?`).get(name) !== undefined;
}

// The collections in use, an archived board's left out; `archived` lists those too. In the order
// their boards were made (a set's in its own order, though its child is published first), then
// the collections with no board (a preset's) as they were made.
export function listCollections(
  db: DatabaseSync,
  options: { archived?: boolean } = {},
): CollectionRecord[] {
  const where = options.archived ? '' : ` WHERE c.name NOT IN (${ARCHIVED})`;
  const sql = `SELECT c.* FROM collections c LEFT JOIN boards b ON b.collection = c.name${where} ORDER BY b.id IS NULL, b.created_at, b.rowid, c.rowid`;
  return (db.prepare(sql).all() as CollectionRow[]).map(toCollection);
}

// Only a collection without items may go: nothing else refers to it.
export function deleteCollection(db: DatabaseSync, name: string): void {
  db.prepare('DELETE FROM collections WHERE name = ?').run(name);
}

export function collectionTaken(db: DatabaseSync, name: string, prefix: string): boolean {
  const sql = 'SELECT 1 FROM collections WHERE name = ? OR prefix = ?';
  return db.prepare(sql).get(name, prefix) !== undefined;
}

export function claimNextSeq(db: DatabaseSync, collection: string): number {
  const sql = 'UPDATE collections SET next_seq = next_seq + 1 WHERE name = ? RETURNING next_seq';
  return Number(db.prepare(sql).get(collection)?.next_seq) - 1;
}

export type ItemRecord = {
  id: string;
  collection: string;
  seq: number;
  type: string;
  title: string;
  fields: Record<string, unknown>;
  presetVersion: number;
  state: string;
  createdAt: string;
  updatedAt: string;
  createdBy: Actor;
  lease: Lease | null;
  // What the holder said it was doing at a long step, and until when (otea heartbeat --doing). Only
  // present while one stands; readers see it through `Item.notice`, which says it only while the
  // lease is live.
  notice?: { doing: string; at: string; until: string };
};

type ItemRow = {
  id: string;
  collection: string;
  seq: number;
  type: string;
  title: string;
  fields: string;
  preset_version: number;
  state: string;
  created_at: string;
  updated_at: string;
  created_by_kind: Actor['kind'];
  created_by_name: string;
  lease_holder: string | null;
  lease_expires_at: string | null;
  notice_doing: string | null;
  notice_at: string | null;
  notice_until: string | null;
};

function toItem(row: ItemRow): ItemRecord {
  return {
    id: row.id,
    collection: row.collection,
    seq: row.seq,
    type: row.type,
    title: row.title,
    fields: JSON.parse(row.fields) as Record<string, unknown>,
    presetVersion: row.preset_version,
    state: row.state,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    createdBy: { kind: row.created_by_kind, name: row.created_by_name },
    lease:
      row.lease_holder === null || row.lease_expires_at === null
        ? null
        : { holder: row.lease_holder, expiresAt: row.lease_expires_at },
    ...(row.notice_doing === null || row.notice_at === null || row.notice_until === null
      ? {}
      : { notice: { doing: row.notice_doing, at: row.notice_at, until: row.notice_until } }),
  };
}

export function insertItem(db: DatabaseSync, item: ItemRecord): void {
  db.prepare(
    `INSERT INTO items (id, collection, seq, type, title, fields, preset_version, state,
      created_at, updated_at, created_by_kind, created_by_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    item.id,
    item.collection,
    item.seq,
    item.type,
    item.title,
    JSON.stringify(item.fields),
    item.presetVersion,
    item.state,
    item.createdAt,
    item.updatedAt,
    item.createdBy.kind,
    item.createdBy.name,
  );
}

export function findItem(db: DatabaseSync, id: string): ItemRecord | undefined {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
  return row && toItem(row as ItemRow);
}

// An archived board's items are left out unless `archived` asks for them.
export type ItemFilter = {
  collection?: string;
  state?: string;
  type?: string;
  archived?: boolean;
  // Only these items (one read, however many are in the project).
  ids?: readonly string[];
};

export function selectItems(db: DatabaseSync, filter: ItemFilter): ItemRecord[] {
  const sql = `SELECT * FROM items
    WHERE (:collection IS NULL OR collection = :collection) AND (:state IS NULL OR state = :state)
      AND (:type IS NULL OR type = :type)
      AND (:ids IS NULL OR id IN (SELECT value FROM json_each(:ids)))${filter.archived ? '' : ` AND collection NOT IN (${ARCHIVED})`}
    ORDER BY created_at, rowid`;
  const params = {
    collection: filter.collection ?? null,
    state: filter.state ?? null,
    type: filter.type ?? null,
    ids: filter.ids === undefined ? null : JSON.stringify(filter.ids),
  };
  return (db.prepare(sql).all(params) as ItemRow[]).map(toItem);
}

export function hasItems(db: DatabaseSync, collection: string): boolean {
  return (
    db.prepare('SELECT 1 FROM items WHERE collection = ? LIMIT 1').get(collection) !== undefined
  );
}

export function hasItemsOfType(db: DatabaseSync, collection: string, type: string): boolean {
  const sql = 'SELECT 1 FROM items WHERE collection = ? AND type = ? LIMIT 1';
  return db.prepare(sql).get(collection, type) !== undefined;
}

// Gives the items of a type in a collection another type name; returns how many it renamed.
export function renameItemType(
  db: DatabaseSync,
  collection: string,
  from: string,
  to: string,
): number {
  const sql = 'UPDATE items SET type = ? WHERE collection = ? AND type = ?';
  return Number(db.prepare(sql).run(to, collection, from).changes);
}

export function updateItemState(db: DatabaseSync, id: string, state: string, at: string): void {
  // A step that moves ends what the holder said about the one before.
  db.prepare(
    `UPDATE items SET state = ?, updated_at = ?,
      notice_doing = NULL, notice_at = NULL, notice_until = NULL WHERE id = ?`,
  ).run(state, at, id);
}

// What the holder of an item says it is doing at a long step, replacing any earlier notice; null
// clears it. The caller checked the lease is the actor's.
export function setNotice(
  db: DatabaseSync,
  id: string,
  notice: { doing: string; at: string; until: string } | null,
): void {
  db.prepare(
    'UPDATE items SET notice_doing = :doing, notice_at = :at, notice_until = :until WHERE id = :id',
  ).run({ id, doing: notice?.doing ?? null, at: notice?.at ?? null, until: notice?.until ?? null });
}

// Takes the lease only if it is free, expired or already the holder's: one conditional write, so
// two writers racing for the same item cannot both win.
export function takeLease(db: DatabaseSync, id: string, lease: Lease, at: string): boolean {
  const sql = `UPDATE items SET lease_holder = :holder, lease_expires_at = :expiresAt
    WHERE id = :id AND (lease_holder IS NULL OR lease_expires_at <= :at OR lease_holder = :holder)`;
  return db.prepare(sql).run({ id, at, ...lease }).changes === 1;
}

// Extends a lease only while it is still the one that was read: the holder and expiry the reader
// saw (`seen`). A lease released or taken since (a person freed the item, another agent took it) is
// never brought back, and a free item is never given a holder: unlike takeLease, a renewal cannot
// undo what happened between the read and the write.
export function renewLease(db: DatabaseSync, id: string, seen: Lease, expiresAt: string): boolean {
  const sql = `UPDATE items SET lease_expires_at = :expiresAt
    WHERE id = :id AND lease_holder = :holder AND lease_expires_at = :seen
      AND lease_expires_at < :expiresAt`;
  return (
    db.prepare(sql).run({ id, holder: seen.holder, seen: seen.expiresAt, expiresAt }).changes === 1
  );
}

export function clearLease(db: DatabaseSync, id: string): void {
  db.prepare(
    `UPDATE items SET lease_holder = NULL, lease_expires_at = NULL,
      notice_doing = NULL, notice_at = NULL, notice_until = NULL WHERE id = ?`,
  ).run(id);
}

// Clears the lease only while it is still the one that was judged (the holder and expiry seen), so
// a lease another process freed or another agent took meanwhile is never cleared by a stale read.
// Returns whether it cleared it.
export function clearLeaseSeen(db: DatabaseSync, id: string, seen: Lease): boolean {
  const sql = `UPDATE items SET lease_holder = NULL, lease_expires_at = NULL,
      notice_doing = NULL, notice_at = NULL, notice_until = NULL
    WHERE id = :id AND lease_holder = :holder AND lease_expires_at = :expiresAt`;
  return db.prepare(sql).run({ id, ...seen }).changes === 1;
}

export type ItemContent = {
  title: string;
  fields: Record<string, unknown>;
  presetVersion: number;
  updatedAt: string;
};

export function updateItemContent(db: DatabaseSync, id: string, content: ItemContent): void {
  db.prepare(
    'UPDATE items SET title = ?, fields = ?, preset_version = ?, updated_at = ? WHERE id = ?',
  ).run(
    content.title,
    JSON.stringify(content.fields),
    content.presetVersion,
    content.updatedAt,
    id,
  );
}

// A profile as events and agents give it: as declared, with the family its model groups under.
export type ProfileView = Profile & { family: string };

export const profileView = (profile: Profile): ProfileView => ({
  harness: profile.harness,
  model: profile.model,
  effort: profile.effort,
  family: modelFamily(profile.model),
});

// `profile`: the profile the agent behind the event had declared when it was written (the agent
// acting, or the one relaying a decision); absent for the person and for agents with none.
export type EventRecord = {
  id: number;
  itemId: string;
  type: string;
  actor: Actor;
  at: string;
  data: Record<string, unknown>;
  profile?: ProfileView;
};

type EventRow = {
  id: number;
  item_id: string;
  type: string;
  actor_kind: Actor['kind'];
  actor_name: string;
  at: string;
  data: string;
  profile: string | null;
};

function toEvent(row: EventRow): EventRecord {
  const event: EventRecord = {
    id: row.id,
    itemId: row.item_id,
    type: row.type,
    actor: { kind: row.actor_kind, name: row.actor_name },
    at: row.at,
    data: JSON.parse(row.data) as Record<string, unknown>,
  };
  if (row.profile) event.profile = profileView(JSON.parse(row.profile) as Profile);
  return event;
}

// The agent whose profile an event keeps: the agent acting, or the one relaying the person's word.
function agentBehind(event: Omit<EventRecord, 'id'>): string | null {
  if (event.actor.kind === 'agent') return event.actor.name;
  return typeof event.data.via === 'string' ? event.data.via : null;
}

// The archived board an item is on, by its name (its collection's); undefined while it stands.
export function archivedBoardOf(db: DatabaseSync, itemId: string): string | undefined {
  const row = db
    .prepare(
      `SELECT i.collection AS name FROM items i JOIN boards b ON b.collection = i.collection
       WHERE i.id = ? AND b.archived_at IS NOT NULL`,
    )
    .get(itemId);
  return row ? String(row.name) : undefined;
}

// An item on an archived board is read-only: nothing writes to it (core/errors.ts board_archived).
export function boardArchived(item: string, board: string): OteaError {
  return new OteaError(
    'board_archived',
    `${item} is on ${board}, an archived board: it is read-only. Work on the items of the boards in otea next; the person restores ${board} in Studio to work on it again`,
    { kind: 'board_archived', item, board },
  );
}

// Every event keeps the profile its agent has declared at that moment, read in the same statement.
// No event is written to an item of an archived board: it stays as it was archived.
export function appendEvent(db: DatabaseSync, event: Omit<EventRecord, 'id'>): void {
  const archived = archivedBoardOf(db, event.itemId);
  if (archived !== undefined) throw boardArchived(event.itemId, archived);
  db.prepare(
    `INSERT INTO events (item_id, type, actor_kind, actor_name, at, data, profile)
      VALUES (?, ?, ?, ?, ?, ?, (SELECT profile FROM agents WHERE name = ?))`,
  ).run(
    event.itemId,
    event.type,
    event.actor.kind,
    event.actor.name,
    event.at,
    JSON.stringify(event.data),
    agentBehind(event),
  );
}

export function selectEvents(db: DatabaseSync, itemId: string): EventRecord[] {
  const sql = 'SELECT * FROM events WHERE item_id = ? ORDER BY id';
  return (db.prepare(sql).all(itemId) as EventRow[]).map(toEvent);
}

// The id of the item's last event (0 with none): one read of an index, for a look that only needs to
// know whether anything was written on the item.
export function lastEventId(db: DatabaseSync, itemId: string): number {
  const row = db.prepare('SELECT max(id) AS id FROM events WHERE item_id = ?').get(itemId) as
    | { id: number | null }
    | undefined;
  return row?.id ?? 0;
}

// The id of the newest event of any item (0 with none): what was written after it, a command wrote.
export function newestEventId(db: DatabaseSync): number {
  const row = db.prepare('SELECT max(id) AS id FROM events').get() as { id: number | null };
  return row.id ?? 0;
}

// Every item's events of the given types, in commit order: a list reads what it needs of all items
// in one query.
export function selectEventsOfTypes(db: DatabaseSync, types: readonly string[]): EventRecord[] {
  const sql = `SELECT * FROM events WHERE type IN (${types.map(() => '?').join(', ')}) ORDER BY id`;
  return (db.prepare(sql).all(...types) as EventRow[]).map(toEvent);
}

// The moves that carry a key of their data (`waits` on an approval that waited for others,
// `waited` on a return to merge main), in commit order: a read of what few events say, not of all.
export function selectMovesWith(db: DatabaseSync, key: 'waits' | 'waited'): EventRecord[] {
  const sql = `SELECT * FROM events WHERE type = 'transitioned'
    AND json_extract(data, '$.${key}') IS NOT NULL ORDER BY id`;
  return (db.prepare(sql).all() as EventRow[]).map(toEvent);
}

// What agents did on the boards lately: the newest claims, releases and moves of theirs, with the
// collection of the item each was on. The newest `limit` events are read, whatever their age.
export type AgentWork = {
  agent: string;
  item: string;
  collection: string;
  at: string;
  type: 'claimed' | 'released' | 'transitioned';
  // The state the item was in before a move (null for a claim or a release); `state` is the one it
  // is in now.
  from: string | null;
  state: string;
};

// What agents did to move an item since `since` (an ISO time): claims, releases and moves. By time
// and type, not by a count of the newest events: a busy minute of notes and evidence must never
// push a worker's handoff out of what is read.
export function selectRecentAgentWork(db: DatabaseSync, since: string): AgentWork[] {
  // Events are appended in time order: walk back from the newest until one is older than `since`
  // (no index on time), and read everything after that one.
  let floor = 0;
  for (const row of db.prepare('SELECT id, at FROM events ORDER BY id DESC').iterate()) {
    if (String(row.at) < since) {
      floor = Number(row.id);
      break;
    }
  }
  const sql = `SELECT e.actor_name AS agent, e.item_id AS item, i.collection AS collection,
      e.at AS at, e.type AS type, e.data AS data, i.state AS state
    FROM events e JOIN items i ON i.id = e.item_id
    WHERE e.id > :floor AND e.actor_kind = 'agent'
      AND e.type IN ('claimed', 'released', 'transitioned') AND e.at >= :since`;
  const rows = db.prepare(sql).all({ floor, since }) as {
    agent: string;
    item: string;
    collection: string;
    at: string;
    type: AgentWork['type'];
    data: string;
    state: string;
  }[];
  return rows.map(({ data, ...row }) => {
    let from: unknown = null;
    try {
      from = (JSON.parse(data) as { from?: unknown }).from ?? null;
    } catch {
      // An event with no readable data says no state it left.
    }
    return { ...row, from: typeof from === 'string' ? from : null };
  });
}

// The items Otea took from an agent since `since` because the person's answer to its question was
// never read (answer-unread.ts): with the agent and when. Such an agent is no worker of the item's
// board for the work it did on that item before.
export function selectUnreadReleases(
  db: DatabaseSync,
  since: string,
): { item: string; agent: string; at: string }[] {
  const sql = `SELECT item_id AS item, json_extract(data, '$.holder') AS agent, at FROM events
    WHERE type = 'released' AND actor_kind = 'otea' AND at >= :since
      AND json_extract(data, '$.cause') = 'answer_unread'`;
  return db.prepare(sql).all({ since }) as { item: string; agent: string; at: string }[];
}

// limit caps the oldest events after the cursor; latest keeps the newest ones instead (where a feed
// that starts now begins reading). Either way they come in commit order.
export type EventFilter = {
  item?: string;
  collection?: string;
  since?: number;
  limit?: number;
  latest?: number;
};

// Ids follow commit order (writers are serialized by BEGIN IMMEDIATE), so the last id read is a
// cursor: nothing committed later can land below it.
export function selectEventsAfter(db: DatabaseSync, filter: EventFilter): EventRecord[] {
  const matching = `SELECT events.* FROM events JOIN items ON items.id = events.item_id
    WHERE events.id > :since AND (:item IS NULL OR events.item_id = :item)
      AND (:collection IS NULL OR items.collection = :collection)`;
  const sql =
    filter.latest === undefined
      ? `${matching} ORDER BY events.id LIMIT :limit`
      : `SELECT * FROM (${matching} ORDER BY events.id DESC LIMIT :limit) ORDER BY id`;
  const params = {
    since: filter.since ?? 0,
    item: filter.item ?? null,
    collection: filter.collection ?? null,
    limit: filter.latest ?? filter.limit ?? -1,
  };
  return (db.prepare(sql).all(params) as EventRow[]).map(toEvent);
}

// When each item entered its current state: the time of its last created or transitioned event.
export function selectStateEntries(db: DatabaseSync): Map<string, string> {
  const sql = `SELECT item_id, at FROM events WHERE id IN (
    SELECT max(id) FROM events WHERE type IN ('created', 'transitioned') GROUP BY item_id)`;
  const rows = db.prepare(sql).all() as Array<{ item_id: string; at: string }>;
  return new Map(rows.map((row) => [row.item_id, row.at]));
}

export type EvidenceRecord = {
  id: number;
  itemId: string;
  role: EvidenceRole;
  // The id of the layout module it was attached to; null before modules, or for a type without any.
  module: string | null;
  kind: EvidenceKind;
  filename: string;
  contentType: string;
  size: number;
  sha256: string;
  caption: string | null;
  createdAt: string;
  actor: Actor;
  channel: Channel;
  // When its file was freed to save disk space (app/disk.ts): the entry stays, the file is away.
  freedAt?: string;
  // While the freed file waits in the trash: the days of use it has left there.
  trashDaysLeft?: number;
  // What the person marked on the picture (core/marks.ts), with the file or after (the newest of
  // those, app/evidence-marks.ts); a freed file keeps them.
  marks?: PictureMarks;
  // A diagram's boxes, where a reading added them (app/diagrams.ts `withBoxes`), for the pairing of
  // rounds (core/pairing.ts).
  boxes?: string[];
  links?: string[];
  // What is stored is no longer the file handed in (app/evidence.ts `markChanged`): not drawn.
  changed?: true;
  // Otea computed these same bytes as the branch's diff and kept no second file (app/evidence.ts
  // `recordBranchDiff`): from the event it signed, never from anything the file's author wrote.
  computed?: { range: string; branch: string };
};

type EvidenceRow = {
  computed: string | null;
  later: number | null;
  later_marks: string | null;
  freed_at: string | null;
  trash_lived: number | null;
  id: number;
  item_id: string;
  role: EvidenceRole;
  module: string | null;
  kind: EvidenceKind;
  filename: string;
  content_type: string;
  size: number;
  sha256: string;
  caption: string | null;
  created_at: string;
  actor_kind: Actor['kind'];
  actor_name: string;
  channel: Channel;
  marks: string | null;
};

function toEvidence(row: EvidenceRow): EvidenceRecord {
  const marks = readMarks(row.later === null ? row.marks : row.later_marks);
  return {
    id: row.id,
    itemId: row.item_id,
    role: row.role,
    module: row.module,
    kind: row.kind,
    filename: row.filename,
    contentType: row.content_type,
    size: row.size,
    sha256: row.sha256,
    caption: row.caption,
    createdAt: row.created_at,
    actor: { kind: row.actor_kind, name: row.actor_name },
    channel: row.channel,
    ...(row.freed_at === null ? {} : { freedAt: row.freed_at }),
    ...(row.trash_lived === null ? {} : { trashDaysLeft: trashDaysLeft(row.trash_lived) }),
    ...(marks === undefined ? {} : { marks }),
    ...(row.computed === null ? {} : { computed: computedOf(row.computed) }),
  };
}

function computedOf(data: string): { range: string; branch: string } {
  const { range, branch } = JSON.parse(data) as { range: string; branch: string };
  return { range, branch };
}

// Every read of an entry says whether its file was freed (once it is out of its place) and, while it
// waits in the trash, how long it has lived there.
const EVIDENCE = `SELECT evidence.*, (
    SELECT done_at FROM freed_files WHERE freed_files.sha256 = evidence.sha256
  ) AS freed_at, (
    SELECT lived FROM freed_files
    WHERE freed_files.sha256 = evidence.sha256 AND done_at IS NOT NULL AND purged_at IS NULL
  ) AS trash_lived, (
    SELECT max(id) FROM evidence_marks WHERE evidence_id = evidence.id
  ) AS later, (
    SELECT marks FROM evidence_marks WHERE evidence_id = evidence.id ORDER BY id DESC LIMIT 1
  ) AS later_marks, (
    SELECT data FROM events WHERE events.item_id = evidence.item_id AND type = 'evidence_computed'
      AND json_extract(data, '$.evidenceId') = evidence.id LIMIT 1
  ) AS computed FROM evidence`;

export function insertEvidence(db: DatabaseSync, evidence: Omit<EvidenceRecord, 'id'>): number {
  const sql = `INSERT INTO evidence (item_id, role, module, kind, filename, content_type, size,
      sha256, caption, created_at, actor_kind, actor_name, channel, marks)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`;
  const row = db
    .prepare(sql)
    .get(
      evidence.itemId,
      evidence.role,
      evidence.module,
      evidence.kind,
      evidence.filename,
      evidence.contentType,
      evidence.size,
      evidence.sha256,
      evidence.caption,
      evidence.createdAt,
      evidence.actor.kind,
      evidence.actor.name,
      evidence.channel,
      storedMarks(evidence.marks),
    );
  return Number(row?.id);
}

// The marks stored on any file of these same bytes the person marked (a message, a note, an item's
// file still on its item), each with where it was made: what a copy of the file may take.
export function selectMarksOfBytes(
  db: DatabaseSync,
  sha256: string,
): { marks: PictureMarks; from: MarksSource }[] {
  const rows = db
    .prepare(
      `SELECT marks, message_id AS message, NULL AS note, NULL AS item FROM conversation_attachments
         WHERE sha256 = :sha256 AND marks IS NOT NULL
       UNION ALL SELECT marks, NULL, entry_id, NULL FROM bandeja_attachments
         WHERE sha256 = :sha256 AND marks IS NOT NULL
       UNION ALL SELECT marks, NULL, NULL, item_id FROM (
         SELECT item_id, CASE WHEN later IS NULL THEN marks ELSE later_marks END AS marks
           FROM (${EVIDENCE}) WHERE sha256 = :sha256 AND id NOT IN (
             SELECT json_extract(data, '$.evidenceId') FROM events WHERE type = 'evidence_detached')
       ) WHERE marks IS NOT NULL`,
    )
    .all({ sha256 }) as {
    marks: string;
    message: number | null;
    note: number | null;
    item: string | null;
  }[];
  return rows.flatMap((row) => {
    const marks = readMarks(row.marks);
    if (!marks) return [];
    const from: MarksSource =
      row.message !== null
        ? { message: row.message }
        : row.note !== null
          ? { note: row.note }
          : (marks.from ?? { item: String(row.item) });
    return [{ marks, from }];
  });
}

export function findEvidence(db: DatabaseSync, id: number): EvidenceRecord | undefined {
  const row = db.prepare(`${EVIDENCE} WHERE id = ?`).get(id);
  return row && toEvidence(row as EvidenceRow);
}

export function selectEvidence(db: DatabaseSync, itemId: string): EvidenceRecord[] {
  // A file detached by mistake (an evidence_detached event) is off the item's list; its row stays.
  const sql = `${EVIDENCE} WHERE item_id = ? AND id NOT IN (
      SELECT json_extract(data, '$.evidenceId') FROM events
      WHERE item_id = ? AND type = 'evidence_detached'
    ) ORDER BY id`;
  return (db.prepare(sql).all(itemId, itemId) as EvidenceRow[]).map(toEvidence);
}

// A stored relation and who made it.
export type RelationRecord = Relation & { createdAt: string; actor: Actor; channel: Channel };

type RelationRow = {
  kind: RelationKind;
  from_id: string;
  to_id: string;
  created_at: string;
  actor_kind: Actor['kind'];
  actor_name: string;
  channel: Channel;
};

function toRelation(row: RelationRow): RelationRecord {
  return {
    kind: row.kind,
    from: row.from_id,
    to: row.to_id,
    createdAt: row.created_at,
    actor: { kind: row.actor_kind, name: row.actor_name },
    channel: row.channel,
  };
}

export function insertRelation(db: DatabaseSync, relation: RelationRecord): void {
  db.prepare(
    `INSERT INTO relations (kind, from_id, to_id, created_at, actor_kind, actor_name, channel)
    VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    relation.kind,
    relation.from,
    relation.to,
    relation.createdAt,
    relation.actor.kind,
    relation.actor.name,
    relation.channel,
  );
}

export function deleteRelation(db: DatabaseSync, { kind, from, to }: Relation): void {
  db.prepare('DELETE FROM relations WHERE kind = ? AND from_id = ? AND to_id = ?').run(
    kind,
    from,
    to,
  );
}

// Every relation, oldest first; `kind` narrows them to one kind.
export function selectRelations(db: DatabaseSync, kind?: RelationKind): RelationRecord[] {
  const sql = `SELECT * FROM relations WHERE (:kind IS NULL OR kind = :kind)
    ORDER BY created_at, rowid`;
  return (db.prepare(sql).all({ kind: kind ?? null }) as RelationRow[]).map(toRelation);
}

// The relations an item takes part in, from either side, oldest first.
export function selectRelationsOf(db: DatabaseSync, id: string): RelationRecord[] {
  const sql = `SELECT * FROM relations WHERE from_id = :id OR to_id = :id
    ORDER BY created_at, rowid`;
  return (db.prepare(sql).all({ id }) as RelationRow[]).map(toRelation);
}

export type ProjectIdentity = { id: string; name: string };

export function selectProjectIdentity(db: DatabaseSync): ProjectIdentity | undefined {
  return db.prepare('SELECT id, name FROM project').get() as ProjectIdentity | undefined;
}

// Writes the identity unless the project already has one, in one statement so that two processes
// opening the same database at once still leave a single row.
export function insertProjectIdentity(db: DatabaseSync, identity: ProjectIdentity): void {
  const sql = 'INSERT INTO project (id, name) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM project)';
  db.prepare(sql).run(identity.id, identity.name);
}

export function selectProjectIcon(db: DatabaseSync): string | null {
  const row = db.prepare('SELECT icon FROM project').get() as { icon: string | null } | undefined;
  return row?.icon ?? null;
}

export function updateProjectIcon(db: DatabaseSync, icon: string | null): void {
  db.prepare('UPDATE project SET icon = ?').run(icon);
}

// The language the project's own words are made in, null until it is settled (app/project-language.ts).
export function selectProjectLang(db: DatabaseSync): string | null {
  const row = db.prepare('SELECT lang FROM project').get() as { lang: string | null } | undefined;
  return row?.lang ?? null;
}

// `onlyIfUnset` settles the language once, whichever of two processes opening a project at the same
// time gets there first; without it the language is changed.
export function updateProjectLang(db: DatabaseSync, lang: string, onlyIfUnset = false): void {
  db.prepare(`UPDATE project SET lang = ?${onlyIfUnset ? ' WHERE lang IS NULL' : ''}`).run(lang);
}

// A repo of the project: the name its items give it, and what identifies it (core/repo.ts).
export type RepoRecord = { name: string; identity: string };

export function selectRepos(db: DatabaseSync): RepoRecord[] {
  return db.prepare('SELECT name, identity FROM repos ORDER BY name').all() as RepoRecord[];
}

export function insertRepo(db: DatabaseSync, repo: RepoRecord): void {
  db.prepare('INSERT INTO repos (name, identity) VALUES (?, ?)').run(repo.name, repo.identity);
}

export function renameRepo(db: DatabaseSync, identity: string, name: string): void {
  db.prepare('UPDATE repos SET name = ? WHERE identity = ?').run(name, identity);
}

export function changeRepoIdentity(db: DatabaseSync, from: string, to: string): void {
  db.prepare('UPDATE repos SET identity = ? WHERE identity = ?').run(to, from);
}

export function deleteRepo(db: DatabaseSync, name: string): void {
  db.prepare('DELETE FROM repos WHERE name = ?').run(name);
}

// Whether the repos at the project's folders were read in (app/repos.ts).
export function selectReposRead(db: DatabaseSync): boolean {
  const row = db.prepare('SELECT repos_read FROM project').get() as
    | { repos_read: number }
    | undefined;
  return row?.repos_read === 1;
}

export function markReposRead(db: DatabaseSync): void {
  db.prepare('UPDATE project SET repos_read = 1').run();
}

// An agent's presence: the harness it last came through, when it was last seen and when it
// connected (null for an agent only ever given a profile).
export type AgentRecord = {
  name: string;
  harness: string | null;
  harnessVersion: string | null;
  lastSeen: string;
  connectedAt: string | null;
  // When it was last heard through the MCP server, and when it asked to be (otea connect).
  mcpAt?: string | null;
  mcpAskedAt?: string | null;
  // The folder it was last seen working from.
  folder?: string | null;
  // When it last ran a command, its listeners' beats aside (null before it ran one).
  actedAt?: string | null;
  // When it last ran a command that came from the session noted for its name (session guard: bound).
  boundAt?: string | null;
};

type AgentRow = {
  name: string;
  harness: string | null;
  harness_version: string | null;
  last_seen: string;
  connected_at: string | null;
  mcp_at: string | null;
  mcp_asked_at: string | null;
  folder: string | null;
  acted_at: string | null;
  bound_at: string | null;
};

function toAgent(row: AgentRow): AgentRecord {
  return {
    name: row.name,
    harness: row.harness,
    harnessVersion: row.harness_version,
    lastSeen: row.last_seen,
    connectedAt: row.connected_at,
    mcpAt: row.mcp_at,
    mcpAskedAt: row.mcp_asked_at,
    folder: row.folder,
    actedAt: row.acted_at,
    boundAt: row.bound_at,
  };
}

export function findAgent(db: DatabaseSync, name: string): AgentRecord | undefined {
  const row = db.prepare('SELECT * FROM agents WHERE name = ?').get(name);
  return row && toAgent(row as AgentRow);
}

// Forgets a name seen on nothing but a command that failed: an agent that never declared a profile.
export function forgetAgent(db: DatabaseSync, name: string): void {
  db.prepare('DELETE FROM agents WHERE name = ? AND profile IS NULL').run(name);
}

// Notes that an agent listens now: its MCP server is open, or its otea wait blocks.
// `session`: the MCP server heard, kept until another server is; a command-line wait gives none.
// `waiter`: the process of the command-line wait heard, kept until the wait ends (endWaiter).
export function markListening(
  db: DatabaseSync,
  agent: string,
  at: string,
  session?: number,
  harness?: number,
  waiter?: number,
): void {
  const sql = `INSERT INTO agents (name, last_seen, listening_at, listening_session, listening_harness,
      listening_waiter)
    VALUES (:agent, :at, :at, :session, :harness, :waiter)
    ON CONFLICT (name) DO UPDATE SET listening_at = excluded.listening_at,
      listening_harness = CASE WHEN excluded.listening_session IS NULL THEN listening_harness
        ELSE excluded.listening_harness END,
      listening_session = coalesce(excluded.listening_session, listening_session),
      listening_waiter = coalesce(excluded.listening_waiter, listening_waiter)`;
  db.prepare(sql).run({
    agent,
    at,
    session: session ?? null,
    harness: harness ?? null,
    waiter: waiter ?? null,
  });
}

// A wait that ends by itself leaves no process to watch: only a killed one stays noted.
export function clearWaiter(db: DatabaseSync, agent: string, waiter: number): void {
  db.prepare(
    'UPDATE agents SET listening_waiter = NULL WHERE name = ? AND listening_waiter = ?',
  ).run(agent, waiter);
}

// Notes the agent no longer listening, if it was last heard listening `at` (and not since), or
// since then only through the MCP server `session` that ends (its calls hear the agent too).
export function clearListening(
  db: DatabaseSync,
  agent: string,
  at: string,
  session?: number,
): void {
  db.prepare(
    `UPDATE agents SET listening_at = NULL WHERE name = :agent AND (listening_at = :at
      OR (listening_session = :session AND listening_at >= :at))`,
  ).run({ agent, at, session: session ?? null });
}

// Notes that an agent waits in otea wait now, on the CLI or over MCP: the desk's moves reach it.
// `collection`: the board its wait is for (null: any).
export function markWaiting(
  db: DatabaseSync,
  agent: string,
  at: string,
  collection: string | null = null,
  // What the wait is for: agent work, or the person's turn, or one item (otea wait <id>).
  turn: 'agent' | 'human' | 'item' = 'agent',
): void {
  db.prepare(
    'UPDATE agents SET waiting_at = :at, waiting_collection = :collection, waiting_turn = :turn WHERE name = :agent',
  ).run({ agent, at, collection, turn });
}

// A wait for one item (otea wait <id>) is kept in the two columns a wait already has: the turn says
// `item` and the scope column holds the item's id instead of a board. No schema change, so a database
// that an older Otea opens still reads as before; every reader of the board scope goes through
// selectWaitScopes, which leaves these out.
export function markItemWaiting(db: DatabaseSync, agent: string, at: string, item: string): void {
  markWaiting(db, agent, at, item, 'item');
}

// The agents whose wait is for one item, and which.
export function selectItemWaiters(db: DatabaseSync): Map<string, string> {
  const rows = db
    .prepare(
      "SELECT name, waiting_collection FROM agents WHERE waiting_at IS NOT NULL AND waiting_turn = 'item' AND waiting_collection IS NOT NULL",
    )
    .all() as { name: string; waiting_collection: string }[];
  return new Map(rows.map((row) => [row.name, row.waiting_collection]));
}

// Notes the agent no longer waiting, if it was last heard waiting `at` (and not since).
export function clearWaiting(db: DatabaseSync, agent: string, at: string): void {
  db.prepare(
    'UPDATE agents SET waiting_at = NULL, waiting_collection = NULL, waiting_turn = NULL WHERE name = :agent AND waiting_at = :at',
  ).run({ agent, at });
}

// The board the agent's last next or wait was for (null: any board), kept for the commands that end
// with how to wait again.
export function saveScope(db: DatabaseSync, agent: string, collection: string | null): void {
  db.prepare('UPDATE agents SET scope = :collection WHERE name = :agent').run({
    agent,
    collection,
  });
}

// How the agent started (migration 76): with a `next --claim` that declared its profile (the new
// worker text), or with `otea profile` (the old one). Noted at the start, read by `next` later.
export function saveStartedOne(db: DatabaseSync, agent: string, one: boolean): void {
  db.prepare('UPDATE agents SET started_one = :one WHERE name = :agent').run({
    agent,
    one: one ? 1 : 0,
  });
}

export function selectStartedOne(db: DatabaseSync, agent: string): boolean {
  const row = db.prepare('SELECT started_one FROM agents WHERE name = :agent').get({ agent }) as
    | { started_one: number }
    | undefined;
  return row?.started_one === 1;
}

export function selectScope(db: DatabaseSync, agent: string): string | null {
  const row = db.prepare('SELECT scope FROM agents WHERE name = :agent').get({ agent }) as
    | { scope: string | null }
    | undefined;
  return row?.scope ?? null;
}

// The agents whose wait is for the person's turn, not for agent work.
export function selectHumanWaiters(db: DatabaseSync): Set<string> {
  const rows = db
    .prepare("SELECT name FROM agents WHERE waiting_at IS NOT NULL AND waiting_turn = 'human'")
    .all() as { name: string }[];
  return new Set(rows.map((row) => row.name));
}

// The board each waiting agent's wait is for; absent: any board.
export function selectWaitScopes(db: DatabaseSync): Map<string, string> {
  const rows = db
    .prepare(
      "SELECT name, waiting_collection FROM agents WHERE waiting_at IS NOT NULL AND waiting_collection IS NOT NULL AND waiting_turn IS NOT 'item'",
    )
    .all() as { name: string; waiting_collection: string }[];
  return new Map(rows.map((row) => [row.name, row.waiting_collection]));
}

// When each agent was last heard waiting, for those waiting or heard waiting.
export function selectWaiting(db: DatabaseSync): Map<string, string> {
  const rows = db
    .prepare('SELECT name, waiting_at FROM agents WHERE waiting_at IS NOT NULL')
    .all() as { name: string; waiting_at: string }[];
  return new Map(rows.map((row) => [row.name, row.waiting_at]));
}

// The MCP server an agent was last heard listening from, the harness process that started it, and
// when it was heard.
export function selectListener(
  db: DatabaseSync,
  agent: string,
): { at: string | null; session: number | null; harness: number | null } | undefined {
  const row = db
    .prepare(
      'SELECT listening_at, listening_session, listening_harness FROM agents WHERE name = :agent',
    )
    .get({ agent }) as
    | {
        listening_at: string | null;
        listening_session: number | null;
        listening_harness: number | null;
      }
    | undefined;
  return (
    row && { at: row.listening_at, session: row.listening_session, harness: row.listening_harness }
  );
}

// When each agent was last heard listening, for those ever heard.
export function selectListening(db: DatabaseSync): Map<string, string> {
  const rows = db
    .prepare('SELECT name, listening_at FROM agents WHERE listening_at IS NOT NULL')
    .all() as { name: string; listening_at: string }[];
  return new Map(rows.map((row) => [row.name, row.listening_at]));
}

// The harness session a command-line agent runs under (the process above the shells that run its
// otea commands), noted by its wait, which reads the process table. Kept after the wait ends: it is
// the one process that says the agent's session is over while no otea process runs. An agent heard
// through an MCP server has its harness noted by that server (`listening_harness` is its launcher).
//
// A process found above one wait only is a candidate, stored negated (-pid): the first wait of a
// session may pick an intermediary that lives one command (bwrap, docker exec, ssh, wsl.exe), whose
// end says nothing of the session. Found above the next wait too (the same id), it is the harness
// (+pid) and may say «ended». Another id restarts the candidate. A process that is a harness known
// by name (`known`: claude, codex...) is no intermediary and is trusted at the first find, so a
// killed session still reads offline within seconds. No column: a negative id is read as «not
// trusted yet» (selectListenerProcesses).
export function saveHarness(
  db: DatabaseSync,
  agent: string,
  pid: number,
  known = false,
  // When the process started (epoch ms): kept with its id, to tell it from another that got the
  // same id later.
  started?: number,
): void {
  const row = db
    .prepare('SELECT listening_harness AS harness FROM agents WHERE name = :agent')
    .get({ agent }) as { harness: number | null } | undefined;
  const next = known || row?.harness === pid || row?.harness === -pid ? pid : -pid;
  db.prepare(
    `UPDATE agents SET listening_harness = :next, listening_harness_started = :started
      WHERE name = :agent AND listening_session IS NULL`,
  ).run({ agent, next, started: started ?? null });
}

// Forgets a harness noted for the command line once it is gone: the agent speaking again is another
// session of it (a restart under the same name), which notes its own with its next wait.
export function forgetHarness(db: DatabaseSync, agent: string, pid: number): void {
  db.prepare(
    `UPDATE agents SET listening_harness = NULL, listening_harness_started = NULL
      WHERE name = :agent AND listening_session IS NULL AND listening_harness = :pid`,
  ).run({ agent, pid });
}

// The start noted with a harness that was seen to end: no process started then, so whatever runs
// under its id is not the session, also for a look that reads no start time.
export const GONE_START = 0;

// A command-line agent's harness as its row holds it: negated while a candidate (saveHarness).
export type HarnessRow = { agent: string; harness: number; started: number | null };

export function selectHarnessRows(db: DatabaseSync): HarnessRow[] {
  return db
    .prepare(
      `SELECT name AS agent, listening_harness AS harness, listening_harness_started AS started
        FROM agents WHERE listening_session IS NULL AND listening_harness IS NOT NULL`,
    )
    .all() as HarnessRow[];
}

// A harness session seen gone by a wait that ran under it: it is the harness of every agent noted
// under it, a candidate or not, so each of them reads as ended from now on. Only for a process
// that is gone: a live one is never marked. `judged`: the rows read before it was seen to be gone;
// only those are marked, as they were then, and of them those of its start (`started`).
export function markHarnessGone(
  db: DatabaseSync,
  pid: number,
  started?: number,
  judged: readonly HarnessRow[] = selectHarnessRows(db),
): void {
  joinTransaction(db, () => {
    const mark = db.prepare(
      `UPDATE agents SET listening_harness = :pid, listening_harness_started = :gone
        WHERE name = :agent AND listening_session IS NULL AND listening_harness = :harness
          AND listening_harness_started IS :noted`,
    );
    for (const row of judged) {
      if (Math.abs(row.harness) !== pid) continue;
      if (started !== undefined && row.started !== null && Math.abs(row.started - started) > 2000)
        continue;
      const { agent, harness, started: noted } = row;
      mark.run({ pid, gone: GONE_START, agent, harness, noted });
    }
    const newer = db
      .prepare(
        `SELECT 1 FROM agents WHERE (listening_harness = :pid OR listening_harness = -:pid)
          AND listening_harness_started IS NOT :gone`,
      )
      .get({ pid, gone: GONE_START });
    // Its last sign of life goes too: an id that runs again as another process (Windows hands them
    // out within seconds) must not read as the session, which only a beat of its own says.
    if (newer === undefined) deleteProcessBeat(db, pid);
  });
}

export type ListenerProcesses = {
  session: number | null;
  waiter: number | null;
  // Only a command-line agent's: see saveHarness.
  harness: number | null;
  // When that process started (epoch ms), when it was noted with it.
  harnessStarted: number | null;
};

// The process noted as each agent's harness, a candidate or not (saveHarness).
export type NotedHarness = {
  name: string;
  harness: number;
  started: number | null;
  // 0: only a candidate (saveHarness), which may be a launcher that lived one command.
  confirmed: number;
};

// `started`: when that process began, as noted (GONE_START: marked gone; null: not read).
export function selectAgentHarnesses(db: DatabaseSync): NotedHarness[] {
  return db
    .prepare(
      `SELECT name, abs(listening_harness) AS harness, listening_harness_started AS started,
          listening_harness > 0 AS confirmed
         FROM agents
        WHERE listening_harness IS NOT NULL AND listening_harness != 0`,
    )
    .all() as NotedHarness[];
}

// The processes each agent was last heard listening through: its MCP server, its running wait, and
// the harness session its waits ran under.
export function selectListenerProcesses(db: DatabaseSync): Map<string, ListenerProcesses> {
  const rows = db
    .prepare(
      `SELECT name, listening_session, listening_waiter, listening_harness,
              listening_harness_started FROM agents
        WHERE listening_session IS NOT NULL OR listening_waiter IS NOT NULL
          OR listening_harness > 0`,
    )
    .all() as {
    name: string;
    listening_session: number | null;
    listening_waiter: number | null;
    listening_harness: number | null;
    listening_harness_started: number | null;
  }[];
  return new Map(
    rows.map((row) => [
      row.name,
      {
        session: row.listening_session,
        waiter: row.listening_waiter,
        // A candidate (negated, see saveHarness) is not a harness yet.
        harness:
          row.listening_session === null && (row.listening_harness ?? 0) > 0
            ? row.listening_harness
            : null,
        harnessStarted: row.listening_harness_started,
      },
    ]),
  );
}

export function selectAgents(db: DatabaseSync): AgentRecord[] {
  const rows = db.prepare('SELECT * FROM agents ORDER BY name').all() as AgentRow[];
  return rows.map(toAgent);
}

// A record given without `connectedAt` keeps the one known.
export function upsertAgent(
  db: DatabaseSync,
  agent: Omit<AgentRecord, 'connectedAt' | 'mcpAskedAt'> & { connectedAt?: string | null },
): void {
  const sql = `INSERT INTO agents (name, harness, harness_version, last_seen, connected_at, mcp_at, folder,
      acted_at, bound_at)
    VALUES (:name, :harness, :harnessVersion, :lastSeen, :connectedAt, :mcpAt, :folder, :actedAt,
      :boundAt)
    ON CONFLICT (name) DO UPDATE SET harness = excluded.harness,
      harness_version = excluded.harness_version, last_seen = excluded.last_seen,
      connected_at = COALESCE(excluded.connected_at, agents.connected_at),
      mcp_at = COALESCE(excluded.mcp_at, agents.mcp_at),
      folder = COALESCE(excluded.folder, agents.folder),
      acted_at = COALESCE(excluded.acted_at, agents.acted_at),
      bound_at = COALESCE(excluded.bound_at, agents.bound_at)`;
  const { name, harness, harnessVersion, lastSeen } = agent;
  db.prepare(sql).run({
    name,
    harness,
    harnessVersion,
    lastSeen,
    connectedAt: agent.connectedAt ?? null,
    mcpAt: agent.mcpAt ?? null,
    folder: agent.folder ?? null,
    actedAt: agent.actedAt ?? null,
    boundAt: agent.boundAt ?? null,
  });
}

// When each agent last let go of an item itself (otea release), by its name.
export function selectLastReleases(db: DatabaseSync): Map<string, string> {
  const rows = db
    .prepare(
      `SELECT actor_name AS name, max(at) AS at FROM events
        WHERE type = 'released' AND actor_kind = 'agent' GROUP BY actor_name`,
    )
    .all() as { name: string; at: string }[];
  return new Map(rows.map(({ name, at }) => [name, at]));
}

// Whether the person answered a question this agent asked, or one the assistant asked for it (`for`,
// on an item it holds), at or after `since`: its next command is the sign that it read the answer,
// noted exactly (answer-unread.ts).
export function answeredSince(db: DatabaseSync, agent: string, since: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM events a JOIN events q ON q.item_id = a.item_id AND q.type = 'question_asked'
            AND ((q.actor_name = :agent AND q.actor_kind = 'agent')
              OR json_extract(q.data, '$.for') = :agent)
            AND json_extract(q.data, '$.question') = json_extract(a.data, '$.question')
          WHERE a.type = 'question_answered' AND a.at >= :since
          LIMIT 1`,
      )
      .get({ agent, since }) !== undefined
  );
}

// Whether the agent let go of an item itself (otea release) at or after `since`.
export function releasedSince(db: DatabaseSync, agent: string, since: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM events
          WHERE type = 'released' AND actor_kind = 'agent' AND actor_name = :agent AND at >= :since
          LIMIT 1`,
      )
      .get({ agent, since }) !== undefined
  );
}

// Whether the agent ever took an item (otea claim): a worker's name, however long ago.
export function hasClaimed(db: DatabaseSync, agent: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM events
          WHERE type = 'claimed' AND actor_kind = 'agent' AND actor_name = :agent LIMIT 1`,
      )
      .get({ agent }) !== undefined
  );
}

// Whether the agent ever wrote on an item (created, took, moved, noted: any event under its name).
export function hasActedOnItems(db: DatabaseSync, agent: string): boolean {
  return (
    db
      .prepare("SELECT 1 FROM events WHERE actor_kind = 'agent' AND actor_name = :agent LIMIT 1")
      .get({ agent }) !== undefined
  );
}

// A harness that loaded Otea's MCP server: its key (one spelling for every way it is written), the
// name its client gave, when it last did, and the process of that server (null when not known).
export type McpLoad = { harness: string; name: string; at: string; session: number | null };

export function saveMcpLoad(db: DatabaseSync, load: McpLoad): void {
  const sql = `INSERT INTO mcp_loads (harness, name, at, session)
    VALUES (:harness, :name, :at, :session)
    ON CONFLICT (harness) DO UPDATE SET
      name = excluded.name, at = excluded.at, session = excluded.session`;
  db.prepare(sql).run(load);
}

export function selectMcpLoads(db: DatabaseSync): McpLoad[] {
  const sql = 'SELECT harness, name, at, session FROM mcp_loads ORDER BY at DESC';
  return db.prepare(sql).all() as McpLoad[];
}

// Notes that the process `pid` still runs, `at`, and forgets the beats older than `stale`: a
// process killed with its session never says it ended, and its row would stay forever.
export function saveProcessBeat(db: DatabaseSync, pid: number, at: string, stale: string): void {
  db.prepare('DELETE FROM process_beats WHERE at < ?').run(stale);
  db.prepare(
    `INSERT INTO process_beats (pid, at) VALUES (:pid, :at)
      ON CONFLICT (pid) DO UPDATE SET at = excluded.at`,
  ).run({ pid, at });
}

// Notes that the MCP server `pid` starts, `at`: it has served no call yet. A row an earlier process
// of the same id left (killed before it said it ended) is started over.
export function saveProcessStart(db: DatabaseSync, pid: number, at: string, stale: string): void {
  db.prepare('DELETE FROM process_beats WHERE at < ?').run(stale);
  db.prepare(
    `INSERT INTO process_beats (pid, at, started_at) VALUES (:pid, :at, :at)
      ON CONFLICT (pid) DO UPDATE SET at = excluded.at, started_at = excluded.started_at,
        called_at = NULL, calling = 0`,
  ).run({ pid, at });
}

export type ProcessCalls = {
  startedAt: string | null;
  calledAt: string | null;
  calling: number;
};

// When the MCP server `pid` started, last served a call, and how many long calls it holds open.
export function selectProcessCalls(db: DatabaseSync, pid: number): ProcessCalls | undefined {
  const row = db
    .prepare('SELECT started_at, called_at, calling FROM process_beats WHERE pid = ?')
    .get(pid) as
    | { started_at: string | null; called_at: string | null; calling: number }
    | undefined;
  return row && { startedAt: row.started_at, calledAt: row.called_at, calling: row.calling };
}

// The latest start of a process other than `pid` (null when none noted one).
export function selectLatestStartBesides(db: DatabaseSync, pid: number): string | null {
  const row = db
    .prepare('SELECT MAX(started_at) AS at FROM process_beats WHERE pid <> ?')
    .get(pid) as { at: string | null } | undefined;
  return row?.at ?? null;
}

// Notes that the MCP server `pid` served a call `at`, and opened (1) or closed (-1) a long one.
export function saveProcessCall(db: DatabaseSync, pid: number, at: string, open: number): void {
  db.prepare(
    `UPDATE process_beats SET called_at = :at, calling = MAX(0, calling + :open) WHERE pid = :pid`,
  ).run({ pid, at, open });
}

export function deleteProcessBeat(db: DatabaseSync, pid: number): void {
  db.prepare('DELETE FROM process_beats WHERE pid = ?').run(pid);
}

// When each process last said it still runs, by its process id.
export function selectProcessBeats(db: DatabaseSync): Map<number, string> {
  const rows = db.prepare('SELECT pid, at FROM process_beats').all() as {
    pid: number;
    at: string;
  }[];
  return new Map(rows.map((row) => [row.pid, row.at]));
}

// Notes that an agent asked to work through Otea's MCP server (otea connect), now.
export function markMcpAsked(db: DatabaseSync, agent: string, at: string): void {
  const sql = `INSERT INTO agents (name, last_seen, mcp_asked_at) VALUES (:agent, :at, :at)
    ON CONFLICT (name) DO UPDATE SET mcp_asked_at = excluded.mcp_asked_at`;
  db.prepare(sql).run({ agent, at });
}

// The profile an agent declared, and whether it declared it in its current session.
export type DeclaredProfile = { profile: Profile; confirmed: boolean };

export function findProfile(db: DatabaseSync, agent: string): DeclaredProfile | undefined {
  const sql = 'SELECT profile, profile_confirmed FROM agents WHERE name = ?';
  const row = db.prepare(sql).get(agent) as
    | { profile: string | null; profile_confirmed: number }
    | undefined;
  if (!row?.profile) return undefined;
  return { profile: JSON.parse(row.profile) as Profile, confirmed: row.profile_confirmed === 1 };
}

// Sets the agent's profile, confirmed or not for its session. Returns whether it changed; each
// change is kept in agent_profiles.
export function saveProfile(
  db: DatabaseSync,
  agent: string,
  profile: Profile,
  { at, channel, confirmed }: { at: string; channel: string; confirmed: boolean },
): boolean {
  const { harness, model, effort } = profile;
  const json = JSON.stringify({ harness, model, effort });
  const before = db.prepare('SELECT profile FROM agents WHERE name = ?').get(agent) as
    | { profile: string | null }
    | undefined;
  const sql = `INSERT INTO agents (name, last_seen, profile, profile_confirmed)
    VALUES (:agent, :at, :json, :confirmed)
    ON CONFLICT (name) DO UPDATE SET profile = excluded.profile,
      profile_confirmed = excluded.profile_confirmed`;
  db.prepare(sql).run({ agent, at, json, confirmed: confirmed ? 1 : 0 });
  if (before?.profile === json) return false;
  const insert = 'INSERT INTO agent_profiles (agent, profile, at, channel) VALUES (?, ?, ?, ?)';
  db.prepare(insert).run(agent, json, at, channel);
  return true;
}

// A new session of the agent: its profile stands unconfirmed until it declares it again.
export function unconfirmProfile(db: DatabaseSync, agent: string): void {
  const sql = 'UPDATE agents SET profile_confirmed = 0 WHERE name = ? AND profile_confirmed = 1';
  db.prepare(sql).run(agent);
}

export type ProfileChange = { profile: ProfileView; at: string; channel: string };

// Every profile the agent declared, oldest first.
export function selectProfileChanges(db: DatabaseSync, agent: string): ProfileChange[] {
  const sql = 'SELECT profile, at, channel FROM agent_profiles WHERE agent = ? ORDER BY id';
  const rows = db.prepare(sql).all(agent) as { profile: string; at: string; channel: string }[];
  return rows.map(({ profile, at, channel }) => ({
    profile: profileView(JSON.parse(profile) as Profile),
    at,
    channel,
  }));
}

// A name otea whoami handed out, when, and to which MCP server (null: a command-line session).
export type NameOffer = { name: string; at: string; session: number | null };

export function selectNameOffers(db: DatabaseSync): NameOffer[] {
  const sql = 'SELECT name, offered_at AS at, session FROM name_offers';
  return db.prepare(sql).all() as NameOffer[];
}

export function saveNameOffer(db: DatabaseSync, offer: NameOffer): void {
  const sql = `INSERT INTO name_offers (name, offered_at, session) VALUES (:name, :at, :session)
    ON CONFLICT (name) DO UPDATE SET offered_at = excluded.offered_at, session = excluded.session`;
  db.prepare(sql).run(offer);
}

// What `otea next` last offered an agent: the item, the state it was in, and when.
export type Offer = { agent: string; item: string; state: string; at: string };

export function selectOffers(db: DatabaseSync): Offer[] {
  return db.prepare('SELECT agent, item, state, at FROM offers').all() as Offer[];
}

// An agent holds one offer at a time: a new one replaces the last.
export function saveOffer(db: DatabaseSync, offer: Offer): void {
  const sql = `INSERT INTO offers (agent, item, state, at) VALUES (:agent, :item, :state, :at)
    ON CONFLICT (agent) DO UPDATE SET item = excluded.item, state = excluded.state, at = excluded.at`;
  db.prepare(sql).run(offer);
}

// The items with a lease stored, live or expired, in creation order.
// `noticeUntil`: until when its holder said a long step goes on, when it said so.
export function selectLeases(
  db: DatabaseSync,
): { id: string; lease: Lease; noticeUntil?: string }[] {
  const sql = `SELECT id, lease_holder, lease_expires_at, notice_until FROM items
    WHERE lease_holder IS NOT NULL AND lease_expires_at IS NOT NULL ORDER BY created_at, rowid`;
  const rows = db.prepare(sql).all() as {
    id: string;
    lease_holder: string;
    lease_expires_at: string;
    notice_until: string | null;
  }[];
  return rows.map((row) => ({
    id: row.id,
    lease: { holder: row.lease_holder, expiresAt: row.lease_expires_at },
    ...(row.notice_until === null ? {} : { noticeUntil: row.notice_until }),
  }));
}

// The item a create with this client key made, if one did (see the client_keys migration).
export function itemOfClientKey(db: DatabaseSync, key: string): string | undefined {
  const row = db.prepare('SELECT item FROM client_keys WHERE key = ?').get(key);
  return row === undefined ? undefined : String(row.item);
}

export function insertClientKey(db: DatabaseSync, key: string, item: string, at: string): void {
  db.prepare('INSERT INTO client_keys (key, item, at) VALUES (?, ?, ?)').run(key, item, at);
}
