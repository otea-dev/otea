import { spawnSync } from 'node:child_process';
import { beforeEach, describe, expect, it } from 'vitest';
import { cambios, tareasDeRepo } from '../core/board/testing.ts';
import { waitsForPerson } from '../core/waiting.ts';
import type { Context } from './context.ts';
import { createItem, listItems } from './items.ts';
import { claimItem, heartbeatItem, releaseItem } from './leases.ts';
import { pendingOf } from './pending.ts';
import { listAgents, noteHarness, seeAgent } from './presence.ts';
import { memoryContext, publishAs } from './testing.ts';

const T0 = Date.parse('2026-12-16T13:00:00.000Z');
const MIN = 60_000;
const at = (ms: number) => () => new Date(T0 + ms).toISOString();
const you = { kind: 'human' as const, name: 'fede' };
const ana = { kind: 'agent' as const, name: 'ana-cambios' };
const bea = { kind: 'agent' as const, name: 'bea-cambios' };

const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid;

// B9: an agent at a long command makes no otea call, and past its lease (15 min) or the 35 minutes
// Otea tolerates the item went red and counted as the person's while the agent worked. The agent now
// says that its step is long (heartbeat --ttl --doing); until the time it gave, Otea reads the item as
// worked on, and after it the normal rules read it, in words that say only what is known.
describe('an agent that says its step is long', () => {
  let ctx: Context;
  let id: string;

  beforeEach(() => {
    ctx = memoryContext();
    publishAs(ctx, tareasDeRepo(), 'brt', at(0));
    publishAs(ctx, cambios(), 'bcam', at(0));
    id = createItem(
      ctx,
      { collection: 'Cambios', title: 'A', fields: { fwhat: 'A' }, actor: you, channel: 'ui' },
      at(0),
    ).id;
    seeAgent(ctx.db, { agent: ana.name, channel: 'cli', call: true }, at(0));
    seeAgent(ctx.db, { agent: bea.name, channel: 'cli', call: true }, at(0));
    claimItem(ctx, { id, actor: ana }, at(0));
  });

  const stuck = (ms: number) =>
    pendingOf(ctx, at(ms), { blocks: false }).entries.filter(({ kind }) => kind === 'stuck');
  const item = (ms: number) => {
    const [found] = listItems(ctx, {}, at(ms));
    if (!found) throw new Error('no item');
    return found;
  };
  const status = (ms: number) =>
    listAgents(ctx.db, at(ms)).find(({ name }) => name === ana.name)?.status;
  const say = (ms: number, doing = 'combat test', ttlMs = 45 * MIN) =>
    heartbeatItem(ctx, { id, actor: ana, ttlMs, doing }, at(ms));

  it('is not stuck, not counted and not takeable for the time it gave, with no call', () => {
    // 13:05: the long test starts, announced for 45 minutes. Then no call at all.
    say(5 * MIN);

    // 40 minutes after the notice, with its session unknown to Otea.
    expect(stuck(45 * MIN)).toEqual([]);
    const shown = item(45 * MIN);
    expect(shown.lease?.holder).toBe(ana.name);
    expect(shown.expiredLease).toBeUndefined();
    expect(shown.notice).toMatchObject({ doing: 'combat test', at: at(5 * MIN)() });
    expect(waitsForPerson(shown, T0 + 45 * MIN)).toBe(false);
    expect(status(45 * MIN)).toBe('working');
    expect(() => claimItem(ctx, { id, actor: bea }, at(45 * MIN))).toThrow(/held by ana-cambios/);
  });

  it('follows the normal rule once the time it gave has run out', () => {
    say(5 * MIN);
    noteHarness(ctx.db, ana.name, process.pid, at(30 * MIN), true);

    // 51 minutes: the notice (till 13:50) ran out and 35 minutes passed since its last sign.
    expect(stuck(51 * MIN)).toEqual([expect.objectContaining({ ref: id, by: ana.name })]);
    const shown = item(51 * MIN);
    expect(shown.notice).toBeUndefined();
    expect(shown.expiredLease).toMatchObject({ holder: ana.name, session: 'open' });
    expect(waitsForPerson(shown, T0 + 51 * MIN)).toBe(true);
  });

  it('is stuck at once when its session ends during the notice, whatever it said', () => {
    noteHarness(ctx.db, ana.name, deadPid(), at(0), true);
    say(5 * MIN);

    expect(stuck(20 * MIN)).toEqual([expect.objectContaining({ ref: id, by: ana.name })]);
    const shown = item(20 * MIN);
    expect(shown.notice).toBeUndefined();
    expect(shown.lease).toBeNull();
    expect(shown.expiredLease).toMatchObject({ gone: true, session: 'closed' });
    expect(status(20 * MIN)).toBe('away');
  });

  it('says what it knows of the session, no more, when it said nothing', () => {
    // Nothing said, nothing noted: the lease ran out at 15 minutes.
    expect(stuck(20 * MIN)).toEqual([expect.objectContaining({ ref: id })]);
    expect(item(20 * MIN).expiredLease).toMatchObject({ session: 'unknown' });
  });

  it('keeps an agent whose session is noted 35 minutes, then says its session is open', () => {
    // Its harness was noted by its last calls (at 5 and at 20 minutes) and runs.
    noteHarness(ctx.db, ana.name, process.pid, at(5 * MIN), true);
    expect(stuck(20 * MIN)).toEqual([]);

    // Past 35 minutes of silence it is stuck. Its session runs: that is said, as what it is, and
    // is no proof that this agent works (several share one).
    noteHarness(ctx.db, ana.name, process.pid, at(30 * MIN), true);
    expect(stuck(36 * MIN)).toEqual([expect.objectContaining({ ref: id })]);
    expect(item(36 * MIN).expiredLease).toMatchObject({ session: 'open' });
  });

  it('ends with a plain heartbeat, a release or a new claim', () => {
    say(5 * MIN);
    heartbeatItem(ctx, { id, actor: ana }, at(6 * MIN));
    expect(item(7 * MIN).notice).toBeUndefined();

    say(8 * MIN);
    expect(item(9 * MIN).notice?.doing).toBe('combat test');
    say(10 * MIN, 'the build');
    expect(item(11 * MIN).notice?.doing).toBe('the build');
    claimItem(ctx, { id, actor: ana }, at(12 * MIN));
    expect(item(13 * MIN).notice).toBeUndefined();

    say(14 * MIN);
    releaseItem(ctx, { id, actor: ana }, at(15 * MIN));
    expect(item(16 * MIN).notice).toBeUndefined();
    claimItem(ctx, { id, actor: ana }, at(17 * MIN));
    expect(item(18 * MIN).notice).toBeUndefined();
  });

  it('refuses a notice that is too long, has no time, or is not a few words', () => {
    expect(() => say(5 * MIN, 'x', 3 * 60 * MIN)).toThrow(/up to 2 h/);
    expect(() => heartbeatItem(ctx, { id, actor: ana, doing: 'x' }, at(5 * MIN))).toThrow(
      /for how long/,
    );
    expect(() => say(5 * MIN, 'a'.repeat(81))).toThrow(/few words/);
    expect(() => say(5 * MIN, 'one\ntwo')).toThrow(/few words/);
    expect(item(6 * MIN).notice).toBeUndefined();
    // The refusal rolled back with its lease: nothing changed.
    expect(item(6 * MIN).lease?.expiresAt).toBe(at(15 * MIN)());
    expect(say(5 * MIN, 'combat test', 2 * 60 * MIN).notice?.doing).toBe('combat test');
  });
});
