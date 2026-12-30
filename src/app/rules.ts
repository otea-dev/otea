import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Message } from '../core/conversation.ts';
import { OteaError } from '../core/errors.ts';
import {
  assistantRulesSection,
  assistantWording,
  checkedRuleText,
  checkedWhere,
  closeRules,
  MAX_RULES,
  MAX_TOPICS,
  parseRuleRef,
  type Rule,
  type RuleBy,
  type RuleList,
  type RuleSource,
  type RuleWhere,
  ruleRef,
  sharedWords,
} from '../core/rules.ts';
import { selectChoiceAnsweredAfter, selectMessage } from '../store/conversation.ts';
import { joinTransaction } from '../store/database.ts';
import { selectPreference, upsertPreference } from '../store/machine.ts';
import {
  deleteRefusal,
  insertRefusal,
  insertRule,
  insertRuleAct,
  insertRuleCard,
  lastRuleAct,
  type RuleAct,
  type RuleCardRow,
  selectClashes,
  selectMovedRules,
  selectRefusals,
  selectRemovedSources,
  selectRule,
  selectRuleAct,
  selectRuleCard,
  selectRuleCards,
  selectRuleSettings,
  selectRules,
  snapshotOf,
  updateRule,
  updateRuleBatchAt,
  updateRuleCard,
  whereOf,
  whereValues,
} from '../store/rules.ts';
import { assistantName, requireAssistant } from './assistant.ts';
import { type GivenAnswer, type Said, sayAsAssistant } from './conversation.ts';
import { type Clock, systemClock } from './items.ts';
import { withMachine } from './machine.ts';
import { liveBoardOf, liveBoards } from './next.ts';
import type { Env, Project } from './project.ts';
import { projectLanguage } from './project-language.ts';
import { closeMootClashes } from './review-due.ts';
import { commentsOf, settleComments } from './rules-log.ts';
import { readGeneralRules } from './task-rules.ts';

// The person's rules: the general list (machine.db, every project of this computer) and the
// project's. The person adds, edits, removes and moves them on the signed-in desk; the project's
// assistant adds to the project list only, from words that are the person's (a message or a
// comment), and proposes what it infers with a card the person taps. An agent never writes
// otherwise. Every write keeps who and when and can be undone by the act it returns. `rulesFor` is
// the one reading of which rules go with a task.

export type RuleUndo = { list: RuleList; act: number };
export type RuleWrite = { rule: Rule; undo: RuleUndo };

export const PERSON_RULE: RuleBy = { kind: 'person', name: 'human' };

export type WhereInput = {
  boards?: readonly string[] | undefined;
  topics?: readonly string[] | undefined;
};

const dbOf = (list: RuleList, project: Project, machine: DatabaseSync) =>
  list === 'general' ? machine : project.db;

export function listRules(project: Project, machine: DatabaseSync) {
  return {
    general: selectRules(machine, 'general'),
    project: selectRules(project.db, 'project'),
  };
}

// Both lists as a session of the assistant is given them (`text`, '' when there is no rule) and
// what says whether they changed since it was told (`stamp`: of every rule, shown or not).
// Undefined when the general list cannot be read: nothing is said of them then.
export function assistantRules(
  project: Project,
  env: Env = process.env,
): { text: string; stamp: string } | undefined {
  const general = readGeneralRules(env);
  if (general === undefined) return undefined;
  const own = selectRules(project.db, 'project');
  const all = [...general, ...own];
  const said = all.map((rule) => [rule.ref, rule.text, rule.where, assistantWording(rule)]);
  return {
    text: assistantRulesSection(
      general,
      own,
      (collection) => liveBoardOf(project, collection)?.def.name ?? collection,
    ).join('\n'),
    stamp:
      all.length === 0
        ? ''
        : createHash('sha256').update(JSON.stringify(said)).digest('hex').slice(0, 16),
  };
}

// The stamp of what the assistant's session was last told, kept on this computer so that neither a
// restart of Otea nor the next command of a session by hand loses it. `held`: the program Otea
// holds; `hand`: the session the person connected.
export type RulesWay = 'held' | 'hand';
const toldKey = (project: Project, way: RulesWay) => `rules.told.${way}.${project.identity.id}`;

export function rulesTold(project: Project, way: RulesWay): string | undefined {
  try {
    return withMachine(process.env, (machine) => selectPreference(machine, toldKey(project, way)));
  } catch {
    // Not read: at worst they are said once more, or not until the next session.
    return undefined;
  }
}

export function noteRulesTold(project: Project, way: RulesWay, stamp: string): void {
  try {
    withMachine(process.env, (machine) => upsertPreference(machine, toldKey(project, way), stamp));
  } catch {
    // As above.
  }
}

// The person's rules, for a session that was told them as `had` stamps them (undefined: never): all
// of them as they stand now, that there is none left, or nothing. With no rule, nothing is said, and
// with rules that cannot be read neither, with no stamp to note.
export function rulesToTell(
  project: Project,
  had: string | undefined,
): { lines: string[]; stamp?: string | undefined } {
  const rules = assistantRules(project);
  if (rules === undefined) return { lines: [] };
  const { text, stamp } = rules;
  if (stamp === (had ?? '')) return { lines: [], stamp };
  if (stamp === '')
    return { lines: ['I have no saved rules now: the ones you had no longer apply.'], stamp };
  return {
    lines: [...(had ? ['My rules changed; these replace what you had.'] : []), text],
    stamp,
  };
}

// The boards of this project a rule names, by their collection; a name no board has is refused.
// `kept`: the boards the rule already names, which it may go on naming once archived.
function whereFor(
  project: Project,
  list: RuleList,
  input: WhereInput,
  kept: readonly string[] = [],
): RuleWhere {
  const where = checkedWhere(list, input);
  if (where.kind !== 'boards') return where;
  const boards = liveBoards(project);
  return {
    kind: 'boards',
    boards: where.boards.map((named) => {
      const wanted = named.toLocaleLowerCase();
      if (kept.includes(named)) return named;
      const found = boards.find(
        (board) =>
          board.collection.toLocaleLowerCase() === wanted ||
          board.def.name.toLocaleLowerCase() === wanted,
      );
      if (!found)
        throw new OteaError(
          'not_found',
          `No published board "${named}": ${boards.map(({ def }) => def.name).join(', ') || 'there is none'}`,
        );
      return found.collection;
    }),
  };
}

