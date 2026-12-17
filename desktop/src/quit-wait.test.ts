import { describe, expect, it } from 'vitest';
import { quitDecision, SYNC_WAIT_MS, waitForSync } from './quit-wait.ts';

// The app, as main.ts wires it: «Restart and update» waits once for npm then runs quitAndInstall, which
// raises `before-quit`; a plain quit waits once and then quits.
function app(npmBusyFor: number | 'forever') {
  const log: string[] = [];
  let busy = npmBusyFor !== 0;
  let release: () => void = () => {};
  const idle = new Promise<void>((done) => {
    release = () => {
      busy = false;
      done();
    };
  });
  const sleeps: number[] = [];
  const sleep = (ms: number) => {
    sleeps.push(ms);
    // The clock reaches the time: npm either finished by then or is still running.
    return new Promise<void>((done) => {
      if (typeof npmBusyFor === 'number' && npmBusyFor <= ms) release();
      done();
    });
  };
  const wait = () => waitForSync({ busy: () => busy, idle: () => idle, sleep });
  let restarting = false;
  let waited = false;
  const beforeQuit = async () => {
    const decision = quitDecision({ restarting, busy, waited });
    log.push(`before-quit ${decision}`);
    if (decision === 'wait') {
      waited = true;
      await wait();
      log.push('app.quit');
      return beforeQuit();
    }
    return decision;
  };
  const restart = async () => {
    log.push('tap');
    await wait();
    restarting = true;
    log.push('quitAndInstall');
    return beforeQuit();
  };
  return { log, restart, beforeQuit, sleeps, release };
}

describe('quitting while npm replaces the terminal otea', () => {
  it('«Restart and update» waits once, then quitAndInstall really runs and its quit is not held again', async () => {
    const a = app(5_000);
    const result = await a.restart();
    expect(a.log).toEqual(['tap', 'quitAndInstall', 'before-quit go']);
    expect(result).toBe('go');
    expect(a.sleeps).toHaveLength(1);
  });

  it('with npm still running after the wait, the update still runs: it is never turned into a plain quit', async () => {
    const a = app('forever');
    const result = await a.restart();
    // One wait of the longest allowed, then the install; the quit it raises goes through.
    expect(a.sleeps).toEqual([SYNC_WAIT_MS]);
    expect(a.log).toEqual(['tap', 'quitAndInstall', 'before-quit go']);
    expect(result).toBe('go');
  });

  it('a plain quit waits once and then quits', async () => {
    const a = app('forever');
    await a.beforeQuit();
    expect(a.log).toEqual(['before-quit wait', 'app.quit', 'before-quit go']);
    expect(a.sleeps).toHaveLength(1);
  });

  it('a quit from the tray while the update waits is held, not made a plain quit: the update applies it', async () => {
    // The person tapped «Restart and update»: asked, not yet restarting.
    expect(quitDecision({ restarting: false, updateAsked: true, busy: true, waited: false })).toBe(
      'hold',
    );
    expect(quitDecision({ restarting: false, updateAsked: true, busy: false, waited: true })).toBe(
      'hold',
    );
    // Once the installer is on its way, its own quit goes through.
    expect(quitDecision({ restarting: true, updateAsked: true, busy: true, waited: false })).toBe(
      'go',
    );
    // Nobody asked for an update: as before.
    expect(quitDecision({ restarting: false, updateAsked: false, busy: true, waited: false })).toBe(
      'wait',
    );
    expect(quitDecision({ restarting: false, busy: false, waited: false })).toBe('go');
  });

  it('waits for nothing when npm is not running', async () => {
    const a = app(0);
    await a.restart();
    expect(a.sleeps).toEqual([]);
    expect(a.log).toEqual(['tap', 'quitAndInstall', 'before-quit go']);
  });
});
