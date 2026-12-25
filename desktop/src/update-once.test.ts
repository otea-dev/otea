// Several versions behind, one restart leaves the person on the latest, and the version named is
// the one installed. The fake feed behaves as electron-updater does with its one cached file
// (fake-updates.ts).
import { describe, expect, it } from 'vitest';
import { fakeFeed } from './fake-updates.ts';
import { type Restart, startUpdates, WAKE_AFTER_MS } from './updates.ts';

const settle = () => new Promise((done) => setTimeout(done, 0));

function rig(first?: string, over: Partial<Parameters<typeof startUpdates>[0]> = {}) {
  const feed = fakeFeed('0.19.0');
  if (first) feed.publish(first);
  const phases: string[] = [];
  const said: Restart[] = [];
  const offered: string[] = [];
  let tick: () => void = () => {};
  let now = 1_000_000;
  const flow = startUpdates({
    updater: feed.updater,
    mode: 'install',
    releasesUrl: 'https://example.test/releases',
    every: (_ms, run) => {
      tick = run;
      return () => {
        tick = () => {};
      };
    },
    now: () => now,
    quickLookMs: 30,
    onPhase: (phase, version) => void phases.push(version ? `${phase}:${version}` : phase),
    onRestart: (restart) => {
      if (restart) said.push(restart);
    },
    onNotice: (notice) => offered.push(notice.version),
    onWithdraw: () => offered.push('withdrawn'),
    log: () => {},
    ...over,
  });
  // What main does with a tap: install only when the flow says so.
  const tap = async () => {
    const go = await flow.restart();
    if (go) feed.install();
    return go;
  };
  return {
    feed,
    flow,
    phases,
    said,
    offered,
    tap,
    later: (ms: number) => {
      now += ms;
    },
    tick: async () => {
      tick();
      await settle();
    },
  };
}

const newest = (said: Restart[]) =>
  said.flatMap((r) => (r.state === 'newer' ? [r.version] : [])).at(-1);

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe('a download nobody tapped for', () => {
  it('says how far it is, whole numbers and each one once', async () => {
    const far: number[] = [];
    const r = rig(undefined, { onProgress: (percent) => void far.push(percent) });
    await settle();
    r.feed.publish('0.20.0');
    const release = r.feed.holdDownloads();
    await r.tick();
    for (const percent of [10.2, 10.7, 40, 90]) r.feed.progress(percent);
    release();
    expect(far).toEqual([1, 10, 40, 90]);
    expect(r.said).toEqual([]);
  });
});

describe('a restart nobody sees coming never happens', () => {
  it('asks before restarting into the newer one it downloaded; a no leaves it ready', async () => {
    const asked: string[] = [];
    let calm = false;
    const r = rig('0.20.0', {
      confirm: async (version) => {
        asked.push(version);
        return calm;
      },
    });
    await settle();
    r.feed.publish('0.21.0');
    expect(await r.tap()).toBe(false);
    expect(asked).toEqual(['0.21.0']);
    expect(r.phases.at(-1)).toBe('ready:0.21.0');
    expect(r.feed.state.installed).toEqual([]);
    // The person's next tap finds nothing newer: it restarts at once, with no second question.
    calm = true;
    expect(await r.tap()).toBe(true);
    expect(asked).toEqual(['0.21.0']);
    expect(r.feed.state.installed).toEqual(['0.21.0']);
  });

  it('a cancel while it is asking stops the restart', async () => {
    const r = rig('0.20.0', { confirm: () => new Promise<boolean>(() => {}) });
    await settle();
    r.feed.publish('0.21.0');
    const tapped = r.tap();
    await wait(10);
    r.flow.cancelRestart();
    expect(await tapped).toBe(false);
    expect(r.feed.state.installed).toEqual([]);
  });

  it('says once for each tap that there is a newer one, however far the download gets', async () => {
    const found: string[] = [];
    const r = rig('0.20.0', { onNewer: (version) => found.push(version) });
    await settle();
    r.feed.publish('0.21.0');
    const release = r.feed.holdDownloads();
    const tapped = r.tap();
    await settle();
    for (const percent of [10, 40, 90]) r.feed.progress(percent);
    release();
    await tapped;
    expect(found).toEqual(['0.21.0']);
  });
});

