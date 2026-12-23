// The update, as the desk's page reaches it (ipc.ts `wireUpdate`): the state main knows
// (update-state.ts), what survives a restart (userData/update.json), the words packed with the app,
// and the few things the page may ask main to do. Electron-free, so it is tried as it is.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Cut } from './cut.ts';
import type { UpdateDesk } from './ipc.ts';
import { fetchNotes, fetchVersions } from './notes-fetch.ts';
import type { TerminalSync } from './terminal-sync.ts';
import { readMemory, UpdateCenter, type UpdateView } from './update-state.ts';
import { packedVersions, type Read, readNotes } from './whats-new.ts';

const RELEASES_PAGE = 'https://github.com/otea-dev/otea/releases';
// How long the page has to say whether to restart now.
const CONFIRM_MS = 5_000;

export type UpdateDeskOptions = {
  current: string;
  releasesUrl: string;
  // Electron's user data folder: update.json lives there.
  userData: string;
  // The folder that holds whats-new/<version>.json (the app's resources, or the checkout).
  words: string;
  fetch: Parameters<typeof fetchNotes>[0];
  send(view: UpdateView): void;
  openExternal(url: string): void;
  // Restart and apply the update that is ready.
  restart(): void;
  // Stop that restart while a newer one is being looked for or downloaded.
  cancelRestart?(): void;
  // The agents' processes an update cuts (cut.ts). With none, the window lists none.
  cut?: Pick<Cut, 'before' | 'after'>;
  // The version of the `otea` the terminal finds (terminal.ts), or undefined when not known.
  terminal: () => Promise<string | undefined>;
  // Brings that `otea` to the app's version when it is the global npm package (terminal-sync.ts).
  sync: TerminalSync;
  // For a test: the text of a newer version, instead of the network.
  notesOf?: (version: string) => Promise<Read>;
  // For a test: the versions that have a release, instead of the network.
  versionsOf?: () => Promise<string[] | undefined>;
  // Whether an earlier app left its files in the user data folder (see update-state.ts).
  earlierApp?: () => boolean;
};

export function createUpdateDesk(o: UpdateDeskOptions): Omit<UpdateDesk, 'fromServerPage'> & {
  center: UpdateCenter;
  sync: TerminalSync;
  attachLook(run: () => Promise<void>): void;
  // Asks the page whether to restart now (updateAnswerRestart); no answer in time is a no.
  confirmRestart(ms?: number): Promise<boolean>;
} {
  const file = join(o.userData, 'update.json');
  const center = new UpdateCenter({
    ...(o.earlierApp ? { earlierApp: o.earlierApp } : {}),
    current: o.current,
    releasesUrl: o.releasesUrl,
    store: {
      read: () => {
        try {
          return readMemory(JSON.parse(readFileSync(file, 'utf8')));
        } catch {
          return {};
        }
      },
      write: (memory) => writeFileSync(file, JSON.stringify(memory)),
    },
    packed: (version) => {
      try {
        return readNotes(readFileSync(join(o.words, `${version}.json`), 'utf8'), version);
      } catch {
        return undefined;
      }
    },
    fetchNotes: o.notesOf ?? ((version) => fetchNotes(o.fetch, version)),
    fetchVersions: o.versionsOf ?? (() => fetchVersions(o.fetch)),
    packedVersions: () => packedVersions(readdirSync, o.words),
    onChange: (view) => o.send(view),
  });
  center.setTerminal(o.sync.view(), true);
  o.sync.subscribe((view) => center.setTerminal(view));
  // The updater's look (updates.ts), once there is one: a development run has none, and then the
  // window offers no look.
  let look: (() => Promise<void>) | undefined;
  // The question to the page that waits for its answer.
  let answer: ((go: boolean) => void) | undefined;
  return {
    confirmRestart: (ms = CONFIRM_MS) =>
      new Promise<boolean>((done) => {
        const mine = (go: boolean) => {
          clearTimeout(timer);
          if (answer === mine) {
            answer = undefined;
            center.setRestart(undefined);
          }
          done(go);
        };
        const timer = setTimeout(() => mine(false), ms);
        answer = mine;
        center.setRestart({ state: 'confirm' });
      }),
    updateAnswerRestart: (go) => answer?.(go),
    center,
    sync: o.sync,
    attachLook: (run: () => Promise<void>) => {
      look = run;
      center.canLook(true);
    },
    updateLook: async () => {
      await look?.();
      return center.view();
    },
    updateView: () => center.view(),
    updateTold: (version) => center.told(version),
    updateConfirmed: () => center.confirmed(),
    updateRestart: () => {
      // Only an update that is downloaded can be applied; any other state does nothing.
      if (center.view().phase === 'ready') o.restart();
    },
    updateCancelRestart: () => o.cancelRestart?.(),
    updateCut: async () => (await o.cut?.before()) ?? { ends: false, lines: [] },
    updateStopped: async () => (await o.cut?.after()) ?? [],
    updateOpenRelease: (which) => {
      // The release of the version that runs, or else of the new one (or the latest), or the list of
      // them all: an address main builds from a version it knows, never one the page gives.
      if (which === 'all') return o.openExternal(RELEASES_PAGE);
      const version = which === 'current' ? o.current : center.view().next;
      o.openExternal(
        version ? `https://github.com/otea-dev/otea/releases/tag/v${version}` : o.releasesUrl,
      );
    },
    terminalVersion: () => o.terminal(),
    // The window was opened: look again (at most every few minutes), and say how it stands now.
    terminalSync: () => {
      void o.sync.run('window');
      return o.sync.view();
    },
    setTerminalAuto: (on) => {
      o.sync.setEnabled(on);
      return o.sync.view();
    },
  };
}
