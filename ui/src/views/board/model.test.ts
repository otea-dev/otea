import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { compileBoard } from '../../../../src/core/board/compile.ts';
import { creatures, errores as erroresBoard } from '../../../../src/core/board/testing.ts';
import { parsePreset } from '../../../../src/core/preset.ts';
import { typeViews } from '../../../../src/core/views.ts';
import type { FeedEvent } from '../../activity.ts';
import { agent, ago, inMinutes, item, moved, NOW, officialType } from '../../derive/fixtures.ts';
import { setLanguage } from '../../i18n/i18n.ts';
import { stateWordIn } from '../../preset-words.ts';
import { roundOf } from '../../rounds.ts';
import type { CollectionView, Item, TypeView } from '../../types.ts';
import {
  applyFilters,
  type BoardCtx,
  boardEntries,
  CLOSED_COL,
  cardCount,
  columnKeyOf,
  defaultGroup,
  defaultMode,
  filterChoices,
  filterKeys,
  groupBoard,
  groupOptions,
  holds,
  motivesOf,
  openBlockersOf,
  pasosCards,
  pasosColumns,
  phoneChips,
  phonePrefs,
  rowWords,
  signalOf,
  sortBoard,
  stepsStrip,
  tablaCells,
  valueText,
} from './model.ts';

const bug = officialType('bug-triage');
const tasks = officialType('tasks');

const errores: CollectionView = {
  name: 'Errores',
  prefix: 'ERR',
  preset: 'bug-triage',
  icon: 'bug',
  types: [bug],
  view: { kind: 'grid', groupBy: 'turn', columns: ['id', 'title', 'category', 'severity'] },
};
const tareas: CollectionView = {
  name: 'Tareas',
  prefix: 'TSK',
  preset: 'tasks',
  icon: null,
  types: [{ ...tasks, name: 'item' }],
  view: { kind: 'list', groupBy: 'turn', columns: ['id', 'title', 'state', 'who', 'age'] },
};

const ctx = (collection = errores, feed: FeedEvent[] = []): BoardCtx => ({
  collection,
  now: NOW,
  feed,
});

const child = (id: string, parent: string, o: Partial<Item> = {}) =>
  item({ id, relations: [{ kind: 'parent', id: parent }] as NonNullable<Item['relations']>, ...o });

beforeEach(() => setLanguage('en'));

describe('a board made in Studio', () => {
  const preset = compileBoard('bcria', 1, creatures());
  const [type] = typeViews(preset.types);
  const criaturas: CollectionView = {
    name: 'Criaturas',
    prefix: 'CRI',
    preset: 'bcria',
    icon: null,
    types: [type as unknown as CollectionView['types'][number]],
    view: { kind: 'list', groupBy: 'state', columns: ['id', 'title'] },
  };

  it('shows its steps, a review counted in the step it reviews, never a column of its own', () => {
    const items = [
      item({ id: 'CRI-1', collection: 'Criaturas', state: 'sconcept__review', turn: 'human' }),
      item({ id: 'CRI-2', collection: 'Criaturas', state: 'sanimate__yours', turn: 'human' }),
    ];
    expect(pasosColumns(criaturas, items).map(({ key, label }) => `${key}:${label}`)).toEqual([
      'sconcept:Concepto',
      'sanimate:Animar',
      'spolish:Pulir',
      `${CLOSED_COL}:Done`,
    ]);
    expect(stepsStrip(criaturas, items).map(({ count }) => count)).toEqual([1, 1, 0, 0]);
    expect(groupBoard(items, 'state', ctx(criaturas)).map(({ title }) => title)).toEqual([
      'Concepto',
      'Animar',
    ]);
  });
});

