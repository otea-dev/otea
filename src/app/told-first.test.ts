import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { saveProfile, updateItemState } from '../store/queries.ts';
import {
  ackAssistantReturns,
  assistantWake,
  declareAssistant,
  startAssistantWait,
} from './assistant.ts';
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

// Field report 2, point 1: `otea say … --links PIE-1` ran at 23:10:09, the wait first took the
// ready_for_review signal of PIE-1 after that and returned it twice (a notice the assistant had
// already told the person about). Telling the person BEFORE the wait returned acked nothing.
describe('the assistant told the person before its wait returned the signal', () => {
  let project: Project;
  let tick = 0;
  const now = () => new Date(T0 + 1000 * ++tick).toISOString();
  const wake = () => assistantWake(project, startAssistantWait(now), now);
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

  it('does not return a review notice for an item the act already named, taken or not', () => {
    const id = made('Add the price');
    land(id);
    // The act names the item before any wait took the signal.
    ackAssistantReturns(project.db, 'sol', now, [id]);

    expect(wake()).toBeUndefined();
  });

  it('settles every open signal about the item it named, and no other item', () => {
    const [one, two] = ['One', 'Two'].map(made) as [string, string];
    land(one);
    land(two);

    ackAssistantReturns(project.db, 'sol', now, [one]);

    const woke = wake();
    expect(woke?.kind).toBe('landed');
    expect(woke?.items).toEqual([two]);
  });

  it('settles an escalation the act named, and still hears a new one afterwards', () => {
    const id = made('Add the price');
    escalate(id);
    ackAssistantReturns(project.db, 'sol', now, [id]);
    expect(wake()).toBeUndefined();

    escalateToAssistant(project, { agent: 'quill', about: id, text: 'A second doubt' }, now);

    expect(wake()).toMatchObject({ kind: 'escalation', ref: id });
  });

  it('leaves an escalation about another item open', () => {
    const [one, two] = ['One', 'Two'].map(made) as [string, string];
    escalate(two);

    ackAssistantReturns(project.db, 'sol', now, [one]);

    expect(wake()).toMatchObject({ kind: 'escalation', ref: two });
  });

  it('a signal created after the act still arrives', () => {
    const id = made('Add the price');
    ackAssistantReturns(project.db, 'sol', now, [id]);

    land(id);

    expect(wake()).toMatchObject({ kind: 'landed', ref: id });
  });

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
