import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cambios, tareasDeRepo } from '../core/board/testing.ts';
import { waitsForPerson } from '../core/waiting.ts';
import { addCollection } from './collections.ts';
import type { Context } from './context.ts';
import { createItem, getItem, listItems, moveItem } from './items.ts';
import { claimItem, heartbeatItem, releaseItem } from './leases.ts';
import { clockSignature } from './liveness.ts';
import { pendingOf } from './pending.ts';
import { listAgents, noteHarness, seeAgent } from './presence.ts';
import { useStartProbe } from './process-start.ts';
import { restartItem } from './restart.ts';
import { memoryContext, publishAs } from './testing.ts';

const T0 = Date.parse('2026-12-16T13:00:00.000Z');
const MIN = 60_000;
const at = (ms: number) => () => new Date(T0 + ms).toISOString();
const you = { kind: 'human' as const, name: 'fede' };
const ana = { kind: 'agent' as const, name: 'ana-cambios' };
const bea = { kind: 'agent' as const, name: 'bea-cambios' };
// When the harness process of these tests started, as the start probe reads it.
const STARTED = T0 - 3_600_000;

const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid;

// B9: an agent at a long command makes no otea call, and past its lease (15 min) or the 35 minutes Otea
// tolerates the item went red and counted as the person's while the agent worked. The agent now says
// that its step is long (heartbeat --ttl --doing); until the time it gave, Otea reads the item as
// worked on, and after it the normal rules read it, in words that say only what is known.
describe('an agent that says its step is long', () => {
  let ctx: Context;
  let id: string;

  beforeEach(() => {
    // The process that runs is the one noted: the start probe reads what was noted.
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
    seeAgent(ctx.db, { agent: bea.name, channel: 'cli', call: true }, at(0));
    claimItem(ctx, { id, actor: ana }, at(0));
  });

  afterEach(() => useStartProbe());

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
  // The harness the agent's claim noted at 5 minutes, which runs on and beats no more.
  const harnessNoted = (pid = process.pid) =>
    noteHarness(ctx.db, ana.name, pid, at(5 * MIN), true, STARTED);

  it('is not stuck, not counted and not takeable while a known session runs, with no call', () => {
    harnessNoted();
    // 13:06: the long test starts, announced for 45 minutes. Then no call at all.
    say(6 * MIN);

    // 38 minutes later its harness beat (13:05) is older than the 35 minutes a beat is worth, and its
    // process is the very one noted: its session has not ended.
    expect(stuck(44 * MIN)).toEqual([]);
    const shown = item(44 * MIN);
    expect(shown.lease?.holder).toBe(ana.name);
    expect(shown.expiredLease).toBeUndefined();
    expect(shown.notice).toMatchObject({ doing: 'combat test', at: at(6 * MIN)() });
    expect(waitsForPerson(shown, T0 + 44 * MIN)).toBe(false);
    expect(status(44 * MIN)).toBe('working');
    expect(() => claimItem(ctx, { id, actor: bea }, at(44 * MIN))).toThrow(/held by ana-cambios/);
  });

  it('follows the normal rule once the time it gave has run out', () => {
    harnessNoted();
    say(6 * MIN);

    // 13:51: the notice (till 13:51) ran out, and 45 minutes passed since its last sign.
    expect(stuck(52 * MIN)).toEqual([expect.objectContaining({ ref: id, by: ana.name })]);
    const shown = item(52 * MIN);
    expect(shown.notice).toBeUndefined();
    // Its session still runs: that is said, as what it is (not «closed»).
    expect(shown.expiredLease).toMatchObject({ holder: ana.name, session: 'open' });
    expect(shown.expiredLease?.gone).toBeUndefined();
    expect(waitsForPerson(shown, T0 + 52 * MIN)).toBe(true);
  });

  it('is stuck at once when its session ends during the notice, whatever it said', () => {
    harnessNoted(deadPid());
    say(6 * MIN);

    expect(stuck(20 * MIN)).toEqual([expect.objectContaining({ ref: id, by: ana.name })]);
    const shown = item(20 * MIN);
    expect(shown.notice).toBeUndefined();
    expect(shown.lease).toBeNull();
    expect(shown.expiredLease).toMatchObject({ gone: true, session: 'closed' });
    expect(status(20 * MIN)).toBe('away');
  });

  it('reads a session closed that is gone, even after its lease ran out', () => {
    harnessNoted(deadPid());

    expect(item(30 * MIN).expiredLease).toMatchObject({ session: 'closed' });
  });

  it('reads «open», never «closed», for a quiet session whose process runs past 35 minutes', () => {
    harnessNoted();

    expect(stuck(50 * MIN)).toEqual([expect.objectContaining({ ref: id })]);
    const shown = item(50 * MIN);
    expect(shown.expiredLease).toMatchObject({ session: 'open' });
    expect(shown.expiredLease?.gone).toBeUndefined();
  });

  it('does not take a process id handed out again for the session that was noted', () => {
    // The process under the noted id started later: another process.
    useStartProbe(() => STARTED + 10 * MIN);
    harnessNoted();
    say(6 * MIN);

    expect(stuck(44 * MIN)).toEqual([expect.objectContaining({ ref: id })]);
    expect(item(44 * MIN).expiredLease).toMatchObject({ gone: true, session: 'closed' });
  });

  it('holds an unknown session at most 35 minutes, and says so', () => {
    // Nothing noted: no one can say the agent is there.
    const noticed = say(6 * MIN, 'combat test', 2 * 60 * MIN);

    expect(Date.parse(noticed.notice?.until ?? '') - Date.parse(noticed.notice?.at ?? '')).toBe(
      35 * MIN,
    );
    expect(stuck(40 * MIN)).toEqual([]);
    expect(stuck(42 * MIN)).toEqual([expect.objectContaining({ ref: id })]);
    expect(item(42 * MIN).expiredLease).toMatchObject({ session: 'unknown' });
  });

  it('keeps the whole time it asked for when its session is known', () => {
    harnessNoted();

    const noticed = say(6 * MIN, 'combat test', 2 * 60 * MIN);

    expect(Date.parse(noticed.notice?.until ?? '') - Date.parse(noticed.notice?.at ?? '')).toBe(
      120 * MIN,
    );
  });

  it('is freed by the person while the notice holds, and the notice goes with the lease', () => {
    harnessNoted();
    say(6 * MIN);

    const freed = restartItem(ctx, { id, actor: you, channel: 'ui' }, at(20 * MIN));

    expect(freed.lease).toBeNull();
    expect(item(21 * MIN).notice).toBeUndefined();
    // Another agent takes it now.
    expect(claimItem(ctx, { id, actor: bea }, at(21 * MIN)).lease?.holder).toBe(bea.name);
  });

  it('changes what an open desk sees when the notice runs out with no event', () => {
    harnessNoted();
    say(6 * MIN);
    // Its session runs, so the lease is kept past the notice: only the notice itself goes.
    const holding = clockSignature(ctx, at(30 * MIN));
    const after = clockSignature(ctx, at(52 * MIN));

    expect(after).not.toBe(holding);
    expect(clockSignature(ctx, at(31 * MIN))).toBe(holding);
  });

  it('says what it knows of the session, no more, when it said nothing', () => {
    // Nothing said, nothing noted: the lease ran out at 15 minutes.
    expect(stuck(20 * MIN)).toEqual([expect.objectContaining({ ref: id })]);
    expect(item(20 * MIN).expiredLease).toMatchObject({ session: 'unknown' });
  });

  // Review of B9: two stuck items made Te toca say 4, since each board also said «1 item waits and no
  // worker is connected» for the item that was already stuck. What waits for the person counts once.
  it('counts a stuck item once, not again as an item that waits for a worker', () => {
    const kinds = (ms: number) =>
      pendingOf(ctx, at(ms), { blocks: false }).entries.map(({ kind }) => kind);

    // Stuck at 20 minutes: the board has no worker, and no other item waits.
    expect(kinds(20 * MIN)).toEqual(['stuck']);

    // Another item waits on the board: the entry counts that one only.
    const other = createItem(
      ctx,
      { collection: 'Cambios', title: 'B', fields: { fwhat: 'B' }, actor: you, channel: 'ui' },
      at(21 * MIN),
    ).id;
    const entries = pendingOf(ctx, at(30 * MIN), { blocks: false }).entries;
    expect(entries.map(({ kind }) => kind).sort()).toEqual(['stuck', 'worker']);
    expect(entries.find(({ kind }) => kind === 'worker')?.items).toEqual([other]);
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
    harnessNoted();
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

// A move that keeps the lease (off a board, from todo to in_progress) ends the notice, and its own
// answer says so.
describe('a step that moves', () => {
  it('ends the notice in the answer of the move and in every later read', () => {
    const ctx = memoryContext();
    addCollection(ctx, { name: 'tasks' });
    createItem(
      ctx,
      { collection: 'tasks', title: 'First', fields: { description: 'D' }, actor: you },
      at(0),
    );
    claimItem(ctx, { id: 'TASKS-1', actor: ana }, at(0));
    heartbeatItem(
      ctx,
      { id: 'TASKS-1', actor: ana, ttlMs: 30 * MIN, doing: 'the build' },
      at(1 * MIN),
    );
    expect(getItem(ctx, 'TASKS-1', at(2 * MIN)).notice?.doing).toBe('the build');

    const moved = moveItem(
      ctx,
      { id: 'TASKS-1', to: 'in_progress', actor: ana, channel: 'cli' },
      at(3 * MIN),
    );

    expect(moved.lease?.holder).toBe(ana.name);
    expect(moved.notice).toBeUndefined();
    expect(getItem(ctx, 'TASKS-1', at(4 * MIN)).notice).toBeUndefined();
  });
});