// The limit and the exact duplicates, judged inside the transaction that writes. `self`: the rule
// being edited or put back.
function assertRoom(db: DatabaseSync, list: RuleList, text: string, self?: number): void {
  const rules = selectRules(db, list).filter(({ id }) => id !== self);
  const same = rules.find((rule) => rule.text === text);
  if (same)
    throw new OteaError('invalid_fields', `That rule is already there (${same.ref})`, {
      kind: 'rule',
      why: 'duplicate',
    });
  if (rules.length >= MAX_RULES)
    throw new OteaError(
      'invalid_fields',
      `The ${list} list takes at most ${MAX_RULES} rules: remove or join some first`,
      { kind: 'rule', why: 'full' },
    );
}

function note(
  db: DatabaseSync,
  rule: number,
  act: 'added' | 'edited' | 'removed' | 'moved_out' | 'undone',
  at: string,
  by: RuleBy,
  before: unknown = null,
  other: string | null = null,
): number {
  return insertRuleAct(db, {
    rule_id: rule,
    act,
    at,
    by_kind: by.kind,
    by_name: by.name,
    before: before === null ? null : JSON.stringify(before),
    other,
  });
}

function ruleOf(db: DatabaseSync, list: RuleList, id: number): Rule {
  const found = selectRule(db, list, id);
  if (!found) throw new OteaError('not_found', `No rule ${ruleRef(list, id)}`);
  return found.rule;
}

function liveRule(db: DatabaseSync, list: RuleList, id: number) {
  const found = selectRule(db, list, id);
  if (!found || found.removed)
    throw new OteaError('not_found', `No rule ${ruleRef(list, id)} (it may have been removed)`, {
      kind: 'rule',
      why: 'gone',
    });
  return found;
}

export function addRule(
  project: Project,
  machine: DatabaseSync,
  input: {
    list: RuleList;
    text: string;
    where?: WhereInput | undefined;
    by?: RuleBy | undefined;
    sources?: readonly RuleSource[] | undefined;
  },
  now: Clock = systemClock,
): RuleWrite {
  const { list } = input;
  const by = input.by ?? PERSON_RULE;
  const text = checkedRuleText(input.text);
  const where = whereFor(project, list, input.where ?? {});
  const db = dbOf(list, project, machine);
  return joinTransaction(db, () => {
    assertRoom(db, list, text);
    const at = now();
    const id = insertRule(db, {
      text,
      where,
      added: { at, by },
      sources: [...(input.sources ?? [])],
    });
    const act = note(db, id, 'added', at, by);
    return { rule: ruleOf(db, list, id), undo: { list, act } };
  });
}

const whereKey = (where: RuleWhere) =>
  JSON.stringify([where.kind, ...[...whereValues(where)].sort()]);

export function editRule(
  project: Project,
  machine: DatabaseSync,
  ref: string,
  change: {
    text?: string | undefined;
    where?: WhereInput | undefined;
    // What the person saw as they wrote the change.
    was?: { text: string; where: RuleWhere } | undefined;
  },
  now: Clock = systemClock,
): RuleWrite {
  const { list, id } = parseRuleRef(ref);
  const db = dbOf(list, project, machine);
  const text = change.text === undefined ? undefined : checkedRuleText(change.text);
  const before = selectRule(db, list, id)?.rule.where;
  const where =
    change.where === undefined
      ? undefined
      : whereFor(project, list, change.where, before?.kind === 'boards' ? before.boards : []);
  const written = joinTransaction(db, () => {
    const { rule, row } = liveRule(db, list, id);
    const { was } = change;
    if (was && (was.text !== rule.text || whereKey(was.where) !== whereKey(rule.where)))
      throw new OteaError('invalid_fields', `That rule changed meanwhile (${ref})`, {
        kind: 'rule',
        why: 'changed',
      });
    const next = text ?? rule.text;
    assertRoom(db, list, next, id);
    const at = now();
    const before = snapshotOf(row);
    updateRule(db, id, {
      ...before,
      text: next,
      where_kind: where?.kind ?? before.where_kind,
      where_values: where ? JSON.stringify(whereValues(where)) : before.where_values,
      changed_at: at,
      changed_kind: 'person',
      changed_name: PERSON_RULE.name,
      reworded: next === rule.text ? before.reworded : 1,
    });
    const act = note(db, id, 'edited', at, PERSON_RULE, before);
    return { rule: ruleOf(db, list, id), undo: { list, act } };
  });
  closeGone(project, machine, now());
  return written;
}

export function removeRule(
  project: Project,
  machine: DatabaseSync,
  ref: string,
  now: Clock = systemClock,
): RuleWrite {
  const { list, id } = parseRuleRef(ref);
  const db = dbOf(list, project, machine);
  const written = joinTransaction(db, () => {
    const { row } = liveRule(db, list, id);
    const at = now();
    const before = snapshotOf(row);
    updateRule(db, id, { ...before, removed_at: at, removed_why: 'removed' });
    const act = note(db, id, 'removed', at, PERSON_RULE, before);
    return { rule: ruleOf(db, list, id), undo: { list, act } };
  });
  closeGone(project, machine, now());
  return written;
}

// Where a rule applies once two that say the same are one: wherever either did.
function wider(one: RuleWhere, other: RuleWhere): RuleWhere {
  if (one.kind === 'always' || other.kind === 'always') return { kind: 'always' };
  const values = [...new Set([...whereValues(one), ...whereValues(other)])];
  if (one.kind === other.kind && (one.kind === 'boards' || values.length <= MAX_TOPICS))
    return one.kind === 'boards'
      ? { kind: 'boards', boards: values }
      : { kind: 'topics', topics: values };
  throw new OteaError(
    'invalid_fields',
    'The same rule is in the other list for other boards or topics: change where one applies first',
  );
}

