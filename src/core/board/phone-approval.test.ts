import { describe, expect, it } from 'vitest';
import { stateOf } from './engine.ts';
import { type BoardDefinition, clone, DONE } from './model.ts';
import {
  approvalReasons,
  movesAreSuggested,
  needsAcknowledgement,
  type Reason,
  routeSum,
  suggestedMoves,
} from './phone-approval.ts';
import { changePlan, type ItemState, itemEffects } from './plan.ts';
import { instantiate, requireTemplate } from './templates.ts';
import { errores } from './testing.ts';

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
    expect(reasonsOf(null, board('tasks'))).toEqual([]);
    expect(needsAcknowledgement(reasonsOf(null, board('tasks')))).toBe(false);
  });

  it('asks nothing when the draft says the very same, and asks of a new step', () => {
    expect(reasonsOf(bugs, clone(bugs))).toEqual([]);

    const longer = clone(bugs);
    longer.steps.push({ ...clone(second), id: 'snew', name: 'Publicar' });
    expect(reasonsOf(bugs, longer)).toEqual([
      { kind: 'change', change: expect.objectContaining({ kind: 'step_added' }) },
      ...(reasonsOf(bugs, longer).slice(1, -1) as Reason[]),
      { kind: 'lines', count: expect.any(Number) },
    ]);
  });

  it('names who does or who approves when either changes', () => {
    const draft = clone(bugs);
    const step = draft.steps[0];
    if (!step) throw new Error('no step');
    step.reviewer = 'any';
    step.doer = 'you';
    expect(reasonsOf(bugs, draft)).toEqual([
      { kind: 'change', change: expect.objectContaining({ kind: 'step_doer', name: first.name }) },
      {
        kind: 'change',
        change: expect.objectContaining({ kind: 'step_reviewer', name: first.name }),
      },
      { kind: 'lines', count: 2 },
    ]);
  });

  it('names the steps that go away, and the items that move with them', () => {
    const draft = clone(bugs);
    draft.steps = draft.steps.slice(0, 1).map((step) => ({ ...step, ways: [] }));
    const items = [
      { id: 'E-1', state: stateOf({ step: second.id, phase: 'doing' }) },
      { id: 'E-2', state: stateOf({ step: second.id, phase: 'review' }) },
    ];
    const reasons = reasonsOf(bugs, draft, items);
    expect(reasons).toContainEqual({
      kind: 'change',
      change: expect.objectContaining({ kind: 'step_removed', name: second.name }),
    });
    expect(reasons).toContainEqual({ kind: 'items_move', items: 2, steps: [second.name] });
    // Without items in it, the step going away is still a reason; nothing moves.
    expect(reasonsOf(bugs, draft).every(({ kind }) => kind === 'change' || kind === 'lines')).toBe(
      true,
    );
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
    expect(reasons).toContainEqual(expect.objectContaining({ kind: 'needs', items: 1 }));
    expect(reasons).toContainEqual({
      kind: 'change',
      change: expect.objectContaining({ kind: 'hand_changed', name: second.name }),
    });
    // Asking for less is a change too: a loosening is no wording.
    expect(needsAcknowledgement(reasonsOf(bugs, relaxed))).toBe(true);
  });

  it('names the protected branch when it changes', () => {
    const main = board('mainline');
    const draft = clone(main);
    const branch = Object.values(draft.parts).find((part) => part.guard);
    if (!branch?.guard) throw new Error('the template protects nothing');
    branch.guard = { ...branch.guard, base: 'otra' };
    expect(reasonsOf(main, draft)).toEqual([
      { kind: 'change', change: expect.objectContaining({ kind: 'guard', partName: branch.name }) },
      { kind: 'lines', count: 1 },
    ]);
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
      skipped: [],
    });
  });

  it('says nobody when nobody does or approves', () => {
    expect(routeSum(steps(['any', 'none'], ['any', 'any']))).toEqual({
      steps: 2,
      does: [],
      approves: [],
      lastOnly: false,
      skipped: [],
    });
  });

  it('says one step, and every step when all are the person’s', () => {
    expect(routeSum(steps(['you', 'you']))).toEqual({
      steps: 1,
      does: [1],
      approves: [1],
      lastOnly: true,
      skipped: [],
    });
    expect(routeSum(steps(['you', 'you'], ['you', 'you']))).toEqual({
      steps: 2,
      does: [1, 2],
      approves: [1, 2],
      lastOnly: false,
      skipped: [],
    });
  });

  it('counts the steps of a real template as it has them', () => {
    const bugs = board('bugs');
    expect(routeSum(bugs)).toMatchObject({ steps: 2, does: [], approves: [1, 2] });
  });
});

