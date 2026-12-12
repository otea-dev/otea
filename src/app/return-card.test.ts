import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { counted } from '../core/pending.ts';
import { selectEvents, updateItemState } from '../store/queries.ts';
import { declareAssistant } from './assistant.ts';
import { answerAssistantTap, sayWithSendBack } from './conversation-act.ts';
import { createItem, getItem } from './items.ts';
import { pendingOf } from './pending.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const T0 = Date.parse('2026-12-03T10:00:00.000Z');
let tick = 0;
const now = () => new Date(T0 + 1000 * ++tick).toISOString();

// A board with a step of the person's own, which lets them take the item back to the step of an agent
// before it (as Decidir does on a board that keeps one).
const withPersonStep = () => {
  const def = creatures();
  def.steps = [
    step('sdig', 'Investigar', { reviewer: 'none' }),
    step('sdecide', 'Decidir', { doer: 'you', reviewer: 'none', ways: ['sdig'] }),
    step('srec', 'Registrar', { reviewer: 'none' }),
  ];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};

// Field report 2, point 5: the assistant could not propose re-routing an item that sits in a step of
// the person's (DEC-2 at Decidir): `ask` is only for a step on a board, `--drop` only for what waits
// for their review. A card that returns it to an earlier step of an agent, with a reason, asks for
// one tap; nothing moves until they tap, and the card is that item's decision, counted once.
describe('the assistant asks the person to return an item from a step of their own', () => {
  let project: Project;
  let id: string;

  const ask = (to = 'Investigar', note = 'Faltan fuentes: investiga otra vez.') =>
    sayWithSendBack(
      project,
      {
        agent: 'sol',
        text: `¿Devuelvo ${id} a ${to}?`,
        options: ['Devolver', 'No'],
        action: { kind: 'return', item: id, note, to },
      },
      now,
    ).message;

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, withPersonStep(), 'bcri', now);
    project = projectOf('/nowhere', ctx);
    id = createItem(
      project,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    ).id;
    updateItemState(project.db, id, 'sdecide', now());
    declareAssistant(project.db, 'sol', now);
  });

  afterEach(() => project.db.close());

  it('asks and moves nothing, naming the step it would go back to and the round it was asked in', () => {
    const card = ask();

    expect(card.action).toMatchObject({
      kind: 'return',
      item: id,
      to: 'Investigar',
      note: 'Faltan fuentes: investiga otra vez.',
    });
    expect(card.options[0]).toMatch(/devolver/i);
    expect(getItem(project, id).state).toBe('sdecide');
  });

  it('counts once: the card is the item’s own decision, shown on its row', () => {
    const before = counted(pendingOf(project, now).entries).length;

    ask();

    const pending = pendingOf(project, now);
    expect(counted(pending.entries)).toHaveLength(before);
    expect(pending.entries).toContainEqual(
      expect.objectContaining({ kind: 'assistant', about: id, card: 'return' }),
    );
  });

  it('returns the item as the person, with the drafted note, when they tap the first option', () => {
    const card = ask();

    answerAssistantTap(project, card.id, { option: 1 }, now);

    expect(getItem(project, id).state).toBe('sdig');
    const moved = selectEvents(project.db, id).findLast(({ type }) => type === 'transitioned');
    expect(moved?.actor).toEqual(you);
    expect(JSON.stringify(moved?.data)).toContain('Faltan fuentes');
  });

  it('leaves the item where it is when they tap the other option', () => {
    const card = ask();

    answerAssistantTap(project, card.id, { option: 2 }, now);

    expect(getItem(project, id).state).toBe('sdecide');
  });

  it('is refused for a step the item does not go back to, and says which it does', () => {
    expect(() => ask('Registrar')).toThrow(/only to "Investigar"/);
  });

  it('is refused for an item that is not at a step of the person’s own', () => {
    updateItemState(project.db, id, 'sdig', now());

    expect(() => ask()).toThrow(/not at a step of the person's own/);
  });
});