const sourcesOf = (...rules: Rule[]) => [
  ...new Map(
    rules.flatMap((rule) => rule.sources).map((each) => [`${each.project} ${each.ref}`, each]),
  ).values(),
];

// What a move did on the other list, kept on its act for the undo: the rule there, its last act
// then, and the act of the move itself (none when the rule was there and nothing changed).
type Moved = { id: number; at: number; made: number | null };

function arrive(target: DatabaseSync, to: RuleList, rule: Rule, at: string): Moved {
  const there = selectRules(target, to).find((each) => each.text === rule.text);
  if (!there) {
    assertRoom(target, to, rule.text);
    const id = insertRule(target, {
      text: rule.text,
      where: rule.where,
      added: rule.added,
      changed: { at, by: PERSON_RULE },
      ...(rule.reworded ? { reworded: true as const } : {}),
      ...(rule.assistantWords ? { assistantWords: true as const } : {}),
      sources: rule.sources,
    });
    const made = note(target, id, 'added', at, PERSON_RULE, null, 'move');
    return { id, at: made, made };
  }
  const where = wider(there.where, rule.where);
  const sources = sourcesOf(there, rule);
  const reworded = assistantWording(there) && !assistantWording(rule);
  const same =
    !reworded && JSON.stringify([where, sources]) === JSON.stringify([there.where, there.sources]);
  if (same) return { id: there.id, at: lastRuleAct(target, there.id), made: null };
  const { row } = liveRule(target, to, there.id);
  const before = snapshotOf(row);
  updateRule(target, there.id, {
    ...before,
    where_kind: where.kind,
    where_values: JSON.stringify(whereValues(where)),
    sources: JSON.stringify(sources),
    reworded: reworded ? 1 : before.reworded,
    changed_at: at,
    changed_kind: 'person',
    changed_name: PERSON_RULE.name,
  });
  const made = note(target, there.id, 'edited', at, PERSON_RULE, before, 'move');
  return { id: there.id, at: made, made };
}

// The cards of a clash review that name a rule no longer there, as it was, ask nothing now.
function closeGone(project: Project, machine: DatabaseSync, at: string): void {
  const live = {
    general: selectRules(machine, 'general'),
    project: selectRules(project.db, 'project'),
  };
  closeMootClashes(
    project.db,
    (side) =>
      side.kind === 'rule' &&
      !live[side.list].some(({ ref, text }) => ref === side.ref && text === side.text),
    at,
  );
}

// From one list to the other. The two are two databases, so the destination is written first: a
// process killed in between leaves the rule in both (never in none), and moving it again finds it
// there and only takes it out of the old one.
export function moveRule(
  project: Project,
  machine: DatabaseSync,
  ref: string,
  now: Clock = systemClock,
): RuleWrite {
  const { list, id } = parseRuleRef(ref);
  const to: RuleList = list === 'general' ? 'project' : 'general';
  const source = dbOf(list, project, machine);
  const target = dbOf(to, project, machine);
  const { rule } = liveRule(source, list, id);
  if (to === 'general' && rule.where.kind === 'boards')
    throw new OteaError(
      'invalid_fields',
      'A rule for some boards belongs to this project: change where it applies before moving it',
      { kind: 'rule', why: 'general_boards' },
    );
  const at = now();
  const moved = joinTransaction(target, () => arrive(target, to, rule, at));
  // What is taken out of the old list is what was copied: changed meanwhile, nothing moves.
  const act = joinTransaction(source, () => {
    const current = liveRule(source, list, id);
    if (JSON.stringify(current.rule) !== JSON.stringify(rule)) return undefined;
    const before = snapshotOf(current.row);
    updateRule(source, id, { ...before, removed_at: at, removed_why: 'moved' });
    return note(source, id, 'moved_out', at, PERSON_RULE, before, JSON.stringify(moved));
  });
  if (act === undefined) {
    if (moved.made !== null)
      joinTransaction(target, () =>
        putBack(
          target,
          to,
          actOn(target, moved.made as number),
          at,
          'retracted',
          String(moved.made),
        ),
      );
    throw new OteaError(
      'invalid_transition',
      'Nothing was moved: that rule changed meanwhile. Try again',
      { kind: 'rule', why: 'changed' },
    );
  }
  closeGone(project, machine, at);
  return { rule: ruleOf(target, to, moved.id), undo: { list, act } };
}

// Whether an undo writes the list of all projects, which is the computer's alone: one of that list,
// or the undo of a move, which writes both.
export function undoNeedsDesk(project: Project, { list, act }: RuleUndo): boolean {
  return list === 'general' || selectRuleAct(project.db, act)?.act === 'moved_out';
}

const notUndoable = (why: string) => new OteaError('not_undoable', why);

function actOn(db: DatabaseSync, id: number): RuleAct {
  const act = selectRuleAct(db, id);
  if (!act || act.act === 'undone') throw notUndoable('There is nothing to undo there');
  return act;
}

// Puts a rule back as it was before an act (an addition: removes it).
function putBack(
  db: DatabaseSync,
  list: RuleList,
  act: RuleAct,
  at: string,
  why: 'removed' | 'retracted' | 'moved',
  other: string,
): Rule {
  const found = selectRule(db, list, act.rule_id);
  if (!found) throw new OteaError('not_found', 'That rule is gone');
  const current = snapshotOf(found.row);
  if (act.act === 'added') {
    updateRule(db, act.rule_id, { ...current, removed_at: at, removed_why: why });
  } else {
    const before = JSON.parse(act.before ?? 'null') as ReturnType<typeof snapshotOf>;
    assertRoom(db, list, before.text, act.rule_id);
    updateRule(db, act.rule_id, before);
  }
  note(db, act.rule_id, 'undone', at, PERSON_RULE, current, other);
  return ruleOf(db, list, act.rule_id);
}

