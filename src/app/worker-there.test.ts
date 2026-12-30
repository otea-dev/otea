import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cambios, tareasDeRepo } from '../core/board/testing.ts';
import { saveRole } from '../store/assistant.ts';
import { clearLease, markHarnessGone } from '../store/queries.ts';
import { assistantStatus, declareAssistant } from './assistant.ts';
import type { Context } from './context.ts';
import { createItem, listItems } from './items.ts';
import { claimItem } from './leases.ts';
import { pendingOf } from './pending.ts';
import {
  keepLeasesOfAgentsThere,
  listAgents,
  noteHarness,
  seeAgent,
  sessionRuns,
  waitBeat,
} from './presence.ts';
import { useStartProbe } from './process-start.ts';
import { restartItem } from './restart.ts';
import { memoryContext, publishAs } from './testing.ts';

const T0 = Date.parse('2026-11-26T10:00:00.000Z');
const MIN = 60_000;
const at = (ms: number) => () => new Date(T0 + ms).toISOString();
const you = { kind: 'human' as const, name: 'fede' };
const ana = { kind: 'agent' as const, name: 'ana-cambios' };

// A process id that ended: nothing runs under it.
const deadPid = (): number => {
  const child = spawnSync(process.execPath, ['-e', '']);
  return child.pid;
};

