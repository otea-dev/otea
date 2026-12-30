import type { DatabaseSync } from 'node:sqlite';
import {
  type Rule,
  type RuleList,
  type RuleSource,
  type RuleWhere,
  ruleRef,
} from '../core/rules.ts';

// The rows of the two lists of rules, the same tables in a project's database and in machine.db
// (the general list), and the project's records beside them.

type RuleRow = {
  id: number;
  text: string;
  where_kind: RuleWhere['kind'];
  where_values: string;
  added_at: string;
  added_kind: 'person' | 'assistant';
  added_name: string;
  changed_at: string | null;
  changed_kind: 'person' | 'assistant' | null;
  changed_name: string | null;
  reworded: number;
  sources: string;
  removed_at: string | null;
  removed_why: string | null;
};

// What a rule was before an act, to put it back.
export type RuleSnapshot = Pick<
  RuleRow,
  | 'text'
  | 'where_kind'
  | 'where_values'
  | 'changed_at'
  | 'changed_kind'
  | 'changed_name'
  | 'reworded'
  | 'sources'
  | 'removed_at'
  | 'removed_why'
>;

export type RuleActKind = 'added' | 'edited' | 'removed' | 'moved_out' | 'undone';

export type RuleAct = {
  id: number;
  rule_id: number;
  act: RuleActKind;
  at: string;
  by_kind: 'person' | 'assistant';
  by_name: string;
  before: string | null;
  other: string | null;
};

export function whereOf(row: Pick<RuleRow, 'where_kind' | 'where_values'>): RuleWhere {
  const values = JSON.parse(row.where_values) as string[];
  if (row.where_kind === 'boards') return { kind: 'boards', boards: values };
  if (row.where_kind === 'topics') return { kind: 'topics', topics: values };
  return { kind: 'always' };
}

export const whereValues = (where: RuleWhere): string[] =>
  where.kind === 'boards' ? where.boards : where.kind === 'topics' ? where.topics : [];

function toRule(list: RuleList, row: RuleRow): Rule {
  return {
    id: row.id,
    ref: ruleRef(list, row.id),
    list,
    text: row.text,
    where: whereOf(row),
    added: { at: row.added_at, by: { kind: row.added_kind, name: row.added_name } },
    ...(row.changed_at && row.changed_kind
      ? {
          changed: {
            at: row.changed_at,
            by: { kind: row.changed_kind, name: row.changed_name ?? '' },
          },
        }
      : {}),
    // -1: the assistant's words written over a rule the person had added.
    ...(row.reworded > 0 ? { reworded: true as const } : {}),
    ...(row.reworded < 0 ? { assistantWords: true as const } : {}),
    sources: JSON.parse(row.sources) as RuleSource[],
  };
}

export function selectRules(db: DatabaseSync, list: RuleList): Rule[] {
  const rows = db.prepare('SELECT * FROM rules WHERE removed_at IS NULL ORDER BY id').all();
  return (rows as RuleRow[]).map((row) => toRule(list, row));
}

export function selectMovedRules(db: DatabaseSync): number[] {
  const rows = db.prepare("SELECT id FROM rules WHERE removed_why = 'moved'").all();
  return (rows as { id: number }[]).map(({ id }) => id);
}

export function selectRule(db: DatabaseSync, list: RuleList, id: number) {
  const row = db.prepare('SELECT * FROM rules WHERE id = ?').get(id) as RuleRow | undefined;
  return row && { rule: toRule(list, row), removed: row.removed_at !== null, row };
}

export function insertRule(
  db: DatabaseSync,
  rule: Pick<
    Rule,
    'text' | 'where' | 'added' | 'changed' | 'reworded' | 'assistantWords' | 'sources'
  >,
): number {
  const result = db
    .prepare(
      `INSERT INTO rules (text, where_kind, where_values, added_at, added_kind, added_name,
        changed_at, changed_kind, changed_name, reworded, sources)
       VALUES (:text, :kind, :values, :addedAt, :addedKind, :addedName, :changedAt, :changedKind,
        :changedName, :reworded, :sources)`,
    )
    .run({
      text: rule.text,
      kind: rule.where.kind,
      values: JSON.stringify(whereValues(rule.where)),
      addedAt: rule.added.at,
      addedKind: rule.added.by.kind,
      addedName: rule.added.by.name,
      changedAt: rule.changed?.at ?? null,
      changedKind: rule.changed?.by.kind ?? null,
      changedName: rule.changed?.by.name ?? null,
      reworded: rule.reworded ? 1 : rule.assistantWords ? -1 : 0,
      sources: JSON.stringify(rule.sources),
    });
  return Number(result.lastInsertRowid);
}