// A move is undone where it came from first and only then in the list it went to, so a kill or a
// refusal half way leaves the rule in both, never in none; the same undo again finishes it. What
// was done to the copy since is never discarded, nor a removed one brought back.
function undoMove(
  project: Project,
  machine: DatabaseSync,
  list: RuleList,
  act: RuleAct,
  at: string,
): Rule {
  const db = dbOf(list, project, machine);
  const to: RuleList = list === 'general' ? 'project' : 'general';
  const target = dbOf(to, project, machine);
  const moved = JSON.parse(act.other ?? 'null') as Moved;
  const untouched = () => {
    const there = selectRule(target, to, moved.id);
    return there !== undefined && !there.removed && lastRuleAct(target, moved.id) === moved.at;
  };
  const rule = joinTransaction(db, () => {
    const last = selectRuleAct(db, lastRuleAct(db, act.rule_id));
    const cut = last?.act === 'undone' && last.other === String(act.id);
    if (cut && moved.made !== null && untouched()) return ruleOf(db, list, act.rule_id);
    if (cut) throw notUndoable('There is nothing to undo there');
    if (last?.id !== act.id) throw notUndoable('The rule was changed since: change it where it is');
    if (!untouched())
      throw notUndoable(
        'The rule was changed or removed since it was moved: change it where it is',
      );
    return putBack(db, list, act, at, 'moved', String(act.id));
  });
  const { made } = moved;
  if (made !== null)
    joinTransaction(target, () => {
      if (untouched()) putBack(target, to, actOn(target, made), at, 'moved', 'move');
    });
  return rule;
}

// Puts back what one act did, while nothing else was done to that rule since. Undoing an addition
// removes it (and, unless `retracted`, its source is not used again).
export function undoRuleAct(
  project: Project,
  machine: DatabaseSync,
  { list, act: id }: RuleUndo,
  now: Clock = systemClock,
  why: 'removed' | 'retracted' = 'removed',
): Rule {
  const db = dbOf(list, project, machine);
  const act = actOn(db, id);
  if (act.act === 'moved_out') {
    const back = undoMove(project, machine, list, act, now());
    closeGone(project, machine, now());
    return back;
  }
  if (act.other === 'move')
    throw notUndoable('That was part of a move: undo the move, or change the rule where it is');
  const written = joinTransaction(db, () => {
    if (lastRuleAct(db, act.rule_id) !== id)
      throw notUndoable('The rule was changed since: change it where it is');
    // A replacement of the assistant's the person takes back: not made again from those words.
    if (act.by_kind === 'assistant' && act.act === 'edited' && why === 'removed') {
      const at = now();
      for (const { ref } of selectRule(db, list, act.rule_id)?.rule.sources ?? [])
        insertRefusal(db, ref, at);
    }
    return putBack(db, list, act, now(), why, String(id));
  });
  closeGone(project, machine, now());
  return written;
}

// One message of the person's backs a few rules, never any number of them.
const MAX_PER_MESSAGE = 3;

function assertNotSpent(project: Project, sources: readonly RuleSource[]): void {
  const used = selectRuleCards(project.db).flatMap((card) =>
    card.kind === 'added' ? (JSON.parse(card.sources) as RuleSource[]).map(({ ref }) => ref) : [],
  );
  const spent = sources.find(
    ({ ref }) =>
      ref.startsWith('m') && used.filter((each) => each === ref).length >= MAX_PER_MESSAGE,
  );
  if (spent)
    throw new OteaError(
      'forbidden',
      `Not saved: message ${spent.ref.slice(1)} already backs ${MAX_PER_MESSAGE} rules; ask the person instead (otea rules propose)`,
    );
}

// What the person removed or refused, which the assistant never adds again from the same words.
function barred(project: Project, machine: DatabaseSync): Set<string> {
  const here = project.identity.id;
  const removed = [...selectRemovedSources(project.db), ...selectRemovedSources(machine)];
  return new Set([
    ...removed.filter((source) => source.project === here).map(({ ref }) => ref),
    ...selectRefusals(project.db),
  ]);
}

// The sources the assistant names, each proven to be the person's own words: a message of theirs
// with words of theirs (a tap on an option is the assistant's words), or a comment of the log.
export function personSources(
  project: Project,
  machine: DatabaseSync,
  from: readonly string[],
): { sources: RuleSource[]; comments: number[] } {
  const refs = [...new Set(from.flatMap((each) => each.split(',')).map((each) => each.trim()))]
    .filter(Boolean)
    .map((ref) => (/^\d+$/.test(ref) ? `m${ref}` : ref));
  if (refs.length === 0)
    throw new OteaError(
      'invalid_fields',
      "Say whose words it comes from: --from m<message id> (a message of the person's) or c<comment> (otea rules --comments)",
    );
  const out = { sources: [] as RuleSource[], comments: [] as number[] };
  const refused = barred(project, machine);
  let comments: Set<string> | undefined;
  for (const ref of refs) {
    const found = /^([mc])([1-9]\d*)$/.exec(ref);
    const id = Number(found?.[2]);
    if (!found) throw new OteaError('invalid_fields', `"${ref}" is no m<id> nor c<id>`);
    if (found[1] === 'm') assertPersonWords(project, id);
    else {
      comments ??= new Set(commentsOf(project).map((comment) => comment.ref));
      if (!comments.has(ref))
        throw new OteaError(
          'forbidden',
          `Not added: ${ref} is no comment of the person's (an agent's words, a relayed word, a note taken back and Otea's own lines are not)`,
        );
      out.comments.push(id);
    }
    if (refused.has(ref))
      throw new OteaError(
        'forbidden',
        `Not added: the person removed or refused a rule from ${ref}; do not add it again from those words`,
      );
    out.sources.push({ project: project.identity.id, ref });
  }
  return out;
}

