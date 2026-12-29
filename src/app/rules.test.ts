import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_RULE_CHARS, MAX_RULES, rulesSection } from '../core/rules.ts';
import { openDatabase } from '../store/database.ts';
import { MIGRATIONS, migrate } from '../store/migrations.ts';
import { insertRuleAct } from '../store/rules.ts';
import { openMachine } from './machine.ts';
import type { Project } from './project.ts';
import { addRule, editRule, listRules, moveRule, removeRule, undoRuleAct } from './rules.ts';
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
      left: 1,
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

  it('keeps the general rules in the computer’s file, apart from any project', () => {
    add('general', 'Para todos');
    const elsewhere = projectOf('/memory', memoryContext());

    expect(listRules(elsewhere, machine).general.map(({ text }) => text)).toEqual(['Para todos']);
    expect(listRules(elsewhere, machine).project).toEqual([]);
    elsewhere.db.close();
  });
});

describe('a project database from before the rules', () => {
  it('is migrated with the number and a start point that leaves old comments out', () => {
    const db = openDatabase(':memory:');
    migrate(db, MIGRATIONS.length - 1);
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
    db.close();
  });
});
