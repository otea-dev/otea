// When the app looks for a newer Otea and what it says about it. electron-updater does the work
// behind UpdaterPort (electron-port.ts); this decides when, and keeps it quiet: a check at start,
// every few hours, when asked and when the window comes back, the download in the background, then
// a small notice. Nothing restarts the app but the person: an update downloaded is applied when
// Otea next quits.
//
// However many versions behind, one restart leaves the person on the latest, and the version named
// is the one installed. So looking goes on after one is ready, and a newer one takes its place. The
// updater keeps one file: while the newer is not whole, nothing may be installed.
import { olderThan } from './whats-new.ts';

export type UpdaterPort = {
  // Resolves to the newer version on the update feed, or undefined when this is the latest.
  check(): Promise<string | undefined>;
  // Downloads what the last check found, taking the place of any file from before. Gives up when
  // `signal` says so.
  download(progress?: (percent: number) => void, signal?: AbortSignal): Promise<void>;
  // Whether quitting may install what was downloaded: off while the file is not whole.
  installOnQuit?(allowed: boolean): void;
};

// `restart`: downloaded, a restart applies it. `download`: the app cannot apply it itself (an
// unsigned Mac), so it points at the release page.
export type Notice =
  { kind: 'restart'; version: string } | { kind: 'download'; version: string; url: string };

export type UpdateMode = 'off' | 'install' | 'notify';

// What stands in the button's place after «Restart and update».
export type Restart = { state: 'checking' } | { state: 'newer'; version: string; percent?: number };

export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
// A window that comes back this long after the last look makes one.
export const WAKE_AFTER_MS = 60 * 60 * 1000;
// How long «Restart and update» waits for its look before going on with what it has.
export const QUICK_LOOK_MS = 4_000;
// A download that has not moved for this long is given up: Electron's requests have no limit of their
// own, and a computer that slept or changed network leaves one waiting for ever. All downloaded, what
// is left (checking the file) has five times as long.
export const STALL_MS = 60_000;

// macOS refuses to apply an update to an app that is not signed, so an unsigned Mac build only
// says a newer one exists. A development run (not packaged) has no feed to check.
export function updateMode(build: {
  packaged: boolean;
  platform: NodeJS.Platform;
  macSigned: boolean;
}): UpdateMode {
  if (!build.packaged) return 'off';
  if (build.platform === 'darwin' && !build.macSigned) return 'notify';
  return 'install';
}

export type UpdateOptions = {
  updater: UpdaterPort;
  mode: Exclude<UpdateMode, 'off'>;
  releasesUrl: string;
  // Runs `run` every `ms`; returns how to stop it.
  every(ms: number, run: () => void): () => void;
  onNotice(notice: Notice): void;
  // The version that was ready is not there any more: a newer one is taking its place.
  onWithdraw?(): void;
  // Where the work stands, for the window to say (update-state.ts): the page never says an update is
  // ready before it is.
  onPhase?(phase: Phase, version?: string): void;
  // How far the download under way is, 0 to 100: whole numbers, each once.
  onProgress?(percent: number): void;
  // What «Restart and update» is doing before it restarts; undefined once it is not.
  onRestart?(restart: Restart | undefined): void;
  // That tap found a newer one: once for each tap.
  onNewer?(version: string): void;
  // That newer one is downloaded, some time after the tap: whether restarting now takes the person
  // by surprise is for them to say. No keeps it ready.
  confirm?(version: string): Promise<boolean>;
  // How a look went, for the window to say (the automatic ones and the person's alike): it started, it
  // was answered (the time of the answer), or it did not answer. A download that fails is no failed look.
  onLook?(look: { kind: 'start' } | { kind: 'answered'; at: number } | { kind: 'failed' }): void;
  now?(): number;
  // For a test: how long a check may take before it counts as not answered.
  checkTimeoutMs?: number;
  quickLookMs?: number;
  stallMs?: number;
  log(message: string): void;
};

export type Phase = 'none' | 'checking' | 'available' | 'downloading' | 'ready' | 'link' | 'failed';