function assertPersonWords(project: Project, id: number): void {
  const message = selectMessage(project.db, id);
  const refused = (why: string) => new OteaError('forbidden', `Not added: message ${id} ${why}`);
  if (!message) throw refused('is not there');
  if (message.author !== 'person') throw refused("is not the person's");
  const { choice } = message;
  // The trace of a tap on an agent's question (an item's, a note's): the words are the asker's.
  if (choice?.mode === 'option' && message.replyTo === null)
    throw refused('is a tap on an option an agent wrote, not their words');
  if (choice?.mode === 'delegated' || choice?.mode === 'dismissed')
    throw refused('is a tap, not their words');
  if (choice?.mode === 'option' && choice.option !== null) {
    const asked = message.replyTo === null ? undefined : selectMessage(project.db, message.replyTo);
    if (!asked || message.text === asked.options[choice.option - 1])
      throw refused('is a tap on your own option, not their words');
  }
  if (message.text.trim() === '') throw refused('has no words');
}

type AssistantRule = {
  agent: string;
  text: string;
  where?: WhereInput | undefined;
  from: readonly string[];
};

const ADDED_LINE = {
  en: (text: string) => `I saved this rule for this project: "${text}"`,
  es: (text: string) => `Guardé esta regla para este proyecto: «${text}»`,
};

// A rule the person said plainly: added to the project's list at once and told in one line, which
// the page offers to undo.
export function addAssistantRule(
  project: Project,
  machine: DatabaseSync,
  input: AssistantRule & { replyTo?: number | undefined },
  now: Clock = systemClock,
): RuleWrite & { said: Said } {
  requireAssistant(project.db, input.agent, 'adds a rule (rules add)');
  return joinTransaction(project.db, () => {
    const { sources, comments } = personSources(project, machine, input.from);
    assertNotSpent(project, sources);
    const written = addRule(
      project,
      machine,
      {
        list: 'project',
        text: input.text,
        where: input.where,
        by: { kind: 'assistant', name: input.agent },
        sources,
      },
      now,
    );
    const { rule, undo } = written;
    const said = sayAsAssistant(
      project,
      {
        agent: input.agent,
        text: ADDED_LINE[projectLanguage(project)](rule.text),
        asks: 'rule_added',
        ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
      },
      now,
    );
    insertRuleCard(project.db, {
      message_id: said.message.id,
      kind: 'added',
      text: rule.text,
      where_kind: rule.where.kind,
      where_values: JSON.stringify(whereValues(rule.where)),
      sources: JSON.stringify(sources),
      options: '[]',
      outcome: 'project',
      list: 'project',
      rule_id: rule.id,
      act_id: undo.act,
    });
    settleComments(project.db, comments, 'rule');
    return { ...written, said };
  });
}

const MOVED_LINE = {
  en: (text: string, before: string, after: string) =>
    `I changed where this rule applies: "${text}". Before: ${before}; now: ${after}`,
  es: (text: string, before: string, after: string) =>
    `Cambié dónde se aplica esta regla: «${text}». Antes ${before}; ahora ${after}`,
};

function whereSaid(project: Project, where: RuleWhere, lang: 'en' | 'es'): string {
  const phrase = wherePhrase(project, where, lang).replace(/^ \(|\)$/g, '');
  return phrase || (lang === 'es' ? 'siempre' : 'always');
}

const CHANGED_LINE = {
  en: (before: string, after: string) => `I changed this rule: before "${before}", now "${after}"`,
  es: (before: string, after: string) => `Cambié esta regla: antes «${before}», ahora «${after}»`,
};

// What of the sources is a message of theirs: the newest, or a refusal when none is.
export function correctionAt(project: Project, sources: readonly RuleSource[]): string {
  const said = sources.flatMap(({ ref }) => {
    const message = ref.startsWith('m')
      ? selectMessage(project.db, Number(ref.slice(1)))
      : undefined;
    return message ? [message.at] : [];
  });
  const newest = said.sort().at(-1);
  if (newest === undefined)
    throw new OteaError(
      'forbidden',
      "Not replaced: a rule is replaced only on a message of the person's (--from m<id>)",
    );
  return newest;
}

// The person corrected a rule of this project in plain words: the new words take its place in one
// act, told in one line with what it said before, and the Undo of that line puts the old one back as
// it was. Never over what the person wrote themselves after that message.
export function replaceAssistantRule(
  project: Project,
  machine: DatabaseSync,
  input: Correction,
  now: Clock = systemClock,
): (RuleWrite & { said: Said; unclear?: never }) | { unclear: Rule[] } {
  requireAssistant(project.db, input.agent, 'replaces a rule (rules add --replaces)');
  const { list, id } = parseRuleRef(input.ref);
  if (list !== 'project')
    throw new OteaError('forbidden', 'Not replaced: only a rule of this project is replaced');
  return joinTransaction(project.db, () => {
    const { sources } = personSources(project, machine, input.from);
    const message = correctionAt(project, sources);
    const { rule } = liveRule(project.db, 'project', id);
    const written = selectRuleAct(project.db, lastRuleAct(project.db, id))?.at ?? rule.added.at;
    if (message <= written)
      throw new OteaError(
        'forbidden',
        `Not replaced: ${rule.ref} was written after that message. A rule is replaced only on newer words of the person's; otherwise ask them (otea rules propose)`,
      );
    const others = fitsAsWell(project, machine, checkedRuleText(input.text), rule, sources);
    if (others.length > 0 && !selectChoiceAnsweredAfter(project.db, lastMessageOf(sources)))
      return { unclear: [rule, ...others] };
    return changeRule(project, machine, input, now);
  });
}

const messageIds = (sources: readonly RuleSource[]) =>
  sources.flatMap(({ ref }) => (ref.startsWith('m') ? [Number(ref.slice(1))] : []));
const lastMessageOf = (sources: readonly RuleSource[]) => Math.max(0, ...messageIds(sources));

// The person's words in those messages, to tell whether they name one rule among several.
const wordsSaid = (project: Project, sources: readonly RuleSource[]) =>
  messageIds(sources)
    .map((id) => selectMessage(project.db, id)?.text ?? '')
    .join('\n');

const rulesInForce = (project: Project, machine: DatabaseSync) => {
  const { general, project: own } = listRules(project, machine);
  return [...own, ...general];
};

