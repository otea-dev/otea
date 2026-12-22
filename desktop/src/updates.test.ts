import { describe, expect, it, vi } from 'vitest';
import {
  CHECK_EVERY_MS,
  type Notice,
  startUpdates,
  type UpdaterPort,
  updateMode,
} from './updates.ts';

const RELEASES = 'https://github.com/otea-dev/otea/releases/latest';

// A fake electron-updater and a fake clock: `tick` runs what the interval would run.
function rig(versions: (string | undefined | Error)[], mode: 'install' | 'notify' = 'install') {
  const notices: Notice[] = [];
  const logged: string[] = [];
  let tick: (() => void) | undefined;
  let stopped = false;
  const updater: UpdaterPort = {
    check: vi.fn(async () => {
      const next = versions.shift();
      if (next instanceof Error) throw next;
      return next;
    }),
    download: vi.fn(async () => {}),
  };
  const flow = startUpdates({
    updater,
    mode,
    releasesUrl: RELEASES,
    every: (ms, run) => {
      expect(ms).toBe(CHECK_EVERY_MS);
      tick = run;
      return () => {
        stopped = true;
      };
    },
    onNotice: (notice) => notices.push(notice),
    log: (message) => logged.push(message),
  });
  const settle = () => new Promise((done) => setTimeout(done, 0));
  return {
    updater,
    notices,
    logged,
    flow,
    settle,
    tick: async () => {
      tick?.();
      await settle();
    },
    stopped: () => stopped,
  };
}

// The same rig, saying each phase as «phase:version» into `phases`.
function rigPhases(
  versions: (string | undefined | Error)[],
  mode: 'install' | 'notify',
  phases: string[],
) {
  let tick: (() => void) | undefined;
  startUpdates({
    updater: {
      check: async () => {
        const next = versions.shift();
        if (next instanceof Error) throw next;
        return next;
      },
      download: async () => {},
    },
    mode,
    releasesUrl: RELEASES,
    every: (_ms, run) => {
      tick = run;
      return () => {};
    },
    onPhase: (phase, version) => void phases.push(version ? `${phase}:${version}` : phase),
    onNotice: () => {},
    log: () => {},
  });
  const settle = () => new Promise((done) => setTimeout(done, 0));
  return {
    settle,
    tick: async () => {
      tick?.();
      await settle();
    },
  };
}

describe('updateMode', () => {
  // A development run is left alone; Windows and Linux install. macOS only applies an update to a
  // signed app: until then it says where to download it.
  it.each([
    [false, 'win32', false, 'off'],
    [true, 'win32', false, 'install'],
    [true, 'linux', false, 'install'],
    [true, 'darwin', false, 'notify'],
    [true, 'darwin', true, 'install'],
  ] as const)('packaged %s on %s, Mac signed %s: %s', (packaged, platform, macSigned, mode) => {
    expect(updateMode({ packaged, platform, macSigned })).toBe(mode);
  });
});