// H2 (field study 4): a worker in a long step, with its harness running, was listed as stuck («no da
// señales») and counted in Te espera, in red, with nothing for the person to do. The session that
// runs is the sign it is there; «stuck» is for a harness that is gone, or a long silence.
describe('a worker whose harness runs is not stuck', () => {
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
    claimItem(ctx, { id, actor: ana }, at(0));
  });

  const stuck = (ms: number) =>
    pendingOf(ctx, at(ms), { blocks: false }).entries.filter(({ kind }) => kind === 'stuck');
  const status = (ms: number) =>
    listAgents(ctx.db, at(ms)).find(({ name }) => name === ana.name)?.status;

  it('keeps what it holds past its lease while its harness runs, and says working', () => {
    noteHarness(ctx.db, ana.name, process.pid, at(0), true);

    // 20 minutes of one step with no otea call: the 15 minute lease ran out.
    expect(stuck(20 * MIN)).toEqual([]);
    const [item] = listItems(ctx, {}, at(20 * MIN));
    expect(item?.lease?.holder).toBe(ana.name);
    expect(item?.expiredLease).toBeUndefined();
    expect(status(20 * MIN)).toBe('working');
  });

  it('reads working, not «no signal», for a live harness quiet longer than the silent time', () => {
    noteHarness(ctx.db, ana.name, process.pid, at(0), true);

    expect(status(10 * MIN)).toBe('working');
  });

  it('says stuck once its harness is gone', () => {
    noteHarness(ctx.db, ana.name, deadPid(), at(0), true);

    expect(stuck(20 * MIN)).toEqual([expect.objectContaining({ ref: id, by: ana.name })]);
    expect(status(20 * MIN)).toBe('away');
  });

  // A wait that saw its session end says so (markHarnessGone), and the id of that harness may be
  // another process's within seconds (Windows): from then on it is no sign that the worker is there,
  // however alive the id reads. CI: the desk said «connected» for the assistant of a killed session.
  it('says stuck once a wait saw its harness end, though the id runs again as another process', () => {
    noteHarness(ctx.db, ana.name, process.pid, at(0), true);
    expect(status(10 * MIN)).toBe('working');

    markHarnessGone(ctx.db, process.pid);

    expect(status(10 * MIN)).toBe('away');
  });

  // The renewal reads the leases and the agents, then writes: a release in between (the person freed
  // the item) must win, never be undone by a renewal that took the lease again.
  it('never brings back a lease that was released between the read and the renewal', () => {
    noteHarness(ctx.db, ana.name, process.pid, at(0), true);
    let freed = false;
    const processes = () => {
      if (!freed) {
        freed = true;
        clearLease(ctx.db, id);
      }
      return true;
    };

    keepLeasesOfAgentsThere(ctx.db, at(20 * MIN), processes);

    expect(freed).toBe(true);
    const [item] = listItems(ctx, {}, at(20 * MIN + 1));
    expect(item?.lease).toBeNull();
  });

  // A renewal cannot outlast the silence the desk tolerates: past THERE_FOR_MS of no sign the lease
  // is let go, so a hung session does not hold an item for ever.
  it('renews only up to the end of the tolerated silence', () => {
    noteHarness(ctx.db, ana.name, process.pid, at(0), true);

    const [item] = listItems(ctx, {}, at(30 * MIN));

    expect(item?.lease?.holder).toBe(ana.name);
    expect(Date.parse(item?.lease?.expiresAt ?? '')).toBeLessThanOrEqual(T0 + 35 * MIN);
    // Past it, the lease runs out and the item is stuck.
    expect(stuck(36 * MIN)).toEqual([expect.objectContaining({ ref: id })]);
  });

  // A worker that asked for a short lease (claim --ttl 1s) asked for it to run out: the renewal is
  // for the default lease of a long step, never for a lease granted for less than it looks ahead.
  it('leaves a lease granted for a short time to run out', () => {
    noteHarness(ctx.db, ana.name, process.pid, at(0), true);
    // Freed and claimed anew for a minute: the claim event says how long it was granted for.
    clearLease(ctx.db, id);
    claimItem(ctx, { id, actor: ana, ttlMs: 60_000 }, at(0));

    expect(stuck(20 * MIN)).toEqual([expect.objectContaining({ ref: id })]);
    const [item] = listItems(ctx, {}, at(20 * MIN));
    expect(item?.lease).toBeNull();
  });

  // A harness found above one command only is a candidate (it may be an intermediary that ends with
  // its command): it says nothing of the session, so it never makes a lapsed lease its holder's
  // to keep (CI: wait.test.ts hung on an expired lease nobody could take).
  it('does not read a session as running from a harness candidate alone', () => {
    noteHarness(ctx.db, ana.name, process.pid, at(0), false);

    expect(sessionRuns(ctx.db, ana.name, at(20 * MIN))).toBe(false);
  });

  it('skips quietly on a database it cannot write', () => {
    noteHarness(ctx.db, ana.name, process.pid, at(0), true);
    const dir = mkdtempSync(join(tmpdir(), 'otea-there-'));
    const file = join(dir, 'copy.db');
    ctx.db.exec(`VACUUM INTO '${file.replaceAll('\\', '/')}'`);
    const readOnly = new DatabaseSync(file, { readOnly: true });
    try {
      expect(() => keepLeasesOfAgentsThere(readOnly, at(20 * MIN))).not.toThrow();
    } finally {
      readOnly.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  it('says stuck after a long silence, though a process still runs under the noted id', () => {
    noteHarness(ctx.db, ana.name, process.pid, at(0), true);

    // 40 minutes with no sign of it: the id may be another process's now.
    expect(stuck(40 * MIN)).toEqual([expect.objectContaining({ ref: id, by: ana.name })]);
  });
});

// An agent's wait is cut by its environment's limit and it goes on with a long step with no otea
// call. Its wait is dead, so nothing of it listens, but the session it ran under is the very process
// noted: that alone never makes it gone, for THERE_FOR_MS after its last sign.
describe('a holder whose wait was cut while its session runs', () => {
  const bea = { kind: 'agent' as const, name: 'bea-cambios' };
  const STARTED = 1_700_000_000_000;
  let ctx: Context;
  let id: string;

  beforeEach(() => {
    useStartProbe((pid) => (pid === process.pid ? STARTED : undefined));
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
  });

  afterEach(() => useStartProbe());

  // The wait that beat last at T0 and whose process is gone, run under the harness `pid`.
  const cutWait = (pid: number) => {
    waitBeat(ctx.db, { agent: ana.name, channel: 'cli', waiter: deadPid() }, at(0)).run();
    noteHarness(ctx.db, ana.name, pid, at(0), true, STARTED);
  };
  const agent = (ms: number) => listAgents(ctx.db, at(ms)).find(({ name }) => name === ana.name);
  const stuck = (ms: number) =>
    pendingOf(ctx, at(ms), { blocks: false }).entries.filter(({ kind }) => kind === 'stuck');

  it('keeps its item, and every look says it works, then how long with no sign', () => {
    cutWait(process.pid);

    expect(agent(3 * MIN)).toMatchObject({ ended: false, listening: false, status: 'working' });
    expect(agent(10 * MIN)).toMatchObject({ status: 'working', quietSince: at(0)() });
    expect(stuck(10 * MIN)).toEqual([]);
    const [item] = listItems(ctx, {}, at(10 * MIN));
    expect(item?.lease?.holder).toBe(ana.name);
    expect(item?.expiredLease).toBeUndefined();
    expect(() => claimItem(ctx, { id, actor: bea }, at(10 * MIN))).toThrow(/ana-cambios/);
    // Past its lease too.
    expect(listItems(ctx, {}, at(20 * MIN))[0]?.lease?.holder).toBe(ana.name);
  });

  it('is gone after 35 minutes with no sign at all', () => {
    cutWait(process.pid);

    expect(agent(36 * MIN)).toMatchObject({ ended: true, status: 'away' });
    expect(claimItem(ctx, { id, actor: bea }, at(36 * MIN)).lease?.holder).toBe(bea.name);
  });

  it('is gone at once when its process ended', () => {
    cutWait(deadPid());

    expect(agent(3 * MIN)).toMatchObject({ ended: true, status: 'away' });
  });

  // Asking a process when it started is a program run on Windows: the desk's look, every 2 s, asks
  // nothing for this, and a claim, which takes the item, does.
  it('asks when the process started only where the item would be taken', () => {
    cutWait(process.pid);
    let asked = 0;
    useStartProbe(() => {
      asked += 1;
      return STARTED + 3_600_000;
    });

    expect(agent(3 * MIN)?.ended).toBe(false);
    expect(asked).toBe(0);

    expect(claimItem(ctx, { id, actor: bea }, at(3 * MIN)).lease?.holder).toBe(bea.name);
    expect(asked).toBeGreaterThan(0);
  });

  // The assistant's seat and the refiner hold no item: a killed wait of theirs says what it said
  // before. With a harness known by name, the assistant's session is noted and trusted.
  it('gives no such time to the assistant’s seat, which a new session takes at once', () => {
    declareAssistant(ctx.db, 'sol', at(0));
    waitBeat(ctx.db, { agent: 'sol', channel: 'cli', waiter: deadPid() }, at(0), false).run();
    noteHarness(ctx.db, 'sol', process.pid, at(0), true, STARTED);

    expect(assistantStatus(ctx.db, at(3 * MIN))?.state).toBe('offline');
    expect(declareAssistant(ctx.db, 'luna', at(3 * MIN)).replaced).toBe('sol');
  });

  it('gives no such time to the refiner, which holds notes and no item', () => {
    saveRole(ctx.db, 'quill', 'refiner', at(0)());
    waitBeat(ctx.db, { agent: 'quill', channel: 'cli', waiter: deadPid() }, at(0), false).run();
    noteHarness(ctx.db, 'quill', process.pid, at(0), true, STARTED);

    const quill = listAgents(ctx.db, at(3 * MIN)).find(({ name }) => name === 'quill');

    expect(quill?.ended).toBe(true);
  });

  it('is still freed by the person whenever they want', () => {
    cutWait(process.pid);

    restartItem(ctx, { id, actor: you, channel: 'ui' }, at(3 * MIN));

    expect(claimItem(ctx, { id, actor: bea }, at(3 * MIN)).lease?.holder).toBe(bea.name);
  });
});
