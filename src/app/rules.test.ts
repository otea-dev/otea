import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_RULE_CHARS, MAX_RULES, type Rule, rulesSection } from '../core/rules.ts';
import { openDatabase } from '../store/database.ts';
import { MIGRATIONS, migrate } from '../store/migrations.ts';
import { insertRuleAct, selectClashStates, selectReview } from '../store/rules.ts';
import { openMachine } from './machine.ts';
import type { Project } from './project.ts';
import {
  addRule,
  editRule,
  listRules,
  moveRule,
  removeRule,
  rulesView,
  undoRuleAct,
} from './rules.ts';
import { rulesFor } from './task-rules.ts';
import { memoryContext, projectOf } from './testing.ts';

// The two lists of rules and which of them go with a task.
describe('the rules of the person', () => {
  let home: string;
  let env: { OTEA_HOME: string };
  let project: Project;
  let machine: DatabaseSync;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-rules-'));
    env = { OTEA_HOME: home };
    project = projectOf('/memory', memoryContext());
    machine = openMachine(env);
  });

  afterEach(() => {
    machine.close();
    project.db.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });

  const task = (title: string, fields: Record<string, unknown> = {}) =>
    rulesFor(project, { collection: 'cambios', title, fields }, 'Cambios', env);
  const add = (list: 'general' | 'project', text: string, topics?: string[]) =>
    addRule(project, machine, { list, text, where: topics ? { topics } : {} });
  const texts = (list: 'general' | 'project') =>
    listRules(project, machine)[list].map(({ text }) => text);

  it('says nothing at all while there is no rule, and makes no file to find that out', () => {
    const empty = mkdtempSync(join(tmpdir(), 'otea-rules-none-'));
    const found = rulesFor(
      project,
      { collection: 'cambios', title: 'Botón', fields: {} },
      'Cambios',
      { OTEA_HOME: empty },
    );

    expect(found).toBeUndefined();
    expect(rulesSection(found)).toEqual([]);
    expect(existsSync(join(empty, 'machine.db'))).toBe(false);
    rmSync(empty, { recursive: true, force: true });
  });

  it('gives a task the rules that touch it, general first, and counts the others', () => {
    add('project', 'Capturas en claro y oscuro', ['pantalla']);
    add('project', 'Nada de colores nuevos', ['logo']);
    add('general', 'Responde en español');

    expect(task('Una pantalla nueva')).toMatchObject({
      general: [{ ref: 'g1', text: 'Responde en español', assistant: false }],
      project: [{ text: 'Capturas en claro y oscuro' }],
      maybe: [{ text: 'Nada de colores nuevos', topics: ['logo'] }],
      left: 0,
    });
    expect(task('Otra cosa', { 'Qué quiero': 'cambiar el LOGO' })?.project).toMatchObject([
      { text: 'Nada de colores nuevos' },
    ]);
  });

  it('keeps the words as typed and refuses what is not one short line', () => {
    const { rule } = add('project', '  Usa «comillas» y — guiones: tal cual  ');

    expect(rule.text).toBe('Usa «comillas» y — guiones: tal cual');
    expect(() => add('project', 'a'.repeat(MAX_RULE_CHARS + 1))).toThrow(/at most 200/);
    expect(() => add('project', 'dos\nlíneas')).toThrow(/one line/);
    expect(() => add('project', rule.text)).toThrow(/already there/);
  });

  it(`takes at most ${MAX_RULES} rules in a list, and a removed one gives its place back`, () => {
    for (let n = 1; n <= MAX_RULES; n++) add('project', `Regla ${n}`);

    expect(() => add('project', 'Una más')).toThrow(/at most 30/);
    removeRule(project, machine, 'p1');
    expect(() => add('project', 'Una más')).not.toThrow();
  });

  it('undoes the last act on a rule, and only the last', () => {
    const added = add('project', 'Primera');
    const edited = editRule(project, machine, added.rule.ref, { text: 'Segunda' });

    expect(() => undoRuleAct(project, machine, added.undo)).toThrow(/changed since/);
    undoRuleAct(project, machine, edited.undo);
    expect(texts('project')).toEqual(['Primera']);
    const removed = removeRule(project, machine, added.rule.ref);
    expect(texts('project')).toEqual([]);
    undoRuleAct(project, machine, removed.undo);
    expect(texts('project')).toEqual(['Primera']);
  });

  it('moves a rule between the lists and back', () => {
    add('project', 'Sin guiones largos');

    const moved = moveRule(project, machine, 'p1');
    expect([texts('general'), texts('project')]).toEqual([['Sin guiones largos'], []]);
    undoRuleAct(project, machine, moved.undo);
    expect([texts('general'), texts('project')]).toEqual([[], ['Sin guiones largos']]);
  });

  it('keeps the rule when a move is cut half way, and finishes it when tried again', () => {
    add('project', 'Sin guiones largos');
    // The second write fails as a killed process would leave it: the destination already written.
    project.db.exec(
      "CREATE TRIGGER cut BEFORE UPDATE ON rules BEGIN SELECT RAISE(ABORT, 'cut'); END",
    );
    expect(() => moveRule(project, machine, 'p1')).toThrow(/cut/);
    expect([texts('general'), texts('project')]).toEqual([
      ['Sin guiones largos'],
      ['Sin guiones largos'],
    ]);

    project.db.exec('DROP TRIGGER cut');
    moveRule(project, machine, 'p1');
    expect([texts('general'), texts('project')]).toEqual([['Sin guiones largos'], []]);
  });

  const cut = (db: DatabaseSync) =>
    db.exec("CREATE TRIGGER cut BEFORE UPDATE ON rules BEGIN SELECT RAISE(ABORT, 'cut'); END");

  it('never moves an older text over one changed while it was moving', () => {
    add('project', 'Uno');

    expect(() =>
      moveRule(project, machine, 'p1', () => {
        editRule(project, machine, 'p1', { text: 'Uno cambiado' });
        return new Date().toISOString();
      }),
    ).toThrow();

    expect(texts('project')).toEqual(['Uno cambiado']);
    expect(texts('general')).toEqual([]);
  });

  it('never loses the rule when the undo of a move cannot put it back', () => {
    add('project', 'Sin guiones largos');
    const moved = moveRule(project, machine, 'p1');
    for (let n = 1; n <= MAX_RULES; n++) add('project', `Regla ${n}`);

    expect(() => undoRuleAct(project, machine, moved.undo)).toThrow(/at most 30/);
    expect(texts('general')).toEqual(['Sin guiones largos']);
    removeRule(project, machine, 'p2');
    add('project', 'Sin guiones largos');
    expect(() => undoRuleAct(project, machine, moved.undo)).toThrow(/already there/);
    expect(texts('general')).toEqual(['Sin guiones largos']);
  });

  it('leaves it in both when the undo of a move is cut, and trying again finishes it', () => {
    add('project', 'Sin guiones largos');
    const moved = moveRule(project, machine, 'p1');
    cut(machine);

    expect(() => undoRuleAct(project, machine, moved.undo)).toThrow(/cut/);
    expect([texts('general'), texts('project')]).toEqual([
      ['Sin guiones largos'],
      ['Sin guiones largos'],
    ]);
    machine.exec('DROP TRIGGER cut');
    undoRuleAct(project, machine, moved.undo);
    expect([texts('general'), texts('project')]).toEqual([[], ['Sin guiones largos']]);
  });

  it('does not undo a move over what was done to the copy since', () => {
    add('project', 'Sin guiones largos');
    const moved = moveRule(project, machine, 'p1');
    const edited = editRule(project, machine, moved.rule.ref, { text: 'Nunca guiones largos' });

    expect(() => undoRuleAct(project, machine, moved.undo)).toThrow(/changed or removed since/);
    expect([texts('general'), texts('project')]).toEqual([['Nunca guiones largos'], []]);
    removeRule(project, machine, edited.rule.ref);
    expect(() => undoRuleAct(project, machine, moved.undo)).toThrow(/changed or removed since/);
    expect([texts('general'), texts('project')]).toEqual([[], []]);
  });

  it('does not take the copy of a move out on its own', () => {
    add('general', 'Sin guiones largos');
    moveRule(project, machine, 'g1');
    const copy = project.db.prepare('SELECT max(id) AS act FROM rule_acts').get() as {
      act: number;
    };

    expect(() => undoRuleAct(project, machine, { list: 'project', act: copy.act })).toThrow(
      /part of a move/,
    );
    expect(texts('project')).toEqual(['Sin guiones largos']);
  });

  const byAssistant = (text: string) =>
    addRule(project, machine, { list: 'project', text, by: { kind: 'assistant', name: 'sol' } });
  const marked = () => task('Una pantalla')?.project.concat(task('Una pantalla')?.general ?? []);

  it('keeps the assistant’s words marked as its own until the person rewords them', () => {
    byAssistant('Capturas siempre');

    editRule(project, machine, 'p1', { where: { topics: ['pantalla'] } });
    expect(marked()).toMatchObject([{ assistant: true }]);
    const moved = moveRule(project, machine, 'p1');
    expect(marked()).toMatchObject([{ assistant: true }]);
    editRule(project, machine, moved.rule.ref, { text: 'Capturas, siempre' });
    expect(marked()).toMatchObject([{ assistant: false }]);
  });

  it('joins the sources and takes the wider scope when it moves onto the same words', () => {
    const source = (ref: string) => [{ project: 'here', ref }];
    addRule(project, machine, {
      list: 'general',
      text: 'Capturas',
      where: { topics: ['pantalla'] },
      sources: source('m1'),
    });
    addRule(project, machine, { list: 'project', text: 'Capturas', sources: source('m2') });

    const moved = moveRule(project, machine, 'p1');

    expect(listRules(project, machine).general).toMatchObject([
      { where: { kind: 'always' }, sources: [...source('m1'), ...source('m2')] },
    ]);
    undoRuleAct(project, machine, moved.undo);
    expect(listRules(project, machine).general).toMatchObject([
      { where: { kind: 'topics', topics: ['pantalla'] }, sources: source('m1') },
    ]);
    expect(texts('project')).toEqual(['Capturas']);
  });

  it('matches short topic words with their plurals, and not inside other words', () => {
    add('project', 'Con ejemplos', ['API']);
    add('project', 'Con pasos', ['PRs']);
    add('project', 'Con fecha', ['logs']);
    const touched = (title: string) => task(title)?.project.map(({ text }) => text);

    expect(touched('Dos APIs nuevas')).toEqual(['Con ejemplos']);
    expect(touched('Abrir el PR')).toEqual(['Con pasos']);
    expect(touched('El log de errores')).toEqual(['Con fecha']);
    expect(touched('Un cambio rapid')).toEqual([]);
  });

  it('refuses a topic with line breaks or control characters', () => {
    for (const topic of ['uno\ndos', 'uno\u2028dos', 'uno\u0007'])
      expect(() => add('project', 'Algo', [topic])).toThrow(/one line/);
  });

  it('keeps the general rules in the computer’s file, apart from any project', () => {
    add('general', 'Para todos');
    const elsewhere = projectOf('/memory', memoryContext());

    expect(listRules(elsewhere, machine).general.map(({ text }) => text)).toEqual(['Para todos']);
    expect(listRules(elsewhere, machine).project).toEqual([]);
    elsewhere.db.close();
  });

  it('refuses an edit opened on words that changed since, and keeps the newer ones', () => {
    add('project', 'Capturas');
    const opened = listRules(project, machine).project[0] as Rule;
    editRule(project, machine, 'p1', { text: 'Capturas en oscuro' });

    expect(() =>
      editRule(project, machine, 'p1', {
        text: 'Capturas en claro',
        was: { text: opened.text, where: opened.where },
      }),
    ).toThrow(/changed/);
    expect(texts('project')).toEqual(['Capturas en oscuro']);

    editRule(project, machine, 'p1', {
      text: 'Capturas en claro',
      was: { text: 'Capturas en oscuro', where: { kind: 'always' } },
    });
    expect(texts('project')).toEqual(['Capturas en claro']);
  });

  it('says where a rule the person moved went, so a link to it can follow', () => {
    add('project', 'Capturas');
    add('project', 'Breve');
    moveRule(project, machine, 'p1');
    removeRule(project, machine, 'p2');

    expect(rulesView(project, machine).moved).toEqual({ p1: 'g1' });
  });
});

