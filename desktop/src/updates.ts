// When the app looks for a newer Otea and what it says about it. electron-updater does the work
// behind UpdaterPort (wired in main.ts); this decides when, and keeps it quiet: a check at start
// and every few hours, the download in the background, then a small notice. Nothing restarts the
// app but the person: an update downloaded is applied when Otea next quits.

// Resolves to the newer version on the update feed, or undefined when this is the latest.
export type UpdaterPort = {
  check(): Promise<string | undefined>;
  download(): Promise<void>;
};

// `restart`: downloaded, a restart applies it. `download`: the app cannot apply it itself (an
// unsigned Mac), so it points at the release page.
export type Notice =
  | { kind: 'restart'; version: string }
  | { kind: 'download'; version: string; url: string };

export type UpdateMode = 'off' | 'install' | 'notify';

export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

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
  // Where the work stands, for the window to say (update-state.ts): the page never says an update is
  // ready before it is.
  onPhase?(phase: Phase, version?: string): void;
  // How a look went, for the window to say (the automatic ones and the person's alike): it started, it
  // was answered (the time of the answer), or it did not answer. A download that fails is no failed look.
  onLook?(look: { kind: 'start' } | { kind: 'answered'; at: number } | { kind: 'failed' }): void;
  now?(): number;
  // For a test: how long a check may take before it counts as not answered.
  checkTimeoutMs?: number;
  log(message: string): void;
};

export type Phase = 'none' | 'checking' | 'available' | 'downloading' | 'ready' | 'link' | 'failed';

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

export function startUpdates(options: UpdateOptions): { stop(): void; lookNow(): Promise<void> } {
  const { updater, mode } = options;
  // The round that runs now: a look asked for while one runs is that one, never a second request.
  // `checked` is when its check answered (or did not), `done` when all of it, a download too, is over.
  type Round = { checked: Promise<void>; done: Promise<void> };
  let running: Round | undefined;
  const checkLimit = options.checkTimeoutMs ?? CHECK_TIMEOUT_MS;
  let told: string | undefined;
  // What the version told is: ready to restart into, or only to download.
  let offered: 'ready' | 'link' = 'ready';
  let stop = () => {};

  const once = async (checked: () => void) => {
    let found: string | undefined;
    let answered = false;
    options.onLook?.({ kind: 'start' });
    try {
      // What is already told (ready, or only to download) stays as it stands while it is looked at again.
      if (told === undefined) options.onPhase?.('checking');
      const version = await within(updater.check(), checkLimit);
      answered = true;
      options.onLook?.({ kind: 'answered', at: (options.now ?? Date.now)() });
      checked();
      if (version === undefined) {
        if (told === undefined) options.onPhase?.('none');
        return;
      }
      if (version === told) {
        // Found again: it says its phase again (a look that went wrong in between took nothing away).
        options.onPhase?.(offered, version);
        return;
      }
      found = version;
      if (mode === 'notify') {
        told = version;
        offered = 'link';
        options.onPhase?.('link', version);
        options.onNotice({ kind: 'download', version, url: options.releasesUrl });
        return;
      }
      options.onPhase?.('available', version);
      options.onPhase?.('downloading', version);
      await updater.download();
      told = version;
      offered = 'ready';
      // Nothing more to fetch until the restart. (A newer version is not looked for meanwhile: a
      // second download would clear the first one's file, and a restart in between could apply none.)
      stop();
      options.onPhase?.('ready', version);
      options.onNotice({ kind: 'restart', version });
    } catch (error) {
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
    mine.done = once(checked);
    return mine;
  };

  stop = options.every(CHECK_EVERY_MS, () => void round().done);
  void round();
  return {
    stop: () => stop(),
    // The person asked: the look that runs, or a new one. It ends when the check has answered (or has
    // not): what follows, a download of minutes, is the version on its way and not a look. Nothing is
    // looked for while a version is ready or only to download (the offer stands), nor a second time
    // while a download is under way.
    lookNow: () => (told !== undefined ? (running?.checked ?? Promise.resolve()) : round().checked),
  };
}
