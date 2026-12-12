import { beforeEach, describe, expect, it } from 'vitest';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { updateItemState } from '../store/queries.ts';
import { assistantWake, declareAssistant, startAssistantWait } from './assistant.ts';
import type { Context } from './context.ts';
import { createItem, moveItem } from './items.ts';
import { claimItem, releaseItem } from './leases.ts';
import { pendingOf } from './pending.ts';
import { linkItems } from './relations.ts';
import { memoryContext, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 3, 9, 0, tick)).toISOString();

// Review of #688: «launch a worker» is said only for what the queue of `otea pending` says waits for
// a worker: the same judgement. An item an open item blocks, one held by a worker, one set aside, one
// waiting its turn to land behind another asks for no worker.
describe('the wake that says to launch a worker', () => {
  let ctx: Context;
  let board: string;
  const pushed: Record<string, string[]> = {};

  beforeEach(() => {
    tick = 0;
    ctx = memoryContext();
    const def = instantiate(requireTemplate('changes'), 'es', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bcam', now);
    board = def.name;
    ctx.changed = (branch) => pushed[branch];
    declareAssistant(ctx.db, 'sol', now);
  });

  const make = (title: string, files: string[] = []) => {
    pushed[`cambio/${title}`] = files;
    return createItem(
      ctx,
      {
        collection: board,
        title,
        fields: { want: 'x', branch: `cambio/${title}`, commit: 'abc1234' },
        actor: you,
      },
      now,
    ).id;
  };
  const approved = (title: string, files: string[] = []) => {
    tick += 1;
    const id = make(title, files);
    updateItemState(ctx.db, id, 'doit__review', now());
    moveItem(ctx, { id, to: 'land', actor: you, channel: 'ui' }, now);
    return id;
  };

  // Two looks of the assistant's wait, a scan apart: what it was told to launch a worker for.
  const told = (): string[] => {
    const wait = startAssistantWait(now);
    const items: string[] = [];
    for (const seconds of [tick + 0, tick + 6, tick + 12]) {
      tick = seconds;
      const woke = assistantWake(ctx, wait, now, () => true);
      if (woke?.kind === 'unheard') items.push(...(woke.items ?? []));
    }
    return items;
  };

  it('names an approved item nobody takes (the baseline)', () => {
    const id = approved('uno');

    expect(told()).toEqual([id]);
  });

  it('does not name an item an open item blocks', () => {
    const blocked = approved('bloqueado');
    const blocker = make('bloqueador');
    linkItems(ctx, { id: blocker, kind: 'blocks', other: blocked, actor: you, channel: 'ui' }, now);

    expect(told()).not.toContain(blocked);
    expect(pendingOf(ctx, now).queues.flatMap((queue) => queue.waiting)).not.toContain(blocked);
  });

  it('does not name an item a worker holds', () => {
    const id = approved('tomado');
    claimItem(ctx, { id, actor: quill }, now);

    expect(told()).toEqual([]);
  });

  it('does not name an item set aside for later', () => {
    const id = approved('apartado');
    releaseItem(ctx, { id, actor: quill, later: true }, now);

    expect(told()).toEqual([]);
  });

  it('does not name an item waiting its turn to land behind another that changes the same files', () => {
    const first = approved('primero', ['src/shared.ts']);
    const second = approved('segundo', ['src/shared.ts', 'src/own.ts']);

    expect(told()).toEqual([first]);
    expect(told()).not.toContain(second);
  });
});
