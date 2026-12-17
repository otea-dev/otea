// A pretend update source for looking at the update's moments in a development window
// (OTEA_DESKTOP_FAKE_UPDATE=<folder>, never in a packaged app): nothing is downloaded, nothing is
// installed, the real feed is never asked. The folder holds `fake.json` and, for the words of the
// pretend version, `whats-new.json`:
//   { "version": "0.12.0",        the newer version that is «found» (leave out for none)
//     "mode": "install" | "notify",
//     "current": "0.11.0",        the version this window says it runs
//     "fail": "check" | "download" | "notes",
//     "terminal": { ...a SyncView, as terminal-sync.ts says it, shown as it is when the window opens },
//     "terminalVersion": "0.10.0"   what the terminal's otea answers }
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inertPort, type SyncView, TerminalSync } from './terminal-sync.ts';
import type { UpdaterPort } from './updates.ts';
import { type Read, readNotes } from './whats-new.ts';

export type Fake = {
  version?: string;
  mode?: 'install' | 'notify';
  current?: string;
  fail?: string;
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
    download: async () => {
      if (read().fail === 'download') throw new Error('the pretend download failed');
    },
  };
  const notesOf = async (version: string): Promise<Read> => {
    if (read().fail === 'notes') return { ok: false, reason: 'not reached' };
    try {
      return readNotes(readFileSync(join(dir, 'whats-new.json'), 'utf8'), version);
    } catch {
      return { ok: false, reason: 'not there' };
    }
  };
  return {
    updater,
    notesOf,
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
