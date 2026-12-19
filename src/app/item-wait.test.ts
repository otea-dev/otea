import { describe, expect, it } from 'vitest';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { updateItemState } from '../store/queries.ts';
import { itemWake } from './item-wait.ts';
import { createItem, getItem } from './items.ts';
import { claimItem } from './leases.ts';
import { memoryContext, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const agent = (name: string) => ({ kind: 'agent' as const, name });
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 19, 9, 0, tick++)).toISOString();

// Two approved items on the land step of one base: one agent lands at a time, in the person's order
// (land-order.ts). The agent that waits for the second is not woken for it before its turn: a wake
// to «land it» that the claim would refuse is the empty wake that costs a turn for nothing.
function landing() {
  const ctx = memoryContext();
  const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
  publishAs(ctx, def, 'bcam', now);
  const approved = (title: string) => {
    const { id } = createItem(
      ctx,
      { collection: def.name, title, fields: { want: 'x', branch: `cambio/${title}` }, actor: you },
      now,
    );
    updateItemState(ctx.db, id, 'land', now());
    return id;
  };
  return { ctx, approved };
}

describe('an approval that waits for another item to land', () => {
  it('does not wake the agent until its turn to land, and then holds it for it', () => {
    const { ctx, approved } = landing();
    const first = approved('first');
    const second = approved('second');
    // The first is being landed by another agent: it holds the base.
    claimItem(ctx, { id: first, actor: agent('claude-b') }, now);
    const claims: string[] = [];
    const take = () => {
      claims.push(second);
      claimItem(ctx, { id: second, actor: agent('quill') }, now);
    };

    expect(itemWake(ctx, 'quill', second, take, undefined, now)).toBeUndefined();
    expect(claims).toEqual([]);

    // Its landing is done: the base is free, the second is the agent's turn.
    updateItemState(ctx.db, first, 'done', now());
    const woke = itemWake(ctx, 'quill', second, take, undefined, now);

    expect(woke?.kind).toBe('approved');
    expect(woke?.held).toBe(true);
    expect(woke?.text).toContain(`${second} was approved`);
    expect(woke?.text).toContain('Landing it is yours: you hold it.');
    expect(getItem(ctx, second, now).lease?.holder).toBe('quill');
  });

  it('says another agent has it when the claim that follows the wake loses the race', () => {
    const { ctx, approved } = landing();
    const only = approved('only');
    const take = () => {
      // Another agent claimed between the look and the claim.
      claimItem(ctx, { id: only, actor: agent('claude-b') }, now);
      claimItem(ctx, { id: only, actor: agent('quill') }, now);
    };

    const woke = itemWake(ctx, 'quill', only, take, undefined, now);

    expect(woke?.kind).toBe('taken');
    expect(woke?.text).toContain(`${only} is held by claude-b now: it is no longer yours.`);
    expect(getItem(ctx, only, now).lease?.holder).toBe('claude-b');
  });
});
