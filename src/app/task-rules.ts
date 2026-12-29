import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { assistantWording, type Rule, ruleTouches, type TaskRules } from '../core/rules.ts';
import type { ItemRecord } from '../store/queries.ts';
import { selectGiven, selectRules, upsertGiven } from '../store/rules.ts';
import type { Context } from './context.ts';
import { machineDir, withMachine } from './machine.ts';
import type { Env } from './project.ts';

// Which rules go with a task (the one reading, `rulesFor`) and the record of what each agent was
// given. Apart from app/rules.ts, which writes and speaks: next's text reads this one.

// The general list, read without ever making machine.db: a computer with none has no general rule,
// and a file that cannot be read says nothing (as the style of diagrams).
export function generalRules(env: Env): Rule[] {
  try {
    if (!existsSync(join(machineDir(env), 'machine.db'))) return [];
    return withMachine(env, (machine) => selectRules(machine, 'general'));
  } catch {
    return [];
  }
}

// Every rule's words, which the MCP tools leave as typed wherever a command prints them.
export function ruleWords(ctx: Pick<Context, 'db'>, env: Env = process.env): string[] {
  return [...generalRules(env), ...selectRules(ctx.db, 'project')].map(({ text }) => text);
}

const textsOf = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : Array.isArray(value)
      ? value.flatMap(textsOf)
      : value !== null && typeof value === 'object'
        ? Object.values(value).flatMap(textsOf)
        : [];

// The rules that go with one task, and how many were left out. Undefined when there is no rule.
export function rulesFor(
  ctx: Pick<Context, 'db'>,
  item: Pick<ItemRecord, 'collection' | 'title' | 'fields'>,
  boardName: string,
  env: Env = process.env,
): TaskRules | undefined {
  const general = generalRules(env);
  const project = selectRules(ctx.db, 'project');
  if (general.length + project.length === 0) return undefined;
  const task = {
    collection: item.collection,
    words: [item.title, ...textsOf(item.fields), boardName].join('\n'),
  };
  const given = (rules: Rule[]) =>
    rules
      .filter((rule) => ruleTouches(rule, task))
      .map((rule) => ({ ref: rule.ref, text: rule.text, assistant: assistantWording(rule) }));
  const touched = { general: given(general), project: given(project) };
  const left = general.length + project.length - touched.general.length - touched.project.length;
  return { ...touched, left };
}

export type ItemRules = {
  agent: string;
  step: string;
  round: number;
  at: string;
  given: TaskRules['general'];
  left: number;
};

// What each agent was given on an item, as it was given then (a later edit does not change it).
export function itemRules(ctx: Pick<Context, 'db'>, item: string): ItemRules[] {
  return selectGiven(ctx.db, item).map((row) => ({
    agent: row.agent,
    step: row.step,
    round: row.round,
    at: row.at,
    given: JSON.parse(row.given) as TaskRules['general'],
    left: row.left_out,
  }));
}

export function recordGiven(
  ctx: Pick<Context, 'db'>,
  what: { item: string; agent: string; step: string; round: number; at: string; rules: TaskRules },
): void {
  upsertGiven(ctx.db, {
    item_id: what.item,
    agent: what.agent,
    step: what.step,
    round: what.round,
    at: what.at,
    given: JSON.stringify([...what.rules.general, ...what.rules.project]),
    left_out: what.rules.left,
  });
}

// Whether the agent was already given exactly these for this step's round (a brief read leaves them
// out then).
export function alreadyGiven(
  ctx: Pick<Context, 'db'>,
  what: { item: string; agent: string; step: string; round: number; rules: TaskRules },
): boolean {
  const before = itemRules(ctx, what.item).find(
    ({ agent, step, round }) => agent === what.agent && step === what.step && round === what.round,
  );
  const now = [...what.rules.general, ...what.rules.project];
  return (
    before !== undefined &&
    before.left === what.rules.left &&
    JSON.stringify(before.given) === JSON.stringify(now)
  );
}
