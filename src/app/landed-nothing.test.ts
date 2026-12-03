import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { updateItemState } from '../store/queries.ts';
import { createItem, getItem } from './items.ts';
import { claimItem } from './leases.ts';
import { handoffItem } from './next.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const quill = { kind: 'agent' as const, name: 'quill' };
const T0 = Date.parse('2026-12-03T10:00:00.000Z');

// Round rc13 (D-005dba, u7): an agent moved «Botón azul» from Integrar to Hecho with no branch and no
// commit, and the person, who had approved a blue button on a screenshot, read Hecho as «it is on
// main». Otea does not make the claim for it: closing at a board's land step with nothing named to
// land says in its own answer that nothing landed in the base.

// A board that protects main, with a land step after the person's review.
const code = () => {
  const def = creatures();
  def.parts.fbranch = {
    id: 'fbranch',
    name: 'Rama',
    kind: 'branch',
    hint: '',
    options: [],
    guard: { push: ['sland'], base: 'main' },
  };
  def.steps = [
    step('sdo', 'Hacer'),
    step('sland', 'Integrar', {
      reviewer: 'none',
      hand: [{ ref: 'fbranch', req: 'no', fresh: false }],
    }),
  ];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};

describe('closing at the land step', () => {
  let project: Project;
  let tick = 0;
  const now = () => new Date(T0 + 1000 * ++tick).toISOString();
  const landed = (fields: Record<string, string> = {}) => {
    const { id } = createItem(
      project,
      {
        collection: 'Criaturas',
        title: 'Botón azul',
        fields: { fdesc: 'Lenta', ...fields },
        actor: you,
      },
      now,
    );
    updateItemState(project.db, id, 'sland', now());
    claimItem(project, { id, actor: quill }, now);
    return { id, result: handoffItem(project, { id, actor: quill, channel: 'cli' }, now) };
  };

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, code(), 'bcri', now);
    project = projectOf('/nowhere', ctx);
  });
  afterEach(() => project.db.close());

  it('says that nothing landed in the base when the item names no branch', () => {
    const { id, result } = landed();

    expect(getItem(project, id).turn).toBe('none');
    expect(result.text).toMatch(/Nothing landed in main/);
    expect(result.text).toContain(`${id} names no branch`);
  });

  it('says nothing of the kind when a branch is named: the handoff checks that one', () => {
    const { result } = landed({ fbranch: 'diseno/azul' });

    expect(result.text).not.toMatch(/Nothing landed/);
  });
});
