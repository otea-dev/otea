import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { counted } from '../core/pending.ts';
import { selectEvents, updateItemState } from '../store/queries.ts';
import { declareAssistant } from './assistant.ts';
import { answerAssistantTap, sayWithSendBack } from './conversation-act.ts';
import { createItem, getItem } from './items.ts';
import { claimItem } from './leases.ts';
import { handoffItem } from './next.ts';
import { pendingOf } from './pending.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const quill = { kind: 'agent' as const, name: 'quill' };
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

  // Review of #688: a tap on a card that went stale tells the person, in their words, that the item
  // already moved: never a raw state name, and nothing is done.
  describe('a card that went stale', () => {
    const refusal = (tap: () => unknown) => {
      try {
        tap();
      } catch (error) {
        return error as { message: string; details?: { kind?: string; item?: string } };
      }
      throw new Error('the tap was not refused');
    };

    it('is refused with the item that moved, never a raw state name, and moves nothing', () => {
      const card = ask();
      updateItemState(project.db, id, 'srec', now());

      const refused = refusal(() => answerAssistantTap(project, card.id, { option: 1 }, now));

      expect(refused.details).toMatchObject({ kind: 'card_moved', item: id });
      expect(refused.message).not.toMatch(/sdig|sdecide|srec/);
      expect(getItem(project, id).state).toBe('srec');
    });

    it('does not act when the item left the step and came back to it: the card is of the earlier visit', () => {
      const card = ask();
      handoffItem(
        project,
        { id, actor: you, channel: 'ui', way: 'Investigar', reason: 'again' },
        now,
      );
      claimItem(project, { id, actor: quill }, now);
      handoffItem(project, { id, actor: quill, channel: 'cli' }, now);
      expect(getItem(project, id).state).toBe('sdecide');

      const refused = refusal(() => answerAssistantTap(project, card.id, { option: 1 }, now));

      expect(refused.details).toMatchObject({ kind: 'card_moved', item: id });
      expect(getItem(project, id).state).toBe('sdecide');
    });
  });

  it('returns it though an agent still holds a lease on it, and the lease goes', () => {
    const card = ask();
    project.db
      .prepare('UPDATE items SET lease_holder = ?, lease_expires_at = ? WHERE id = ?')
      .run('quill', new Date(T0 + 3_600_000).toISOString(), id);

    answerAssistantTap(project, card.id, { option: 1 }, now);

    const item = getItem(project, id);
    expect(item.state).toBe('sdig');
    expect(item.lease).toBeNull();
  });

  it('is refused for a step the item does not go back to, and says which it does', () => {
    expect(() => ask('Registrar')).toThrow(/only to "Investigar"/);
  });

  it('is refused for an item that is not at a step of the person’s own', () => {
    updateItemState(project.db, id, 'sdig', now());

    expect(() => ask()).toThrow(/not at a step of the person's own/);
  });
});
