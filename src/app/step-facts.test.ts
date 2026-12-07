import { beforeEach, describe, expect, it } from 'vitest';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import type { Actor } from '../core/item.ts';
import { appendEvent, updateItemState } from '../store/queries.ts';
import type { Context } from './context.ts';
import { createItem, getItem } from './items.ts';
import { liveBoardOf } from './next.ts';
import { stepFactsOf } from './step-facts.ts';
import { memoryContext, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 19, 9, 0, tick++)).toISOString();

// U1 (field study 4): approved was read as done, and an item that came back to its step because it
// conflicted with another that landed first said nothing of why. The facts the cards read.
describe('what a card says of an approved item', () => {
  let ctx: Context;
  let id: string;

  beforeEach(() => {
    ctx = memoryContext();
    const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bcam', now);
    id = createItem(
      ctx,
      {
        collection: def.name,
        title: 'Regar',
        fields: { want: 'x', branch: 'cambio/regar' },
        actor: you,
      },
      now,
    ).id;
  });

  const facts = () => {
    const item = getItem(ctx, id, now);
    const def = liveBoardOf(ctx, item.collection)?.def;
    return stepFactsOf(def, item, item.events);
  };
  const move = (from: string, to: string, actor: Actor = quill, reason?: string) => {
    updateItemState(ctx.db, id, to, now());
    appendEvent(ctx.db, {
      itemId: id,
      type: 'transitioned',
      actor,
      at: now(),
      data: { from, to, ...(reason === undefined ? {} : { reason }) },
    });
  };

  it('says it is landing while an agent has yet to merge what you approved', () => {
    move('doit__review', 'land', you);

    expect(facts()).toEqual({ landing: true });
  });

  it('says it came back, and why, once an agent took it back from landing', () => {
    move('doit__review', 'land', you);
    move('land', 'doit', quill, 'main moved: src/server.ts conflicts with CAM-2');

    expect(facts()).toEqual({
      bounced: expect.objectContaining({
        by: 'quill',
        reason: 'main moved: src/server.ts conflicts with CAM-2',
      }),
    });
  });

  // rc18 t05 F5/F2: the person approved «red», the assistant rewrote the request to «blue» (the item
  // was edited, the code was not), and the card kept «approved» with words they never approved; when
  // an agent then took it back, the history said it conflicted.
  const rewrite = (title: string, actor: Actor = quill) => {
    const item = getItem(ctx, id, now);
    appendEvent(ctx.db, {
      itemId: id,
      type: 'updated',
      actor,
      at: now(),
      data: { changes: { title: { from: item.title, to: title } } },
    });
  };

  it('says what the person approved is the earlier request once an agent rewrote it', () => {
    move('doit__review', 'land', you);
    expect(facts().changedAfterApproval).toBeUndefined();

    rewrite('Regar azul');

    expect(facts()).toMatchObject({ landing: true, changedAfterApproval: { by: 'quill' } });
  });

  it('says it came back because the request changed, not for a conflict', () => {
    move('doit__review', 'land', you);
    rewrite('Regar azul');
    move('land', 'doit', quill, 'La persona cambió de opinión');

    expect(facts().bounced).toMatchObject({ cause: 'request' });
  });

  it('says a return with nothing else behind it (a rebuild) only returned, never a conflict', () => {
    move('doit__review', 'land', you);
    move('land', 'doit', quill, 'rebuilt on the new base');

    expect(facts().bounced).toMatchObject({ cause: 'returned' });
  });

  it('says nothing of a fresh item, or once it was handed in again', () => {
    expect(facts()).toEqual({});

    move('doit__review', 'land', you);
    move('land', 'doit', quill, 'rebuilt on the new base');
    move('doit', 'doit__review', quill);
    expect(facts()).toEqual({});
  });
});