describe('the Pasos columns', () => {
  it('lists every open state in declaration order, leaves out empty off-path ones, and closes with one Done column', () => {
    const items = [
      item({ id: 'A', state: 'reported' }),
      item({ id: 'B', state: 'fixing', turn: 'agent' }),
      item({ id: 'C', state: 'fixed', turn: 'none', closes: 'done' }),
    ];
    const cols = pasosColumns(errores, items);
    expect(cols.map((c) => c.key)).toEqual([
      'reported',
      'accepted',
      'fixing',
      'verify',
      CLOSED_COL,
    ]);
    expect(cols.at(-1)).toMatchObject({ closed: true, label: 'Done' });
  });

  it('keeps an off-path state that holds items, in its declared place', () => {
    const items = [item({ id: 'A', state: 'needs_info', turn: 'agent' })];
    expect(pasosColumns(errores, items).map((c) => c.key)).toEqual([
      'reported',
      'needs_info',
      'accepted',
      'fixing',
      'verify',
      CLOSED_COL,
    ]);
  });

  it('puts every closed item, done or discarded, in the Done column', () => {
    const cols = pasosColumns(errores, []);
    const dropped = item({ id: 'A', state: 'rejected', turn: 'none', closes: 'discarded' });
    expect(columnKeyOf(dropped, cols)).toBe(CLOSED_COL);
    expect(columnKeyOf(item({ id: 'B', state: 'verify' }), cols)).toBe('verify');
  });

  it('names each column with the preset word in the language on screen', () => {
    setLanguage('es');
    const cols = pasosColumns(errores, []);
    expect(cols.map((c) => c.label)).toEqual([
      'Reportado',
      'Aceptado',
      'En arreglo',
      'A verificar',
      'Hecho',
    ]);
  });

  it('draws the steps strip from the columns, with counts, marked yours where you act', () => {
    const items = [
      item({ id: 'A', state: 'verify' }),
      item({ id: 'B', state: 'fixing', turn: 'agent' }),
      item({ id: 'C', state: 'fixing', turn: 'agent' }),
    ];
    const strip = stepsStrip(errores, items);
    expect(strip.map((s) => [s.key, s.count, s.you])).toEqual([
      ['reported', 0, false],
      ['accepted', 0, false],
      ['fixing', 2, false],
      ['verify', 1, true],
      [CLOSED_COL, 0, false],
    ]);
  });

  it('lays out cards per column, children of the same step inside their parent card', () => {
    const items = [
      item({ id: 'P', state: 'fixing', turn: 'agent', updatedAt: ago(50) }),
      child('K1', 'P', { state: 'fixing', turn: 'agent' }),
      child('K2', 'P', { state: 'fixing', turn: 'agent' }),
      item({ id: 'Q', state: 'fixing', turn: 'agent', updatedAt: ago(90) }),
    ];
    const cols = pasosColumns(errores, items);
    const cards = pasosCards(items, cols, null, ctx());
    expect(cards.get('fixing')?.map((c) => [c.item.id, c.kids.map((k) => k.id)])).toEqual([
      ['Q', []],
      ['P', ['K1', 'K2']],
    ]);
    expect(cardCount(cards.get('fixing') ?? [])).toBe(4);
  });

  it('draws a child on another step in that step’s column, as a card of its own', () => {
    const items = [
      item({ id: 'P', state: 'fixing', turn: 'agent' }),
      child('K1', 'P', { state: 'verify' }),
      child('K2', 'P', { state: 'fixed', turn: 'none', closes: 'done' }),
      child('G1', 'K1', { state: 'verify' }),
    ];
    const cols = pasosColumns(errores, items);
    const cards = pasosCards(items, cols, null, ctx());
    const ids = (col: string) => cards.get(col)?.map((c) => [c.item.id, c.kids.map((k) => k.id)]);
    expect(ids('fixing')).toEqual([['P', []]]);
    expect(ids('verify')).toEqual([['K1', ['G1']]]);
    expect(ids(CLOSED_COL)).toEqual([['K2', []]]);
  });

  // A Done part of a parent whose parts were all closed was drawn inside the parent's card under
  // its step, and counted there: «Hacer 4 / Hecho 0» (IDEA-11).
  it('draws a closed part in Hecho even when every part of its parent is closed', () => {
    const items = [
      item({
        id: 'P',
        state: 'fixing',
        turn: 'agent',
        children: { total: 1, open: 0, done: 1, discarded: 0 },
      }),
      child('K1', 'P', { state: 'fixed', turn: 'none', closes: 'done' }),
    ];
    const cols = pasosColumns(errores, items);
    const cards = pasosCards(items, cols, null, ctx());
    expect(cards.get('fixing')?.map((c) => [c.item.id, c.kids.map((k) => k.id)])).toEqual([
      ['P', []],
    ]);
    expect(cards.get(CLOSED_COL)?.map((c) => c.item.id)).toEqual(['K1']);
    expect(cardCount(cards.get('fixing') ?? [])).toBe(1);
  });

  // A blocked task read «en cola» like any other (IDEA-12): it says it waits for its blockers.
  it('counts the open items that block an item, wherever they are', () => {
    const blocked = item({
      id: 'T2',
      relations: [
        { kind: 'blocked_by', id: 'T1' },
        { kind: 'blocked_by', id: 'T9' },
      ],
    });
    const all = [
      blocked,
      item({ id: 'T1', turn: 'agent' }),
      item({ id: 'T9', turn: 'none', closes: 'done' }),
    ];
    expect(openBlockersOf(blocked, all)).toBe(1);
    expect(openBlockersOf(item({ id: 'T3' }), all)).toBe(0);
  });

  it('shows a child as a card of its own when its parent is filtered out', () => {
    const items = [child('K1', 'P', { state: 'verify' })];
    const cols = pasosColumns(errores, items);
    expect(
      pasosCards(items, cols, null, ctx())
        .get('verify')
        ?.map((c) => c.item.id),
    ).toEqual(['K1']);
  });
});

