import { describe, expect, it } from 'vitest';
import type { BoardDefinition, Step } from './model.ts';
import { problemsOf } from './problems.ts';
import { cambios, errores, tareasDeRepo } from './testing.ts';

const found = (def: BoardDefinition, more = {}) =>
  problemsOf(def, more).map(({ level, code, params, at }) => ({
    level,
    code,
    params,
    at,
  }));

describe('problemsOf, the later settings', () => {
  it('finds nothing wrong with the boards that use every setting', () => {
    // Motives with an agent that may drop are no problem: the drop asks for the motive (WF-19).
    expect(found(errores())).toEqual([]);
    const boards = [
      { id: 'bcam', name: 'Cambios', split: { board: 'brt', always: true } },
      { id: 'brt', name: 'Tareas de repo' },
    ];
    expect(found(cambios(), { id: 'bcam', boards })).toEqual([]);
    expect(found(tareasDeRepo(), { id: 'brt', boards })).toEqual([]);
  });

  it('blocks a wait for parts on a board that divides into nothing', () => {
    const def = cambios();
    delete def.split;
    expect(found(def)).toEqual([
      {
        level: 'error',
        code: 'wait_no_split',
        params: { step: 'Ejecutar', board: 'Cambios' },
        at: { kind: 'step', id: 'sexec' },
      },
    ]);
  });

  it('blocks skipping on creation anywhere but a first step nobody reviews', () => {
    const def = errores();
    def.steps[1] = { ...(def.steps[1] as Step), skipWhenReady: true };
    def.steps[0] = { ...(def.steps[0] as Step), reviewer: 'you' };
    expect(found(def).filter(({ code }) => code === 'skip_invalid')).toEqual([
      {
        level: 'error',
        code: 'skip_invalid',
        params: { step: 'Completar' },
        at: { kind: 'step', id: 'sfill' },
      },
      {
        level: 'error',
        code: 'skip_invalid',
        params: { step: 'Triar' },
        at: { kind: 'step', id: 'striage' },
      },
    ]);
  });

  // P8-R3-2: on «cambios», «Cómo lo valido» required on the form is also all Aclarar hands, so
  // every item started past Aclarar, and Studio said nothing.
  it('warns of a first step every new item skips, the form asking for all it hands', () => {
    const def = errores();
    def.form = [{ ref: 'fsteps', required: true }];
    expect(found(def)).toEqual([
      {
        level: 'warning',
        code: 'step_always_skipped',
        params: { step: 'Completar' },
        at: { kind: 'step', id: 'sfill' },
      },
    ]);
    // Optional on the form, it is filled only sometimes: the step runs for the rest.
    def.form = [{ ref: 'fsteps', required: false }];
    expect(found(def)).toEqual([]);
    // A step that does not skip on creation always runs.
    def.form = [{ ref: 'fsteps', required: true }];
    def.steps[0] = { ...(def.steps[0] as Step), skipWhenReady: false };
    expect(found(def)).toEqual([]);
  });

  it('warns of nothing while the step hands something the form never asks for', () => {
    const def = errores();
    def.form = [{ ref: 'fsteps', required: true }];
    const first = def.steps[0] as Step;
    def.steps[0] = {
      ...first,
      hand: [...first.hand, { ref: 'fcat', req: 'always', fresh: false }],
    };
    expect(found(def)).toEqual([]);
  });

  it('blocks two boards that divide into each other', () => {
    const boards = [
      { id: 'bcam', name: 'Cambios', split: { board: 'brt', always: true } },
      { id: 'brt', name: 'Tareas de repo', split: { board: 'bcam', always: false } },
    ];
    const def = cambios();
    expect(found(def, { id: 'bcam', boards })).toEqual([
      {
        level: 'error',
        code: 'split_cycle',
        params: { board: 'Cambios', other: 'Tareas de repo' },
        at: { kind: 'about' },
      },
    ]);
    // The board itself (parts of the same kind) is no cycle.
    def.split = { board: 'same', always: false };
    expect(found(def, { id: 'bcam', boards })).toEqual([]);
  });

  it('blocks a split onto a board that does not exist, when the boards are known', () => {
    expect(found(cambios(), { id: 'bcam', boards: [{ id: 'bcam', name: 'Cambios' }] })).toEqual([
      {
        level: 'error',
        code: 'split_unknown',
        params: { board: 'Cambios' },
        at: { kind: 'about' },
      },
    ]);
  });

  it('blocks a protected branch that is pushed in no step', () => {
    const def = tareasDeRepo();
    def.parts.fbranch = { ...def.parts.fbranch!, guard: { push: ['sgone'] } };
    expect(found(def)).toEqual([
      {
        level: 'error',
        code: 'guard_no_push',
        params: { part: 'Rama' },
        at: { kind: 'form' },
      },
    ]);
  });

  it('blocks a protected base that is not a branch name', () => {
    for (const base of ['', ' ', 'my main', 'main..x', '/main', 'main.', 'a:b', 'a~1']) {
      const def = tareasDeRepo();
      def.parts.fbranch = { ...def.parts.fbranch!, guard: { push: ['simpl'], base } };
      expect(found(def)).toEqual([
        {
          level: 'error',
          code: 'guard_base',
          params: { part: 'Rama' },
          at: { kind: 'form' },
        },
      ]);
    }
    for (const base of ['main', 'release/2.x', 'develop']) {
      const def = tareasDeRepo();
      def.parts.fbranch = { ...def.parts.fbranch!, guard: { push: ['simpl'], base } };
      expect(found(def)).toEqual([]);
    }
  });

  // The engine compares the raw value, and reads any but `yes` as no: one the field cannot hold is a
  // rule that says one thing and does another.
  it('blocks a condition on a value its field cannot have, in a handoff and in a lead', () => {
    const def = errores();
    def.parts.fsure = { id: 'fsure', name: 'Seguro', kind: 'yesno', hint: '', options: [] };
    def.parts.fsure.options.push({ id: 'Yes', name: 'sí' });
    def.form = [...def.form, { ref: 'fsure', required: true }];
    const [first, second] = def.steps as [Step, Step];
    const asks = (value: string) => {
      first.lead = { to: 'done', when: { part: 'fsure', value } };
      const hand = second.hand[0];
      if (hand) Object.assign(hand, { req: 'when', when: { part: 'fsure', value } });
      return found(def).filter(({ code }) => code === 'when_value').length;
    };
    expect([asks('Yes'), asks('yes'), asks('no')]).toEqual([2, 0, 0]);
  });

  // Only the first is protected, so the order of the fields would decide which: an agent's draft that
  // handed a second one in, and then the first again, took the protection off main with nothing said.
  it('blocks a second protected branch, and not one no step or form uses', () => {
    const def = tareasDeRepo();
    const branch = def.parts.fbranch!;
    def.parts.fother = { ...branch, id: 'fother', name: 'Otra' };
    expect(found(def).filter(({ code }) => code === 'guard_twice')).toEqual([]);
    def.anytime = [...def.anytime, 'fother'];
    expect(found(def)).toEqual([
      {
        level: 'error',
        code: 'guard_twice',
        params: { part: 'Otra', other: 'Rama' },
        at: { kind: 'anytime' },
      },
    ]);
  });

  // P8-F1: guard.commit names the field a handoff checks as a landed commit; naming a field the
  // board does not have (or does not use) would leave the check silently off.
  it('blocks a protected branch whose commit field is not a text field the board uses', () => {
    const def = tareasDeRepo();
    def.parts.fbranch = {
      ...def.parts.fbranch!,
      guard: { push: ['simpl'], base: 'main', commit: 'fgone' },
    };
    expect(found(def)).toEqual([
      {
        level: 'error',
        code: 'guard_commit',
        params: { part: 'Rama' },
        at: { kind: 'form' },
      },
    ]);
  });

  it('blocks a start value that is not one of the field values', () => {
    const def = errores();
    def.parts.fcat = { ...def.parts.fcat!, initial: 'cgone' };
    def.anytime = ['fcat'];
    def.steps[1] = { ...(def.steps[1] as Step), hand: [] };
    expect(found(def).filter(({ code }) => code === 'initial_invalid')).toEqual([
      {
        level: 'error',
        code: 'initial_invalid',
        params: { part: 'Categoría' },
        at: { kind: 'anytime' },
      },
    ]);
  });

  it('lets a protected branch start at a branch name, and blocks one that is not', () => {
    const def = tareasDeRepo();
    def.parts.fbranch = { ...def.parts.fbranch!, initial: 'main' };
    expect(found(def).filter(({ code }) => code === 'initial_invalid')).toEqual([]);
    def.parts.fbranch = { ...def.parts.fbranch!, initial: 'no such..branch' };
    expect(found(def).map(({ code }) => code)).toContain('initial_invalid');
  });
});
