import { describe, expect, it } from 'vitest';
import type { Failure, Found, Npm } from './terminal-npm.ts';
import {
  ASK_PAUSES,
  DELAYS,
  type InstallResult,
  type Marker,
  type SyncPort,
  type SyncView,
  TerminalSync,
} from './terminal-sync.ts';

const NPM: Npm = { node: '/n/node', cli: '/n/npm-cli.js' };
const OLD: Found = { kind: 'npm', version: '0.10.0', prefix: '/p', writable: true };

// A machine the sync runs on: the otea found, the versions it answers one after the other (the last
// one repeats), what the files say after an install, and what npm does.
function machine(o: {
  found?: Found;
  // What the files say once an install has run (default: as before).
  after?: Found;
  app?: string;
  terminal?: (string | undefined)[];
  installs?: InstallResult[];
  enabled?: boolean;
  npm?: Npm | undefined;
  published?: 'yes' | 'no' | 'unknown';
  marker?: unknown;
  locked?: 'busy' | 'failed';
  cut?: boolean;
  gate?: Promise<void>;
  oldServer?: () => boolean;
}) {
  const asked = [...(o.terminal ?? ['0.10.0'])];
  const installs = [...(o.installs ?? [{ ok: true } as InstallResult])];
  const timers: { ms: number; fn: () => void; live: boolean }[] = [];
  const log: string[] = [];
  const store: { marker: unknown; pauses: number[] } = { marker: o.marker, pauses: [] };
  let enabled = o.enabled ?? true;
  let clock = 1_000_000;
  let installed = false;
  const first = o.found ?? OLD;
  const port: SyncPort = {
    app: o.app ?? '0.11.0',
    inspect: () => (installed ? (o.after ?? first) : first),
    npm: () => ('npm' in o ? o.npm : NPM),
    cut: (prefix) => (o.cut ?? false) && prefix === '/p',
    asked: async () => (asked.length > 1 ? asked.shift() : asked[0]),
    install: async (plan) => {
      installed = true;
      log.push(`install ${plan.version} into ${plan.prefix}`);
      await o.gate;
      return installs.shift() ?? { ok: true };
    },
    published: async () => o.published ?? 'no',
    pause: async (ms) => {
      store.pauses.push(ms);
    },
    marker: {
      write: (m: Marker) => {
        store.marker = m;
      },
      clear: () => {
        store.marker = undefined;
      },
      read: () => store.marker,
    },
    lock: () => (o.locked ? { kind: o.locked } : { kind: 'held', release: () => {} }),
    serverOfOther: async () => o.oldServer?.() ?? false,
    now: () => clock,
    later: (ms, fn) => {
      const timer = {
        ms,
        live: true,
        fn: () => {
          timer.live = false;
          fn();
        },
      };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    enabled: () => enabled,
    setEnabled: (on) => {
      enabled = on;
    },
  };
  const sync = new TerminalSync(port);
  const seen: SyncView[] = [];
  sync.subscribe((view) => seen.push(view));
  return {
    sync,
    log,
    timers,
    seen,
    store,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}
const fail = (failure: Failure, timedOut = false): InstallResult => ({
  ok: false,
  failure,
  timedOut,
});
const MARK: Marker = { from: '0.10.0', to: '0.11.0', prefix: '/p' };

describe('the terminal otea follows the app', () => {
  it('installs exactly the app version and says so only once asking otea --version agrees', async () => {
    const m = machine({ terminal: ['0.11.0'] });
    await m.sync.run('start');
    expect(m.log).toEqual(['install 0.11.0 into /p']);
    expect(m.sync.view()).toMatchObject({ state: 'done', version: '0.11.0', from: '0.10.0' });
    expect(m.seen.map((v) => v.state)).toEqual(['updating', 'done']);
    // The marker was there while npm worked, and is gone once the version is verified.
    expect(m.store.marker).toBeUndefined();
  });

  it('does not say it worked when npm said ok and the terminal still runs the old one', async () => {
    const m = machine({ terminal: ['0.10.0'] });
    await m.sync.run('start');
    expect(m.sync.view()).toMatchObject({ state: 'failed', reason: 'npm' });
  });

  it('does nothing for an equal or newer terminal, a link, a checkout, the app, or when off', async () => {
    for (const found of [
      { kind: 'npm', version: '0.11.0', prefix: '/p', writable: true },
      { kind: 'npm', version: '0.12.0', prefix: '/p', writable: true },
      { kind: 'link' },
      { kind: 'checkout' },
      { kind: 'pnpm' },
      { kind: 'app' },
      { kind: 'none' },
      { kind: 'broken', prefix: '/p' },
    ] as Found[]) {
      const m = machine({ found });
      await m.sync.run('start');
      expect(m.log).toEqual([]);
      expect(m.sync.view().state).toBe('idle');
    }
    const off = machine({ enabled: false });
    await off.sync.run('start');
    expect(off.log).toEqual([]);
    expect(off.sync.view()).toMatchObject({ state: 'idle', enabled: false });
  });

  it('shows the command and does not try when the folder cannot be written', async () => {
    const m = machine({ found: { ...OLD, writable: false } as Found });
    await m.sync.run('start');
    expect(m.log).toEqual([]);
    expect(m.sync.view()).toMatchObject({ state: 'failed', reason: 'permission' });
  });

  it('shows the command when no npm of that installation is found', async () => {
    const m = machine({ npm: undefined });
    await m.sync.run('start');
    expect(m.log).toEqual([]);
    expect(m.sync.view()).toMatchObject({ state: 'failed', reason: 'no-npm' });
  });

  // A server running from those files would serve the new pages with its old code.
  it('does not replace the files under a running server of another version, and says so', async () => {
    let running = true;
    const h = machine({ terminal: ['0.11.0'], oldServer: () => running });

    await h.sync.run('start');

    expect(h.log).toEqual([]);
    expect(h.sync.view()).toMatchObject({ state: 'busy', reason: 'server', version: '0.11.0' });

    running = false;
    h.timers[0]?.fn();
    await h.sync.idle();

    expect(h.log).toEqual(['install 0.11.0 into /p']);
  });

  it('runs one install at a time, here and across instances of the app', async () => {
    const m = machine({ terminal: ['0.11.0'] });
    await Promise.all([m.sync.run('start'), m.sync.run('window'), m.sync.run('window')]);
    expect(m.log).toHaveLength(1);
    // Another copy holds it: said, and looked at again later (never silent).
    const other = machine({ locked: 'busy' });
    await other.sync.run('start');
    expect(other.log).toEqual([]);
    expect(other.sync.view()).toMatchObject({ state: 'busy', reason: 'elsewhere' });
    expect(other.sync.view().next).toBe(1_000_000 + DELAYS[0]);
    // Nothing could say that none does: the command is shown.
    const unsure = machine({ locked: 'failed' });
    await unsure.sync.run('start');
    expect(unsure.log).toEqual([]);
    expect(unsure.sync.view()).toMatchObject({ state: 'failed', reason: 'lock' });
  });

  it('keeps «updated too» when the window opens later, and tries nothing', async () => {
    const m = machine({ terminal: ['0.11.0'] });
    await m.sync.run('start');
    await m.sync.run('window');
    expect(m.log).toHaveLength(1);
    expect(m.sync.view().state).toBe('done');
  });
});

describe('a version the public registry does not have yet', () => {
  it('is not an error: it says so and looks again later, a few times, then waits for the next start', async () => {
    const m = machine({ installs: Array(8).fill(fail('unpublished')), terminal: ['0.10.0'] });
    await m.sync.run('start');
    expect(m.sync.view()).toMatchObject({ state: 'unpublished', version: '0.11.0' });
    expect(m.sync.view().next).toBe(1_000_000 + DELAYS[0]);
    expect(DELAYS).toHaveLength(3);
    for (let i = 0; i < DELAYS.length; i++) {
      const timer = m.timers.filter((t) => t.live).at(-1);
      expect(timer?.ms).toBe(DELAYS[i]);
      m.advance(DELAYS[i] ?? 0);
      timer?.fn();
      await m.sync.idle();
    }
    expect(m.log).toHaveLength(4);
    expect(m.sync.view().next).toBeUndefined();
    expect(m.timers.filter((t) => t.live)).toHaveLength(0);
  });

  it('installs when a later look finds it published', async () => {
    const m = machine({
      installs: [fail('unpublished'), { ok: true }],
      terminal: ['0.10.0', '0.11.0'],
    });
    await m.sync.run('start');
    m.timers.find((t) => t.live)?.fn();
    await m.sync.idle();
    expect(m.sync.view()).toMatchObject({ state: 'done', version: '0.11.0' });
  });

  it('is said only when the registry itself says so: ETARGET with the version published is a setting held back', async () => {
    for (const [published, reason] of [
      ['yes', 'held'],
      ['unknown', 'npm'],
    ] as const) {
      const m = machine({ installs: [fail('unpublished')], published });
      await m.sync.run('start');
      expect(m.sync.view()).toMatchObject({ state: 'failed', reason });
      expect(m.timers).toHaveLength(0);
    }
  });

  it('is looked at again when the window opens, at most every few minutes', async () => {
    const m = machine({ installs: Array(5).fill(fail('unpublished')) });
    await m.sync.run('start');
    await m.sync.run('window');
    expect(m.log).toHaveLength(1);
    m.advance(11 * 60_000);
    await m.sync.run('window');
    expect(m.log).toHaveLength(2);
  });
});

describe('a file in use', () => {
  it('is not a missing right: it says something was using it and looks again later', async () => {
    const m = machine({ installs: [fail('busy')] });
    await m.sync.run('start');
    expect(m.sync.view()).toMatchObject({ state: 'busy', version: '0.11.0' });
    expect(m.sync.view().next).toBe(1_000_000 + DELAYS[0]);
    expect(m.sync.view().reason).toBeUndefined();
  });
});

describe('an install that goes wrong', () => {
  it('says it could not and why, when the terminal is as it was', async () => {
    for (const [failure, reason] of [
      ['permission', 'permission'],
      ['network', 'network'],
      ['auth', 'auth'],
      ['other', 'npm'],
    ] as const) {
      const m = machine({ installs: [fail(failure)], terminal: ['0.10.0'] });
      await m.sync.run('start');
      expect(m.sync.view()).toMatchObject({ state: 'failed', reason });
      expect(m.log).toHaveLength(1);
    }
  });

  it('a timeout that left the old one working is a timeout', async () => {
    const m = machine({ installs: [fail('other', true)], terminal: ['0.10.0'] });
    await m.sync.run('start');
    expect(m.sync.view()).toMatchObject({ state: 'failed', reason: 'timeout' });
    expect(m.log).toHaveLength(1);
  });

  it('is done when it finished in spite of the error (the answer is what counts)', async () => {
    const m = machine({ installs: [fail('other', true)], terminal: ['0.11.0'] });
    await m.sync.run('start');
    expect(m.sync.view().state).toBe('done');
  });
});

describe('an otea that does not answer right after npm', () => {
  it('is asked again, with pauses, and a late right answer is done: no downgrade', async () => {
    const m = machine({ terminal: [undefined, undefined, '0.11.0'] });
    await m.sync.run('start');
    expect(m.sync.view()).toMatchObject({ state: 'done', version: '0.11.0' });
    expect(m.log).toEqual(['install 0.11.0 into /p']);
    expect(m.store.pauses).toEqual(ASK_PAUSES.slice(0, 2));
  });

  it('with no answer at all and the files showing the new version, it is not known: no way back, a marker kept', async () => {
    const m = machine({
      terminal: [undefined],
      after: { kind: 'npm', version: '0.11.0', prefix: '/p', writable: true },
    });
    await m.sync.run('start');
    expect(m.log).toHaveLength(1);
    expect(m.sync.view()).toMatchObject({ state: 'failed', reason: 'unverified' });
    expect(m.sync.view().rolledBack).toBeUndefined();
    expect(m.store.marker).toEqual(MARK);
  });

  it('with no answer and the old files still there, it is not known either', async () => {
    const m = machine({ terminal: [undefined] });
    await m.sync.run('start');
    expect(m.log).toHaveLength(1);
    expect(m.sync.view()).toMatchObject({ state: 'failed', reason: 'unverified' });
  });

  it('puts the earlier version back once, only when the files prove nothing is left (the package is gone)', async () => {
    const m = machine({
      installs: [fail('other'), { ok: true }],
      terminal: [undefined, undefined, undefined, undefined, '0.10.0'],
      after: { kind: 'broken', prefix: '/p' },
    });
    await m.sync.run('start');
    expect(m.log).toEqual(['install 0.11.0 into /p', 'install 0.10.0 into /p']);
    expect(m.sync.view()).toMatchObject({ state: 'failed', reason: 'broken', rolledBack: true });
    expect(m.store.marker).toBeUndefined();
  });

  it('says plainly when the way back did not work either, and keeps the marker for the next start', async () => {
    const m = machine({
      installs: [fail('other'), fail('other')],
      terminal: [undefined],
      after: { kind: 'broken', prefix: '/p' },
    });
    await m.sync.run('start');
    expect(m.log).toHaveLength(2);
    expect(m.sync.view()).toMatchObject({ state: 'failed', reason: 'broken', rolledBack: false });
    expect(m.store.marker).toEqual(MARK);
  });

  it('a timed-out install that left nothing working is undone too', async () => {
    const m = machine({
      installs: [fail('other', true), { ok: true }],
      terminal: [undefined, undefined, undefined, undefined, '0.10.0'],
      after: { kind: 'none' },
    });
    await m.sync.run('start');
    expect(m.sync.view()).toMatchObject({ reason: 'broken', rolledBack: true });
  });
});

describe('an install that was cut (a kill, a power cut, a quit)', () => {
  it('is repaired at the next start: the shim stands with no package, the marker says what was meant', async () => {
    const m = machine({
      found: { kind: 'broken', prefix: '/p' },
      marker: MARK,
      terminal: ['0.11.0'],
    });
    await m.sync.run('start');
    expect(m.log).toEqual(['install 0.11.0 into /p']);
    expect(m.sync.view()).toMatchObject({ state: 'done', version: '0.11.0', from: '0.10.0' });
    expect(m.store.marker).toBeUndefined();
  });

  it('is finished or put back even with the switch off (the person is left an otea that works)', async () => {
    const m = machine({
      found: { kind: 'broken', prefix: '/p' },
      marker: MARK,
      enabled: false,
      terminal: ['0.11.0'],
    });
    await m.sync.run('start');
    expect(m.sync.view()).toMatchObject({ state: 'done', enabled: false });
  });

  it('is repaired when npm took the command away too (nothing found), if the place is one the PATH leads to', async () => {
    const m = machine({ found: { kind: 'none' }, marker: MARK, cut: true, terminal: ['0.11.0'] });
    await m.sync.run('start');
    expect(m.log).toEqual(['install 0.11.0 into /p']);
    expect(m.sync.view().state).toBe('done');
    // The place is not one the PATH leads to: nothing is believed, nothing is run.
    const other = machine({ found: { kind: 'none' }, marker: MARK, cut: false });
    await other.sync.run('start');
    expect(other.log).toEqual([]);
    expect(other.store.marker).toBeUndefined();
  });

  it("a cut install whose marker names an older version than the app now runs installs the app's", async () => {
    const m = machine({
      found: { kind: 'broken', prefix: '/p' },
      marker: { from: '0.9.0', to: '0.10.0', prefix: '/p' },
      terminal: ['0.11.0'],
    });
    await m.sync.run('start');
    expect(m.log).toEqual(['install 0.11.0 into /p']);
    expect(m.sync.view()).toMatchObject({ state: 'done', version: '0.11.0', from: '0.9.0' });
  });

  it('is never acted on from a marker of another folder, a strange one, or one that is no upgrade', async () => {
    const strange: unknown[] = [
      { ...MARK, prefix: '/another' },
      { from: '0.10.0', to: 'latest', prefix: '/p' },
      { from: '0.11.0', to: '0.10.0', prefix: '/p' },
      { from: '0.10.0', to: '0.11.0', prefix: 'relative/dir' },
      { from: 12, to: 13, prefix: ['/p'] },
      'a string',
      [],
    ];
    for (const marker of strange) {
      const m = machine({ found: { kind: 'broken', prefix: '/p' }, marker });
      await m.sync.run('start');
      expect(m.log, JSON.stringify(marker)).toEqual([]);
      expect(m.store.marker).toBeUndefined();
    }
  });

  it('a marker with an otea that works and answers the version it names is only cleared', async () => {
    const m = machine({
      found: { kind: 'npm', version: '0.11.0', prefix: '/p', writable: true },
      marker: MARK,
      terminal: ['0.11.0'],
    });
    await m.sync.run('start');
    expect(m.log).toEqual([]);
    expect(m.store.marker).toBeUndefined();
  });

  it('a marker with files that look right but no answer is said once, in this run, and is not for ever', async () => {
    const found: Found = { kind: 'npm', version: '0.11.0', prefix: '/p', writable: true };
    const m = machine({ found, marker: MARK, terminal: [undefined] });
    // The run that has just installed (a window opened later) says it is not confirmed.
    await m.sync.run('window');
    expect(m.log).toEqual([]);
    expect(m.sync.view()).toMatchObject({ state: 'failed', reason: 'unverified' });
    expect(m.store.marker).toEqual(MARK);
    // At a later start: the marker goes and nothing more is said.
    const later = machine({ found, marker: MARK, terminal: [undefined] });
    await later.sync.run('start');
    expect(later.store.marker).toBeUndefined();
    expect(later.sync.view().state).toBe('idle');
    expect(later.log).toEqual([]);
  });

  it('a repair that keeps failing has the same pauses as the rest: not again at every window open', async () => {
    const m = machine({
      found: { kind: 'broken', prefix: '/p' },
      marker: MARK,
      installs: [fail('other'), fail('other'), fail('other'), fail('other')],
      terminal: [undefined],
      after: { kind: 'broken', prefix: '/p' },
    });
    await m.sync.run('start');
    const first = m.log.length;
    await m.sync.run('window');
    await m.sync.run('window');
    expect(m.log).toHaveLength(first);
    m.advance(11 * 60_000);
    await m.sync.run('window');
    expect(m.log.length).toBeGreaterThan(first);
  });

  it("believes a marker only if it is from an older (or the same) version to the app's own", async () => {
    const ok = (marker: unknown) => {
      const m = machine({ found: { kind: 'broken', prefix: '/p' }, marker, terminal: ['0.11.0'] });
      return m.sync.run('start').then(() => m.log.length > 0);
    };
    expect(await ok({ from: '0.10.0', to: '0.11.0', prefix: '/p' })).toBe(true);
    expect(await ok({ from: '0.11.0', to: '0.11.0', prefix: '/p' })).toBe(true);
    // To an older version than the app's (it was cut while an update applied the next one): believed,
    // and the repair installs the app's.
    expect(await ok({ from: '0.9.0', to: '0.10.0', prefix: '/p' })).toBe(true);
    // To a version newer than the app's, or from a newer one: not believed.
    expect(await ok({ from: '0.10.0', to: '0.12.0', prefix: '/p' })).toBe(false);
    expect(await ok({ from: '0.12.0', to: '0.11.0', prefix: '/p' })).toBe(false);
  });

  it('with no npm to repair with, shows the command', async () => {
    const m = machine({ found: { kind: 'broken', prefix: '/p' }, marker: MARK, npm: undefined });
    await m.sync.run('start');
    expect(m.sync.view()).toMatchObject({ state: 'failed', reason: 'no-npm' });
  });

  it('says it is busy while npm works, for the app to wait a moment before it quits', async () => {
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const m = machine({ gate, terminal: ['0.11.0'] });
    const run = m.sync.run('start');
    await new Promise((done) => setTimeout(done, 0));
    expect(m.sync.busy()).toBe(true);
    expect(m.store.marker).toEqual(MARK);
    open();
    await run;
    expect(m.sync.busy()).toBe(false);
  });
});

describe('once the person asked to restart and update', () => {
  it('nothing starts npm: not the start, a window open, a timer or a retry', async () => {
    const m = machine({ installs: [fail('unpublished')] });
    await m.sync.run('start');
    expect(m.log).toHaveLength(1);
    m.sync.freeze();
    // The timer that was waiting is gone, and a window open or a start starts nothing.
    expect(m.timers.filter((t) => t.live)).toHaveLength(0);
    m.advance(60 * 60_000);
    await m.sync.run('window');
    await m.sync.run('start');
    await m.sync.run('timer');
    expect(m.log).toHaveLength(1);
    // The update could not start: it may work again.
    m.sync.thaw();
    await m.sync.run('window');
    expect(m.log).toHaveLength(2);
  });

  it('an install already running is left to end, and none follows it', async () => {
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const m = machine({ gate, installs: [fail('busy')] });
    const run = m.sync.run('start');
    await new Promise((done) => setTimeout(done, 0));
    m.sync.freeze();
    open();
    await run;
    expect(m.log).toHaveLength(1);
    expect(m.timers.filter((t) => t.live)).toHaveLength(0);
  });
});

describe('the switch', () => {
  it('turned off, stops what was waiting and says nothing', async () => {
    const m = machine({ installs: [fail('unpublished')] });
    await m.sync.run('start');
    m.sync.setEnabled(false);
    expect(m.timers.filter((t) => t.live)).toHaveLength(0);
    expect(m.sync.view()).toMatchObject({ state: 'idle', enabled: false });
    await m.sync.run('window');
    expect(m.log).toHaveLength(1);
  });

  it('turned off while it installs: nothing new starts, and the view says what is stored', async () => {
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const m = machine({ gate, installs: [fail('unpublished')] });
    const run = m.sync.run('start');
    await new Promise((done) => setTimeout(done, 0));
    m.sync.setEnabled(false);
    expect(m.sync.view()).toMatchObject({ state: 'updating', enabled: false });
    open();
    await run;
    // No look later, no further install.
    expect(m.timers).toHaveLength(0);
    expect(m.log).toHaveLength(1);
    expect(m.sync.view()).toMatchObject({ state: 'unpublished', enabled: false });
    expect(m.sync.view().next).toBeUndefined();
  });
});
