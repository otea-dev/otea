import { OteaError } from './errors.ts';
import { searchWords, wordsHeld, wordsOf } from './search-words.ts';

// The person's rules («how I like to work»): two lists, the general one (every project of this
// computer) and the project's own, both of the same shape. Otea matches them to an item with no
// model (ruleTouches) and says they were given, never that they were followed. A rule is never a
// permission: it lets no agent approve, land or drop.

export const MAX_RULE_CHARS = 200;
export const MAX_RULES = 30;
export const MAX_TOPICS = 10;
export const MAX_TOPIC_CHARS = 40;

export type RuleList = 'general' | 'project';

// Where a rule applies. Boards only in the project list, by their collection (a rename keeps them).
export type RuleWhere =
  { kind: 'always' } | { kind: 'boards'; boards: string[] } | { kind: 'topics'; topics: string[] };

export type RuleBy = { kind: 'person' | 'assistant'; name: string };

// The person's own words a rule came from: a message of the conversation (m12) or a comment on an
// item (c34), in the project where they said it.
export type RuleSource = { project: string; ref: string };

export type Rule = {
  id: number;
  // g3 in the general list, p3 in the project's.
  ref: string;
  list: RuleList;
  text: string;
  where: RuleWhere;
  added: { at: string; by: RuleBy };
  changed?: { at: string; by: RuleBy };
  // The person wrote its words since: a move or a change of where it applies is not that.
  reworded?: true;
  sources: RuleSource[];
};

export const ruleRef = (list: RuleList, id: number) => `${list === 'general' ? 'g' : 'p'}${id}`;

export function parseRuleRef(ref: string): { list: RuleList; id: number } {
  const found = /^([gp])([1-9]\d*)$/.exec(ref.trim());
  if (!found) throw new OteaError('invalid_fields', `"${ref}" names no rule (g3 or p3)`);
  return { list: found[1] === 'g' ? 'general' : 'project', id: Number(found[2]) };
}

// A line break or a control character would let a rule pose as part of what Otea prints around it.
function assertOneLine(said: string, what: string): void {
  if (/[\p{Cc}\u2028\u2029]/u.test(said))
    throw new OteaError(
      'invalid_fields',
      `${what} is one line: no line breaks or control characters`,
    );
}

// A rule is one line of the person's: the words stay as they are.
export function checkedRuleText(text: string): string {
  const said = text.trim();
  if (said === '') throw new OteaError('invalid_fields', 'A rule needs words');
  assertOneLine(said, 'A rule');
  if (said.length > MAX_RULE_CHARS)
    throw new OteaError(
      'invalid_fields',
      `A rule takes at most ${MAX_RULE_CHARS} characters (${said.length} given)`,
      { kind: 'rule', why: 'too_long' },
    );
  return said;
}

// `boards` are collections, already resolved by the caller.
export function checkedWhere(
  list: RuleList,
  given: { boards?: readonly string[] | undefined; topics?: readonly string[] | undefined },
): RuleWhere {
  const boards = [...new Set((given.boards ?? []).map((each) => each.trim()).filter(Boolean))];
  const topics = [...new Set((given.topics ?? []).map((each) => each.trim()).filter(Boolean))];
  if (boards.length > 0 && topics.length > 0)
    throw new OteaError('invalid_fields', 'A rule applies to boards or to topics, not both');
  if (boards.length > 0) {
    if (list === 'general')
      throw new OteaError(
        'invalid_fields',
        'A general rule has no boards (they belong to one project): use topics, or keep it in the project list',
        { kind: 'rule', why: 'general_boards' },
      );
    return { kind: 'boards', boards };
  }
  if (topics.length === 0) return { kind: 'always' };
  for (const topic of topics) assertOneLine(topic, 'A topic');
  if (topics.length > MAX_TOPICS || topics.some((each) => each.length > MAX_TOPIC_CHARS))
    throw new OteaError(
      'invalid_fields',
      `At most ${MAX_TOPICS} topics of ${MAX_TOPIC_CHARS} characters each`,
    );
  return { kind: 'topics', topics };
}

// One is the other's plural, short words too (PR, PRs), which a search leaves as they are.
const plural = (one: string, other: string) => one === `${other}s` || one === `${other}es`;

// Whether the rule touches a task: always, its board, or a word of its topics among the words of the
// task's title, fields and board name. In doubt it is included (any one word is enough).
export function ruleTouches(rule: Rule, task: { collection: string; words: string }): boolean {
  const { where } = rule;
  if (where.kind === 'always') return true;
  if (where.kind === 'boards') return where.boards.includes(task.collection);
  const topics = searchWords(where.topics.join(' '));
  if (wordsHeld(task.words, topics) > 0) return true;
  const words = wordsOf(task.words);
  return topics.some(([topic = '']) =>
    words.some((word) => plural(word, topic) || plural(topic, word)),
  );
}

// Written by the assistant and not reworded by the person since: said so wherever an agent reads it,
// so its words are never taken for the person's.
export const assistantWording = (rule: Rule) =>
  rule.added.by.kind === 'assistant' && !rule.reworded;

export type GivenRule = { ref: string; text: string; assistant: boolean };

// The rules that go with one task (app/rules.ts rulesFor): general first, then the project's.
export type TaskRules = { general: GivenRule[]; project: GivenRule[]; left: number };

export const RULES_HEADING = 'How the person likes to work';

const lineOf = ({ text, assistant }: GivenRule) =>
  `    - ${text}${assistant ? " (the assistant's wording)" : ''}`;

// The section of next's text; nothing at all when there is no rule.
export function rulesSection(rules: TaskRules | undefined): string[] {
  if (!rules) return [];
  const { general, project, left } = rules;
  const given = general.length + project.length;
  if (given + left === 0) return [];
  return [
    '',
    RULES_HEADING,
    ...(general.length > 0 ? ['  All their projects:', ...general.map(lineOf)] : []),
    ...(project.length > 0 ? ['  This project:', ...project.map(lineOf)] : []),
    ...(given > 0
      ? [
          "  Where two differ, the more specific wins until they say: this project's files, then this project's list, then the general one. A rule never lets you approve, land or drop.",
        ]
      : []),
    ...(left > 0
      ? [
          `  ${left} more ${left === 1 ? 'rule does' : 'rules do'} not touch this item: otea rules --all`,
        ]
      : []),
  ];
}
