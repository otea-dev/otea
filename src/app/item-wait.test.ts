import { describe, expect, it } from 'vitest';
import { stateOf } from '../core/board/engine.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { creatures, step } from '../core/board/testing.ts';
import { OteaError } from '../core/errors.ts';
import { keepPickupsOf, selectPickups } from '../store/assistant.ts';
import { updateItemState } from '../store/queries.ts';
import { itemWake, stillWaiting } from './item-wait.ts';
import { createItem, getItem, landMove, workflowOf } from './items.ts';
import { claimItem, releaseItem } from './leases.ts';
import { approveItem, handoffItem } from './next.ts';
import { leaveNote } from './notes.ts';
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

// What a wake says is true of what happened: «approved by the person» only when the person approved.
describe('what the wake says of what happened', () => {
  const ana = agent('ana');
  // An agent that holds an item, with a note of the person's on it, is told the person's words.
  it('says the person’s open notes to an agent that holds the item, not only that it holds it', () => {
    const ctx = memoryContext();
    const motor = creatures();
    motor.name = 'Motor';
    motor.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
    motor.form = [{ ref: 'fdesc', required: true }];
    publishAs(ctx, motor, 'bmot', now);
    const { id } = createItem(
      ctx,
      { collection: 'Motor', title: 'Camera', fields: { fdesc: 'x' }, actor: you },
      now,
    );
    claimItem(ctx, { id, actor: ana }, now);
    leaveNote(ctx, { id, text: 'use 4400\nnot 4300', actor: you, channel: 'ui' }, now);

    const woke = itemWake(ctx, 'ana', id, () => undefined, undefined, now);

    expect(woke?.kind).toBe('yours');
    expect(woke?.text).toContain('They said: "use 4400\n  not 4300"');
  });

  const bea = agent('bea');
  // Motor: a step the person reviews, then a step an agent lands (no review). Texto: one reviewed step.
  const boards = () => {
    const ctx = memoryContext();
    const motor = creatures();
    motor.name = 'Motor';
    motor.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
    motor.form = [{ ref: 'fdesc', required: true }];
    const texto = creatures();
    texto.name = 'Texto';
    texto.steps = [step('sdo', 'Hacer')];
    texto.form = [{ ref: 'fdesc', required: true }];
    publishAs(ctx, motor, 'bmot', now);
    publishAs(ctx, texto, 'btex', now);
    const handedIn = (collection: string) => {
      const { id } = createItem(
        ctx,
        { collection, title: 'Camera', fields: { fdesc: 'x' }, actor: you },
        now,
      );
      claimItem(ctx, { id, actor: ana }, now);
      handoffItem(ctx, { id, actor: ana, channel: 'cli' }, now);
      return id;
    };
    const take = (id: string) => () => {
      claimItem(ctx, { id, actor: ana }, now);
    };
    return { ctx, handedIn, take };
  };

  it('says another agent landed an item, never that it was approved by that agent', () => {
    const { ctx, handedIn, take } = boards();
    const id = handedIn('Motor');
    approveItem(ctx, { id, actor: you, channel: 'ui' }, now);
    claimItem(ctx, { id, actor: bea }, now);
    handoffItem(ctx, { id, actor: bea, channel: 'cli' }, now);

    const woke = itemWake(ctx, 'ana', id, take(id), undefined, now);

    expect(woke?.kind).toBe('done');
    expect(woke?.text).toContain(`${id} was landed by bea: it is Done.`);
    expect(woke?.text).not.toContain('approved');
  });

  it('says it was approved by the person when the person approved it', () => {
    const { ctx, handedIn, take } = boards();
    const id = handedIn('Texto');
    approveItem(ctx, { id, actor: you, channel: 'ui' }, now);

    const woke = itemWake(ctx, 'ana', id, take(id), undefined, now);

    expect(woke?.text).toContain(`${id} was approved by the person: it is Done.`);
  });

  it('records the wake as a pickup, as the board’s wait does, and keeps it while its agent holds the item', () => {
    const { ctx, handedIn, take } = boards();
    const id = handedIn('Motor');
    approveItem(ctx, { id, actor: you, channel: 'ui' }, now);

    const woke = itemWake(ctx, 'ana', id, take(id), undefined, now);

    expect(woke?.held).toBe(true);
    const state = getItem(ctx, id, now).state;
    expect(selectPickups(ctx.db)).toEqual([{ item: id, agent: 'ana', at: expect.any(String) }]);
    // The assistant's look keeps what its agent still holds, and drops what nobody holds.
    keepPickupsOf(ctx.db, new Set());
    expect(selectPickups(ctx.db).map(({ item }) => item)).toEqual([id]);
    releaseItem(ctx, { id, actor: ana }, now);
    keepPickupsOf(ctx.db, new Set());
    expect(selectPickups(ctx.db)).toEqual([]);
    expect(state).toContain('sland');
  });

  it('says a reopened item was reopened, with their reason, and not that it was approved', () => {
    const { ctx, handedIn, take } = boards();
    const id = handedIn('Texto');
    approveItem(ctx, { id, actor: you, channel: 'ui' }, now);
    const done = getItem(ctx, id, now);
    landMove(
      ctx,
      workflowOf(ctx, done),
      { ...done, lease: done.lease } as never,
      {
        to: stateOf({ step: 'sdo', phase: 'doing' }),
        actor: you,
        at: now(),
        lease: null,
        board: true,
      },
      { reason: 'the branch must change', reopened: true, channel: 'ui' },
    );

    const woke = itemWake(ctx, 'ana', id, take(id), undefined, now);

    expect(woke?.kind).toBe('reopened');
    expect(woke?.held).toBe(true);
    expect(woke?.text).toContain(
      `${id} was reopened by the person and is back in Hacer. You hold it.`,
    );
    expect(woke?.text).toContain('They said: "the branch must change"');
    expect(woke?.text).not.toContain('was approved by');
  });

  it('says an item that another agent let go of is free, not that it was approved', () => {
    const { ctx, handedIn, take } = boards();
    const id = handedIn('Motor');
    approveItem(ctx, { id, actor: you, channel: 'ui' }, now);
    claimItem(ctx, { id, actor: bea }, now);
    releaseItem(ctx, { id, actor: bea }, now);

    const woke = itemWake(ctx, 'ana', id, take(id), undefined, now);

    expect(woke?.kind).toBe('released');
    expect(woke?.text).toContain(`${id} is free: bea let go of it. You hold it now.`);
    expect(woke?.text).not.toContain('was approved by bea');
  });

  it('says why a claim was refused when it was refused for another reason, and goes on to say what to do', () => {
    const { ctx, handedIn } = boards();
    const id = handedIn('Motor');
    approveItem(ctx, { id, actor: you, channel: 'ui' }, now);
    const refused = () => {
      throw new OteaError('not_claimable', `${id} waits for CAM-9 to land first`);
    };

    const woke = itemWake(ctx, 'ana', id, refused, undefined, now);

    expect(woke?.kind).toBe('blocked');
    expect(woke?.held).toBe(false);
    expect(woke?.text).toContain(
      `${id} is yours, but Otea refused the claim: ${id} waits for CAM-9 to land first`,
    );
    expect(woke?.text).toContain('Then: otea next');
  });

  it('says what a time out really waits for: the review, the answer, or the queue to land', () => {
    const { ctx, handedIn } = boards();
    const id = handedIn('Motor');
    expect(stillWaiting(ctx, 'ana', id, '25m', ' --as ana')).toBe(
      `Still waiting for the person on ${id} (25m). This is no failure: run otea wait ${id} --as ana again.`,
    );
    const { ctx: queue, approved } = landing();
    const first = approved('first');
    const second = approved('second');
    claimItem(queue, { id: first, actor: agent('claude-b') }, now);
    expect(stillWaiting(queue, 'quill', second, '25m', ' --as quill')).toContain(
      `Still waiting on ${second} (25m): it is approved but ${first} lands first`,
    );
  });
});
