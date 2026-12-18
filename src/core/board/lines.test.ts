import { describe, expect, it } from 'vitest';
import { boardLines, changedLines } from './lines.ts';
import { type BoardDefinition, clone } from './model.ts';
import { instantiate, requireTemplate, TEMPLATES } from './templates.ts';
import { errores } from './testing.ts';

// What the phone shows before a publish says everything that differs, whatever it is: each value a
// board holds is changed here, one at a time, and each must give its line. No list of settings is
// written down, in the code or here, so one added to the model is covered the day it exists.

type Node = Record<string, unknown> | unknown[];
type Leaf = {
  at: string;
  set: (def: BoardDefinition) => void;
  gone: (def: BoardDefinition) => void;
};

const node = (def: BoardDefinition, path: readonly (string | number)[]): Node =>
  path.reduce<unknown>((at, key) => (at as Record<string | number, unknown>)[key], def) as Node;

// Every value of a board, with how to make it another and how to take it away.
function leaves(def: BoardDefinition): Leaf[] {
  const out: Leaf[] = [];
  const walk = (value: unknown, path: (string | number)[]) => {
    if (path.length === 1 && (path[0] === 'snapshot' || path[0] === 'schema')) return;
    if (value !== null && typeof value === 'object') {
      for (const key of Array.isArray(value) ? value.keys() : Object.keys(value))
        walk((value as Record<string | number, unknown>)[key], [...path, key]);
      return;
    }
    if (value === undefined || value === null || value === '') return;
    const key = path.at(-1) as string | number;
    const holder = (d: BoardDefinition) =>
      node(d, path.slice(0, -1)) as Record<string | number, unknown>;
    const other =
      typeof value === 'boolean' ? !value : typeof value === 'number' ? value + 1 : `${value}~`;
    out.push({
      at: path.join('.'),
      set: (d) => {
        holder(d)[key] = other;
      },
      gone: (d) => {
        const parent = holder(d);
        // A field without its id is no board: the schema refuses it before any plan.
        if (path.length === 3 && path[0] === 'parts' && key === 'id') parent[key] = 'otro';
        else if (Array.isArray(parent)) parent.splice(key as number, 1);
        else delete parent[key];
      },
    });
  };
  walk(def, []);
  return out;
}

// A board that uses what no template does.
function everything(): BoardDefinition {
  const def = clone(errores());
  const [first, second] = def.steps;
  if (!first || !second) throw new Error('the board changed');
  second.groups = [{ id: 'g1', name: 'Pruebas', parts: second.hand.map(({ ref }) => ref), min: 1 }];
  second.note = { req: 'always', hint: 'Qué se hizo' };
  second.waits = ['parts', 'blockers'];
  first.lead = { to: 'done', when: { part: 'fcat', value: 'x' } };
  first.instructions = { take: 'a', before: 'b', review: 'c' };
  def.cap = { on: true, n: 2 };
  def.split = { board: 'botro', always: true };
  def.madeWith = ['botro'];
  def.analysis = { area: 'fcat' };
  def.drop = { by: 'page', motives: [{ id: 'm1', name: 'Repetido' }] };
  def.list = { as: 'table', group: 'fcat' };
  return def;
}

describe('every difference between two boards has its line', () => {
  const boards: Array<[string, BoardDefinition]> = [
    ['one that uses everything', everything()],
    ...TEMPLATES.map(({ key }): [string, BoardDefinition] => [
      key,
      instantiate(requireTemplate(key), 'es', {}),
    ]),
  ];

  it.each(boards)('%s: each value changed, or taken away, is said', (_name, def) => {
    const unsaid = leaves(def).flatMap(({ at, set, gone }) =>
      [set, gone].flatMap((change, i) => {
        const draft = clone(def);
        change(draft);
        return changedLines(def, draft).length > 0 ? [] : [`${at} ${i === 0 ? 'set' : 'gone'}`];
      }),
    );
    expect(unsaid).toEqual([]);
    expect(changedLines(def, clone(def))).toEqual([]);
  });

  it('says what an unknown setting holds, by its own key', () => {
    const draft = { ...errores(), tomorrow: { on: true } } as unknown as BoardDefinition;
    expect(changedLines(errores(), draft)).toEqual([
      { path: ['tomorrow', 'on'], was: null, now: true },
    ]);
  });

  it('says two choices whose names were swapped, each with its before and its now', () => {
    const live = instantiate(requireTemplate('bug-reports'), 'es', {});
    const part = Object.values(live.parts).find(({ options }) => options.length > 1);
    const [a, b] = part?.options ?? [];
    if (!part || !a || !b) throw new Error('the template changed');
    const draft = clone(live);
    const [x, y] = draft.parts[part.id]?.options ?? [];
    if (x && y) [x.name, y.name] = [y.name, x.name];
    expect(changedLines(live, draft)).toEqual([
      { path: ['parts', part.id, 'options', a.id, 'name'], was: a.name, now: b.name },
      { path: ['parts', part.id, 'options', b.id, 'name'], was: b.name, now: a.name },
    ]);
  });

  // What is kept by id has an order that decides too: guardedBranch reads the first protected branch.
  it('says the order of the fields when only that differs', () => {
    const live = errores();
    const draft = clone(live);
    draft.parts = Object.fromEntries(Object.entries(live.parts).reverse());
    expect(changedLines(live, draft)).toEqual([
      { path: ['parts', 'order'], was: Object.keys(live.parts), now: Object.keys(draft.parts) },
    ]);
  });

  it('tells a text that looks like a list, or like a yes, from a list and a yes', () => {
    const live = { ...errores(), tomorrow: ['a'], about: 'true' } as unknown as BoardDefinition;
    const draft = { ...live, tomorrow: '["a"]', about: true } as unknown as BoardDefinition;
    expect(changedLines(live, draft)).toHaveLength(2);
  });

  it('says the order of the steps, and a new board whole', () => {
    const live = errores();
    const draft = clone(live);
    draft.steps.reverse();
    expect(changedLines(live, draft).map(({ path }) => path)).toEqual([['steps', 'order']]);
    const said = boardLines(live).map(({ value }) => value);
    for (const step of live.steps) expect(said).toContain(step.name);
  });
});
