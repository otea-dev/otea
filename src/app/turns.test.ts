import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { insertSample, openTurns, selectByToken, updateMeasured } from '../store/turns.ts';
import {
  endTurn,
  freeTurn,
  lookTurn,
  newTicket,
  noteChild,
  PLACE_KEPT_MS,
  readTurns,
  setTurns,
  type TurnRequest,
  type TurnsSystem,
  turnsPath,
  turnsSettings,
} from './turns.ts';
import { STARVED_MS } from './turns-judge.ts';

// The queue through its public functions, on a database of its own, with the clock, the processes and
// the computer's load passed in: each «process» is a system with its own id, and no test starts one.

// Later than any system's doubt about when a process started.
const REUSED_MS = 11 * 60_000;

let env: { OTEA_HOME: string };
let now = 1_800_000_000_000;
// The processes that run, each with when it started.
let running: Map<number, number>;
let startsRead: number[];
let load: { cpuBusy: number; ramFreeGb: number };
let commit: number | undefined;
let commitReads = 0;

beforeEach(() => {
  env = { OTEA_HOME: mkdtempSync(join(tmpdir(), 'otea-turns-')) };
  now = 1_800_000_000_000;
  running = new Map();
  startsRead = [];
  load = { cpuBusy: 0, ramFreeGb: 32 };
  commit = undefined;
  commitReads = 0;
});

const opened: Array<{ close(): void }> = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  rmSync(env.OTEA_HOME, { recursive: true, force: true, maxRetries: 10 });
});

function db() {
  const connection = openTurns(turnsPath(env));
  opened.push(connection);
  return connection;
}

function processNamed(pid: number): TurnsSystem {
  running.set(pid, now);
  const started = now;
  return {
    now: () => now,
    alive: (other) => running.has(other),
    startOf: async (other) => {
      startsRead.push(other);
      return running.get(other);
    },
    self: async () => ({ pid, start: started }),
    computer: () => ({ cores: 16, ramGb: 32 }),
    load: async () => ({ ...load }),
    committable: async () => {
      commitReads++;
      return commit;
    },
  };
}

const request = (over: Partial<TurnRequest> = {}): TurnRequest => ({
  project: null,
  label: null,
  program: 'node',
  cpu: 1,
  ram: 1,
  gpu: false,
  ...over,
});

async function asker(pid: number, over: Partial<TurnRequest> = {}) {
  const system = processNamed(pid);
  const ticket = await newTicket(request(over), system);
  const connection = db();
  return {
    pid,
    ticket,
    system,
    db: connection,
    look: async () => {
      const seen = await lookTurn(connection, ticket, system);
      return seen.kind === 'waiting' ? `waiting: ${seen.why}` : seen.kind;
    },
  };
}

// Time passing as it does for one that waits: a look every few seconds.
async function waits(ms: number, who: Array<{ look(): Promise<string> }>) {
  for (let spent = 0; spent < ms; spent += 10_000) {
    now += 10_000;
    for (const each of who) await each.look();
  }
}

const on = () => setTurns(env, { enabled: true, mode: 'all' });

describe('the switch', () => {
  it('is off until it is turned on, and reading it makes no file', () => {
    expect(turnsSettings(env)).toEqual({ enabled: false, mode: 'present' });
    setTurns(env, { enabled: false });
    expect(existsSync(turnsPath(env))).toBe(false);
  });

  it('keeps the mode and the switch apart', () => {
    on();
    expect(setTurns(env, { mode: 'present' })).toEqual({ enabled: true, mode: 'present' });
    expect(setTurns(env, { enabled: false })).toEqual({ enabled: false, mode: 'present' });
    expect(turnsSettings(env)).toEqual({ enabled: false, mode: 'present' });
  });

  it('says it cannot tell where the file is damaged, never that it is off', () => {
    writeFileSync(
      turnsPath(env),
      'not a database, and longer than a header of one would be'.repeat(9),
    );
    expect(() => turnsSettings(env)).toThrow();
  });

  it('turned off while one waits, lets it go', async () => {
    on();
    const first = await asker(1, { gpu: true });
    const second = await asker(2, { gpu: true });
    expect(await first.look()).toBe('running');
    expect(await second.look()).toBe('waiting: card');
    setTurns(env, { enabled: false });
    expect(await second.look()).toBe('off');
  });
});