describe('the board mode and grouping it starts from', () => {
  it('opens a grid preset in Tabla, a board preset in Pasos, a list preset in Lista', () => {
    expect(defaultMode(errores)).toBe('tabla');
    expect(defaultMode(tareas)).toBe('lista');
    expect(defaultMode({ ...tareas, view: { ...tareas.view, kind: 'board' } })).toBe('pasos');
  });

  it('groups by step unless the preset names another grouping than turn', () => {
    expect(defaultGroup(errores)).toBe('state');
    expect(defaultGroup({ ...errores, view: { ...errores.view, groupBy: 'severity' } })).toBe(
      'severity',
    );
  });

  it('offers step, turn, who, the one-line fields and no grouping', () => {
    expect(groupOptions(errores).map((o) => o.key)).toEqual([
      'state',
      'turn',
      'who',
      'environment',
      'severity',
      'category',
      'area',
      'none',
    ]);
    expect(groupOptions(errores).map((o) => o.label)).toContain('no grouping');
  });
});

describe('values, filters and sorting: every view honours them', () => {
  const feed = [moved('B', 'fixing', agent('mender'))];
  const items = [
    item({ id: 'A', state: 'verify', fields: { category: 'crash', severity: 'high' } }),
    item({ id: 'B', state: 'fixing', turn: 'agent', fields: { category: 'visual' } }),
    item({ id: 'C', state: 'rejected', turn: 'none', closes: 'discarded' }),
    item({
      id: 'D',
      state: 'fixing',
      turn: 'agent',
      lease: { holder: 'kiln', expiresAt: inMinutes(20) },
      fields: { severity: 'critical' },
    }),
  ];

  it('reads who has an item: you, its agent, done or dropped', () => {
    const c = ctx(errores, feed);
    expect(items.map((it) => holds(it, 'who', c))).toEqual(['you', 'mender', 'dropped', 'kiln']);
    expect(items.map((it) => holds(it, 'turn', c))).toEqual(['human', 'agent', 'none', 'agent']);
    expect(holds(items[2] as Item, 'state', c)).toBe(CLOSED_COL);
  });

  it('filters by step, turn, who and fields', () => {
    const c = ctx(errores, feed);
    expect(applyFilters(items, { who: ['kiln', 'you'] }, c).map((i) => i.id)).toEqual(['A', 'D']);
    expect(
      applyFilters(items, { state: ['fixing'], category: ['visual'] }, c).map((i) => i.id),
    ).toEqual(['B']);
    expect(applyFilters(items, {}, c)).toHaveLength(4);
  });

  it('counts each value over the board, in the order the menus list them', () => {
    const c = ctx(errores, feed);
    const sev = filterChoices(items, 'severity', { severity: ['high'] }, c);
    expect(sev.map((v) => [v.value, v.count, v.on])).toEqual([
      ['critical', 1, false],
      ['high', 1, true],
      ['', 2, false],
    ]);
    expect(sev.at(-1)?.label).toBe('Severity: none');
    expect(filterChoices(items, 'state', {}, c).map((v) => [v.value, v.count])).toEqual([
      ['fixing', 2],
      ['verify', 1],
      [CLOSED_COL, 1],
    ]);
  });

  it('offers to filter by step, turn, who and the one-line fields', () => {
    expect(filterKeys(errores).map((k) => k.key)).toEqual([
      'state',
      'turn',
      'who',
      'environment',
      'severity',
      'category',
      'area',
    ]);
  });

  it('sorts open work oldest first and closed work last, newest first, by default', () => {
    const list = [
      item({ id: 'A', updatedAt: ago(10) }),
      item({ id: 'B', updatedAt: ago(90) }),
      item({ id: 'C', turn: 'none', state: 'fixed', updatedAt: ago(500) }),
      item({ id: 'D', turn: 'none', state: 'fixed', updatedAt: ago(20) }),
    ];
    expect(sortBoard(list, null, ctx()).map((i) => i.id)).toEqual(['B', 'A', 'D', 'C']);
  });

  it('sorts by a column, empty cells last, ties in the default order', () => {
    const c = ctx(errores, feed);
    const bySev = sortBoard(items, { key: 'severity', dir: 'desc' }, c).map((i) => i.id);
    expect(bySev.slice(0, 2)).toEqual(['D', 'A']);
    expect(sortBoard(items, { key: 'who', dir: 'asc' }, c).map((i) => i.id)).toEqual([
      'C',
      'D',
      'B',
      'A',
    ]);
  });
});

