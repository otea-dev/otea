import { describe, expect, it } from 'vitest';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import type { Context } from './context.ts';
import { createItem } from './items.ts';
import { claimItem } from './leases.ts';
import { pendingOf, pendingStamp, pendingText } from './pending.ts';
import { seeAgent } from './presence.ts';
import { memoryContext, publishAs } from './testing.ts';

// The boards nobody works are one thing that waits for the person, however many: one entry that
// names them, counted once (the owner's decision; three notices filled Your turn and pushed the
// first real item half way down the screen). The assistant still reads every board, to launch one
// worker for each.

const T0 = Date.parse('2026-12-01T09:00:00.000Z');
const at = (minutes: number) => () => new Date(T0 + minutes * 60_000).toISOString();
const you = { kind: 'human' as const, name: 'fede' };

function board(ctx: Context, name: string, id: string): string {
  const def = instantiate(requireTemplate('changes'), 'es', { name }, undefined, { keep: true });
  publishAs(ctx, def, id, at(0));
  return def.name;
}

const item = (ctx: Context, collection: string, title: string, minute: number): string =>
  createItem(
    ctx,
    { collection, title, fields: { want: 'x', branch: `c/${title}` }, actor: you },
    at(minute),
  ).id;

const workerEntries = (ctx: Context, minute: number) =>
  pendingOf(ctx, at(minute)).entries.filter(({ kind }) => kind === 'worker');

describe('several boards with work and no agent are one thing that waits', () => {
  it('counts once and names each board with its work, the assistant reading every one', () => {
    const ctx = memoryContext();
    const [a, b, c] = [board(ctx, 'Uno', 'b1'), board(ctx, 'Dos', 'b2'), board(ctx, 'Tres', 'b3')];
    item(ctx, a, 'a1', 0);
    item(ctx, a, 'a2', 0);
    item(ctx, b, 'b1', 1);
    item(ctx, c, 'c1', 2);

    const pending = pendingOf(ctx, at(10));

    expect(pending.count).toBe(1);
    const [entry, ...more] = workerEntries(ctx, 10);
    expect(more).toEqual([]);
    expect(entry?.since).toBe(at(0)());
    expect(entry?.boards?.map(({ board: name, items }) => [name, items.length])).toEqual([
      [a, 2],
      [b, 1],
      [c, 1],
    ]);
    const text = pendingText(pending);
    expect(text).toContain('1 thing waits for the person');
    for (const name of [a, b, c]) {
      expect(text).toContain(`otea prompt --role worker --board ${name}`);
    }
    // The command is what the worker's prompt names, never one to run first.
    expect(text).toContain('its prompt naming: otea prompt --role worker');
  });

  it('quotes a board name with spaces in the command a prompt names', () => {
    const ctx = memoryContext();
    item(ctx, board(ctx, 'Cosas rápidas', 'b1'), 'a1', 0);

    expect(pendingText(pendingOf(ctx, at(10)))).toContain(
      'otea prompt --role worker --board "Cosas rápidas"',
    );
  });

  it('takes a board in as it reaches its third minute, which moves the stamp', () => {
    const ctx = memoryContext();
    const a = board(ctx, 'Uno', 'b1');
    const b = board(ctx, 'Dos', 'b2');
    item(ctx, a, 'a1', 0);
    item(ctx, b, 'b1', 2);

    expect(workerEntries(ctx, 4)[0]?.boards).toBeUndefined();
    expect(workerEntries(ctx, 5)[0]?.boards?.map(({ board: name }) => name)).toEqual([a, b]);
    expect(pendingStamp(ctx, at(5))).not.toBe(pendingStamp(ctx, at(4)));
  });

  it('drops only the name of a board that gets an agent, and goes with the last one', () => {
    const ctx = memoryContext();
    const a = board(ctx, 'Uno', 'b1');
    const b = board(ctx, 'Dos', 'b2');
    const first = item(ctx, a, 'a1', 0);
    const second = item(ctx, b, 'b1', 0);

    seeAgent(ctx.db, { agent: 'quill', channel: 'cli', call: true }, at(6));
    claimItem(ctx, { id: first, actor: { kind: 'agent', name: 'quill' } }, at(6));
    // Ten minutes on: the other board counts its three minutes from when the agent was last seen.
    const [left] = workerEntries(ctx, 16);
    expect(left).toMatchObject({ ref: b, title: b, items: [second] });
    expect(left?.boards).toBeUndefined();

    seeAgent(ctx.db, { agent: 'wren', channel: 'cli', call: true }, at(17));
    claimItem(ctx, { id: second, actor: { kind: 'agent', name: 'wren' } }, at(17));
    expect(workerEntries(ctx, 18)).toEqual([]);
  });

  it('is as before with one board', () => {
    const ctx = memoryContext();
    const a = board(ctx, 'Uno', 'b1');
    const id = item(ctx, a, 'a1', 0);

    expect(workerEntries(ctx, 5)).toEqual([
      {
        kind: 'worker',
        ref: a,
        title: a,
        since: at(0)(),
        items: [id],
        text: `1 item waits (${id}) and no worker is connected on this board: open a session and paste the worker text (otea prompt --role worker --board ${a})`,
      },
    ]);
  });
});
