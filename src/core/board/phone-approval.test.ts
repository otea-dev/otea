import { describe, expect, it } from 'vitest';
import { stateOf } from './engine.ts';
import { type BoardDefinition, clone, DONE } from './model.ts';
import {
  approvalReasons,
  movesAreSuggested,
  needsAcknowledgement,
  routeSum,
  suggestedMoves,
} from './phone-approval.ts';
import { changePlan, type ItemState, itemEffects } from './plan.ts';
import { instantiate, requireTemplate } from './templates.ts';

// The rule that says when a phone's publish must carry «Entiendo qué cambia», and the sums the page
// says in one line: read against real plans, never a claim the steps do not make.

const board = (key: string): BoardDefinition => instantiate(requireTemplate(key), 'es', {});

function reasonsOf(live: BoardDefinition | null, draft: BoardDefinition, items: ItemState[] = []) {
  const changes = changePlan(live, draft);
  const effects = live
    ? itemEffects(live, draft, items)
    : { moves: [], needs: [], reopened: [], waiting: [], frozen: [] };
  return approvalReasons(live, draft, changes, effects);
}

describe('approvalReasons', () => {
  const bugs = board('bugs');
  const [first, second] = bugs.steps;
  if (!first || !second) throw new Error('the template changed');

  it('asks nothing of a board nobody published', () => {
    expect(reasonsOf(null, bugs)).toEqual([]);
    expect(needsAcknowledgement(reasonsOf(null, bugs))).toBe(false);
  });

  it('asks nothing of words alone, a new step or a new field nobody must fill', () => {
    const draft = clone(bugs);
    draft.about = 'Otra cosa';
    draft.idle = 'Nada que hacer';
    draft.name = 'Fallos';
    expect(reasonsOf(bugs, draft)).toEqual([]);

    const longer = clone(bugs);
    longer.steps.push({ ...clone(second), id: 'snew', name: 'Publicar' });
    expect(reasonsOf(bugs, longer)).toEqual([]);
  });

  it('names who does or who approves when either changes', () => {
    const draft = clone(bugs);
    const step = draft.steps[0];
    if (!step) throw new Error('no step');
    step.reviewer = 'any';
    step.doer = 'you';
    expect(reasonsOf(bugs, draft)).toEqual([{ kind: 'who_changes', steps: [first.name] }]);
  });

  it('names the steps that go away, and the items that move with them', () => {
    const draft = clone(bugs);
    draft.steps = draft.steps.slice(0, 1).map((step) => ({ ...step, ways: [] }));
    const items = [
      { id: 'E-1', state: stateOf({ step: second.id, phase: 'doing' }) },
      { id: 'E-2', state: stateOf({ step: second.id, phase: 'review' }) },
    ];
    const reasons = reasonsOf(bugs, draft, items);
    expect(reasons).toContainEqual({ kind: 'step_removed', steps: [second.name] });
    expect(reasons).toContainEqual({ kind: 'items_move', items: 2, steps: [second.name] });
    // Without items in it, the step going away is still a reason; nothing moves.
    expect(reasonsOf(bugs, draft)).toEqual([{ kind: 'step_removed', steps: [second.name] }]);
  });

  it('names what a handoff now needs, only when it asks for more', () => {
    // The board in use asks for nothing at its second step's handoff; the draft asks for it.
    const relaxed = clone(bugs);
    const hand = relaxed.steps[1]?.hand[0];
    if (!hand) throw new Error('the template hands nothing off at its second step');
    hand.req = 'no';
    const reasons = reasonsOf(relaxed, bugs, [
      { id: 'E-1', state: stateOf({ step: second.id, phase: 'doing' }) },
    ]);
    expect(reasons).toEqual([
      expect.objectContaining({ kind: 'handoff_more', steps: [second.name], items: 1 }),
    ]);
    expect(reasonsOf(relaxed, bugs)).toEqual([
      expect.objectContaining({ kind: 'handoff_more', steps: [second.name], items: 0 }),
    ]);

    // Asking for less is no reason.
    expect(reasonsOf(bugs, relaxed)).toEqual([]);
  });

  it('names the protected branch when it changes', () => {
    const main = board('mainline');
    const draft = clone(main);
    const branch = Object.values(draft.parts).find((part) => part.guard);
    if (!branch?.guard) throw new Error('the template protects nothing');
    branch.guard = { ...branch.guard, base: 'otra' };
    expect(reasonsOf(main, draft)).toEqual([{ kind: 'branch', parts: [branch.name], items: 0 }]);
  });
});

describe('what the phone sends for the items of a removed step', () => {
  const bugs = board('bugs');
  const second = bugs.steps[1];
  if (!second) throw new Error('the template changed');
  const draft = clone(bugs);
  draft.steps = draft.steps.slice(0, 1).map((step) => ({ ...step, ways: [] }));
  const effects = itemEffects(bugs, draft, [
    { id: 'E-1', state: stateOf({ step: second.id, phase: 'doing' }) },
  ]);

  it('is the plan’s suggestion, Hecho when no step follows', () => {
    const { moves, missing } = suggestedMoves(draft, effects);
    expect(moves).toEqual({ [second.id]: DONE });
    expect(missing).toEqual([]);
    expect(movesAreSuggested({ [second.id]: DONE }, moves)).toBe(true);
  });

  it('refuses another place, a missing one and an extra one', () => {
    const { moves } = suggestedMoves(draft, effects);
    const first = bugs.steps[0]?.id ?? '';
    expect(movesAreSuggested({ [second.id]: first }, moves)).toBe(false);
    expect(movesAreSuggested({}, moves)).toBe(false);
    expect(movesAreSuggested({ ...moves, extra: DONE }, moves)).toBe(false);
  });

  it('says a step the plan has no place for', () => {
    const lost = {
      ...effects,
      moves: [{ ...(effects.moves[0] ?? { step: '', name: '', items: [] }), suggested: 'gone' }],
    };
    expect(suggestedMoves(draft, lost).missing).toEqual([second.name]);
  });
});

describe('routeSum', () => {
  const steps = (...kinds: Array<[doer: 'you' | 'any', reviewer: 'none' | 'you' | 'any']>) => {
    const def = board('mainline');
    def.steps = kinds.map(([doer, reviewer], i) => ({
      ...clone(
        def.steps[0] ??
          (() => {
            throw new Error('no step');
          })(),
      ),
      id: `s${i}`,
      doer,
      reviewer,
    }));
    return def;
  };

  it('says which steps the person does and approves, by position', () => {
    expect(routeSum(steps(['any', 'none'], ['you', 'none'], ['any', 'you']))).toEqual({
      steps: 3,
      does: [2],
      approves: [3],
      lastOnly: true,
    });
  });

  it('says nobody when nobody does or approves', () => {
    expect(routeSum(steps(['any', 'none'], ['any', 'any']))).toEqual({
      steps: 2,
      does: [],
      approves: [],
      lastOnly: false,
    });
  });

  it('says one step, and every step when all are the person’s', () => {
    expect(routeSum(steps(['you', 'you']))).toEqual({
      steps: 1,
      does: [1],
      approves: [1],
      lastOnly: true,
    });
    expect(routeSum(steps(['you', 'you'], ['you', 'you']))).toEqual({
      steps: 2,
      does: [1, 2],
      approves: [1, 2],
      lastOnly: false,
    });
  });

  it('counts the steps of a real template as it has them', () => {
    const bugs = board('bugs');
    expect(routeSum(bugs)).toMatchObject({ steps: 2, does: [], approves: [1, 2] });
  });
});