describe('the groups of Lista and Tabla', () => {
  const items = [
    item({ id: 'A', state: 'verify' }),
    item({
      id: 'B',
      state: 'fixing',
      turn: 'agent',
      lease: { holder: 'kiln', expiresAt: inMinutes(9) },
    }),
    item({ id: 'C', state: 'fixed', turn: 'none', closes: 'done' }),
  ];

  it('groups by step in the Pasos order, only the steps that hold something', () => {
    const groups = groupBoard(items, 'state', ctx());
    expect(groups.map((g) => [g.key, g.items.map((i) => i.id)])).toEqual([
      ['fixing', ['B']],
      ['verify', ['A']],
      [CLOSED_COL, ['C']],
    ]);
  });

  // Field study s-real (D-db4167): a discarded item sat under «Done 3» with a struck icon.
  it('lists what was discarded in a group of its own after Done, never under Done', () => {
    const closed = [
      ...items,
      item({ id: 'D', state: 'wont_fix', turn: 'none', closes: 'discarded' }),
    ];
    const groups = groupBoard(closed, 'state', ctx());
    expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([['B'], ['A'], ['C'], ['D']]);
    expect(groups.slice(2).map((g) => g.title)).toEqual(['Done', 'Discarded']);
    // Without one, nothing changes.
    expect(groupBoard(items, 'state', ctx()).map((g) => g.title)).not.toContain('Discarded');
    // The row says which group it stands in, so a move between them is a move between sections.
    const folds = { collapsed: new Set<string>(), expanded: new Set<string>() };
    const rows = boardEntries(closed, { group: 'state', sort: null, filters: {} }, folds, ctx())
      .entries.filter((e) => e.kind === 'row')
      .map((e) => (e.kind === 'row' ? [e.item.id, e.sec] : []));
    expect(rows.find(([id]) => id === 'D')?.[1]).not.toBe(rows.find(([id]) => id === 'C')?.[1]);
  });

  it('groups by turn and by who, closed work last', () => {
    expect(groupBoard(items, 'turn', ctx()).map((g) => g.title)).toEqual([
      'Your turn',
      'With agents',
      'Closed',
    ]);
    expect(groupBoard(items, 'who', ctx()).map((g) => g.title)).toEqual(['You', 'kiln', 'Closed']);
  });

  it('lists everything in one untitled group without grouping', () => {
    expect(groupBoard(items, 'none', ctx())).toEqual([
      { key: 'all', title: '', items: sortBoard(items, null, ctx()) },
    ]);
  });
});