export function updateRule(db: DatabaseSync, id: number, to: RuleSnapshot): void {
  db.prepare(
    `UPDATE rules SET text = :text, where_kind = :where_kind, where_values = :where_values,
      changed_at = :changed_at, changed_kind = :changed_kind, changed_name = :changed_name,
      reworded = :reworded, sources = :sources, removed_at = :removed_at, removed_why = :removed_why WHERE id = :id`,
  ).run({ ...to, id });
}

export function snapshotOf(row: RuleSnapshot): RuleSnapshot {
  const { text, where_kind, where_values, changed_at, changed_kind, changed_name } = row;
  const { reworded, sources, removed_at, removed_why } = row;
  return {
    reworded,
    sources,
    text,
    where_kind,
    where_values,
    changed_at,
    changed_kind,
    changed_name,
    removed_at,
    removed_why,
  };
}

export function insertRuleAct(db: DatabaseSync, act: Omit<RuleAct, 'id'>): number {
  const result = db
    .prepare(
      `INSERT INTO rule_acts (rule_id, act, at, by_kind, by_name, before, other)
       VALUES (:rule_id, :act, :at, :by_kind, :by_name, :before, :other)`,
    )
    .run(act);
  return Number(result.lastInsertRowid);
}

export function selectRuleAct(db: DatabaseSync, id: number): RuleAct | undefined {
  return db.prepare('SELECT * FROM rule_acts WHERE id = ?').get(id) as RuleAct | undefined;
}

export function lastRuleAct(db: DatabaseSync, rule: number): number {
  const row = db.prepare('SELECT max(id) AS id FROM rule_acts WHERE rule_id = ?').get(rule);
  return Number(row?.id ?? 0);
}

// The sources of the rules the person removed (not those they moved to the other list).
export function selectRemovedSources(db: DatabaseSync): RuleSource[] {
  const rows = db.prepare("SELECT sources FROM rules WHERE removed_why = 'removed'").all() as {
    sources: string;
  }[];
  return rows.flatMap(({ sources }) => JSON.parse(sources) as RuleSource[]);
}

// Everything below is the project's alone.

export type RuleSettings = { batchAt: number; since: number };

export function selectRuleSettings(db: DatabaseSync): RuleSettings {
  const row = db.prepare('SELECT batch_at, since FROM rule_settings WHERE id = 1').get() as
    | { batch_at: number; since: number }
    | undefined;
  return { batchAt: row?.batch_at ?? 10, since: row?.since ?? 0 };
}

export function updateRuleBatchAt(db: DatabaseSync, batchAt: number): void {
  db.prepare('UPDATE rule_settings SET batch_at = ? WHERE id = 1').run(batchAt);
}

export function insertRefusal(db: DatabaseSync, source: string, at: string): void {
  db.prepare('INSERT OR IGNORE INTO rule_refusals (source, at) VALUES (?, ?)').run(source, at);
}

export function deleteRefusal(db: DatabaseSync, source: string): void {
  db.prepare('DELETE FROM rule_refusals WHERE source = ?').run(source);
}

export function selectRefusals(db: DatabaseSync): string[] {
  return (db.prepare('SELECT source FROM rule_refusals').all() as { source: string }[]).map(
    ({ source }) => source,
  );
}

// What the assistant said about a rule: a proposal that waits for the person's tap, or the line that
// says it added one.
export type RuleCardRow = {
  message_id: number;
  kind: 'proposal' | 'added';
  text: string;
  where_kind: RuleWhere['kind'];
  where_values: string;
  sources: string;
  // What each option of a proposal does, in their order.
  options: string;
  outcome: string | null;
  list: RuleList | null;
  rule_id: number | null;
  act_id: number | null;
};

export function insertRuleCard(db: DatabaseSync, card: RuleCardRow): void {
  db.prepare(
    `INSERT INTO rule_cards (message_id, kind, text, where_kind, where_values, sources, options,
      outcome, list, rule_id, act_id)
     VALUES (:message_id, :kind, :text, :where_kind, :where_values, :sources, :options, :outcome,
      :list, :rule_id, :act_id)`,
  ).run(card);
}

export function selectRuleCard(db: DatabaseSync, message: number): RuleCardRow | undefined {
  return db.prepare('SELECT * FROM rule_cards WHERE message_id = ?').get(message) as
    | RuleCardRow
    | undefined;
}