describe('the queue', () => {
  beforeEach(() => {
    on();
  });

  it('has one holder of the card, and the next enters when it ends', async () => {
    const first = await asker(1, { gpu: true });
    const second = await asker(2, { gpu: true });
    expect(await first.look()).toBe('running');
    expect(await second.look()).toBe('waiting: card');
    endTurn(first.db, first.ticket, now);
    expect(await second.look()).toBe('running');
  });

  it('gives one that left and asks again its place, once, and only for a few minutes', async () => {
    const holder = await asker(1, { gpu: true });
    expect(await holder.look()).toBe('running');
    const ask = async (pid: number, again: string) => {
      const who = await asker(pid, { gpu: true, again });
      await who.look();
      return who;
    };
    const cut = await ask(2, 'same');
    const later = await ask(3, 'other');
    endTurn(cut.db, cut.ticket, now);
    // Asked again twice: the place is one.
    const back = await ask(4, 'same');
    const twice = await ask(5, 'same');
    endTurn(holder.db, holder.ticket, now);
    expect(await twice.look()).toBe('waiting: card');
    expect(await later.look()).toBe('waiting: card');
    expect(await back.look()).toBe('running');

    // Asked again too long after it left: it goes behind one that came meanwhile.
    endTurn(later.db, later.ticket, now);
    const meanwhile = await ask(6, 'meanwhile');
    now += PLACE_KEPT_MS + 1000;
    for (const each of [back, twice, meanwhile]) await each.look();
    const late = await ask(7, 'other');
    endTurn(twice.db, twice.ticket, now);
    endTurn(back.db, back.ticket, now);
    expect(await late.look()).toBe('waiting: card');
    expect(await meanwhile.look()).toBe('running');
  });

  it('frees the card of one that died while it held it, before its command was noted', async () => {
    const first = await asker(1, { gpu: true });
    const second = await asker(2, { gpu: true });
    await first.look();
    await second.look();
    running.delete(1);
    expect(await second.look()).toBe('running');
    expect(selectByToken(second.db, first.ticket.token)?.state).toBe('ended');
  });

  it('holds the room while the command of a dead one still runs', async () => {
    const first = await asker(1, { gpu: true });
    const second = await asker(2, { gpu: true });
    await first.look();
    running.set(100, now);
    noteChild(first.db, first.ticket, 100, now);
    running.delete(1);
    await waits(60_000, [second]);
    expect(await second.look()).toBe('waiting: card');
    running.delete(100);
    expect(await second.look()).toBe('running');
  });

  it('holds the room while something seen under a dead holder and its command still runs', async () => {
    const first = await asker(1, { gpu: true });
    const second = await asker(2, { gpu: true });
    await first.look();
    running.set(100, now);
    noteChild(first.db, first.ticket, 100, now);
    // What the sampler saw under it: a grandchild that outlives both.
    running.set(101, now);
    updateMeasured(first.db, selectByToken(first.db, first.ticket.token)?.id ?? 0, now, undefined, [
      { pid: 101, start: now },
    ]);
    running.delete(1);
    running.delete(100);
    await waits(60_000, [second]);
    expect(await second.look()).toBe('waiting: card');
    // Its id handed out again is not it (far later: Linux and macOS say a start loosely).
    await waits(REUSED_MS, [second]);
    running.set(101, now);
    expect(await second.look()).toBe('running');
  });

  it('counts what a running turn is measured to take, only while the measure is recent', async () => {
    const first = await asker(1, { cpu: 2 });
    await first.look();
    const id = selectByToken(first.db, first.ticket.token)?.id ?? 0;
    // It reserved 2 of the 15 cores and takes 10: 5 are left, not 13.
    updateMeasured(first.db, id, now, { cpu: 10, ram: 1 }, []);
    const second = await asker(2, { cpu: 6 });
    expect(await second.look()).toBe('waiting: cpu');
    now += 12_001;
    await first.look();
    expect(await second.look()).toBe('running');
  });

  it('does not count twice what a measured turn already takes of the busy computer', async () => {
    const first = await asker(1, { cpu: 8 });
    await first.look();
    // The computer is busy with the 8 cores the turn takes, and 1 of the person's.
    load = { cpuBusy: 9, ramFreeGb: 32 };
    const second = await asker(2, { cpu: 6 });
    // Not measured, what it reserved is taken as still to come.
    expect(await second.look()).toBe('waiting: cpu');
    const id = selectByToken(first.db, first.ticket.token)?.id ?? 0;
    updateMeasured(first.db, id, now, { cpu: 8, ram: 1 }, []);
    expect(await second.look()).toBe('running');
  });

  it('stops counting what an unmeasured turn reserved twice once it has run a while', async () => {
    const first = await asker(1, { cpu: 8 });
    await first.look();
    // Nothing measures the turns: the 8 cores it takes are in what is busy.
    load = { cpuBusy: 8, ramFreeGb: 32 };
    const second = await asker(2, { cpu: 6 });
    expect(await second.look()).toBe('waiting: cpu');
    now += 2 * 60_000;
    await first.look();
    expect(await second.look()).toBe('running');
  });

  // A slow computer is read far apart: what a turn takes stands as long as its reading covers.
  it('keeps a measure for as long as its reading covers, and never one that is really old', async () => {
    const first = await asker(1, { cpu: 2 });
    await first.look();
    const id = selectByToken(first.db, first.ticket.token)?.id ?? 0;
    const read = (covers: number) => {
      insertSample(
        first.db,
        {
          at: now,
          covers,
          cpu: null,
          cpu_agents: null,
          ram: null,
          ram_agents: null,
          gpu: null,
          gpu_agents: null,
        },
        10 * 60_000,
      );
      updateMeasured(first.db, id, now, { cpu: 10, ram: 1 }, []);
    };
    read(20_000);
    const second = await asker(2, { cpu: 6 });
    now += 20_000;
    await first.look();
    expect(await second.look()).toBe('waiting: cpu');
    now += 10_000;
    await first.look();
    expect(await second.look()).toBe('running');

    // A reading that says it covers ten minutes is not believed for ten minutes.
    read(10 * 60_000);
    const third = await asker(3, { cpu: 6 });
    now += 91_000;
    await first.look();
    await second.look();
    expect(await third.look()).toBe('running');
  });

  it('says what is left in the mode that stands, at the first look after it changes', async () => {
    const left = async (system: TurnsSystem) =>
      (await readTurns(env, system)).waiting.map(({ has }) => has);
    setTurns(env, { enabled: true, mode: 'present' });
    const first = await asker(1, { cpu: 9 });
    await first.look();
    const second = await asker(2, { cpu: 8 });
    expect(await second.look()).toBe('waiting: cpu');
    expect(await left(first.system)).toEqual([3]);
    setTurns(env, { mode: 'all' });
    expect(await second.look()).toBe('waiting: cpu');
    expect(await left(first.system)).toEqual([6]);
  });

  // Each waiter looks with a load of its own: what the person reads must still come from one look.
  it('writes what every one waits for from one look, so no two say a different amount left', async () => {
    const left = async (system: TurnsSystem) =>
      (await readTurns(env, system)).waiting.map(({ has }) => has);
    const first = await asker(1, { cpu: 9 });
    await first.look();
    const second = await asker(2, { cpu: 8 });
    const third = await asker(3, { cpu: 12 });
    await second.look();
    expect(await left(first.system)).toEqual([6]);
    // Less is really free when the third looks (the running 9 are still to come): the second's row
    // says so too.
    load = { cpuBusy: 2, ramFreeGb: 32 };
    await third.look();
    expect(await left(first.system)).toEqual([5, 5]);
    // A look whose own reason is the same writes nothing, so they do not wake each other in turns.
    load = { cpuBusy: 0, ramFreeGb: 32 };
    await second.look();
    expect(await left(first.system)).toEqual([5, 5]);
    now += 6000;
    await second.look();
    expect(await left(first.system)).toEqual([6, 6]);
    // One that enters leaves less for those that wait, and they say it at once.
    const fourth = await asker(4, { cpu: 4 });
    expect(await fourth.look()).toBe('running');
    expect(await left(first.system)).toEqual([2, 2]);
  });

  it('takes a process id handed out again for another program, not for the holder', async () => {
    const first = await asker(1, { gpu: true });
    const second = await asker(2, { gpu: true });
    await first.look();
    await second.look();
    await waits(REUSED_MS, [second]);
    // The holder ended and another program has its id.
    running.set(1, now);
    expect(await second.look()).toBe('running');
  });

  it('asks the system when a process started only for one that stopped beating', async () => {
    const first = await asker(1, { gpu: true });
    const second = await asker(2, { gpu: true });
    await first.look();
    await second.look();
    await second.look();
    expect(startsRead).toEqual([]);
    now += 60_000;
    expect(await second.look()).toBe('waiting: card');
    expect(startsRead).toEqual([1]);
  });

  it('forgets a waiting one that died, and the room kept for it', async () => {
    const holder = await asker(1, { cpu: 10 });
    const big = await asker(2, { cpu: 8 });
    await holder.look();
    await big.look();
    await waits(STARVED_MS + 30_000, [big, holder]);
    const small = await asker(3, { cpu: 2 });
    expect(await small.look()).toBe('waiting: kept');
    running.delete(2);
    expect(await small.look()).toBe('running');
  });

  it('lets a big one in although small ones keep coming', async () => {
    let small = await asker(1, { cpu: 2 });
    await small.look();
    const big = await asker(2, { cpu: 14 });
    const entered: string[] = [];
    // A small one asks every 10 seconds and the one before it ends a while later: without room kept
    // there is always one running, and the big one never fits.
    for (let pid = 3; pid < 100 && !entered.includes('big'); pid++) {
      now += 10_000;
      if ((await big.look()) === 'running') entered.push('big');
      const next = await asker(pid, { cpu: 2 });
      const seen = await next.look();
      now += 10_000;
      endTurn(small.db, small.ticket, now);
      if (seen === 'running') small = next;
      else if ((await big.look()) === 'running') entered.push('big');
    }
    expect(entered).toEqual(['big']);
    expect(now - big.ticket.asked).toBeGreaterThanOrEqual(STARVED_MS);
  });

  it('counts no time waited for a sleep or a clock set forward or back', async () => {
    const holder = await asker(1, { cpu: 10 });
    const big = await asker(2, { cpu: 8 });
    await holder.look();
    await big.look();
    // Hours at once, both ways.
    now += 5 * 60 * 60_000;
    await big.look();
    await holder.look();
    now -= 2 * 60 * 60_000;
    await big.look();
    const small = await asker(3, { cpu: 2 });
    expect(await small.look()).toBe('running');
    expect(selectByToken(big.db, big.ticket.token)?.waited).toBe(0);
  });

  it('decides who enters inside the transaction, with who runs by then', async () => {
    const first = await asker(1, { gpu: true });
    const second = await asker(2, { gpu: true });
    // The other enters after the first one judged itself free to, and before it takes the lock.
    let entered = '';
    first.system.committable = async () => {
      entered = await second.look();
      return undefined;
    };
    expect(await first.look()).toBe('waiting: card');
    expect(entered).toBe('running');
  });

  it('does not bury a holder whose command was noted after it was judged dead', async () => {
    const first = await asker(1, { gpu: true });
    const second = await asker(2, { gpu: true });
    await first.look();
    await second.look();
    running.delete(1);
    second.system.load = async () => {
      running.set(100, now);
      noteChild(first.db, first.ticket, 100, now);
      return { ...load };
    };
    expect(await second.look()).toBe('waiting: card');
    expect(selectByToken(second.db, first.ticket.token)?.state).toBe('running');
  });

  it('reads memory again rather than looking round and round, when the turns change', async () => {
    const holder = await asker(1, { cpu: 15 });
    const small = await asker(2, { cpu: 1 });
    const big = await asker(3, { cpu: 10 });
    await holder.look();
    await small.look();
    await big.look();
    // The big one waited long and has room kept; the small one, which asked before it, passes it
    // only once it has waited as long, which is found inside the transaction.
    small.db.exec('UPDATE requests SET cpu = 8 WHERE pid = 1');
    small.db.prepare('UPDATE requests SET waited = ?, beat = ? WHERE pid = 3').run(STARVED_MS, now);
    small.db
      .prepare('UPDATE requests SET waited = ?, beat = ? WHERE pid = 2')
      .run(STARVED_MS - 1000, now - 2000);
    let looks = 0;
    small.system.load = async () => {
      if (++looks > 20) throw new Error('the look goes round and round');
      return { ...load };
    };
    expect(await small.look()).toBe('running');
  });

  it('reads how much memory can be committed only when someone would enter, and obeys it', async () => {
    const first = await asker(1, { gpu: true });
    await first.look();
    expect(commitReads).toBe(1);
    const second = await asker(2, { gpu: true });
    await second.look();
    await second.look();
    // Nobody can enter while the card is held: nothing to read.
    expect(commitReads).toBe(1);
    endTurn(first.db, first.ticket, now);
    commit = 2;
    expect(await second.look()).toBe('waiting: ram_others');
    commit = 30;
    now += 30_000;
    expect(await second.look()).toBe('running');
  });
});