describe('the entries of a grouped list', () => {
  const items = [
    item({
      id: 'P',
      state: 'fixing',
      turn: 'agent',
      children: { total: 2, open: 2, done: 0, discarded: 0 },
    }),
    child('K1', 'P', { state: 'verify' }),
    child('K2', 'P', { state: 'fixing', turn: 'agent' }),
    item({ id: 'Q', state: 'verify' }),
  ];
  const none = { collapsed: new Set<string>(), expanded: new Set<string>() };

  it('nests the children on its step under their parent, counting them in its group', () => {
    const { entries } = boardEntries(
      items,
      { group: 'state', sort: null, filters: {} },
      none,
      ctx(),
    );
    expect(
      entries.map((e) =>
        e.kind === 'group' ? `#${e.key}:${e.count}` : `${e.child ? '  ' : ''}${e.item.id}`,
      ),
    ).toEqual(['#fixing:2', 'P', '  K2', '#verify:2', 'K1', 'Q']);
    const P = entries.find((e) => e.kind === 'row' && e.item.id === 'P');
    expect(P).toMatchObject({ kids: 1, folded: false });
  });

  it('keeps folded children in the entries, hidden, so a fold never changes the rows', () => {
    const folds = { collapsed: new Set(['P']), expanded: new Set<string>() };
    const { entries } = boardEntries(
      items,
      { group: 'state', sort: null, filters: {} },
      folds,
      ctx(),
    );
    const rows = entries.filter((e) => e.kind === 'row');
    expect(rows.map((e) => [e.item.id, e.hidden])).toEqual([
      ['P', false],
      ['K2', true],
      ['K1', false],
      ['Q', false],
    ]);
  });

  it('folds a parent whose children are all closed, until you unfold it', () => {
    const settled = [
      item({ id: 'P', state: 'verify', children: { total: 1, open: 0, done: 1, discarded: 0 } }),
      child('K', 'P', { state: 'fixed', turn: 'none', closes: 'done' }),
    ];
    const pre = { group: 'state', sort: null, filters: {} };
    const folded = boardEntries(settled, pre, none, ctx()).entries;
    expect(folded.find((e) => e.kind === 'row' && e.item.id === 'K')).toMatchObject({
      hidden: true,
    });
    const open = boardEntries(
      settled,
      pre,
      { collapsed: new Set(), expanded: new Set(['P']) },
      ctx(),
    );
    expect(open.entries.find((e) => e.kind === 'row' && e.item.id === 'K')).toMatchObject({
      hidden: false,
    });
  });

  it('lists flat under any other grouping or a sort', () => {
    const sorted = boardEntries(
      items,
      { group: 'state', sort: { key: 'id', dir: 'asc' }, filters: {} },
      none,
      ctx(),
    );
    expect(sorted.entries.some((e) => e.kind === 'row' && e.child)).toBe(false);
    const byTurn = boardEntries(items, { group: 'turn', sort: null, filters: {} }, none, ctx());
    expect(byTurn.entries.some((e) => e.kind === 'row' && e.child)).toBe(false);
  });

  it('says how many it shows of how many', () => {
    const r = boardEntries(
      items,
      { group: 'state', sort: null, filters: { state: ['verify'] } },
      none,
      ctx(),
    );
    expect([r.shown, r.total]).toEqual([2, 4]);
  });
});