export type UpdateFlow = {
  stop(): void;
  // The person asked: the look that runs, or a new one. It ends when the check has answered (or has
  // not): what follows, a download of minutes, is the version on its way and not a look.
  lookNow(): Promise<void>;
  // The window came back: looks when the last look is old.
  wake(): void;
  // The computer woke from sleep: looks now.
  awake(): void;
  // «Restart and update». Looks first, and waits for a newer one to be downloaded. True when the
  // caller is to install now; after that nothing more is downloaded. At most one true per call, and
  // none while another is under way.
  restart(): Promise<boolean>;
  // Stops the restart. A download under way goes on.
  cancelRestart(): void;
  // The installer did not start: the app stays, and may look and download again.
  resume(): void;
};

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Electron's check has no limit of its own: past this a look that did not answer is a failed look, so
// neither the window nor the rounds after it wait for ever.
export const CHECK_TIMEOUT_MS = 60_000;

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the check did not answer in time')), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function startUpdates(options: UpdateOptions): UpdateFlow {
  const { updater, mode } = options;
  const now = options.now ?? Date.now;
  // The round that runs now: a look asked for while one runs is that one, never a second request.
  // `checked` is when its check answered (or did not), `done` when all of it, a download too, is over.
  type Round = { checked: Promise<void>; done: Promise<void> };
  let running: Round | undefined;
  const checkLimit = options.checkTimeoutMs ?? CHECK_TIMEOUT_MS;
  let told: string | undefined;
  // What the version told is: ready to restart into, or only to download.
  let offered: 'ready' | 'link' = 'ready';
  // The download under way.
  let fetching: { version: string; percent?: number } | undefined;
  // The installer is being handed the file: nothing may replace it.
  let installing = false;
  // The restart the person asked for, while it looks and downloads.
  type Tap = { over: Promise<void>; cancel: () => void; cancelled: boolean; newer: boolean };
  let tap: Tap | undefined;
  let lookedAt = 0;

  const sayNewer = () => {
    if (!tap || !fetching) return;
    const { version, percent } = fetching;
    if (!tap.newer) {
      tap.newer = true;
      options.onNewer?.(version);
    }
    options.onRestart?.({
      state: 'newer',
      version,
      ...(percent === undefined ? {} : { percent }),
    });
  };

  const download = async (version: string) => {
    // The file from before goes as the newer one starts.
    if (told !== undefined) {
      updater.installOnQuit?.(false);
      told = undefined;
      options.onWithdraw?.();
    }
    const mine: { version: string; percent?: number } = { version };
    fetching = mine;
    options.onPhase?.('available', version);
    options.onPhase?.('downloading', version);
    sayNewer();
    try {
      await watched((percent) => {
        const whole = Math.max(0, Math.min(100, Math.floor(percent)));
        if (fetching !== mine || mine.percent === whole) return;
        mine.percent = whole;
        options.onProgress?.(whole);
        sayNewer();
      });
    } catch (error) {
      // Whatever it leaves behind, or finishes later, was never offered.
      updater.installOnQuit?.(false);
      throw error;
    }
  };

  // The updater's download, given up when it stops moving.
  const watched = async (progress: (percent: number) => void): Promise<void> => {
    const stall = options.stallMs ?? STALL_MS;
    const abort = new AbortController();
    const stopped = () => new Error('the download stopped moving');
    let timer: ReturnType<typeof setTimeout> | undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let giveUp: (error: Error) => void = () => {};
    const gone = new Promise<never>((_done, reject) => {
      giveUp = reject;
    });
    const watch = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        abort.abort();
        // The updater has a moment to let go; the attempt is over all the same if it does not.
        grace = setTimeout(() => giveUp(stopped()), stall / 4);
      }, ms);
    };
    watch(stall);
    try {
      const work = updater.download((percent) => {
        if (!abort.signal.aborted) watch(percent >= 100 ? stall * 5 : stall);
        progress(percent);
      }, abort.signal);
      await Promise.race([work, gone]);
      if (abort.signal.aborted) throw stopped();
    } finally {
      clearTimeout(timer);
      clearTimeout(grace);
    }
  };

  const once = async (checked: () => void) => {
    let found: string | undefined;
    let answered = false;
    options.onLook?.({ kind: 'start' });
    try {
      // What is already told (ready, or only to download) stays as it stands while it is looked at again.
      if (told === undefined) options.onPhase?.('checking');
      const version = await within(updater.check(), checkLimit);
      answered = true;
      options.onLook?.({ kind: 'answered', at: now() });
      checked();
      if (version === undefined) {
        if (told === undefined) options.onPhase?.('none');
        return;
      }
      // Only a newer one takes the place of what is ready: a feed that goes back (a release pulled,
      // a rollout paused) changes nothing. Where the app only points at the download it follows the
      // feed, which is what the person would download.
      if (
        told !== undefined &&
        (mode === 'install' ? !olderThan(told, version) : version === told)
      ) {
        // It says its phase again (a look that went wrong in between took nothing away).
        options.onPhase?.(offered, told);
        return;
      }
      if (mode === 'notify') {
        told = version;
        offered = 'link';
        options.onPhase?.('link', version);
        options.onNotice({ kind: 'download', version, url: options.releasesUrl });
        return;
      }
      if (installing) return;
      found = version;
      const replacing = told !== undefined;
      try {
        await download(version);
      } catch (error) {
        if (!replacing) throw error;
        // The one that was ready went with the attempt: once more, for the latest there is now.
        options.log(`update download failed, trying again: ${reason(error)}`);
        const again = await within(updater.check(), checkLimit);
        if (again === undefined || installing) throw error;
        found = again;
        await download(again);
      }
      fetching = undefined;
      told = found;
      offered = 'ready';
      updater.installOnQuit?.(true);
      options.onPhase?.('ready', found);
      options.onNotice({ kind: 'restart', version: found });
    } catch (error) {
      fetching = undefined;
      if (!answered) options.onLook?.({ kind: 'failed' });
      checked();
      // A version already offered stays offered: a look that failed changes nothing the person was
      // told. Only with none offered is it a failure.
      if (told === undefined) options.onPhase?.('failed', found);
      else options.onPhase?.(offered, told);
      options.log(`update check failed: ${reason(error)}`);
    } finally {
      // Over: a look asked for after this is a new one, never this one over again.
      running = undefined;
      checked();
    }
  };
  const round = (): Round => {
    if (running) return running;
    let checked: () => void = () => {};
    const answeredOrNot = new Promise<void>((done) => {
      checked = done;
    });
    // Set before the round starts: one that ends at once clears it, and must find it set.
    const mine: Round = { checked: answeredOrNot, done: Promise.resolve() };
    running = mine;
    lookedAt = now();
    mine.done = once(checked);
    return mine;
  };

  const restart = async (): Promise<boolean> => {
    if (mode !== 'install' || installing || tap) return false;
    if (told === undefined && fetching === undefined) return false;
    let cancel: () => void = () => {};
    const over = new Promise<void>((done) => {
      cancel = done;
    });
    const mine: Tap = { over, cancel, cancelled: false, newer: false };
    tap = mine;
    try {
      if (fetching) sayNewer();
      else {
        options.onRestart?.({ state: 'checking' });
        const { checked } = round();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const limit = new Promise<void>((done) => {
          timer = setTimeout(done, options.quickLookMs ?? QUICK_LOOK_MS);
        });
        await Promise.race([checked, over, limit]);
        clearTimeout(timer);
      }
      if (fetching && !mine.cancelled) await Promise.race([running?.done, over]);
      if (mine.cancelled || told === undefined) return false;
      if (mine.newer && options.confirm) {
        const agreed = told;
        const go = await Promise.race([options.confirm(agreed), over.then(() => false)]);
        // Only for the version asked about.
        if (!go || mine.cancelled || told !== agreed) return false;
      }
      installing = true;
      return true;
    } finally {
      if (tap === mine) {
        tap = undefined;
        options.onRestart?.(undefined);
      }
    }
  };

  const stop = options.every(CHECK_EVERY_MS, () => void round().done);
  void round();
  return {
    stop,
    lookNow: () => round().checked,
    wake: () => {
      if (now() - lookedAt >= WAKE_AFTER_MS) void round();
    },
    awake: () => void round(),
    restart,
    cancelRestart: () => {
      if (!tap) return;
      tap.cancelled = true;
      tap.cancel();
      tap = undefined;
      options.onRestart?.(undefined);
    },
    resume: () => {
      installing = false;
    },
  };
}