describe('startUpdates', () => {
  it('checks at start and again every few hours', async () => {
    const run = rig([undefined, undefined]);
    await run.settle();
    expect(run.updater.check).toHaveBeenCalledTimes(1);
    await run.tick();
    expect(run.updater.check).toHaveBeenCalledTimes(2);
    expect(run.notices).toEqual([]);
    expect(CHECK_EVERY_MS).toBe(4 * 60 * 60 * 1000);
  });

  it('downloads in the background and only then says a restart applies it', async () => {
    const run = rig(['0.2.0']);
    await run.settle();
    expect(run.updater.download).toHaveBeenCalledTimes(1);
    expect(run.notices).toEqual([{ kind: 'restart', version: '0.2.0' }]);
    // It goes on looking: a newer one may come out before the restart.
    expect(run.stopped()).toBe(false);
  });

  it('keeps quiet when a check or a download fails, and tries again later', async () => {
    const run = rig([new Error('offline'), '0.2.0']);
    await run.settle();
    expect(run.notices).toEqual([]);
    expect(run.logged).toEqual(['update check failed: offline']);
    await run.tick();
    expect(run.notices).toEqual([{ kind: 'restart', version: '0.2.0' }]);
  });

  it('never runs two checks at once', async () => {
    const run = rig(['0.2.0']);
    let finish: () => void = () => {};
    vi.mocked(run.updater.download).mockImplementation(
      () =>
        new Promise((done) => {
          finish = done;
        }),
    );
    await run.settle();
    await run.tick();
    expect(run.updater.check).toHaveBeenCalledTimes(1);
    finish();
    await run.settle();
    expect(run.notices).toHaveLength(1);
  });

  it('on an unsigned Mac points at the download once per version', async () => {
    const run = rig(['0.2.0', '0.2.0', '0.3.0'], 'notify');
    await run.settle();
    await run.tick();
    await run.tick();
    expect(run.updater.download).not.toHaveBeenCalled();
    expect(run.notices).toEqual([
      { kind: 'download', version: '0.2.0', url: RELEASES },
      { kind: 'download', version: '0.3.0', url: RELEASES },
    ]);
    expect(run.stopped()).toBe(false);
  });

  // A failed look after a version was offered takes nothing away: the phase stays what it was, and the
  // same version found again says its phase again.
  it('keeps the offer through a failed check, and gives it again when found again', async () => {
    const phases: string[] = [];
    const seen = rigPhases(['0.2.0', new Error('offline'), '0.2.0'], 'notify', phases);
    await seen.settle();
    expect(phases).toEqual(['checking', 'link:0.2.0']);
    await seen.tick();
    // The check threw: the offer stands (never «failed», never «none»).
    expect(phases.at(-1)).toBe('link:0.2.0');
    await seen.tick();
    expect(phases.at(-1)).toBe('link:0.2.0');
    expect(phases.filter((p) => p.startsWith('failed') || p.startsWith('none'))).toEqual([]);
  });

  it('with no version offered yet, a failed check says «failed»', async () => {
    const phases: string[] = [];
    const seen = rigPhases([new Error('offline')], 'notify', phases);
    await seen.settle();
    expect(phases).toEqual(['checking', 'failed']);
  });

  it('stops checking when stopped', async () => {
    const run = rig([undefined]);
    await run.settle();
    run.flow.stop();
    expect(run.stopped()).toBe(true);
  });
});