describe('a size of ours, when the computer has less', () => {
  beforeEach(() => {
    on();
  });

  it('enters with what is there, and the row says those numbers', async () => {
    load = { cpuBusy: 0, ramFreeGb: 13 };
    const estimate = { cpu: 4, ram: 16, least: { cpu: 1, ram: 1 } };
    const first = await asker(1, estimate);
    const second = await asker(2, estimate);
    expect(await first.look()).toBe('running');
    expect(await second.look()).toBe('waiting: ram');
    const state = await readTurns(env, first.system);
    expect(state.working.map(({ cpu, ram }) => ({ cpu, ram }))).toEqual([{ cpu: 4, ram: 11 }]);
    // The one waiting still says what it asks for.
    expect(state.waiting.map(({ ram }) => ram)).toEqual([16]);
  });

  it('keeps numbers asked for exactly, and waits for the other programs', async () => {
    load = { cpuBusy: 0, ramFreeGb: 13 };
    const exact = await asker(1, { cpu: 8, ram: 16 });
    expect(await exact.look()).toBe('waiting: ram_others');
    load = { cpuBusy: 0, ramFreeGb: 32 };
    now += 1000;
    expect(await exact.look()).toBe('running');
    const state = await readTurns(env, exact.system);
    expect(state.working.map(({ ram }) => ram)).toEqual([16]);
  });
});