// Other live rules the new words fit as well as the one named, and their words do not set apart.
function fitsAsWell(
  project: Project,
  machine: DatabaseSync,
  text: string,
  named: Rule,
  sources: readonly RuleSource[],
): Rule[] {
  const theirs = wordsSaid(project, sources);
  const others = rulesInForce(project, machine).filter(
    (rule) => rule.ref !== named.ref && rule.text !== text,
  );
  return closeRules(text, others)
    .filter(
      (rule) =>
        sharedWords(text, rule.text) >= sharedWords(text, named.text) &&
        sharedWords(theirs, rule.text) >= sharedWords(theirs, named.text),
    )
    .slice(0, 3);
}

// Before a plain add: the rules in force close to the new line, and whether their words name none
// of them over the rest. Nothing is written while there is one.
export function closeToAdd(
  project: Project,
  machine: DatabaseSync,
  input: AssistantRule,
): { close: Rule[]; unclear: boolean } {
  requireAssistant(project.db, input.agent, 'adds a rule (rules add)');
  const { sources } = personSources(project, machine, input.from);
  assertNotSpent(project, sources);
  const text = checkedRuleText(input.text);
  const all = rulesInForce(project, machine);
  // The very line already there is a duplicate, said by the add itself.
  if (all.some((rule) => rule.list === 'project' && rule.text === text))
    return { close: [], unclear: false };
  const close = closeRules(text, all).slice(0, 3);
  const theirs = wordsSaid(project, sources);
  const scores = close.map((rule) => sharedWords(theirs, rule.text)).sort((a, b) => b - a);
  return { close, unclear: close.length > 1 && scores[0] === scores[1] };
}

// A rule as an agent is told of it: its reference, its list, where it applies and its words.
export const ruleSaidTo = (project: Project, rule: Rule): string =>
  `${rule.ref} (${rule.list === 'general' ? 'all their projects' : 'this project'}, ${whereSaid(project, rule.where, 'en')}): "${rule.text}"`;

type Correction = AssistantRule & { ref: string; replyTo?: number | undefined };

// The change itself, once it is proven: the old words leave, the copy goes in, one line says it.
export function changeRule(
  project: Project,
  machine: DatabaseSync,
  input: Correction,
  now: Clock = systemClock,
): RuleWrite & { said: Said } {
  const { id } = parseRuleRef(input.ref);
  const text = checkedRuleText(input.text);
  const elsewhere = (input.where?.boards?.length ?? 0) + (input.where?.topics?.length ?? 0) > 0;
  const where = elsewhere ? whereFor(project, 'project', input.where ?? {}) : undefined;
  const { db } = project;
  return joinTransaction(db, () => {
    const { sources, comments } = personSources(project, machine, input.from);
    assertNotSpent(project, sources);
    const { rule, row } = liveRule(db, 'project', id);
    const same = text === rule.text;
    const movedTo =
      where && JSON.stringify(where) !== JSON.stringify(rule.where) ? where : undefined;
    if (same && !movedTo)
      throw new OteaError('invalid_fields', `Nothing changes: ${rule.ref} already says that there`);
    const at = now();
    const by: RuleBy = { kind: 'assistant', name: input.agent };
    assertRoom(db, 'project', text, id);
    const before = snapshotOf(row);
    updateRule(db, id, {
      ...before,
      text,
      ...(where
        ? { where_kind: where.kind, where_values: JSON.stringify(whereValues(where)) }
        : {}),
      changed_at: at,
      changed_kind: 'assistant',
      changed_name: input.agent,
      // The same words stay whoever's they were.
      reworded: same ? before.reworded : rule.added.by.kind === 'person' ? -1 : 0,
      sources: JSON.stringify(sources),
    });
    const act = note(db, id, 'edited', at, by, before);
    closeGone(project, machine, at);
    const next = ruleOf(db, 'project', id);
    const lang = projectLanguage(project);
    const places = movedTo
      ? ([whereSaid(project, rule.where, lang), whereSaid(project, movedTo, lang)] as const)
      : undefined;
    const line = same
      ? MOVED_LINE[lang](text, ...(places as readonly [string, string]))
      : [CHANGED_LINE[lang](rule.text, text), places ? `(${places.join(' -> ')})` : '']
          .join(' ')
          .trim();
    const said = sayAsAssistant(
      project,
      {
        agent: input.agent,
        text: line,
        asks: 'rule_added',
        ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
      },
      now,
    );
    insertRuleCard(db, {
      message_id: said.message.id,
      kind: 'added',
      text,
      where_kind: next.where.kind,
      where_values: JSON.stringify(whereValues(next.where)),
      sources: JSON.stringify(sources),
      options: '[]',
      outcome: 'project',
      list: 'project',
      rule_id: id,
      act_id: act,
    });
    settleComments(db, comments, 'rule');
    return { rule: next, undo: { list: 'project', act }, said };
  });
}

export type RuleOption = 'project' | 'general' | 'no';

const OPTION_WORDS: Record<RuleOption, { en: string; es: string }> = {
  project: { en: 'Yes', es: 'Sí' },
  general: { en: 'For all my projects', es: 'Para todos mis proyectos' },
  no: { en: 'No', es: 'No' },
};

const PROPOSAL = {
  en: (text: string, where: string) => `Shall I keep this as a rule${where}? "${text}"`,
  es: (text: string, where: string) => `¿Guardo esto como regla${where}? «${text}»`,
};

function wherePhrase(project: Project, where: RuleWhere, lang: 'en' | 'es'): string {
  if (where.kind === 'always') return '';
  if (where.kind === 'topics') {
    const topics = where.topics.join(', ');
    return lang === 'es' ? ` (temas: ${topics})` : ` (topics: ${topics})`;
  }
  const boards = liveBoards(project);
  const names = where.boards
    .map((each) => boards.find((board) => board.collection === each)?.def.name ?? each)
    .join(', ');
  return lang === 'es' ? ` (solo en ${names})` : ` (only on ${names})`;
}

