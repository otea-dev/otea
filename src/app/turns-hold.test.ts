import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readTurns, setTurns, type TurnsSystem, turnsPath } from './turns.ts';
import { systemTurns } from './turns-computer.ts';
import { holdTurn } from './turns-hold.ts';

// The turn Otea holds for its own checks, in a process that lives on (an MCP server): a busy turns
// file must not let the checks run with no turn, nor leave a row nobody can end.

describe('a turn Otea holds, with the turns file busy', () => {
  let home: string;
  let env: { OTEA_HOME: string };
  let busy: number;
  let locker: DatabaseSync | undefined;

  const computer = (): TurnsSystem => ({
    ...systemTurns(),
    computer: () => ({ cores: 8, ramGb: 16 }),
    load: async () => ({ cpuBusy: busy, ramFreeGb: 16 }),
    committable: async () => undefined,
  });
  const ask = (system: TurnsSystem, waitMs: number) =>
    holdTurn(
      env,
      { project: null, label: 'Checks', program: 'otea' },
      { system, waitMs, signal: new AbortController().signal },
    );
  const rows = async () => {
    const state = await readTurns(env, computer());
    return { working: state.working.length, waiting: state.waiting.length };
  };
  const eventually = async (read: () => Promise<boolean>) => {
    for (let n = 0; n < 200 && !(await read()); n++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(await read()).toBe(true);
  };

  // Another process in the middle of a write; with `reads`, one that lets nobody read either.
  function lock(reads = false) {
    locker = new DatabaseSync(turnsPath(env));
    if (reads) locker.exec('PRAGMA locking_mode = EXCLUSIVE');
    locker.exec('BEGIN EXCLUSIVE');
    if (reads) locker.exec('UPDATE settings SET enabled = enabled');
  }
  function unlock() {
    locker?.exec('COMMIT');
    locker?.close();
    locker = undefined;
  }

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'otea-hold-'));
    env = { OTEA_HOME: home };
    busy = 0;
    setTurns(env, { enabled: true, mode: 'all' });
  });

  afterEach(() => {
    if (locker) unlock();
    setTurns(env, { enabled: false });
    rmSync(home, { recursive: true, force: true, maxRetries: 10 });
  });

  it('ends a turn it could not give back at once, when the file takes it again', async () => {
    const hold = await ask(computer(), 10_000);
    if (hold.kind !== 'held') throw new Error(hold.kind);
    lock();
    hold.release();
    unlock();
    await eventually(async () => (await rows()).working === 0);
  }, 60_000);

  it('answers that it waits, and leaves no row, when the file is busy at the deadline', async () => {
    busy = 8;
    const asked = ask(computer(), 1500);
    await eventually(async () => (await rows()).waiting === 1);
    lock();
    const hold = await asked;
    unlock();
    expect(hold.kind).toBe('waiting');
    await eventually(async () => (await rows()).waiting === 0);
  }, 60_000);

  it('takes a switch it cannot read for one that may be on', async () => {
    lock(true);
    const hold = await ask(computer(), 0);
    unlock();
    expect(hold.kind).toBe('waiting');
  }, 60_000);

  it('leaves no row behind when it gives up on the turns', async () => {
    busy = 8;
    let reads = 0;
    const failing: TurnsSystem = {
      ...computer(),
      load: async () => {
        if (reads++ > 0) throw new Error('the load cannot be read');
        return { cpuBusy: 8, ramFreeGb: 16 };
      },
    };
    expect((await ask(failing, 30_000)).kind).toBe('free');
    expect((await rows()).waiting).toBe(0);
  }, 60_000);
});