// A look the person asks for goes through the same round as the automatic one, and says how it went:
// looking, answered (with when) or failed; never a second state beside the one the updater feeds.
describe('a look the person asks for', () => {
  function asked(
    versions: (string | undefined | Error)[],
    mode: 'install' | 'notify' = 'install',
    hold?: { release: () => void },
  ) {
    const looks: string[] = [];
    const phases: string[] = [];
    const gate = hold
      ? new Promise<void>((done) => {
          hold.release = done;
        })
      : undefined;
    const check = vi.fn(async () => {
      await gate;
      const next = versions.shift();
      if (next instanceof Error) throw next;
      return next;
    });
    const flow = startUpdates({
      updater: { check, download: vi.fn(async () => {}) },
      mode,
      releasesUrl: RELEASES,
      every: () => () => {},
      now: () => 1_000,
      onLook: (look) => looks.push(look.kind === 'answered' ? `answered@${look.at}` : look.kind),
      onPhase: (phase, version) => void phases.push(version ? `${phase}:${version}` : phase),
      onNotice: () => {},
      log: () => {},
    });
    return { flow, looks, phases, check };
  }

  it('says it is looking, then when it was answered, also for the automatic look at start', async () => {
    const run = asked([undefined, undefined]);
    await run.flow.lookNow();
    await run.flow.lookNow();

    expect(run.looks).toEqual(['start', 'answered@1000', 'start', 'answered@1000']);
  });

  it('several quick asks make one look', async () => {
    const hold = { release: () => {} };
    const run = asked([undefined], 'install', hold);
    const first = run.flow.lookNow();
    const second = run.flow.lookNow();
    const third = run.flow.lookNow();
    hold.release();
    await Promise.all([first, second, third]);

    expect(run.check).toHaveBeenCalledTimes(1);
  });

  // «The latest version» is never said after a look that did not answer.
  it('says the look failed, and never that it answered', async () => {
    const run = asked([new Error('offline')]);
    await run.flow.lookNow();

    expect(run.looks).toEqual(['start', 'failed']);
  });

  it('looks again while a version is ready or only to download', async () => {
    for (const mode of ['install', 'notify'] as const) {
      const run = asked(['0.2.0', '0.3.0'], mode);
      await run.flow.lookNow();
      await new Promise((done) => setTimeout(done, 0));
      await run.flow.lookNow();
      await new Promise((done) => setTimeout(done, 0));
      expect(run.check).toHaveBeenCalledTimes(2);
      expect(run.phases.at(-1)).toBe(mode === 'install' ? 'ready:0.3.0' : 'link:0.3.0');
    }
  });

  it('a download that fails is no failed look: the look was answered', async () => {
    const looks: string[] = [];
    const flow = startUpdates({
      updater: {
        check: async () => '0.2.0',
        download: async () => {
          throw new Error('disk full');
        },
      },
      mode: 'install',
      releasesUrl: RELEASES,
      every: () => () => {},
      now: () => 5,
      onLook: (look) => looks.push(look.kind),
      onNotice: () => {},
      log: () => {},
    });
    await flow.lookNow();

    expect(looks).toEqual(['start', 'answered']);
  });

  // The look ends when the check answers: what follows (the download, minutes long) is the version
  // on its way, not the person still waiting for a look.
  it('ends the look when the check answers, while the download goes on', async () => {
    const phases: string[] = [];
    let finish: () => void = () => {};
    const flow = startUpdates({
      updater: {
        check: async () => '0.2.0',
        download: () => new Promise<void>((done) => (finish = done)),
      },
      mode: 'install',
      releasesUrl: RELEASES,
      every: () => () => {},
      onPhase: (phase, version) => void phases.push(version ? `${phase}:${version}` : phase),
      onNotice: () => {},
      log: () => {},
    });

    await Promise.race([
      flow.lookNow(),
      new Promise((_, no) =>
        setTimeout(() => no(new Error('the look waited for the download')), 200),
      ),
    ]);

    expect(phases.at(-1)).toBe('downloading:0.2.0');
    finish();
  });

  it('does not start a second download while one runs, however many ask', async () => {
    const download = vi.fn(() => new Promise<void>(() => {}));
    const flow = startUpdates({
      updater: { check: async () => '0.2.0', download },
      mode: 'install',
      releasesUrl: RELEASES,
      every: () => () => {},
      onNotice: () => {},
      log: () => {},
    });
    await flow.lookNow();
    await flow.lookNow();
    await flow.lookNow();

    expect(download).toHaveBeenCalledTimes(1);
  });

  // A check that never answers (Electron's has no limit) must not leave the look, or the rounds after
  // it, waiting for ever.
  it('ends a look that hangs as a failed look, and the next round can run', async () => {
    const looks: string[] = [];
    let calls = 0;
    const flow = startUpdates({
      updater: {
        check: () => (++calls === 1 ? new Promise<string>(() => {}) : Promise.resolve(undefined)),
        download: async () => {},
      },
      mode: 'install',
      releasesUrl: RELEASES,
      every: () => () => {},
      checkTimeoutMs: 20,
      onLook: (look) => looks.push(look.kind),
      onNotice: () => {},
      log: () => {},
    });

    await flow.lookNow();
    expect(looks).toEqual(['start', 'failed']);

    await flow.lookNow();
    expect(looks).toEqual(['start', 'failed', 'start', 'answered']);
  });

  it('says a failed download is a failed download, not a failed look', async () => {
    const phases: string[] = [];
    const looks: string[] = [];
    const flow = startUpdates({
      updater: {
        check: async () => '0.2.0',
        download: async () => {
          throw new Error('disk full');
        },
      },
      mode: 'install',
      releasesUrl: RELEASES,
      every: () => () => {},
      onLook: (look) => looks.push(look.kind),
      onPhase: (phase, version) => void phases.push(version ? `${phase}:${version}` : phase),
      onNotice: () => {},
      log: () => {},
    });
    await flow.lookNow();
    await new Promise((done) => setTimeout(done, 0));

    expect(looks).toEqual(['start', 'answered']);
    // The version that failed to come stays named, so the window can say what failed.
    expect(phases.at(-1)).toBe('failed:0.2.0');
  });
});
