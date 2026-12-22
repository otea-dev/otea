// A pretend update source for looking at the update's moments in a development window
// (OTEA_DESKTOP_FAKE_UPDATE=<folder>, never in a packaged app): nothing is downloaded, nothing is
// installed, the real feed is never asked. The folder holds `fake.json` and, for the words of the
// pretend versions, `whats-new.json` (the newest) and `whats-new/<version>.json`:
//   { "version": "0.12.0",        the newer version that is «found» (leave out for none)
//     "versions": ["0.11.1"],     the versions out, for the words of those in between
//     "mode": "install" | "notify",
//     "current": "0.11.0",        the version this window says it runs
//     "fail": "check" | "download" | "notes",
//     "slowMs": 3000,             how long a download takes, with its progress
//     "terminal": { ...a SyncView, as terminal-sync.ts says it, shown as it is when the window opens },
//     "terminalVersion": "0.10.0"   what the terminal's otea answers }
//
// `fakeFeed` is the same source in memory, for the tests: electron-updater as this app sees it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inertPort, type SyncView, TerminalSync } from './terminal-sync.ts';
import type { UpdaterPort } from './updates.ts';
import { olderThan, type Read, readNotes } from './whats-new.ts';

// Holds a kind of work until it is let go.
function gate() {
  let waiting: Promise<void> | undefined;
  let release: () => void = () => {};
  return {
    hold: () => {
      waiting = new Promise<void>((done) => {
        release = done;
      });
      return () => {
        waiting = undefined;
        release();
      };
    },
    passed: async () => {
      await waiting;
    },
  };
}

// electron-updater's behaviour that matters here (AppUpdater.js, DownloadedUpdateHelper.js,
// BaseUpdater.js): one cached file; a download of another version empties the cache before it
// fetches, while what the installer would run still names the old file; a failed download leaves
// nothing; quitting installs only after one download ended with installing on quit allowed, and
// only while it still is.
export function fakeFeed(running = '0.20.0') {
  const state = {
    latest: undefined as string | undefined,
    offline: false,
    // Downloads that fail before one works.
    failing: 0,
    // Whole on disk, and what the installer would be handed (they differ during a download).
    onDisk: undefined as string | undefined,
    pointer: undefined as string | undefined,
    allowed: true,
    handler: false,
    checked: undefined as string | undefined,
    checks: 0,
    downloads: [] as string[],
    // Every install, by button or on quit; 'no file' is the disaster.
    installed: [] as string[],
    // An updater that goes on as if nobody had cancelled it.
    deaf: false,
  };
  const checks = gate();
  const downloads = gate();
  let moved: ((percent: number) => void) | undefined;
  const run = () => {
    if (state.pointer === undefined) return;
    state.installed.push(state.pointer === state.onDisk ? state.pointer : 'no file');
  };
  const updater: UpdaterPort = {
    check: async () => {
      state.checks++;
      await checks.passed();
      if (state.offline) throw new Error('offline');
      const { latest } = state;
      state.checked = latest !== undefined && olderThan(running, latest) ? latest : undefined;
      return state.checked;
    },
    download: async (progress, signal) => {
      const version = state.checked as string;
      state.downloads.push(version);
      if (state.onDisk !== version) state.onDisk = undefined;
      moved = progress;
      progress?.(1);
      const cancelled = new Promise<void>((done) => {
        if (!state.deaf) signal?.addEventListener('abort', () => done());
      });
      await Promise.race([downloads.passed(), cancelled]);
      if (signal?.aborted) {
        state.pointer = undefined;
        throw new Error('the pretend download was cancelled');
      }
      if (state.failing > 0 || state.offline) {
        state.failing = Math.max(0, state.failing - 1);
        state.pointer = undefined;
        throw new Error('the pretend download failed');
      }
      progress?.(100);
      state.onDisk = version;
      state.pointer = version;
      if (state.allowed) state.handler = true;
    },
    installOnQuit: (allowed) => {
      state.allowed = allowed;
    },
  };
  return {
    state,
    updater,
    publish: (version: string) => {
      state.latest = version;
    },
    holdChecks: checks.hold,
    holdDownloads: downloads.hold,
    // The download under way got this far.
    progress: (percent: number) => moved?.(percent),
    // The person quits the app.
    quit: () => {
      if (state.handler && state.allowed) run();
    },
    // The app hands the file to the installer (quitAndInstall).
    install: run,
  };
}

export type Fake = {
  version?: string;
  versions?: string[];
  mode?: 'install' | 'notify';
  current?: string;
  fail?: string;
  slowMs?: number;
  terminal?: SyncView;
  terminalVersion?: string;
};

const IDLE: SyncView = { enabled: true, npm: false, state: 'idle' };

// The terminal's state as fake.json says it, read again each time the window asks (nothing is run).
class PretendSync extends TerminalSync {
  private readonly read: () => Fake;
  private current: SyncView;
  constructor(app: string, read: () => Fake) {
    super(inertPort(app));
    this.read = read;
    this.current = read().terminal ?? IDLE;
  }
  override view(): SyncView {
    return this.current;
  }
  override run(): Promise<undefined> {
    this.current = this.read().terminal ?? IDLE;
    this.set(this.current);
    return Promise.resolve(undefined);
  }
}

export function fakeSource(dir: string) {
  const file = join(dir, 'fake.json');
  const read = (): Fake => {
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as Fake;
    } catch {
      return {};
    }
  };
  const updater: UpdaterPort = {
    check: async () => {
      const fake = read();
      if (fake.fail === 'check') throw new Error('the pretend feed did not answer');
      return fake.version;
    },
    download: async (progress) => {
      const ms = read().slowMs ?? 0;
      for (let step = 1; step <= 20 && ms > 0; step++) {
        await new Promise((done) => setTimeout(done, ms / 20));
        progress?.(step * 5);
      }
      if (read().fail === 'download') throw new Error('the pretend download failed');
    },
  };
  const notesOf = async (version: string): Promise<Read> => {
    if (read().fail === 'notes') return { ok: false, reason: 'not reached' };
    for (const name of [join('whats-new', `${version}.json`), 'whats-new.json']) {
      try {
        const found = readNotes(readFileSync(join(dir, name), 'utf8'), version);
        if (found.ok) return found;
      } catch {
        // The next one.
      }
    }
    return { ok: false, reason: 'not there' };
  };
  return {
    updater,
    notesOf,
    versionsOf: async (): Promise<string[] | undefined> => read().versions,
    mode: () => read().mode ?? 'install',
    current: () => read().current,
    sync: (app: string): TerminalSync => new PretendSync(app, read),
    terminalVersion: async (): Promise<string | undefined> => read().terminalVersion,
    // «Restart»: the pretend update is applied by saying the app now runs the new version.
    apply: () => {
      const fake = read();
      writeFileSync(
        file,
        JSON.stringify({ ...fake, current: fake.version ?? fake.current, version: undefined }),
      );
    },
  };
}