describe('a download that stops moving', () => {
  // Until the flow says it gave up: the stall is a timer of its own, which a loaded runner may run
  // late.
  const givenUp = async (r: ReturnType<typeof rig>) => {
    const deadline = Date.now() + 4_000;
    while (!r.phases.at(-1)?.startsWith('failed:') && Date.now() < deadline) await wait(5);
  };

  it('is given up, said, and looking works again', async () => {
    const r = rig('0.20.0', { stallMs: 40 });
    await settle();
    r.feed.publish('0.21.0');
    r.feed.holdDownloads();
    await r.tick();
    await givenUp(r);
    expect(r.phases.at(-1)).toBe('failed:0.21.0');
    r.feed.quit();
    expect(r.feed.state.installed).toEqual([]);
    const checks = r.feed.state.checks;
    await r.flow.lookNow();
    expect(r.feed.state.checks).toBe(checks + 1);
  });

  it('is given up even when the updater does not answer the cancel', async () => {
    const r = rig('0.20.0', { stallMs: 40 });
    await settle();
    r.feed.publish('0.21.0');
    r.feed.state.deaf = true;
    r.feed.holdDownloads();
    await r.tick();
    await givenUp(r);
    expect(r.phases.at(-1)).toBe('failed:0.21.0');
  });

  it('is left alone while it moves', async () => {
    const r = rig('0.20.0', { stallMs: 60 });
    await settle();
    r.feed.publish('0.21.0');
    const release = r.feed.holdDownloads();
    await r.tick();
    for (let percent = 1; percent <= 6; percent++) {
      await wait(30);
      r.feed.progress(percent);
    }
    release();
    await wait(10);
    expect(r.phases.at(-1)).toBe('ready:0.21.0');
  });

  it('waking from sleep looks again, however recent the last look', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.publish('0.21.0');
    r.flow.awake();
    await settle();
    expect(r.phases.at(-1)).toBe('ready:0.21.0');
  });
});