export function selectRuleCards(db: DatabaseSync): RuleCardRow[] {
  return db.prepare('SELECT * FROM rule_cards ORDER BY message_id').all() as RuleCardRow[];
}

export function updateRuleCard(
  db: DatabaseSync,
  message: number,
  to: Pick<RuleCardRow, 'outcome' | 'list' | 'rule_id' | 'act_id'>,
): void {
  db.prepare(
    'UPDATE rule_cards SET outcome = :outcome, list = :list, rule_id = :rule_id, act_id = :act_id WHERE message_id = :message',
  ).run({ ...to, message });
}

export type GivenRow = {
  item_id: string;
  agent: string;
  step: string;
  round: number;
  at: string;
  given: string;
  left_out: number;
};

export function upsertGiven(db: DatabaseSync, row: GivenRow): void {
  db.prepare(
    `INSERT INTO item_rules (item_id, agent, step, round, at, given, left_out)
     VALUES (:item_id, :agent, :step, :round, :at, :given, :left_out)
     ON CONFLICT (item_id, agent, step, round)
     DO UPDATE SET at = excluded.at, given = excluded.given, left_out = excluded.left_out`,
  ).run(row);
}

export function selectGiven(db: DatabaseSync, item: string): GivenRow[] {
  return db
    .prepare('SELECT * FROM item_rules WHERE item_id = ? ORDER BY at, rowid')
    .all(item) as GivenRow[];
}

// One comment of the person's in the log: whether a batch offered it and how it ended.
export type LogRow = {
  event_id: number;
  offered_at: string | null;
  taken_by: number | null;
  offers: number;
  // none: looked at and no comment (taken back since, say), so it is not looked at again.
  outcome: 'rule' | 'asked' | 'task' | 'none' | null;
};

export function selectLogRows(db: DatabaseSync): Map<number, LogRow> {
  const rows = db.prepare('SELECT * FROM rule_log').all() as LogRow[];
  return new Map(rows.map((row) => [row.event_id, row]));
}

export function markLogOffered(
  db: DatabaseSync,
  event: number,
  at: string,
  takenBy: number | null,
): void {
  db.prepare(
    `INSERT INTO rule_log (event_id, offered_at, taken_by, offers) VALUES (?, ?, ?, 1)
     ON CONFLICT (event_id) DO UPDATE SET offered_at = excluded.offered_at,
       taken_by = excluded.taken_by, offers = offers + 1`,
  ).run(event, at, takenBy);
}

// A batch put back unread: the offer is not spent.
export function unmarkLogOffered(db: DatabaseSync, events: readonly number[]): void {
  const back = db.prepare(
    'UPDATE rule_log SET offers = offers - 1, offered_at = NULL, taken_by = NULL WHERE event_id = ? AND outcome IS NULL',
  );
  const drop = db.prepare(
    'DELETE FROM rule_log WHERE event_id = ? AND offers <= 0 AND outcome IS NULL',
  );
  for (const event of events) {
    back.run(event);
    drop.run(event);
  }
}

export function settleLog(db: DatabaseSync, event: number, outcome: LogRow['outcome']): void {
  db.prepare(
    `INSERT INTO rule_log (event_id, offers, outcome) VALUES (?, 0, ?)
     ON CONFLICT (event_id) DO UPDATE SET outcome = excluded.outcome`,
  ).run(event, outcome);
}

// Cheap: the person's records newer than the watermark that may hold words of theirs and were not
// offered or set aside. The log's reading has the last word (app/rules-log.ts).
export function selectUnoffered(db: DatabaseSync, since: number): number[] {
  const rows = db
    .prepare(
      `SELECT id FROM events WHERE id > ? AND actor_kind = 'human'
         AND id NOT IN (SELECT event_id FROM rule_log)
         AND coalesce(json_extract(data, '$.via'), 'page') = 'page'
         AND coalesce(json_extract(data, '$.channel'), 'ui') = 'ui'
         AND (
           (type = 'transitioned' AND json_type(data, '$.board_version') IS NULL
             AND trim(coalesce(json_extract(data, '$.text'), json_extract(data, '$.note'),
               json_extract(data, '$.reason'), '')) <> '')
           OR (type = 'note_left' AND coalesce(json_extract(data, '$.relayed'), 0) <> 1
             AND trim(coalesce(json_extract(data, '$.text'), '')) <> '')
           OR (type = 'option_chosen' AND trim(coalesce(json_extract(data, '$.comment'), '')) <> '')
         )`,
    )
    .all(since) as { id: number }[];
  return rows.map(({ id }) => id);
}

