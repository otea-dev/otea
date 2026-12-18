import { afterEach, describe, expect, it } from 'vitest';
import type { PhoneBoard } from '../../../src/app/phone-board.ts';
import { stateOf } from '../../../src/core/board/engine.ts';
import { type BoardDefinition, clone } from '../../../src/core/board/model.ts';
import { approvalReasons } from '../../../src/core/board/phone-approval.ts';
import { changePlan, itemEffects } from '../../../src/core/board/plan.ts';
import { errores } from '../../../src/core/board/testing.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { changeFacts, recommendation, stepViews, sumLine } from './model.ts';

// What the phone says of the settings that decide how work goes: never less than the plan holds,
// never more than the draft really does.

afterEach(() => setLanguage('en'));

function boardOf(
  live: BoardDefinition,
  draft: BoardDefinition,
  items: Array<{ id: string; state: string; openParts?: number }> = [],
): PhoneBoard {
  const changes = changePlan(live, draft);
  const effects = itemEffects(live, draft, items);
  return {
    id: 'b1',
    name: draft.name,
    kind: 'change',
    from: 1,
    to: 2,
    definition: draft,
    live,
    draftStamp: 's',
    changes,
    effects,
    problems: [],
    reasons: approvalReasons(live, draft, changes, effects),
    moves: {},
    missing: [],
    agentNote: null,
  };
}

const step = (def: BoardDefinition, id: string) => {
  const found = def.steps.find((s) => s.id === id);
  if (!found) throw new Error(`no step ${id}`);
  return found;
};

describe('a lead or a way that goes past a review', () => {
  const lead = (): BoardDefinition => {
    const def = errores();
    step(def, 'sfill').lead = { to: 'done', when: { part: 'fcat', value: 'cgame' } };
    return def;
  };

  it('is said in the steps, beside the step, never folded away', () => {
    setLanguage('es');
    const sfill = stepViews(lead()).find((s) => s.id === 'sfill');
    expect(sfill?.routes).toEqual([
      'Si Categoría es Juego, pasa directo a Hecho. Se salta tu revisión de Arreglar.',
    ]);
  });

  it('is said in the sum, and not said when no way skips a review', () => {
    expect(sumLine(lead())).toContain('Some ways skip Arreglar.');
    expect(sumLine(errores())).not.toContain('skip');
  });

  it('is told in the reasons of a change that adds it, in the plan’s words', () => {
    const board = boardOf(errores(), lead());
    const { lines } = recommendation(board.reasons);
    expect(lines.join(' ')).toContain('leads straight to');
    expect(lines.join(' ')).toContain('It goes past Arreglar');
  });
});

describe('the protected branch', () => {
  it('is said in a step only while the board really protects it', () => {
    const protectedBoard = errores();
    expect(
      stepViews(protectedBoard)
        .find((s) => s.id === 'sfix')
        ?.notes.join(' '),
    ).toContain('Protected branch');
    // The part stays among the parts but nothing uses it: it guards nothing, and the phone says so.
    const unused = clone(protectedBoard);
    unused.anytime = unused.anytime.filter((ref) => ref !== 'fbranch');
    expect(
      stepViews(unused)
        .find((s) => s.id === 'sfix')
        ?.notes.join(' '),
    ).not.toContain('Protected');
  });

  it('says a branch that stops being protected', () => {
    const unused = errores();
    unused.anytime = unused.anytime.filter((ref) => ref !== 'fbranch');
    const lines = recommendation(boardOf(errores(), unused).reasons).lines;
    expect(lines).toContain('Otea no longer protects the Rama.');
  });
});

describe('what the plan holds back', () => {
  it('draws the frozen and waiting items with their numbers, and says nothing moves only when so', () => {
    const live = errores();
    const draft = clone(live);
    step(draft, 'sfill').waits = ['parts'];
    const board = boardOf(live, draft, [
      { id: 'E-1', state: stateOf({ step: 'sfill', phase: 'doing' }), openParts: 2 },
    ]);
    const facts = changeFacts(board);
    expect(facts.holds).toHaveLength(1);
    expect(facts.holds[0]?.ids).toEqual(['E-1']);
    expect(facts.holds[0]?.text).toContain('1');
    expect(recommendation(board.reasons).lines.join(' ')).toContain('1 item in progress');

    // Nothing in the plan holds anything: the facts have no item in them.
    const quiet = changeFacts(boardOf(live, draft));
    expect([...quiet.moved, ...quiet.reopened, ...quiet.needs, ...quiet.holds]).toEqual([]);
  });

  it('counts the items of a branch that freezes', () => {
    const live = errores();
    delete live.parts.fbranch?.guard;
    const draft = errores();
    const board = boardOf(live, draft, [
      { id: 'E-2', state: stateOf({ step: 'sfix', phase: 'review' }) },
    ]);
    expect(changeFacts(board).holds.map(({ ids }) => ids)).toEqual([['E-2']]);
    expect(board.reasons).toContainEqual(expect.objectContaining({ kind: 'frozen', items: 1 }));
  });
});