describe('what the desk reads', () => {
  it('says who works and who waits, and why, without the dead', async () => {
    on();
    const first = await asker(1, { gpu: true, label: 'train', project: 'p1' });
    const second = await asker(2, { gpu: true, label: 'build' });
    await first.look();
    await second.look();
    const system = processNamed(9);
    const state = await readTurns(env, system);
    expect(state).toMatchObject({
      enabled: true,
      mode: 'all',
      computer: { cores: 16, ramGb: 32 },
      working: [{ project: 'p1', label: 'train', gpu: true }],
      waiting: [{ label: 'build', why: 'card' }],
    });
    running.delete(1);
    running.delete(2);
    expect(await readTurns(env, system)).toMatchObject({ working: [], waiting: [] });
  });

  it('is empty with the switch off, and makes no file', async () => {
    expect(await readTurns(env, processNamed(9))).toMatchObject({
      enabled: false,
      working: [],
      waiting: [],
    });
    expect(existsSync(turnsPath(env))).toBe(false);
  });

  it('keeps the numbers the reason was said with', async () => {
    setTurns(env, { enabled: true, mode: 'present' });
    const first = await asker(1, { cpu: 9 });
    const second = await asker(2, { cpu: 8 });
    await first.look();
    await second.look();
    // 16 cores less the 4 kept for the person and the 9 taken: 3 are left.
    expect((await readTurns(env, processNamed(9))).waiting).toMatchObject([
      { why: 'cpu', needs: 8, has: 3 },
    ]);
  });
});

