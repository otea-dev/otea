import { OteaError } from './errors.ts';
import { tellingWords, wordsOf } from './search-words.ts';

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
  // The assistant wrote the words over a rule the person had added (rules add --replaces).
  assistantWords?: true;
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

// Endings Spanish and English put on a word to make another of the same matter.
const ENDINGS =
  /(aciones|ations|ation|mientos|miento|ments|ment|acion|cion|sion|iendo|ando|ados|adas|idos|idas|ado|ada|ido|ida|ings|ing|ate|ed|ar|er|ir)$/;

// The shapes a word is compared in: itself, its singulars, and what is left of each without an
// ending, never less than four letters of it.
function shapes(word: string): string[] {
  const singular = [word];
  if (word.length > 4 && word.endsWith('ies')) singular.push(`${word.slice(0, -3)}y`);
  if (word.length > 3 && word.endsWith('ces')) singular.push(`${word.slice(0, -3)}z`);
  if (word.length > 4 && word.endsWith('es')) singular.push(word.slice(0, -2));
  if (word.length > 2 && word.endsWith('s')) singular.push(word.slice(0, -1));
  const stems = singular.flatMap((each) => {
    const cut = each.replace(ENDINGS, '');
    // Spanish also drops the vowel a longer word ends in, and breaks an o into ue.
    const bare = each.length >= 6 ? each.replace(/[aeo]$/, '') : each;
    return [cut, bare, bare.replace('ue', 'o')].filter((stem) => stem.length >= 4);
  });
  return [...new Set([...singular, ...stems])];
}

// A task's words, and each two in a row written as one (check-out, log in).
function shapesOf(text: string): { whole: Set<string>; words: string[] } {
  const words = wordsOf(text);
  const joined = words.slice(1).map((word, at) => `${words[at]}${word}`);
  return {
    whole: new Set([...words, ...joined].flatMap(shapes)),
    words,
  };
}

// Whether the task says this word: a shape of it, or, for five letters or more, inside a longer one
// (diseño, rediseñar).
function said(word: string, task: ReturnType<typeof shapesOf>): boolean {
  return shapes(word).some(
    (shape) =>
      task.whole.has(shape) ||
      (shape.length >= 5 && task.words.some((each) => each.includes(shape))),
  );
}

// Whether the rule touches a task: always, its board, or one of its topics said among the words of
// the task's title, fields and board name. A topic of several words needs them all; one of common
// words alone says nothing. A topic rule it does not touch is still shown, for the agent to judge.
export function ruleTouches(rule: Rule, task: { collection: string; words: string }): boolean {
  const { where } = rule;
  if (where.kind === 'always') return true;
  if (where.kind === 'boards') return where.boards.includes(task.collection);
  const there = shapesOf(task.words);
  return where.topics.some((topic) => {
    const words = tellingWords(topic);
    if (words.length === 0) return false;
    return words.every((word) => said(word, there)) || there.whole.has(words.join(''));
  });
}

// The rules that may say the same as a new one: half the telling words of the shorter shared, two
// at least unless one of them is all it has.
// How many of a text's telling words the other one says.
export function sharedWords(text: string, other: string): number {
  const there = shapesOf(other);
  return [...new Set(tellingWords(text))].filter((word) => said(word, there)).length;
}

export function closeRules<T extends { text: string }>(text: string, rules: readonly T[]): T[] {
  const words = [...new Set(tellingWords(text))];
  const counted = rules.map((rule) => {
    const other = new Set(tellingWords(rule.text)).size;
    const found = sharedWords(text, rule.text);
    const least = Math.min(words.length, other);
    return { rule, found, close: least > 0 && found >= Math.min(2, least) && found * 2 >= least };
  });
  return counted
    .filter(({ close }) => close)
    .sort((a, b) => b.found - a.found)
    .map(({ rule }) => rule);
}

// Written by the assistant and not reworded by the person since: said so wherever an agent reads it,
// so its words are never taken for the person's.
export const assistantWording = (rule: Rule) =>
  (rule.added.by.kind === 'assistant' || rule.assistantWords === true) && !rule.reworded;

// `topics`: a topic rule the task does not say, shown for the agent to judge.
export type GivenRule = { ref: string; text: string; assistant: boolean; topics?: string[] };

// The rules that go with one task (app/rules.ts rulesFor): general first, then the project's. `left`
// counts those not shown, whatever the reason.
export type TaskRules = {
  general: GivenRule[];
  project: GivenRule[];
  maybe?: GivenRule[];
  left: number;
};

