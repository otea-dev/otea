import { beforeEach, describe, expect, it } from 'vitest';
import { isLandStep, stateOf } from '../core/board/engine.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { appendEvent, updateItemState } from '../store/queries.ts';
import type { Context } from './context.ts';
import { createItem } from './items.ts';
import { liveBoardOf } from './next.ts';
import { pendingOf, pendingText } from './pending.ts';
import { linkItems } from './relations.ts';
import { memoryContext, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const T0 = Date.parse('2026-12-01T09:00:00.000Z');
const at = (minutes: number) => () => new Date(T0 + minutes * 60_000).toISOString();

// Truth audit rc12 (D-de74cd, two personas): Your turn asked the person to open an agent session for
// a board whose only waiting item was held back by their own reviews («do this one last» made it
// wait for the others). No worker could take it: nothing was the person's to open, and the whole
// truth was that their reviews hold it.
describe('an item that an open item blocks is not work for a worker', () => {
  let ctx: Context;
  let board: string;
  let inReview: string;
  let held: string;
  let free: string;

  beforeEach(() => {
    ctx = memoryContext();
    const def = instantiate(requireTemplate('changes'), 'en', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bcam', at(0));
    board = def.name;
    const make = (title: string) =>
      createItem(
        ctx,
        { collection: board, title, fields: { want: 'x', branch: `change/${title}` }, actor: you },
        at(0),
      ).id;
    const steps = liveBoardOf(ctx, board)?.def;
    const doing = steps?.steps.find((s) => !isLandStep(steps, s.id) && s.reviewer === 'you')?.id;
    if (!doing) throw new Error('no step');
    inReview = make('the first change');
    held = make('the last change');
    free = make('another change');
    const review = stateOf({ step: doing, phase: 'review' });
    updateItemState(ctx.db, inReview, review, at(1)());
    appendEvent(ctx.db, {
      itemId: inReview,
      type: 'transitioned',
      actor: { kind: 'agent', name: 'quill' },
      at: at(1)(),
      data: { from: 'x', to: review },
    });
    linkItems(ctx, { id: inReview, kind: 'blocks', other: held, actor: you, channel: 'ui' }, at(1));
  });

  it('asks the person for a worker only for what a worker could take, and says what holds the rest', () => {
    const pending = pendingOf(ctx, at(10));
    const worker = pending.entries.find(({ kind }) => kind === 'worker');
    expect(worker?.items).toEqual([free]);
    expect(pending.queues[0]?.waiting).toEqual([free]);
    // The held item is said as what it is: waiting behind their review.
    expect(pending.blocks).toEqual([
      expect.objectContaining({
        first: inReview,
        waitsFor: 'review',
        waiting: [held],
        why: 'link',
      }),
    ]);
    // Said as what it is: a link, never «this board takes one change at a time».
    const text = pendingText(pending);
    expect(text).toContain(
      `${held} waits for their review ${inReview}, and is linked as blocked by it`,
    );
    expect(text).not.toContain('one change at a time');
    expect(text).not.toMatch(new RegExp(`waiting for an agent \\(${held}`));
  });

  // Truth audit rc12 (D-6affee): the hold said «this board takes one change at a time» of an approved
  // item that waited because it changes the same files as the one in review: the land order's reason,
  // which also says it comes back once for the merge.
  it('says an overlapping approved item waits because they change the same files', () => {
    const wait = (overlap: boolean) => () => ({
      first: inReview,
      text: 'lands after',
      ...(overlap ? { overlap: true as const } : {}),
    });
    const same = pendingOf(ctx, at(10), { landWait: wait(true) });
    const block = same.blocks.find(({ why }) => why === 'files');
    expect(block).toMatchObject({ first: inReview, waiting: [free] });
    const text = pendingText(same);
    expect(text).toContain('because it changes the same files');
    expect(text).toContain('the person reviews that merge once');
    expect(text).not.toContain(`${free} waits behind it (the board takes one change at a time)`);

    // No overlap: the board's own rule, one change at a time, as before.
    // (a later minute: what git said is kept for a few seconds)
    const queue = pendingOf(ctx, at(12), { landWait: wait(false) });
    expect(queue.blocks.some(({ why }) => why === 'files')).toBe(false);
    expect(pendingText(queue)).toContain('the board takes one change at a time');
  });

  it('asks for no worker at all when the held item is all that waits', () => {
    updateItemState(ctx.db, free, stateOf({ closed: 'done' }), at(2)());
    const pending = pendingOf(ctx, at(10));
    expect(pending.entries.filter(({ kind }) => kind === 'worker')).toEqual([]);
    expect(pending.queues).toEqual([]);
    expect(pending.count).toBe(1);
    expect(pending.blocks).toEqual([
      expect.objectContaining({ first: inReview, waitsFor: 'review', waiting: [held] }),
    ]);
  });
});
