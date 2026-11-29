import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatItemWithEvents } from '../cli/format.ts';
import type { Actor } from '../core/item.ts';
import type { EventRecord } from '../store/queries.ts';
import { addCollection } from './collections.ts';
import type { Context } from './context.ts';
import { createItem, getItem, showItem } from './items.ts';
import { memoryContext, REVIEWS } from './testing.ts';
import { waitingOnOf } from './waiting-mark.ts';
import { clearWaitingOn, setWaitingOn } from './waiting-on.ts';

// D-2e8543 (real-n2): the person asked a teammate, so the item waits on them, not for the person.

const you: Actor = { kind: 'human', name: 'human' };
const kiln: Actor = { kind: 'agent', name: 'kiln' };
const T0 = '2026-11-26T10:00:00.000Z';
const T1 = '2026-11-26T10:30:00.000Z';
const T2 = '2026-11-26T11:00:00.000Z';
const at = (time: string) => () => time;

describe('an item the person marked as waiting on someone else', () => {
  let ctx: Context;
  const mark = (who: string, actor: Actor = you, id = 'REVIEWS-1') =>
    setWaitingOn(ctx, { id, who, actor, channel: 'ui' }, at(T1));

  beforeEach(() => {
    ctx = memoryContext(REVIEWS);
    addCollection(ctx, { name: 'reviews', preset: 'reviews' });
    createItem(ctx, { collection: 'reviews', title: 'CSS review', actor: kiln }, at(T0));
  });

  afterEach(() => ctx.db.close());

  it('says who and since when, and is the person’s turn again once cleared', () => {
    expect(mark('  Mara   (infra) ')).toMatchObject({
      turn: 'human',
      waitingOn: { who: 'Mara (infra)', at: T1 },
    });
    expect(getItem(ctx, 'REVIEWS-1', at(T2)).waitingOn).toEqual({ who: 'Mara (infra)', at: T1 });
    const cleared = clearWaitingOn(ctx, { id: 'REVIEWS-1', actor: you, channel: 'ui' }, at(T2));
    expect(cleared.waitingOn).toBeUndefined();
    expect(cleared.turn).toBe('human');
  });

  it('is said to agents in otea show, so the assistant does not remind the person of it', () => {
    mark('Mara');
    const view = showItem(ctx, 'REVIEWS-1', { actor: you, channel: 'ui' }, at(T2));
    const text = formatItemWithEvents(view);
    expect(text).toContain('waiting on Mara since');
    expect(text).toContain('do not remind them');
    expect(text).toContain('the person marked it as waiting on Mara');
  });

  it('can be marked again for someone else, and the last mark is the one shown', () => {
    mark('Mara');
    expect(mark('Dev').waitingOn?.who).toBe('Dev');
  });

  it('ends on its own when the item moves: the new state is nobody’s mark', () => {
    mark('Mara');
    const mine = (type: string, data: Record<string, unknown>, id: number): EventRecord => ({
      id,
      itemId: 'REVIEWS-1',
      type,
      actor: you,
      at: T1,
      data,
    });
    const events = getItem(ctx, 'REVIEWS-1', at(T2)).events;
    expect(waitingOnOf(events)).toEqual({ who: 'Mara', at: T1 });
    // The item moved on after it: the new state is nobody's wait.
    expect(waitingOnOf([...events, mine('transitioned', { to: 'closed' }, 99)])).toBeUndefined();
  });

  it('is only the person’s to mark, and only on an item that waits for them', () => {
    expect(() => mark('Mara', kiln)).toThrow(/only the person/);
    expect(() => mark('   ')).toThrow(/Say who/);
    expect(() => mark('x'.repeat(81))).toThrow(/Say who/);
    expect(() =>
      clearWaitingOn(ctx, { id: 'REVIEWS-1', actor: you, channel: 'ui' }, at(T2)),
    ).toThrow(/not waiting on anyone/);
  });
});