describe('a project database from before the rules', () => {
  it('is migrated with the number and a start point that leaves old comments out', () => {
    const db = openDatabase(':memory:');
    migrate(
      db,
      MIGRATIONS.findIndex((sql) => sql.includes('CREATE TABLE rules (')),
    );
    db.exec(`INSERT INTO collections (name, prefix, next_seq) VALUES ('c', 'C', 2)`);
    db.exec(`INSERT INTO items (id, collection, seq, title, fields, state, created_at, updated_at,
      created_by_kind, created_by_name) VALUES ('C-1', 'c', 1, 't', '{}', 'open', 'x', 'x', 'agent', 'q')`);
    db.exec(`INSERT INTO events (item_id, type, actor_kind, actor_name, at, data)
      VALUES ('C-1', 'note_left', 'human', 'human', 'x', '{}')`);

    migrate(db);

    expect(db.prepare('SELECT batch_at, since FROM rule_settings').get()).toEqual({
      batch_at: 10,
      since: 1,
    });
    expect(() =>
      insertRuleAct(db, {
        rule_id: 1,
        act: 'added',
        at: 'x',
        by_kind: 'person',
        by_name: 'human',
        before: null,
        other: null,
      }),
    ).not.toThrow();
    expect(selectReview(db)).toMatchObject({ asked_at: null, offers: 0 });
    expect(selectClashStates(db)).toEqual([]);
    db.close();
  });
});