describe('what a board row says', () => {
  it('says the values its row shows: a repo, a branch, a kind, never the severity bars', () => {
    const yaml = readFileSync(
      new URL('../../../../presets/change/preset.yaml', import.meta.url),
      'utf8',
    );
    const repoTask = typeViews(parsePreset(yaml).types).find(
      ({ name }) => name === 'repo_task',
    ) as unknown as TypeView;
    const row = {
      ...repoTask,
      layout: { ...repoTask.layout, row: [{ field: 'repo' }, { field: 'branch' }] },
    } as TypeView;
    const col = { ...tareas, types: [{ ...row, name: 'item' }] };
    const it = item({ id: 'ENT-1', fields: { repo: 'web', branch: 'feat/login' } });
    expect(rowWords(it, col)).toEqual(['web', 'feat/login']);
    expect(rowWords(item({ id: 'ENT-2' }), col)).toEqual([]);
  });

  it('counts the rounds an item went back to an agent with your notes', () => {
    const feed = [
      moved(
        'A',
        'fixing',
        { kind: 'human', name: 'you' },
        { reason: 'still flickers', from: 'verify' },
      ),
      moved('A', 'verify', agent('mender'), { reason: 'fixed' }),
      moved('A', 'fixing', { kind: 'human', name: 'you' }, { reason: 'not yet', from: 'verify' }),
    ];
    expect(roundOf(item({ id: 'A' }), feed)).toBe(3);
    expect(roundOf(item({ id: 'B' }), feed)).toBe(1);
    expect(roundOf({ ...item({ id: 'A' }), round: 1 }, feed)).toBe(1);
  });

  it('shows the first enum field that is off its default', () => {
    const t = tareas.types[0];
    expect(signalOf(item({ id: 'A', fields: { priority: 'medium' } }), tareas)).toBeNull();
    expect(signalOf(item({ id: 'A', fields: { priority: 'high' } }), tareas)).toBe('High');
    expect(t).toBeDefined();
    expect(signalOf(item({ id: 'B', fields: { category: 'crash' } }), errores)).toBe('crash');
  });
});