// A board deleted for good leaves every rule that named it, so a later board of the same name is
// not taken for it. A rule left with no board applies nowhere until the person says where.
export function forgetRuleBoard(db: DatabaseSync, collection: string): void {
  const without = (values: string) =>
    JSON.stringify((JSON.parse(values) as string[]).filter((each) => each !== collection));
  const rules = db.prepare("SELECT id, where_values FROM rules WHERE where_kind = 'boards'").all();
  for (const { id, where_values } of rules as { id: number; where_values: string }[])
    db.prepare('UPDATE rules SET where_values = ? WHERE id = ?').run(without(where_values), id);
  // And what an undo would put back.
  const acts = db.prepare('SELECT id, before FROM rule_acts WHERE before IS NOT NULL').all();
  for (const { id, before } of acts as { id: number; before: string }[]) {
    const was = JSON.parse(before) as RuleSnapshot;
    if (was.where_kind !== 'boards') continue;
    const next = JSON.stringify({ ...was, where_values: without(was.where_values) });
    db.prepare('UPDATE rule_acts SET before = ? WHERE id = ?').run(next, id);
  }
}

// What a page of any project compares to hear of a change to the list of all projects.
export function lastGeneralAct(machine: DatabaseSync): number {
  return Number(machine.prepare('SELECT coalesce(max(id), 0) AS id FROM rule_acts').get()?.id ?? 0);
}

// The clash review's one row.
export type ReviewRow = {
  asked_at: string | null;
  seen_print: string | null;
  seen_at: string | null;
  done_print: string | null;
  done_at: string | null;
  done_by: string | null;
  offer_print: string | null;
  offered_at: string | null;
  taken_by: number | null;
  offers: number;
};

export function selectReview(db: DatabaseSync): ReviewRow {
  return db.prepare('SELECT * FROM rule_review WHERE id = 1').get() as ReviewRow;
}

export function updateReview(db: DatabaseSync, to: Partial<ReviewRow>): void {
  const keys = Object.keys(to);
  if (keys.length === 0) return;
  db.prepare(
    `UPDATE rule_review SET ${keys.map((key) => `${key} = :${key}`).join(', ')} WHERE id = 1`,
  ).run(to as Record<string, string | number | null>);
}

export type ClashRow = {
  message_id: number;
  key: string;
  sides: string;
  outcome: string | null;
  list: RuleList | null;
  act_id: number | null;
  item: string | null;
};

export function insertClash(db: DatabaseSync, clash: ClashRow): void {
  db.prepare(
    `INSERT INTO rule_clashes (message_id, key, sides, outcome, list, act_id, item)
     VALUES (:message_id, :key, :sides, :outcome, :list, :act_id, :item)`,
  ).run(clash);
}

export function selectClash(db: DatabaseSync, message: number): ClashRow | undefined {
  return db.prepare('SELECT * FROM rule_clashes WHERE message_id = ?').get(message) as
    | ClashRow
    | undefined;
}

export function selectClashes(db: DatabaseSync): ClashRow[] {
  return db.prepare('SELECT * FROM rule_clashes ORDER BY message_id').all() as ClashRow[];
}

// Whether the person answered each card, by a tap or by words of their own: read from the message,
// so there is one source of what still waits.
export function selectClashStates(
  db: DatabaseSync,
): (ClashRow & { open: 0 | 1; answered: 0 | 1 })[] {
  return db
    .prepare(
      `SELECT c.*, m.closed_at IS NULL AND a.answered = 0 AS open, a.answered AS answered
       FROM rule_clashes c
       JOIN conversation_messages m ON m.id = c.message_id
       JOIN (SELECT q.message_id AS id, EXISTS (SELECT 1 FROM conversation_messages p
               WHERE p.author = 'person' AND p.reply_to = q.message_id) AS answered
             FROM rule_clashes q) a ON a.id = c.message_id
       ORDER BY c.message_id`,
    )
    .all() as (ClashRow & { open: 0 | 1; answered: 0 | 1 })[];
}

export const selectOpenClashes = (db: DatabaseSync): ClashRow[] =>
  selectClashStates(db).filter(({ open }) => open === 1);

export function updateClash(
  db: DatabaseSync,
  message: number,
  to: Pick<ClashRow, 'outcome' | 'list' | 'act_id' | 'item'>,
): void {
  db.prepare(
    'UPDATE rule_clashes SET outcome = :outcome, list = :list, act_id = :act_id, item = :item WHERE message_id = :message',
  ).run({ ...to, message });
}
