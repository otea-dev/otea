// Keeps the terminal's `otea` at the app's version when it is the global npm package @otea/cli and
// older. A newer Otea migrates the projects' databases and an older one refuses them, so an `otea`
// left behind in the terminal leaves the agents unable to work. Only that direction: updating npm
// never touches the app, and a terminal that is newer, equal or not the npm package is left alone.
//
// What is said about it is only what was verified: «done» is said after `otea --version` was asked
// again and answered the version the app runs. A missing answer alone is never «broken» (a scanner
// or a cold disk can make a good install slow): the files are looked at too, and the earlier version
// is put back only when it is proven that the install left nothing working.
//
// A marker (from, to, prefix) is written before npm runs and removed once the result is known, so a
// kill, a power cut or a quit in the middle is looked at again at the next start (recover, below):
// on Windows the shim stays with no package, which would otherwise read as «not npm» and leave the
// person with no otea.
//
// Agents may be running `otea` while it is replaced (an `otea wait` can be open for hours). That was
// tried for real on Windows with a temp prefix: npm replaces the folder under a live process, the
// process keeps running from what it had loaded, and its next command reads the new files. So this
// does not wait for them (a wait that never ends would be no update at all); the window tells the
// person to open new sessions of their agents.
import { isAbsolute, resolve } from 'node:path';
import type { Taken } from './terminal-lock.ts';
import type { Failure, Found, Npm, Verdict } from './terminal-npm.ts';
import { decide } from './terminal-npm.ts';
import { olderThan, VERSION } from './whats-new.ts';

export type InstallResult = { ok: true } | { ok: false; failure: Failure; timedOut: boolean };

export type Reason =
  | 'permission'
  | 'no-npm'
  | 'network'
  | 'timeout'
  | 'npm'
  | 'broken'
  // The install ran but `otea --version` could not confirm anything: not proven broken, not proven well.
  | 'unverified'
  // npm could not find a version the public registry has: a setting of the person's (a release age,
  // a proxy) holds it back.
  | 'held'
  | 'auth'
  // Another copy of the app is installing (state `busy`), or nothing could say that none is (`lock`).
  | 'elsewhere'
  | 'lock'
  // A server of another version runs from this home (state `busy`): its files are not replaced.
  | 'server';

// What the window may say, as plain data.
export type SyncView = {
  // The person's switch, as it is stored.
  enabled: boolean;
  // The terminal's otea is the global npm package (the switch is only offered then).
  npm: boolean;
  // `unpublished`: the public registry itself says the version does not exist yet. `busy`: a file
  // was in use, so it looks again.
  state: 'idle' | 'updating' | 'done' | 'unpublished' | 'busy' | 'failed';
  version?: string;
  from?: string;
  // When it looks again (ms since the epoch); none when it will only look at the next start.
  next?: number;
  reason?: Reason;
  // After a broken install: whether the earlier version was put back (and verified).
  rolledBack?: boolean;
};

// What is written before npm runs: read back as untrusted.
export type Marker = { from: string; to: string; prefix: string };

export type SyncPort = {
  // The version the app runs.
  app: string;
  // The terminal's otea as found now, with what its files prove.
  inspect(): Found;
  // The node and npm of the installation the otea lives in.
  npm(prefix: string): Npm | undefined;
  // Whether a prefix is where the PATH leads and holds nothing but our package or nothing (an install
  // cut half way takes the command away too, so the files cannot be asked, only the place).
  cut(prefix: string): boolean;
  // `otea --version`, asked of the terminal's otea again: undefined when it does not answer. Patient:
  // with a longer limit (right after an install).
  asked(o?: { patient?: boolean }): Promise<string | undefined>;
  install(plan: { npm: Npm; prefix: string; version: string }): Promise<InstallResult>;
  // Whether the public registry itself has this version: `no` only when it says so.
  published(version: string): Promise<'yes' | 'no' | 'unknown'>;
  pause(ms: number): Promise<void>;
  marker: { write(marker: Marker): void; clear(): void; read(): unknown };
  // One install at a time per prefix across copies of the app (terminal-lock.ts). Never throws.
  lock(prefix: string): Promise<Taken>;
  // Whether a server of another version than `version` runs from this home: it would go on serving
  // with the code it loaded the pages of the files put under it.
  serverOfOther(version: string): Promise<boolean>;
  now(): number;
  later(ms: number, fn: () => void): () => void;
  enabled(): boolean;
  setEnabled(on: boolean): void;
};