// A board with discard motives (Rechazado, Duplicado): each is a closed state dropped__<id>, its
// label the motive's name. The board groups and filters by motive, and plain "dropped" holds the
// discards from before the motives.
describe('the motives a board discards with', () => {
  const preset = compileBoard('berr', 1, erroresBoard());
  const [type] = typeViews(preset.types);
  const bugs: CollectionView = {
    name: 'Errores',
    prefix: 'ERR',
    preset: 'berr',
    icon: null,
    types: [type as unknown as CollectionView['types'][number]],
    view: { kind: 'grid', groupBy: 'state', columns: ['id', 'title', 'state', 'who'] },
  };
  const c = ctx(bugs);
  const items = [
    item({ id: 'E-1', collection: 'Errores', state: 'sfill', turn: 'agent' }),
    item({
      id: 'E-2',
      collection: 'Errores',
      state: 'dropped__duplicate',
      turn: 'none',
      closes: 'discarded',
    }),
    item({
      id: 'E-3',
      collection: 'Errores',
      state: 'dropped__rejected',
      turn: 'none',
      closes: 'discarded',
    }),
    item({ id: 'E-4', collection: 'Errores', state: 'dropped', turn: 'none', closes: 'discarded' }),
    item({ id: 'E-5', collection: 'Errores', state: 'done', turn: 'none', closes: 'done' }),
  ];

  it('are read from the board’s closed states, in its order, by their names', () => {
    expect(motivesOf(bugs)).toEqual([
      { id: 'rejected', name: 'Rechazado' },
      { id: 'duplicate', name: 'Duplicado' },
    ]);
    expect(motivesOf(errores)).toEqual([]);
  });

  it('are what an item holds: its motive, plain dropped, or nothing while it is open or done', () => {
    expect(items.map((it) => holds(it, 'motive', c))).toEqual([
      '',
      'duplicate',
      'rejected',
      'dropped',
      '',
    ]);
  });

  it('group the board in the board’s order, by name', () => {
    const groups = groupBoard(items, 'motive', c);
    expect(groups.map((g) => [g.title, g.items.map((it) => it.id)])).toEqual([
      ['Rechazado', ['E-3']],
      ['Duplicado', ['E-2']],
      ['No motive', ['E-4']],
      ['—', ['E-1', 'E-5']],
    ]);
  });

  it('read in Tabla’s step column, never in its who column', () => {
    setLanguage('es');
    expect(items.map((it) => tablaCells(it, c))).toEqual([
      { step: stateWordIn(bugs.types, 'sfill'), ended: false, age: '30 min' },
      { step: 'Duplicado', ended: true, age: '30 min' },
      { step: 'Rechazado', ended: true, age: '30 min' },
      { step: 'Descartado', ended: true, age: '30 min' },
      { step: stateWordIn(bugs.types, 'done'), ended: true, age: '30 min' },
    ]);
  });

  it('give Tabla’s age column the age, a lease’s time left going to who’s tooltip', () => {
    setLanguage('es');
    const held = item({
      id: 'E-6',
      collection: 'Errores',
      state: 'sfill',
      turn: 'agent',
      updatedAt: ago(3),
      lease: { holder: 'scout', expiresAt: inMinutes(112) },
    });
    const cells = tablaCells(held, c);

    expect(cells.age).toBe('3 min');
    expect(cells.lease).toMatch(/^reserva: quedan 1 h 52 min · .*scout/);
    expect(tablaCells(items[0] as Item, c).lease).toBeUndefined();
  });

  it('are a grouping and a filter only on a board that has them', () => {
    expect(groupOptions(bugs).some((o) => o.key === 'motive')).toBe(true);
    expect(filterKeys(bugs).some((o) => o.key === 'motive')).toBe(true);
    expect(groupOptions(errores).some((o) => o.key === 'motive')).toBe(false);
    const only = applyFilters(items, { motive: ['duplicate'] }, c);
    expect(only.map((it) => it.id)).toEqual(['E-2']);
    expect(valueText('motive', 'duplicate', c)).toBe('Duplicado');
  });
});

describe('a board on the phone (mobile mock 4)', () => {
  const items = [
    item({ id: 'A', state: 'verify' }),
    item({ id: 'B', state: 'fixing', turn: 'agent' }),
    item({ id: 'C', state: 'fixing', turn: 'agent' }),
    item({ id: 'D', state: 'fixed', turn: 'none', closes: 'done' }),
  ];

  it('filters by step with one chip each, after Todos with every item', () => {
    const chips = phoneChips(errores, items);
    expect(chips.map((c) => [c.key, c.count])).toEqual([
      [null, 4],
      ['reported', 0],
      ['accepted', 0],
      ['fixing', 2],
      ['verify', 1],
      [CLOSED_COL, 1],
    ]);
    expect(chips[0]?.label).toBe('All');
    expect(chips[5]?.label).toBe('Done');
    setLanguage('es');
    expect(phoneChips(errores, items)[0]?.label).toBe('Todos');
  });

  it('keeps only the chosen step’s items', () => {
    const { entries } = boardEntries(
      items,
      phonePrefs('fixing'),
      { collapsed: new Set(), expanded: new Set() },
      ctx(),
    );
    expect(
      entries.filter((e) => e.kind === 'row').map((e) => e.kind === 'row' && e.item.id),
    ).toEqual(['B', 'C']);
  });
});