// What the assistant infers is asked: a card the person taps, which counts as any question does.
// Nothing is added until they do, and only their tap writes the general list.
export function proposeRule(
  project: Project,
  machine: DatabaseSync,
  input: AssistantRule,
  now: Clock = systemClock,
): Said {
  requireAssistant(project.db, input.agent, 'proposes a rule (rules propose)');
  const text = checkedRuleText(input.text);
  const where = whereFor(project, 'project', input.where ?? {});
  return joinTransaction(project.db, () => {
    const { sources, comments } = personSources(project, machine, input.from);
    const lists = listRules(project, machine);
    const there = [...lists.general, ...lists.project].find((rule) => rule.text === text);
    if (there) throw new OteaError('invalid_fields', `That rule is already there (${there.ref})`);
    const waiting = selectRuleCards(project.db).find(
      (card) =>
        card.kind === 'proposal' &&
        card.outcome === null &&
        card.text === text &&
        selectMessage(project.db, card.message_id)?.closed === null,
    );
    if (waiting)
      throw new OteaError(
        'invalid_fields',
        `Already asked in message ${waiting.message_id}: wait for their tap`,
      );
    const lang = projectLanguage(project);
    // A general rule has no boards, so a rule for boards is offered to this project alone.
    const options: RuleOption[] =
      where.kind === 'boards' ? ['project', 'no'] : ['project', 'general', 'no'];
    const said = sayAsAssistant(
      project,
      {
        agent: input.agent,
        text: PROPOSAL[lang](text, wherePhrase(project, where, lang)),
        options: options.map((option) => OPTION_WORDS[option][lang]),
        asks: 'rule',
      },
      now,
    );
    insertRuleCard(project.db, {
      message_id: said.message.id,
      kind: 'proposal',
      text,
      where_kind: where.kind,
      where_values: JSON.stringify(whereValues(where)),
      sources: JSON.stringify(sources),
      options: JSON.stringify(options),
      outcome: null,
      list: null,
      rule_id: null,
      act_id: null,
    });
    settleComments(project.db, comments, 'asked');
    return said;
  });
}

const deskOnly = () =>
  new OteaError(
    'forbidden',
    'The rules of all your projects are changed on the computer: answer this one there',
    { kind: 'desk_only' },
  );

const cardWhere = (card: RuleCardRow): WhereInput => {
  const values = JSON.parse(card.where_values) as string[];
  if (card.where_kind === 'boards') return { boards: values };
  if (card.where_kind === 'topics') return { topics: values };
  return {};
};

// The person's tap (or words) on a proposal, with their answer recorded by `answer` in the same
// act: only their tap adds the rule. `desk`: the signed-in browser of this computer, the only one
// that writes the general list. Any other message is answered as ever.
export function answerRuleTap(
  project: Project,
  machine: DatabaseSync,
  question: number,
  given: GivenAnswer,
  answer: () => Message,
  desk: boolean,
  now: Clock = systemClock,
): Message {
  return joinTransaction(project.db, () => {
    const card = selectRuleCard(project.db, question);
    if (card?.kind !== 'proposal' || card.outcome !== null) return answer();
    if (given.delegate)
      throw new OteaError('invalid_fields', 'Only you decide what becomes a rule');
    const options = JSON.parse(card.options) as RuleOption[];
    const picked = given.option === undefined ? undefined : options[given.option - 1];
    const chosen = given.dismiss ? 'no' : (picked ?? 'words');
    if (chosen === 'general' && !desk) throw deskOnly();
    const message = answer();
    const sources = JSON.parse(card.sources) as RuleSource[];
    const to = { outcome: chosen, list: null, rule_id: null, act_id: null };
    if (chosen === 'no') {
      for (const { ref } of sources) insertRefusal(project.db, ref, now());
    }
    if (chosen !== 'project' && chosen !== 'general') {
      updateRuleCard(project.db, question, to);
      return message;
    }
    const there = selectRules(dbOf(chosen, project, machine), chosen).find(
      (rule) => rule.text === card.text,
    );
    const written = there
      ? undefined
      : addRule(
          project,
          machine,
          {
            list: chosen,
            text: card.text,
            where: cardWhere(card),
            by: { kind: 'assistant', name: assistantName(project.db) ?? 'assistant' },
            sources,
          },
          now,
        );
    updateRuleCard(project.db, question, {
      outcome: chosen,
      list: chosen,
      rule_id: written?.rule.id ?? there?.id ?? null,
      act_id: written?.undo.act ?? null,
    });
    return message;
  });
}

// The person takes back their tap on a proposal (the answer route's Deshacer): what it wrote goes
// back too, and the proposal waits again.
export function retractRuleTap(
  project: Project,
  machine: DatabaseSync,
  question: number,
  retract: () => Message,
  desk: boolean,
  now: Clock = systemClock,
): Message {
  return joinTransaction(project.db, () => {
    const card = selectRuleCard(project.db, question);
    if (card?.kind === 'proposal' && card.list === 'general' && !desk) throw deskOnly();
    const message = retract();
    if (card?.kind !== 'proposal' || card.outcome === null) return message;
    if (card.outcome === 'no')
      for (const { ref } of JSON.parse(card.sources) as RuleSource[])
        deleteRefusal(project.db, ref);
    if (card.list !== null && card.act_id !== null)
      undoRuleAct(project, machine, { list: card.list, act: card.act_id }, now, 'retracted');
    updateRuleCard(project.db, question, {
      outcome: null,
      list: null,
      rule_id: null,
      act_id: null,
    });
    return message;
  });
}

export function setRuleBatch(project: Project, batchAt: unknown): number {
  if (!Number.isInteger(batchAt) || (batchAt as number) < 1 || (batchAt as number) > 100)
    throw new OteaError('invalid_fields', 'Comments before a review: a number from 1 to 100');
  updateRuleBatchAt(project.db, batchAt as number);
  return batchAt as number;
}

