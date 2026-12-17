// A pretend update source for looking at the update's moments in a development window
// (OTEA_DESKTOP_FAKE_UPDATE=<folder>, never in a packaged app): nothing is downloaded, nothing is
// installed, the real feed is never asked. The folder holds `fake.json` and, for the words of the
// pretend version, `whats-new.json`:
//   { "version": "0.12.0",        the newer version that is «found» (leave out for none)
//     "mode": "install" | "notify",
//     "current": "0.11.0",        the version this window says it runs
//     "fail": "check" | "download" | "notes" }
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { UpdaterPort } from './updates.ts';
import { type Read, readNotes } from './whats-new.ts';

export type Fake = {
  version?: string;
  mode?: 'install' | 'notify';
  current?: string;
  fail?: string;
};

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
