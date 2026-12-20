import { describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { FULL_LOOK_MS, itemLooker, itemWake, TIMED_LOOK_MS } from './item-wait.ts';
import { createItem } from './items.ts';
import { claimItem } from './leases.ts';
import { handoffItem, sendBackItem } from './next.ts';
import { memoryContext, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const ana = { kind: 'agent' as const, name: 'ana' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 19, 9, 0, tick++)).toISOString();

// A wait of hours looks at its item every second at most, and judges it (the costly read of every
// event, its board and its queue) only when something it reads moved, something timed may be due, or
// a minute passed. An answer is still heard at once: it is a write on the item.
function waiting() {
  const ctx = memoryContext();
  const def = creatures();
  def.name = 'Texto';
  def.steps = [step('sdo', 'Hacer')];
  def.form = [{ ref: 'fdesc', required: true }];
  publishAs(ctx, def, 'btex', now);
  const made = (title: string) => {
    const { id } = createItem(
      ctx,
      { collection: 'Texto', title, fields: { fdesc: 'x' }, actor: you },
      now,
    );
    return id;
  };
  const id = made('Words');
  claimItem(ctx, { id, actor: ana }, now);
  handoffItem(ctx, { id, actor: ana, channel: 'cli' }, now);
  let clock = 0;
  const taken: string[] = [];
  const looker = itemLooker(
    ctx,
    'ana',
    id,
    () =>
      itemWake(
        ctx,
        'ana',
        id,
        () => {
          taken.push(id);
          claimItem(ctx, { id, actor: ana }, now);
        },
        undefined,
        now,
      ),
    () => clock,
  );
  return {
    ctx,
    id,
    made,
    looker,
    taken,
    later: (ms: number) => {
      clock += ms;
    },
  };
}

describe('a wait for one item that looks cheaply', () => {
  it('judges once while the item waits for the person, whatever else is written in the project', () => {
    const { ctx, made, looker, later } = waiting();

    for (let each = 0; each < 20; each++) {
      expect(looker.look()).toBeUndefined();
      later(1000);
      // Another item is made, claimed and handed off: writes that are no news of this one.
      const other = made(`Other ${each}`);
      claimItem(ctx, { id: other, actor: { kind: 'agent', name: 'bea' } }, now);
    }

    // The first look, and the net of a minute (20 looks span 20 seconds: no second one).
    expect(looker.looks).toBe(1);
    // Nothing timed is due while it waits for the person: a look every minute, not every second.
    expect(looker.recheckMs()).toBe(FULL_LOOK_MS);
  });

  it('judges again once a minute, as a net', () => {
    const { looker, later } = waiting();
    expect(looker.look()).toBeUndefined();
    later(FULL_LOOK_MS - 1);
    expect(looker.look()).toBeUndefined();
    expect(looker.looks).toBe(1);

    later(2);
    expect(looker.look()).toBeUndefined();

    expect(looker.looks).toBe(2);
  });

  it('hears the person’s answer on the very next look, a write on the item', () => {
    const { ctx, id, looker, taken } = waiting();
    expect(looker.look()).toBeUndefined();
    expect(looker.look()).toBeUndefined();
    expect(looker.looks).toBe(1);

    sendBackItem(ctx, { id, actor: you, channel: 'ui', reason: 'make it blue' }, now);
    const woke = looker.look();

    expect(woke?.kind).toBe('sent_back');
    expect(woke?.text).toContain('make it blue');
    expect(taken).toEqual([id]);
    expect(looker.looks).toBe(2);
  });

  it('looks every time while the item is the agent’s to do and another holds it: time alone may change it', () => {
    const { ctx, id } = waiting();
    sendBackItem(ctx, { id, actor: you, channel: 'ui', reason: 'again' }, now);
    // Held by another agent: a lease that runs out, a session that ends, change it with no write.
    claimItem(ctx, { id, actor: { kind: 'agent', name: 'bea' } }, now);
    let judged = 0;
    const looker = itemLooker(ctx, 'ana', id, () => {
      judged++;
      return undefined;
    });

    looker.look();
    looker.look();
    looker.look();

    expect(judged).toBe(3);
    expect(looker.recheckMs()).toBe(TIMED_LOOK_MS);
  });
});