// What became of a rule the assistant's card saved, followed through its moves from one list to the
// other: the one reading the thread's line says.
export type SaidNow =
  // `ref`: the rule as it is named now, which a move changes.
  | { state: 'there' | 'edited' | 'moved'; list: RuleList; ref: string }
  // It left the list of all projects for another project.
  | { state: 'left' | 'undone' | 'removed' };

function whatBecame(
  project: Project,
  machine: DatabaseSync,
  from: { list: RuleList; id: number; text: string },
): SaidNow {
  let { list, id } = from;
  const seen = new Set<string>();
  while (!seen.has(ruleRef(list, id))) {
    seen.add(ruleRef(list, id));
    const db = dbOf(list, project, machine);
    const found = selectRule(db, list, id);
    if (!found) break;
    if (!found.removed) {
      const ref = ruleRef(list, id);
      if (list !== from.list) return { state: 'moved', list, ref };
      return { state: found.rule.text === from.text ? 'there' : 'edited', list, ref };
    }
    const last = selectRuleAct(db, lastRuleAct(db, id));
    if (found.row.removed_why !== 'moved' || last?.act !== 'moved_out')
      return { state: last?.act === 'undone' ? 'undone' : 'removed' };
    const moved = JSON.parse(last.other ?? 'null') as Moved;
    const to: RuleList = list === 'general' ? 'project' : 'general';
    // The list of all projects is one; a project's is this one only if the move was made here:
    // another project's ids mean nothing in this database.
    if (to === 'project') {
      const act = selectRuleAct(project.db, moved.at);
      const here =
        act?.rule_id === moved.id &&
        (moved.made === null
          ? selectRule(project.db, to, moved.id)?.rule.text === found.rule.text
          : act.at === last.at);
      if (!here) return { state: 'left' };
    }
    list = to;
    id = moved.id;
  }
  return { state: 'removed' };
}

function movedOf(project: Project, machine: DatabaseSync): { moved?: Record<string, string> } {
  const found = (['general', 'project'] as const).flatMap((list) =>
    selectMovedRules(dbOf(list, project, machine)).flatMap((id) => {
      const now = whatBecame(project, machine, { list, id, text: '' });
      return 'ref' in now ? [[ruleRef(list, id), now.ref] as const] : [];
    }),
  );
  return found.length ? { moved: Object.fromEntries(found) } : {};
}

// Whether the line's own act was undone: a replacement undone leaves a rule there, with other words.
function takenBack(project: Project, card: RuleCardRow): boolean {
  if (card.kind !== 'added' || card.list !== 'project' || card.act_id === null) return false;
  const last = selectRuleAct(project.db, lastRuleAct(project.db, card.rule_id ?? 0));
  return last?.act === 'undone' && last.other === String(card.act_id);
}

function replacedBy(project: Project, card: RuleCardRow) {
  if (card.kind !== 'added' || card.act_id === null) return {};
  const act = selectRuleAct(project.db, card.act_id);
  if (act?.act !== 'edited' || act.before === null) return {};
  const before = JSON.parse(act.before) as ReturnType<typeof snapshotOf>;
  return { replaced: true as const, was: { text: before.text, where: whereOf(before) } };
}

// What the guide has of the rules here: one saved or ever proposed (when it tells of them), and one
// listed (what its page can show).
export function ruleFacts(project: Project, machine: DatabaseSync) {
  const { general, project: own } = listRules(project, machine);
  const listed = general.length + own.length > 0;
  return { ruled: listed || selectRuleCards(project.db).length > 0, listed };
}

// The boards a rule may name, and the archived ones a rule of this project already does.
function boardsOf(
  project: Project,
  rules: readonly Rule[],
): { collection: string; name: string; archived?: true }[] {
  const live = liveBoards(project).map((board) => ({
    collection: board.collection,
    name: board.def.name,
  }));
  const named = new Set(
    rules.flatMap(({ where }) => (where.kind === 'boards' ? where.boards : [])),
  );
  const archived = [...named]
    .filter((collection) => !live.some((board) => board.collection === collection))
    .flatMap((collection) => {
      const board = liveBoardOf(project, collection);
      return board ? [{ collection, name: board.def.name, archived: true as const }] : [];
    });
  return [...live, ...archived];
}

// What the page reads: both lists, the boards a rule may name, the review's number and what the
// assistant said about a rule (by the message, so the thread can show its card or its Undo).
export function rulesView(project: Project, machine: DatabaseSync) {
  const here = project.identity.id;
  const view = (rule: Rule) => ({
    ...rule,
    assistantWording: assistantWording(rule),
    sources: rule.sources.map((source) => ({ ...source, here: source.project === here })),
  });
  const { general, project: own } = listRules(project, machine);
  return {
    general: general.map(view),
    project: own.map(view),
    limit: MAX_RULES,
    batchAt: selectRuleSettings(project.db).batchAt,
    boards: boardsOf(project, own),
    // Rules that went to the other list, by the name they had: a link to one follows it.
    ...movedOf(project, machine),
    said: selectRuleCards(project.db).map((card) => ({
      message: card.message_id,
      kind: card.kind,
      text: card.text,
      outcome: card.outcome,
      ...(card.list !== null && card.rule_id !== null
        ? {
            rule: ruleRef(card.list, card.rule_id),
            now: takenBack(project, card)
              ? { state: 'undone' as const }
              : whatBecame(project, machine, {
                  list: card.list,
                  id: card.rule_id,
                  text: card.text,
                }),
          }
        : {}),
      // The line changed a rule that was there: taking it back puts the old words back.
      ...replacedBy(project, card),
      // The act the line's Undo sends, while it can still be undone.
      ...(card.kind === 'added' &&
      card.act_id !== null &&
      lastRuleAct(project.db, card.rule_id ?? 0) === card.act_id
        ? { undo: { list: 'project' as const, act: card.act_id } }
        : {}),
    })),
    // The clashes whose answer made a task to change a rule file: the thread and the page link it.
    made: selectClashes(project.db).flatMap(({ message_id, item }) =>
      item === null ? [] : [{ message: message_id, item }],
    ),
  };
}