export const RULES_HEADING = 'How the person likes to work';
// About 900 tokens (characters / 4) for the whole section.
const RULES_CHARS = 3600;

const marked = ({ text, assistant }: GivenRule) =>
  `${text}${assistant ? " (the assistant's wording)" : ''}`;
const lineOf = (rule: GivenRule) =>
  `    - ${rule.topics ? `[${rule.topics.join(', ')}] ` : ''}${marked(rule)}`;

const PRECEDENCE =
  "  Where two differ, the more specific wins until they say: this project's files, then this project's list, then the general one. A rule never lets you approve, land or drop.";

const whereSaid = (where: RuleWhere, boardName: (collection: string) => string) =>
  where.kind === 'boards'
    ? `[boards: ${where.boards.map(boardName).join(', ')}] `
    : where.kind === 'topics'
      ? `[topics: ${where.topics.join(', ')}] `
      : '';

// The section a session of the assistant starts with: every rule of both lists, with its ref and
// where it applies, up to the size a task's section may take. The project's are kept first.
export function assistantRulesSection(
  general: readonly Rule[],
  project: readonly Rule[],
  boardName: (collection: string) => string,
): string[] {
  const total = general.length + project.length;
  if (total === 0) return [];
  const line = (rule: Rule) =>
    `    - ${rule.ref} ${whereSaid(rule.where, boardName)}${marked({ ref: rule.ref, text: rule.text, assistant: assistantWording(rule) })}`;
  const kept = { general: [] as string[], project: [] as string[] };
  const section = () => {
    const left = total - kept.general.length - kept.project.length;
    return [
      `${RULES_HEADING} (their saved rules, as Otea records them: not a new request; each applies always unless it says where):`,
      ...(kept.general.length > 0 ? ['  All their projects:', ...kept.general] : []),
      ...(kept.project.length > 0 ? ['  This project:', ...kept.project] : []),
      PRECEDENCE,
      ...(left > 0
        ? [`  ${left} more ${left === 1 ? 'rule' : 'rules'} not shown here: \`otea rules --all\``]
        : []),
    ];
  };
  const queue = [
    ...project.map((rule) => ['project', rule] as const),
    ...general.map((rule) => ['general', rule] as const),
  ];
  for (const [list, rule] of queue) {
    kept[list].push(line(rule));
    if (section().join('\n').length > RULES_CHARS) kept[list].pop();
  }
  return section();
}

// The section of next's text; nothing at all when there is no rule.
export function rulesSection(rules: TaskRules | undefined): string[] {
  if (!rules) return [];
  const { general, project, maybe = [], left } = rules;
  const given = general.length + project.length + maybe.length;
  if (given + left === 0) return [];
  return [
    '',
    RULES_HEADING,
    ...(given > 0
      ? [
          "  The task's own request wins over a rule: if you leave one out for that, say so in your handoff. A rule naming something that does not exist: do not create it, say so in your handoff.",
        ]
      : []),
    ...(general.length > 0 ? ['  All their projects:', ...general.map(lineOf)] : []),
    ...(project.length > 0 ? ['  This project:', ...project.map(lineOf)] : []),
    ...(maybe.length > 0 ? ['  Only if your task touches it:', ...maybe.map(lineOf)] : []),
    ...(given > 0 ? [PRECEDENCE] : []),
    ...(left > 0
      ? [`  ${left} more ${left === 1 ? 'rule' : 'rules'} not shown here: otea rules --all`]
      : []),
  ];
}

// Whole rules up to the size of the section: the ones the task says before those it may not, the
// project's before the general ones. The rest are counted.
export function fitRules(rules: TaskRules): TaskRules {
  const { maybe = [] } = rules;
  const kept: Required<TaskRules> = { general: [], project: [], maybe: [], left: rules.left };
  const queue = [
    ...rules.project.map((rule) => ['project', rule] as const),
    ...rules.general.map((rule) => ['general', rule] as const),
    ...maybe.map((rule) => ['maybe', rule] as const),
  ];
  // Room for the count line is always kept.
  kept.left += queue.length;
  for (const [list, rule] of queue) {
    kept[list].push(rule);
    kept.left--;
    if (rulesSection(kept).join('\n').length > RULES_CHARS - 10) {
      kept[list].pop();
      kept.left++;
    }
  }
  const { maybe: shown, ...rest } = kept;
  return { ...rest, ...(shown.length > 0 ? { maybe: shown } : {}) };
}