// When it looks again if the registry does not have the version yet, or a file was in use: after the
// start's own try, three looks.
export const DELAYS = [15 * 60_000, 60 * 60_000, 4 * 60 * 60_000];
// Opening the window may look again, but not more often than this.
const WINDOW_GAP_MS = 10 * 60_000;
// Asking `otea --version` again after an install that gave no answer: pauses between the tries.
export const ASK_PAUSES = [1_500, 3_000, 6_000];

export type Why = 'start' | 'window' | 'timer';

// The marker, as far as it can be believed: strings that are versions and an absolute prefix.
export function readMarker(raw: unknown, app: string): Marker | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const { from, to, prefix } = raw as Record<string, unknown>;
  if (typeof from !== 'string' || typeof to !== 'string' || typeof prefix !== 'string')
    return undefined;
  // From an older (or the same) version to one no newer than the app runs: an install can be cut while
  // an update applies the next version, and the repair then installs the app's own.
  if (!VERSION.test(from) || !VERSION.test(to) || olderThan(to, from) || olderThan(app, to))
    return undefined;
  if (!isAbsolute(prefix) || prefix.includes('\0') || prefix.length > 1000) return undefined;
  return { from, to, prefix };
}

const samePlace = (a: string, b: string): boolean =>
  resolve(a).toLowerCase() === resolve(b).toLowerCase();

export class TerminalSync {
  private state: SyncView = { enabled: true, npm: false, state: 'idle' };
  private readonly listeners = new Set<(view: SyncView) => void>();
  private running: Promise<undefined> | undefined;
  private lastTry: number | undefined;
  private step = 0;
  private cancel: (() => void) | undefined;
  private frozen = false;
  private readonly port: SyncPort;

  constructor(port: SyncPort) {
    this.port = port;
    this.state = { ...this.state, enabled: port.enabled() };
  }

  view(): SyncView {
    return this.state;
  }

  // The person asked to restart and update: nothing more starts npm (not the start's timer, a window
  // open or a retry); what already runs is waited for once and left to the marker if it is not done.
  freeze(): void {
    this.frozen = true;
    this.cancel?.();
    this.cancel = undefined;
  }

  // The update could not start: the app stays, and the sync may work again.
  thaw(): void {
    this.frozen = false;
  }

  // Whether npm may be running now (the app waits a little before it quits or restarts).
  busy(): boolean {
    return this.running !== undefined;
  }