// The rule has no exceptions: words decide too (which choice a lead reads, what an agent follows).
describe('approvalReasons: every change to a board in use needs the tick', () => {
  const live = errores();
  const edit = (change: (draft: BoardDefinition) => void): BoardDefinition => {
    const draft = clone(live);
    change(draft);
    return draft;
  };
  const step = (draft: BoardDefinition, id: string) => {
    const found = draft.steps.find((s) => s.id === id);
    if (!found) throw new Error(`no step ${id}`);
    return found;
  };

  // The way past a review that a draft had with nothing said: a lead reads a choice by its id, people
  // and agents fill it by its name.
  it('asks the tick when the names of two choices, two fields or two steps are swapped', () => {
    const swapped = (list: Array<{ name: string } | undefined>) => {
      const [a, b] = list;
      if (!a || !b) throw new Error('the board changed');
      [a.name, b.name] = [b.name, a.name];
    };
    const reports = board('bug-reports');
    const part = Object.values(reports.parts).find(({ options }) => options.length > 1);
    const [from, to] = part?.options ?? [];
    const choices = clone(reports);
    swapped(choices.parts[part?.id ?? '']?.options ?? []);
    expect(reasonsOf(reports, choices)).toContainEqual({
      kind: 'change',
      change: expect.objectContaining({
        kind: 'option_renamed',
        from: from?.name,
        to: to?.name,
      }),
    });
    const fields = edit((d) => swapped(Object.values(d.parts)));
    const steps = edit((d) => swapped(d.steps));
    expect(needsAcknowledgement(reasonsOf(reports, choices))).toBe(true);
    for (const draft of [fields, steps])
      expect(needsAcknowledgement(reasonsOf(live, draft))).toBe(true);
  });

  it.each<[string, (d: BoardDefinition) => void]>([
    [
      'the board’s name',
      (d) => {
        d.name = 'Fallos';
      },
    ],
    [
      'what an item is called',
      (d) => {
        d.item = 'Fallo';
      },
    ],
    [
      'the board’s text',
      (d) => {
        d.about = 'Otro texto';
      },
    ],
    [
      'the idle text',
      (d) => {
        d.idle = 'Nada';
      },
    ],
    [
      'a step’s instructions',
      (d) => {
        step(d, 'sfix').instructions.take = 'Otra';
      },
    ],
    [
      'the hint of a step’s note',
      (d) => {
        step(d, 'sfix').note.hint = 'otra pista';
      },
    ],
    ['a field’s hint', (d) => void Object.assign(d.parts.fcat ?? {}, { hint: 'otra' })],
    ['a sample', (d) => void d.samples.push('otro ejemplo')],
  ])('asks the tick for %s: words are what agents follow', (_what, change) => {
    expect(needsAcknowledgement(reasonsOf(live, edit(change)))).toBe(true);
  });

  it.each<[string, (d: BoardDefinition) => void]>([
    [
      'relay turned on or off',
      (d) => {
        d.relay = !d.relay;
      },
    ],
    [
      'discard by anyone',
      (d) => {
        d.drop = { ...d.drop, by: 'anyone' };
      },
    ],
    [
      'an agent may drop',
      (d) => {
        step(d, 'sfill').doerMayDrop = true;
      },
    ],
    [
      'a handoff part removed',
      (d) => {
        step(d, 'sfix').hand = [];
      },
    ],
    [
      'always becomes optional',
      (d) => {
        const hand = step(d, 'sfix').hand[0];
        if (hand) hand.req = 'no';
      },
    ],
    [
      'a wait removed',
      (d) => {
        step(d, 'sfix').waits = [];
      },
    ],
    [
      'the cap',
      (d) => {
        d.cap = { on: true, n: 3 };
      },
    ],
    ['a new field on the form', (d) => void d.form.push({ ref: 'fcat', required: false })],
    [
      'the analysis mapping',
      (d) => {
        d.analysis = { area: 'fcat' };
      },
    ],
    [
      'the list',
      (d) => {
        d.list = { as: 'table' };
      },
    ],
    [
      'where a step is sent back',
      (d) => {
        step(d, 'sfix').back = 'sfill';
      },
    ],
  ])('asks the tick for %s', (_what, change) => {
    const reasons = reasonsOf(live, edit(change));
    expect(needsAcknowledgement(reasons)).toBe(true);
  });

  it('says a lead, which sends items past a review, and what it skips', () => {
    const led = edit((d) => {
      step(d, 'sfill').lead = { to: 'sfix', when: { part: 'fcat', value: 'cgame' } };
    });
    const changes = changePlan(live, led);
    expect(changes).toContainEqual(
      expect.objectContaining({ kind: 'lead', step: 'sfill', on: true, to: 'Arreglar' }),
    );
    const lead = changes.find((c) => c.kind === 'lead');
    expect(lead && 'skips' in lead ? lead.skips : []).toEqual([]);
    // Straight to Hecho from the first step skips the person's review of Arreglar.
    const past = edit((d) => {
      step(d, 'sfill').lead = { to: 'done', when: { part: 'fcat', value: 'cgame' } };
    });
    const skipped = changePlan(live, past).find((c) => c.kind === 'lead');
    expect(skipped && 'skips' in skipped ? skipped.skips : []).toEqual(['Arreglar']);
    expect(needsAcknowledgement(reasonsOf(live, past))).toBe(true);
  });

  it('says a new way out of a step, and the review it skips', () => {
    const wayed = edit((d) => {
      step(d, 'sfill').ways = ['done'];
    });
    const way = changePlan(live, wayed).find((c) => c.kind === 'step_ways');
    expect(way && 'skips' in way ? way.skips : []).toEqual(['Arreglar']);
    expect(needsAcknowledgement(reasonsOf(live, wayed))).toBe(true);
  });

  it('says a branch that stops being protected, however it stops', () => {
    const removed = edit((d) => void delete d.parts.fbranch);
    const unused = edit((d) => {
      d.anytime = d.anytime.filter((ref) => ref !== 'fbranch');
    });
    const unguarded = edit((d) => void delete d.parts.fbranch?.guard);
    for (const draft of [removed, unused, unguarded]) {
      expect(changePlan(live, draft)).toContainEqual(
        expect.objectContaining({ kind: 'guard', partName: 'Rama', push: null }),
      );
      expect(needsAcknowledgement(reasonsOf(live, draft))).toBe(true);
    }
  });

  it('says the commit a guard checks loosened', () => {
    const withCommit = clone(live);
    const branch = withCommit.parts.fbranch;
    if (branch?.guard) branch.guard.commit = 'frepo';
    const loosened = clone(withCommit);
    const part = loosened.parts.fbranch;
    if (part?.guard) delete part.guard.commit;
    expect(needsAcknowledgement(reasonsOf(withCommit, loosened))).toBe(true);
  });

  it('counts what the plan holds: frozen and waiting items, with numbers', () => {
    const draft = clone(live);
    const sfill = step(draft, 'sfill');
    sfill.waits = ['parts'];
    const reasons = reasonsOf(live, draft, [
      { id: 'E-1', state: stateOf({ step: 'sfill', phase: 'doing' }), openParts: 2 },
    ]);
    expect(reasons).toContainEqual(expect.objectContaining({ kind: 'waiting', items: 1 }));
  });
});

describe('approvalReasons: a new board', () => {
  it('asks the tick when it guards a branch', () => {
    const reasons = reasonsOf(null, errores());
    expect(reasons).toContainEqual(expect.objectContaining({ kind: 'new_guard' }));
  });

  it('asks the tick when a way skips a step someone reviews', () => {
    const def = errores();
    delete def.parts.fbranch;
    def.anytime = def.anytime.filter((ref) => ref !== 'fbranch');
    expect(needsAcknowledgement(reasonsOf(null, def))).toBe(false);
    const first = def.steps[0];
    if (first) first.ways = ['done'];
    expect(reasonsOf(null, def)).toContainEqual(expect.objectContaining({ kind: 'new_skip' }));
  });
});
