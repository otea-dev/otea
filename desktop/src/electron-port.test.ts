// Quitting never installs what is not whole and offered. The stub behaves as electron-updater does:
// on Windows (and AppImage) a download that ends with `autoInstallOnAppQuit` on adds the quit
// handler, which looks at the flag again at the quit; on a Mac a download with it on is staged by
// Squirrel, and applied at the next quit whatever the flag says then.
import { describe, expect, it } from 'vitest';
import { type AutoUpdater, electronPort, type Token } from './electron-port.ts';
import { startUpdates } from './updates.ts';

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

function token(): Token {
  let stop: () => void = () => {};
  const stopped = new Promise<void>((done) => {
    stop = done;
  });
  return {
    cancel: () => stop(),
    createPromise: <T>(run: (ok: (value: T) => void, no: (error: Error) => void) => void) =>
      new Promise<T>((ok, no) => {
        void stopped.then(() => no(new Error('cancelled')));
        run(ok, no);
      }),
  };
}

function stub(platform: 'win32' | 'darwin') {
  const state = {
    latest: '0.20.0',
    // How the next download behaves.
    next: 'whole' as 'whole' | 'fail' | 'hang' | 'differential hang' | 'deaf hang',
    file: undefined as string | undefined,
    handler: false,
    staged: undefined as string | undefined,
  };
  let finish: () => void = () => {};
  // electron-updater's `downloadPromise`: until it settles, asking again is that same download.
  let pending: Promise<unknown> | undefined;
  const fetch = async (cancel: unknown) => {
    const version = state.latest;
    const behaviour = state.next;
    state.file = undefined;
    await auto.differentialDownloadInstaller();
    if (behaviour === 'fail') throw new Error('disk full');
    if (behaviour === 'hang') {
      await (cancel as Token).createPromise<void>((ok) => {
        finish = ok;
      });
    }
    if (behaviour === 'deaf hang') {
      await new Promise<void>((ok) => {
        finish = ok;
      });
    }
    state.file = version;
    if (platform === 'darwin') {
      if (auto.autoInstallOnAppQuit) state.staged = version;
    } else if (auto.autoInstallOnAppQuit) state.handler = true;
  };
  const auto: AutoUpdater & {
    differentialDownloadInstaller(): Promise<boolean>;
  } = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    checkForUpdates: async () => ({
      isUpdateAvailable: true,
      updateInfo: { version: state.latest },
    }),
    // A differential download ignores the token: nothing but its own end settles it.
    differentialDownloadInstaller: () =>
      state.next === 'differential hang' ? new Promise<boolean>(() => {}) : Promise.resolve(false),
    downloadUpdate: (cancel) => {
      pending ??= fetch(cancel).finally(() => {
        pending = undefined;
      });
      return pending;
    },
    on: () => {},
  };
  // What quitting now would install.
  const onQuit = () => {
    if (platform === 'darwin') return state.staged;
    return state.handler && auto.autoInstallOnAppQuit ? (state.file ?? 'no file') : undefined;
  };
  return { auto, state, onQuit, finish: () => finish() };
}

function rig(platform: 'win32' | 'darwin') {
  const s = stub(platform);
  const phases: string[] = [];
  let tick: () => void = () => {};
  startUpdates({
    updater: electronPort(s.auto, platform, token),
    mode: 'install',
    releasesUrl: 'https://example.test/releases',
    every: (_ms, run) => {
      tick = run;
      return () => {};
    },
    stallMs: 40,
    onPhase: (phase, version) => void phases.push(version ? `${phase}:${version}` : phase),
    onNotice: () => {},
    log: () => {},
  });
  const next = async (version: string, behaviour: typeof s.state.next = 'whole') => {
    s.state.latest = version;
    s.state.next = behaviour;
    tick();
    await wait(1);
  };
  return { ...s, phases, next };
}

// electron-updater hands the same promise to every look until it settles, and after a sleep or a
// change of network its request may never do.
it('a look that never answered does not hold the next one', async () => {
  const { auto } = stub('win32');
  let held: Promise<never> | null = null;
  let requests = 0;
  const real = auto as AutoUpdater & { checkForUpdatesPromise?: Promise<never> | null };
  real.checkForUpdates = () => {
    if (real.checkForUpdatesPromise) return real.checkForUpdatesPromise;
    requests++;
    if (requests === 1) {
      held = new Promise<never>(() => {});
      real.checkForUpdatesPromise = held;
      return held;
    }
    return Promise.resolve({ isUpdateAvailable: false, updateInfo: { version: '0.19.0' } });
  };
  const port = electronPort(real, 'win32', token);
  void port.check();
  expect(await port.check()).toBeUndefined();
  expect(requests).toBe(2);
});

describe.each(['win32', 'darwin'] as const)('on %s', (platform) => {
  // A Mac installs nothing by itself at a quit: main.ts hands the ready file over (electron-port.ts).
  const ready = (version: string) => (platform === 'darwin' ? undefined : version);

  it('a whole download is what a quit installs, and each newer one after it', async () => {
    const r = rig(platform);
    await wait(1);
    expect(r.onQuit()).toBe(ready('0.20.0'));
    await r.next('0.21.0');
    expect(r.onQuit()).toBe(ready('0.21.0'));
  });

  it.each(['fail', 'hang', 'differential hang'] as const)(
    'a newer download that ends in «%s» leaves a quit installing nothing, and a later one works',
    async (behaviour) => {
      const r = rig(platform);
      await wait(1);
      await r.next('0.21.0', behaviour);
      expect(r.onQuit()).toBeUndefined();
      await wait(250);
      expect(r.phases.at(-1)).toBe('failed:0.21.0');
      expect(r.onQuit()).toBeUndefined();
      await r.next('0.22.0');
      expect(r.phases.at(-1)).toBe('ready:0.22.0');
      expect(r.onQuit()).toBe(ready('0.22.0'));
    },
  );

  it('a first download given up and then finishing anyway installs nothing', async () => {
    const r = rig(platform);
    // Said before the look answers, so the first download is this one.
    r.state.next = 'deaf hang';
    await wait(250);
    expect(r.phases.at(-1)).toBe('failed:0.20.0');
    r.finish();
    await wait(1);
    expect(r.onQuit()).toBeUndefined();
  });
});