  subscribe(fn: (view: SyncView) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // Resolves when what is running is over (for a test, and for a caller that wants the end).
  idle(): Promise<undefined> {
    return this.running ?? Promise.resolve(undefined);
  }

  // Says a state and ends the step (a value of type void, so a step can `return this.end(...)`).
  private end(next: SyncView): undefined {
    this.set(next);
    return undefined;
  }

  // The switch is always said as it is stored.
  protected set(next: SyncView): void {
    this.state = { ...next, enabled: this.port.enabled() };
    for (const fn of this.listeners) fn(this.state);
  }

  setEnabled(on: boolean): void {
    this.port.setEnabled(on);
    if (!on) {
      // Nothing new starts: no look later, no further install. What is running ends on its own (an
      // install that leaves otea working, or the way back from one that did not).
      this.cancel?.();
      this.cancel = undefined;
      this.set(this.running ? this.state : { enabled: false, npm: this.state.npm, state: 'idle' });
    } else {
      this.set(this.state);
      void this.run('window');
    }
  }

  run(why: Why): Promise<undefined> {
    if (this.running) return this.running;
    if (this.frozen) return Promise.resolve(undefined);
    const done = this.round(why).finally(() => {
      this.running = undefined;
    });
    this.running = done;
    return done;
  }

  private async round(why: Why): Promise<undefined> {
    const { port } = this;
    const found = port.inspect();
    const npm = found.kind === 'npm';
    const base = { enabled: port.enabled(), npm } as const;
    // Opening the window may look again, but not more often than the gap: a repair that keeps failing
    // has the same pauses as everything else.
    if (why === 'window' && this.lastTry !== undefined && port.now() - this.lastTry < WINDOW_GAP_MS)
      return this.end({ ...this.state, ...base });
    // What an earlier run left half done (a kill, a power cut, a quit): looked at before anything.
    const marked = await this.recover(found, why);
    if (marked === 'stop') return undefined;
    const prefix = found.kind === 'npm' ? found.prefix : '';
    const tool = npm ? port.npm(prefix) : undefined;
    const verdict: Verdict = decide({
      found,
      app: port.app,
      enabled: port.enabled(),
      npmFound: tool !== undefined,
    });
    if (verdict.act === 'leave') {
      // What this run did and verified stays said while the terminal is the app's.
      if (this.state.state === 'done' && verdict.why === 'equal')
        return this.end({ ...this.state, ...base });
      return this.end({ ...base, state: 'idle' });
    }
    if (verdict.act === 'manual') {
      return this.end({
        ...base,
        state: 'failed',
        version: port.app,
        ...(found.kind === 'npm' ? { from: found.version } : {}),
        reason: verdict.why,
      });
    }
    if (found.kind !== 'npm' || !tool) return undefined;
    return this.attempt(found.version, verdict.version, { npm: tool, prefix });
  }

  // A marker is believed only as far as the files agree with it: the prefix must be where the
  // terminal's own otea lives (proved by its files), and the versions must be plain ones.
  private async recover(found: Found, why: Why): Promise<'stop' | 'repaired' | undefined> {
    const { port } = this;
    const raw = port.marker.read();
    if (raw === undefined || raw === null) return undefined;
    const marker = readMarker(raw, port.app);
    const here = found.kind === 'npm' || found.kind === 'broken' ? found.prefix : undefined;
    // Where the marker says is believed when the otea found is there, or, with no command left to find
    // (npm takes it away first), when the place is one the PATH leads to and holds only our package.
    const believed =
      marker !== undefined &&
      (here !== undefined ? samePlace(marker.prefix, here) : port.cut(marker.prefix));
    if (!marker || !believed) {
      // Not ours to act on (a strange file, another folder): forgotten, nothing is touched.
      port.marker.clear();
      return undefined;
    }
    if (found.kind === 'npm') {
      if (found.version !== marker.from && found.version !== marker.to) {
        port.marker.clear();
        return undefined;
      }
      const answer = await this.askAgain();
      if (answer === found.version) {
        port.marker.clear();
        return 'repaired';
      }
      // Files right and still no answer: said once, in the run that installed. At a later start the
      // marker goes and nothing more is said (it is not known to be broken, and it is not forever).
      if (why === 'start') {
        port.marker.clear();
        return undefined;
      }
      this.set({
        enabled: port.enabled(),
        npm: true,
        state: 'failed',
        version: marker.to,
        from: marker.from,
        reason: 'unverified',
      });
      return 'stop';
    }
    // The shim stands and the package is gone: an install was cut. Finish it, or put back.
    const tool = port.npm(marker.prefix);
    if (!tool) {
      this.set({
        enabled: port.enabled(),
        npm: true,
        state: 'failed',
        version: marker.to,
        from: marker.from,
        reason: 'no-npm',
      });
      return 'stop';
    }
    await this.attempt(marker.from, port.app, { npm: tool, prefix: marker.prefix }, true);
    return 'stop';
  }

  // `otea --version` asked again, a few times, with pauses: no answer once is no verdict.
  private async askAgain(): Promise<string | undefined> {
    const { port } = this;
    let answer = await port.asked({ patient: true });
    for (const wait of ASK_PAUSES) {
      if (answer !== undefined) break;
      await port.pause(wait);
      answer = await port.asked({ patient: true });
    }
    return answer;
  }

  private async attempt(
    from: string,
    version: string,
    where: { npm: Npm; prefix: string },
    repair = false,
  ): Promise<undefined> {
    const { port } = this;
    const base = { enabled: port.enabled(), npm: true } as const;
    // The update is being applied: nothing starts npm now (the marker, if one is there, repairs later).
    if (this.frozen) return this.end({ ...this.state, ...base });
    // Switched off while it was waiting to start: nothing new starts (a repair is the exception: it
    // leaves the person an otea that works).
    if (!repair && !port.enabled()) return this.end({ ...base, state: 'idle' });
    if (!repair && (await port.serverOfOther(version)))
      return this.lookLater('busy', version, from, 'server');
    const taken = await port.lock(where.prefix);
    // Said, never silent (also for a repair): another install holds it, and it looks again later; or
    // nothing could say that none does, and the command is shown.
    if (taken.kind === 'busy') return this.lookLater('busy', version, from, 'elsewhere');
    if (taken.kind === 'failed')
      return this.end({ ...base, state: 'failed', version, from, reason: 'lock' });
    const release = taken.release;
    try {
      this.cancel?.();
      this.cancel = undefined;
      this.lastTry = port.now();
      this.set({ ...base, state: 'updating', version, from });
      port.marker.write({ from, to: version, prefix: where.prefix });
      const result = await port.install({ ...where, version });
      // The answer is the terminal's own, never npm's word for it.
      const now = await this.askAgain();
      if (now === version) {
        port.marker.clear();
        return this.end({ ...base, state: 'done', version, from });
      }
      if (now === from) {
        port.marker.clear();
        return await this.untouched(result, from, version);
      }
      // No answer, or another one. Broken is said only when the files prove nothing is left working:
      // the package is gone, or it is a version that is neither. Anything else is not known.
      const files = port.inspect();
      const proven =
        files.kind === 'broken' ||
        files.kind === 'none' ||
        (files.kind === 'npm' && files.version !== from && files.version !== version);
      if (!proven)
        return this.end({ ...base, state: 'failed', version, from, reason: 'unverified' });
      await port.install({ ...where, version: from });
      const again = await this.askAgain();
      if (again === from) port.marker.clear();
      return this.end({
        ...base,
        state: 'failed',
        version,
        from,
        reason: 'broken',
        rolledBack: again === from,
      });
    } finally {
      release();
    }
  }

  // npm did not do it and the terminal is as it was: why, in the words that are known.
  private async untouched(
    result: InstallResult,
    from: string,
    version: string,
  ): Promise<undefined> {
    const base = { enabled: this.port.enabled(), npm: true } as const;
    const failed = (reason: Reason) =>
      this.end({ ...base, state: 'failed', version, from, reason });
    if (result.ok) return failed('npm');
    if (result.timedOut) return failed('timeout');
    switch (result.failure) {
      case 'unpublished': {
        // «Not in npm yet» only when the public registry itself says that version does not exist.
        const has = await this.port.published(version);
        if (has === 'no') return this.lookLater('unpublished', version, from);
        return failed(has === 'yes' ? 'held' : 'npm');
      }
      case 'busy':
        return this.lookLater('busy', version, from);
      case 'permission':
        return failed('permission');
      case 'network':
        return failed('network');
      case 'auth':
        return failed('auth');
      default:
        return failed('npm');
    }
  }

  // Not there yet, or in use: not an error. A few looks, then the next start. Switched off, none.
  private lookLater(
    state: 'unpublished' | 'busy',
    version: string,
    from: string,
    reason?: Reason,
  ): undefined {
    const base = { enabled: this.port.enabled(), npm: true } as const;
    const delay = this.port.enabled() && !this.frozen ? DELAYS[this.step] : undefined;
    if (delay === undefined)
      return this.end({ ...base, state, version, from, ...(reason ? { reason } : {}) });
    this.step += 1;
    this.cancel = this.port.later(delay, () => {
      this.cancel = undefined;
      void this.run('timer');
    });
    return this.end({
      ...base,
      state,
      version,
      from,
      ...(reason ? { reason } : {}),
      next: this.port.now() + delay,
    });
  }
}

// A port with nothing to do (a terminal that is no npm package): for a pretend update and for tests.
export const inertPort = (app: string): SyncPort => ({
  app,
  inspect: () => ({ kind: 'none' }),
  npm: () => undefined,
  cut: () => false,
  asked: async () => undefined,
  install: async () => ({ ok: true }),
  published: async () => 'unknown',
  pause: async () => {},
  marker: { write: () => {}, clear: () => {}, read: () => undefined },
  lock: async () => ({ kind: 'held', release: () => {} }),
  serverOfOther: async () => false,
  now: () => 0,
  later: () => () => {},
  enabled: () => true,
  setEnabled: () => {},
});
