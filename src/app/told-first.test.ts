import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { saveProfile, updateItemState } from '../store/queries.ts';
import { declareAssistant } from './assistant.ts';
import { escalateToAssistant } from './escalate.ts';
import { createItem, getItem } from './items.ts';
import { claimItem } from './leases.ts';
import { handoffItem } from './next.ts';
import { pendingOf } from './pending.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const quill = { kind: 'agent' as const, name: 'quill' };
const T0 = Date.parse('2026-12-01T10:00:00.000Z');

const landing = () => {
  const def = creatures();
  def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};

// Field report 2, point 1: what agents escalated about an item is settled when the item lands or is
// dropped (it stayed in `pending` until dismissed by hand). What the assistant told the person
// before a wait returned a signal is settled only by an act of its bound session that succeeded and
// read it first: tests/told-first through the CLI are in src/cli/session-bound.test.ts.
describe('what agents escalated about an item that landed or was dropped', () => {
  let project: Project;
  let tick = 0;
  const now = () => new Date(T0 + 1000 * ++tick).toISOString();
  const made = (title: string) => {
    const { id } = createItem(
      project,
      { collection: 'Criaturas', title, fields: { fdesc: 'Lenta' }, actor: you },
      now,
    );
    updateItemState(project.db, id, 'sland', now());
    return id;
  };
  const land = (id: string) => {
    claimItem(project, { id, actor: quill }, now);
    handoffItem(project, { id, actor: quill, channel: 'cli' }, now);
    expect(getItem(project, id).turn).toBe('none');
  };

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, landing(), 'bcri', now);
    project = projectOf('/nowhere', ctx);
    declareAssistant(project.db, 'sol', now);
    // quill is a known agent: what it escalates counts for the person.
    saveProfile(
      project.db,
      'quill',
      { harness: 'claude-code', model: 'm', effort: 'high' },
      { at: now(), channel: 'cli', confirmed: true },
    );
  });

  afterEach(() => project.db.close());

  const escalate = (id: string) =>
    escalateToAssistant(project, { agent: 'quill', about: id, text: 'It needs a decision' }, now);

  it('settles an escalation about an item when it lands, so it is no longer pending', () => {
    const id = made('Add the price');
    escalate(id);
    const asked = () =>
      pendingOf(project, now).entries.filter((entry) => entry.kind === 'escalation');
    // Long enough for the person to be shown it without the assistant's help.
    const late = () => new Date(T0 + 3 * 60 * 60_000).toISOString();
    expect(pendingOf(project, late).entries.some((entry) => entry.kind === 'escalation')).toBe(
      true,
    );

    land(id);

    expect(asked()).toEqual([]);
    expect(pendingOf(project, late).entries.some((entry) => entry.kind === 'escalation')).toBe(
      false,
    );
  });
});