describe('a turn whose asker is gone while its programs run', () => {
  async function left() {
    on();
    const holder = await asker(1, { gpu: true, label: 'train' });
    const next = await asker(2, { gpu: true });
    await holder.look();
    await next.look();
    running.set(100, now);
    noteChild(holder.db, holder.ticket, 100, now);
    const desk = processNamed(9);
    return { holder, next, desk, id: selectByToken(holder.db, holder.ticket.token)?.id ?? 0 };
  }

  it('is said so, and only once the asker is gone', async () => {
    const { desk } = await left();
    expect((await readTurns(env, desk)).working).toMatchObject([{ label: 'train', left: false }]);
    running.delete(1);
    now += 30_000;
    expect((await readTurns(env, desk)).working).toMatchObject([{ label: 'train', left: true }]);
  });

  it('is freed when the person says, without ending any program', async () => {
    const { next, desk, id } = await left();
    running.delete(1);
    now += 30_000;
    expect(await freeTurn(env, desk, id)).toBe('freed');
    expect(running.has(100)).toBe(true);
    expect((await readTurns(env, desk)).working).toEqual([]);
    expect(await next.look()).toBe('running');
    // A second press finds nothing left to free.
    expect(await freeTurn(env, desk, id)).toBe('gone');
  });

  it('is never freed while its asker is there', async () => {
    const { next, desk, id } = await left();
    expect(await freeTurn(env, desk, id)).toBe('held');
    expect(await next.look()).toBe('waiting: card');
  });

  it('frees nothing, and makes no file, with the switch off', async () => {
    expect(await freeTurn(env, processNamed(9), 1)).toBe('gone');
    expect(existsSync(turnsPath(env))).toBe(false);
  });
});
