import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatItemWithEvents } from '../cli/format.ts';
import { cambios, tareasDeRepo } from '../core/board/testing.ts';
import { waitsForPerson } from '../core/waiting.ts';
import type { Context } from './context.ts';
import { createItem, getItem, listItems, requireItem, showItem } from './items.ts';
import { claimItem, heartbeatItem, releaseItem } from './leases.ts';
import { clockSignature } from './liveness.ts';
import { itemNextText } from './next.ts';
import { leaveNote, noteWaiting } from './notes.ts';
import { pendingOf, pendingText } from './pending.ts';
import { listAgents, nameFor, noteHarness, seeAgent, waitBeat } from './presence.ts';
import { useStartProbe } from './process-start.ts';
import { memoryContext, publishAs } from './testing.ts';

const T0 = Date.parse('2026-12-16T13:00:00.000Z');
const MIN = 60_000;
const at = (ms: number) => () => new Date(T0 + ms).toISOString();
const you = { kind: 'human' as const, name: 'fede' };
const ana = { kind: 'agent' as const, name: 'ana-cambios' };
const bea = { kind: 'agent' as const, name: 'bea-cambios' };
const STARTED = T0 - 3_600_000;

// Field reproduction on 0.15.1: a worker that was a subagent claimed an item and stopped with its
// question only in its final text. Its process is its parent's, which lives on, so Otea read it as
// there and the board said «working» for 34 minutes with nothing behind it. The board does not say
// what it does not know: a holder known only through its parent's process that ran no command for
// a few minutes is said as how long without a sign, in one place every surface reads (`item.quiet`).
// It is no stuck item and no count: coding for 15 minutes with no command is normal.
describe('a holder known only through its parent’s process', () => {
  let ctx: Context;
  let id: string;

  beforeEach(() => {
    useStartProbe(() => STARTED);
    ctx = memoryContext();
    publishAs(ctx, tareasDeRepo(), 'brt', at(0));
    publishAs(ctx, cambios(), 'bcam', at(0));
    id = createItem(
      ctx,
      { collection: 'Cambios', title: 'A', fields: { fwhat: 'A' }, actor: you, channel: 'ui' },
      at(0),
    ).id;
    seeAgent(ctx.db, { agent: ana.name, channel: 'cli', call: true }, at(0));
    claimItem(ctx, { id, actor: ana }, at(0));
    noteHarness(ctx.db, ana.name, process.pid, at(0), true, STARTED);
  });

  afterEach(() => useStartProbe());

  const item = (ms: number) => {
    const found = listItems(ctx, {}, at(ms)).find((each) => each.id === id);
    if (!found) throw new Error('no item');
    return found;
  };
  const agent = (ms: number) => listAgents(ctx.db, at(ms)).find(({ name }) => name === ana.name);

  it('says how long without a sign, once it is past a few minutes', () => {
    expect(item(2 * MIN).quiet).toBeUndefined();

    const shown = item(8 * MIN);
    expect(shown.quiet).toEqual({ since: at(0)(), session: 'open' });
    expect(getItem(ctx, id, at(8 * MIN)).quiet).toEqual({ since: at(0)(), session: 'open' });
    expect(agent(8 * MIN)?.quietSince).toBe(at(0)());
    const shownByShow = showItem(ctx, id, { actor: you, channel: 'cli' }, at(8 * MIN));
    expect(formatItemWithEvents(shownByShow)).toContain('has given no sign since');
  });

  it('is no stuck item and no count of the person’s: a 15 minute step with no command is normal', () => {
    const shown = item(15 * MIN);

    expect(shown.quiet).toBeDefined();
    expect(shown.lease?.holder).toBe(ana.name);
    expect(shown.expiredLease).toBeUndefined();
    expect(agent(15 * MIN)?.status).toBe('working');
    expect(waitsForPerson(shown, T0 + 15 * MIN)).toBe(false);
    const pending = pendingOf(ctx, at(15 * MIN));
    expect(pending.entries.filter(({ kind }) => kind === 'stuck')).toEqual([]);
    expect(pending.count).toBe(0);
    expect(pending.quiet).toEqual([{ id, title: 'A', holder: ana.name, since: at(0)() }]);
    expect(pendingText(pending)).toContain('no sign since');
  });

  it('knows nothing of a session: the holder is at work, then without signal, never gone', () => {
    const other = createItem(
      ctx,
      { collection: 'Cambios', title: 'B', fields: { fwhat: 'B' }, actor: you, channel: 'ui' },
      at(0),
    ).id;
    seeAgent(ctx.db, { agent: bea.name, channel: 'cli', call: true }, at(0));
    claimItem(ctx, { id: other, actor: bea }, at(0));
    const status = (ms: number) =>
      listAgents(ctx.db, at(ms)).find(({ name }) => name === bea.name)?.status;

    expect(status(4 * MIN)).toBe('working');
    expect(status(10 * MIN)).toBe('silent');
  });

  // A wait its harness killed stays noted, dead, while the agent goes on: a command, a live harness.
  const killedThenCalled = (callAt: number) => {
    const waiter = 99_999_999;
    waitBeat(
      ctx.db,
      { agent: ana.name, channel: 'cli', waiter, folder: 'D:/work/shop' },
      at(1 * MIN),
    ).run();
    seeAgent(ctx.db, { agent: ana.name, channel: 'cli', call: true }, at(callAt));
    noteHarness(ctx.db, ana.name, process.pid, at(callAt), true, STARTED);
  };

  it('keeps the item of such a holder once its lease ran out, while its harness beats', () => {
    killedThenCalled(20 * MIN);

    expect(() => claimItem(ctx, { id, actor: bea }, at(21 * MIN))).toThrow(/still/);
    expect(requireItem(ctx.db, id).lease?.holder).toBe(ana.name);
  });

  it('never offers the name of such a holder to another session', () => {
    killedThenCalled(2 * MIN);

    expect(nameFor(ctx.db, { folder: 'D:/work/shop' }, at(3 * MIN)).name).toBeNull();
  });

  it('keeps a holder whose wait was killed, and who ran a command after it, from reading as away', () => {
    const other = createItem(
      ctx,
      { collection: 'Cambios', title: 'B', fields: { fwhat: 'B' }, actor: you, channel: 'ui' },
      at(0),
    ).id;
    waitBeat(ctx.db, { agent: bea.name, channel: 'cli', waiter: 500 }, at(0)).run();
    seeAgent(ctx.db, { agent: bea.name, channel: 'cli', call: true }, at(1 * MIN));
    claimItem(ctx, { id: other, actor: bea }, at(1 * MIN));
    const status = (ms: number) =>
      listAgents(ctx.db, at(ms), () => false).find(({ name }) => name === bea.name)?.status;

    expect(status(4 * MIN)).toBe('working');
    expect(status(12 * MIN)).toBe('silent');
  });

  it('goes with its next command', () => {
    expect(item(8 * MIN).quiet).toBeDefined();
    seeAgent(ctx.db, { agent: ana.name, channel: 'cli', call: true }, at(9 * MIN));

    expect(item(10 * MIN).quiet).toBeUndefined();
  });

  it('stays as it is when the step was announced: its own words, no silence said', () => {
    heartbeatItem(ctx, { id, actor: ana, ttlMs: 45 * MIN, doing: 'combat test' }, at(1 * MIN));

    const shown = item(12 * MIN);
    expect(shown.quiet).toBeUndefined();
    expect(shown.notice).toMatchObject({ doing: 'combat test' });
    expect(agent(12 * MIN)?.quietSince).toBeNull();
  });

  it('reaches an open desk with no event: the clock look changes when the silence begins', () => {
    expect(clockSignature(ctx, at(2 * MIN))).not.toBe(clockSignature(ctx, at(8 * MIN)));
  });

  // The person's note on an item whose holder does not listen has no hole of its own: it stays on the
  // item, the holder answers it at its next command (its handoff is refused until it does), and
  // whoever takes the item reads it. The lease is not taken from a holder only because a note came:
  // a holder at a long step is no reason to give its item away. What the person sees meanwhile is
  // the silence, said as how long.
  it('keeps the person’s note for whoever holds or takes the item, and does not free the lease', () => {
    leaveNote(ctx, { id, text: 'Usa el verde', actor: you, channel: 'ui' }, at(8 * MIN));

    const shown = item(9 * MIN);
    expect(shown.lease?.holder).toBe(ana.name);
    expect(shown.quiet).toBeDefined();
    expect(noteWaiting(ctx, ana.name)?.item).toBe(id);

    // The holder lets go, or the person frees the item: whoever takes it reads the note.
    releaseItem(ctx, { id, actor: ana }, at(12 * MIN));
    claimItem(ctx, { id, actor: bea }, at(12 * MIN));
    const record = requireItem(ctx.db, id);
    expect(itemNextText(ctx, record, bea.name, at(12 * MIN)) ?? '').toContain('Usa el verde');
  });
});