describe('one restart, however many versions behind', () => {
  it('keeps looking after one is ready, and the newer takes its place', async () => {
    const r = rig('0.20.0');
    await settle();
    for (const version of ['0.21.0', '0.22.0', '0.23.0']) {
      r.feed.publish(version);
      await r.tick();
      expect(r.phases.at(-1)).toBe(`ready:${version}`);
    }
    expect(await r.tap()).toBe(true);
    expect(r.feed.state.installed).toEqual(['0.23.0']);
  });

  it('a tap looks first: a newer one is said, downloaded and installed by that same tap', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.publish('0.23.0');
    expect(await r.tap()).toBe(true);
    expect(newest(r.said)).toBe('0.23.0');
    expect(r.said[0]).toEqual({ state: 'checking' });
    expect(r.feed.state.installed).toEqual(['0.23.0']);
  });

  it('says how far the newer download is', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.publish('0.21.0');
    await r.tap();
    expect(r.said).toContainEqual({ state: 'newer', version: '0.21.0', percent: 100 });
  });

  it('while the newer file is not whole, neither quitting nor the button installs anything', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.publish('0.21.0');
    const release = r.feed.holdDownloads();
    await r.tick();
    expect(r.phases.at(-1)).toBe('downloading:0.21.0');
    expect(r.offered.at(-1)).toBe('withdrawn');
    r.feed.quit();
    expect(r.feed.state.installed).toEqual([]);
    release();
    await settle();
    r.feed.quit();
    expect(r.feed.state.installed).toEqual(['0.21.0']);
  });

  it('a newer one that comes out during the second download is the next to take its place', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.publish('0.21.0');
    const release = r.feed.holdDownloads();
    await r.tick();
    r.feed.publish('0.22.0');
    await r.tick();
    release();
    await settle();
    expect(r.phases.at(-1)).toBe('ready:0.21.0');
    await r.tick();
    expect(r.phases.at(-1)).toBe('ready:0.22.0');
    expect(r.feed.state.downloads).toEqual(['0.20.0', '0.21.0', '0.22.0']);
  });

  it('a tap while a newer one is already downloading waits for it', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.publish('0.21.0');
    const release = r.feed.holdDownloads();
    await r.tick();
    const tapped = r.tap();
    await settle();
    expect(newest(r.said)).toBe('0.21.0');
    release();
    expect(await tapped).toBe(true);
    expect(r.feed.state.installed).toEqual(['0.21.0']);
  });

  it('offline, the tap goes on with what it has', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.state.offline = true;
    expect(await r.tap()).toBe(true);
    expect(r.feed.state.installed).toEqual(['0.20.0']);
  });

  it('a slow look goes on with what it has, and its late answer downloads nothing', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.publish('0.21.0');
    const release = r.feed.holdChecks();
    expect(await r.tap()).toBe(true);
    release();
    await settle();
    expect(r.feed.state.downloads).toEqual(['0.20.0']);
    expect(r.feed.state.installed).toEqual(['0.20.0']);
  });

  it('a second download that fails once is tried again at once', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.publish('0.21.0');
    r.feed.state.failing = 1;
    await r.tick();
    await settle();
    expect(r.phases.at(-1)).toBe('ready:0.21.0');
    r.feed.quit();
    expect(r.feed.state.installed).toEqual(['0.21.0']);
  });

  it('a second download that keeps failing is said, installs nothing and is fetched again later', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.publish('0.21.0');
    r.feed.state.failing = 2;
    expect(await r.tap()).toBe(false);
    expect(r.phases.at(-1)).toBe('failed:0.21.0');
    r.feed.quit();
    expect(await r.tap()).toBe(false);
    expect(r.feed.state.installed).toEqual([]);
    await r.tick();
    expect(r.phases.at(-1)).toBe('ready:0.21.0');
    expect(await r.tap()).toBe(true);
    expect(r.feed.state.installed).toEqual(['0.21.0']);
  });

  it('quitting in the middle of the tap installs nothing', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.publish('0.21.0');
    r.feed.holdDownloads();
    void r.tap();
    await settle();
    r.feed.quit();
    expect(r.feed.state.installed).toEqual([]);
  });

  it('cancel stops the restart, not the download', async () => {
    const r = rig('0.20.0');
    await settle();
    r.feed.publish('0.21.0');
    const release = r.feed.holdDownloads();
    const tapped = r.tap();
    await settle();
    r.flow.cancelRestart();
    expect(await tapped).toBe(false);
    release();
    await settle();
    expect(r.phases.at(-1)).toBe('ready:0.21.0');
    expect(r.feed.state.installed).toEqual([]);
    expect(await r.tap()).toBe(true);
    expect(r.feed.state.installed).toEqual(['0.21.0']);
  });

  it('one tap, one restart: a second tap and a feed that goes back change nothing', async () => {
    const r = rig('0.22.0');
    await settle();
    for (const back of ['0.21.0', undefined]) {
      r.feed.state.latest = back;
      await r.tick();
      expect(r.phases.at(-1)).toBe('ready:0.22.0');
    }
    const both = await Promise.all([r.tap(), r.tap()]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await r.tap()).toBe(false);
    expect(r.feed.state.installed).toEqual(['0.22.0']);
    expect(r.feed.state.downloads).toEqual(['0.22.0']);
  });

  it('an installer that did not start leaves the app looking and able to try again', async () => {
    const r = rig('0.20.0');
    await settle();
    await r.flow.restart();
    r.flow.resume();
    r.feed.publish('0.21.0');
    await r.tick();
    expect(r.phases.at(-1)).toBe('ready:0.21.0');
    expect(await r.flow.restart()).toBe(true);
  });

  it('at start offline nothing is installable; back online it fetches the latest, never an earlier one', async () => {
    const r = rig();
    r.feed.state.offline = true;
    await settle();
    expect(await r.tap()).toBe(false);
    r.feed.state.offline = false;
    r.feed.publish('0.23.0');
    await r.tick();
    expect(await r.tap()).toBe(true);
    expect(r.feed.state.installed).toEqual(['0.23.0']);
  });

  it('looks when the window comes back after hours, not on every focus', async () => {
    const r = rig('0.20.0');
    await settle();
    r.flow.wake();
    await settle();
    expect(r.feed.state.checks).toBe(1);
    r.later(WAKE_AFTER_MS);
    r.feed.publish('0.21.0');
    r.flow.wake();
    await settle();
    expect(r.feed.state.checks).toBe(2);
    expect(r.phases.at(-1)).toBe('ready:0.21.0');
  });
});
