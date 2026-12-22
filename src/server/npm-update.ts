// A new version of Otea, told in the browser to whoever runs it from npm: the signed-in desk of this
// computer, served by the published package (never a phone, never the desktop app, which has its
// own bridge, never a checkout or a development run). It feeds the same state the app feeds
// (src/core/update-center.ts) to the same capsule, row, Settings line and window «What is new»; in
// place of «Restart and update» the window gives the npm command, because Otea never installs by
// itself here.
//
// How it knows: the command's own daily check and its stored answer (`latestKnown`, update-check.json:
// a day has one request however many ask, and OTEA_NO_UPDATE_CHECK turns off both). The command the
// window gives installs the latest there is, so opening that window or copying the command asks
// again (at most once a minute): the version named is the one installed, and when the registry does
// not answer the view says the look failed. An answer is data: a plain x.y.z that is newer, or
// nothing. The words of the versions are fetched from their GitHub releases only when the window is
// opened, by the one reader the app uses.
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  answeredAtStored,
  askNow,
  checkIsOff,
  isNewer,
  latestStored,
  registryDue,
} from '../cli/update-notice.ts';
import { fetchNotes, fetchVersions } from '../core/notes-fetch.ts';
import { type Memory, readMemory, UpdateCenter, type UpdateView } from '../core/update-center.ts';
import { packedVersions, type Read, readNotes, VERSION } from '../core/whats-new.ts';

const STORE_FILE = 'desk-update.json';
const RELEASES_URL = 'https://github.com/otea-dev/otea/releases/latest';
// How often a desk that asks makes a fresh look at the stored answer (the registry itself is asked at
// most once a day, by latestKnown). With no Otea home nothing is stored, so the look is once a day: a
// request every ten minutes is not what the command does.
const LOOK_EVERY_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
// An answer this recent is still the latest for a window that asks again.
const FRESH_MS = 60_000;

export type Via = 'npm' | 'pnpm' | 'yarn' | 'volta';

// How this Otea was installed, from where it runs: the tool whose folder it lives in, or npm.
export function installedVia(path: string): Via {
  const p = path.replaceAll('\\', '/');
  // Each tool's own folder layout, not any folder of that name in the path:
  // Volta keeps packages under <home>/tools/image/packages/<name>/...
  if (/\/\.?volta\/tools\/image\/packages\//i.test(p)) return 'volta';
  // pnpm: <pnpm home>/global/<n>/node_modules/... (its store inside is node_modules/.pnpm/...).
  if (/\/pnpm\/global\/\d+\/node_modules\//i.test(p)) return 'pnpm';
  // yarn classic: <yarn global folder>/node_modules/<name>, in .yarn/global, yarn/global or Yarn/Data/global.
  if (/\/\.?yarn\/(?:Data\/)?global\/node_modules\//i.test(p)) return 'yarn';
  return 'npm';
}

const whereIRun = (): string => {
  try {
    return realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return '';
  }
};

// Whether this server is the one that tells: the published package (no source beside it) running as
// itself (no Electron), at a plain version.
export function npmDesk(o: {
  version: string;
  electron: string | undefined;
  checkout: boolean;
}): boolean {
  return o.electron === undefined && !o.checkout && VERSION.test(o.version);
}

// The published package has no source beside it (a checkout and a development run do), and carries
// the words of its own version in whats-new/.
export const runsFromSource = (): boolean =>
  existsSync(new URL('../../src/cli/main.ts', import.meta.url));
export const packedWords = (): string =>
  fileURLToPath(new URL('../../whats-new/', import.meta.url));

export type NpmUpdateOptions = {
  home: string;
  // The version that runs.
  version: string;
  env: Readonly<Record<string, string | undefined>>;
  fetch: typeof fetch;
  now?: () => number;
  // The folder that holds whats-new/<version>.json packed with the package.
  words: string;
  // How it was installed (default: from where it runs).
  via?: Via;
  // For a test: the words of a newer version, instead of the network.
  notesOf?: (version: string) => Promise<Read>;
};

export class NpmUpdate {
  private readonly center: UpdateCenter;
  private lookedAt: number | undefined;
  private looking: Promise<void> | undefined;
  private asking: Promise<void> | undefined;
  // When the registry last answered this server (with no home, nothing else remembers it), and when
  // it last did not: a stored answer older than that says nothing of the failure.
  private answeredHere: number | undefined;
  private failedAt: number | undefined;
  private readonly o: NpmUpdateOptions;

  constructor(options: NpmUpdateOptions) {
    const o = options;
    this.o = o;
    const file = join(o.home, STORE_FILE);
    this.center = new UpdateCenter({
      current: o.version,
      releasesUrl: RELEASES_URL,
      npm: true,
      via: o.via ?? installedVia(whereIRun()),
      lazyWords: true,
      store: {
        read: (): Memory => {
          try {
            return readMemory(JSON.parse(readFileSync(file, 'utf8')));
          } catch {
            return {};
          }
        },
        // Never makes the Otea home: a computer that has none is left without one.
        write: (memory) => {
          if (existsSync(o.home)) writeFileSync(file, `${JSON.stringify(memory)}\n`);
        },
      },
      packed: (version) => {
        try {
          return readNotes(readFileSync(join(o.words, `${version}.json`), 'utf8'), version);
        } catch {
          return undefined;
        }
      },
      fetchNotes:
        o.notesOf ?? ((version) => fetchNotes((url, init) => o.fetch(url, init), version)),
      fetchVersions: () => fetchVersions((url, init) => o.fetch(url, init)),
      packedVersions: () => packedVersions(readdirSync, o.words),
      onChange: () => {},
    });
    // A server that has just started answers what the stored check already knows, not «none» while it
    // looks: a newer version told before the restart is still told, and an open window stays open.
    const stored = latestStored({ home: o.home, env: o.env });
    if (stored !== undefined && isNewer(stored, o.version)) this.center.set('link', stored);
    // A person may ask for a look where the check is not turned off, and only there.
    this.center.canLook(!checkIsOff(o.env));
    this.heard();
  }

  // When the registry last answered (the command's own stored file: the daily looks too), as the line
  // says «checked at». With no home nothing is stored, and nothing is claimed.
  private heard(): void {
    const at = answeredAtStored(this.o.home);
    if (at === undefined || checkIsOff(this.o.env)) return;
    if (this.failedAt !== undefined && at <= this.failedAt) return;
    this.center.answered(at);
  }

  // A look the person asked for: the registry now, never the answer of the day, one request however
  // many ask at once, and what it heard stored where the command keeps it. Says how it went.
  lookNow(): Promise<UpdateView> {
    if (checkIsOff(this.o.env)) return Promise.resolve(this.center.view());
    return this.ask().then(() => this.center.view());
  }

  // The one request to the registry that can be on its way: the desk's own look when a day has passed
  // and a press are the same look, so there is one request, one answer and one end of «looking». What
  // it heard is stored by the command's own writer, which never rolls a newer answer back.
  private ask(): Promise<void> {
    if (this.asking) return this.asking;
    this.center.looking();
    const run: Promise<void> = (async () => {
      const heard = await askNow({
        home: this.o.home,
        env: this.o.env,
        fetch: this.o.fetch,
        ...(this.o.now ? { now: this.o.now } : {}),
      });
      const newer =
        heard.latest !== undefined &&
        VERSION.test(heard.latest) &&
        isNewer(heard.latest, this.o.version);
      if (newer && heard.latest !== undefined) this.center.set('link', heard.latest);
      else if (heard.answered) this.center.set('none');
      if (heard.answered) {
        this.answeredHere = (this.o.now ?? Date.now)();
        this.failedAt = undefined;
        this.center.answered(this.answeredHere);
      } else {
        this.failedAt = (this.o.now ?? Date.now)();
        this.center.failedLook();
      }
    })().finally(() => {
      if (this.asking === run) this.asking = undefined;
    });
    this.asking = run;
    return run;
  }

  // Looks at the stored answer (and, when a day has passed, asks the registry once), then says it.
  private look(): Promise<void> {
    const now = (this.o.now ?? Date.now)();
    // A look is under way (the desk's own, or a person's press): it is the look.
    if (this.asking) return this.asking;
    if (this.looking) return this.looking;
    const every = existsSync(this.o.home) ? LOOK_EVERY_MS : DAY_MS;
    if (this.lookedAt !== undefined && now - this.lookedAt < every) return Promise.resolve();
    this.lookedAt = now;
    if (
      registryDue({
        home: this.o.home,
        env: this.o.env,
        ...(this.o.now ? { now: this.o.now } : {}),
      })
    ) {
      this.looking = this.ask().finally(() => {
        this.looking = undefined;
      });
      return this.looking;
    }
    // The answer of the day is stored: no request, only what it says (nothing when the check is off).
    const stored = latestStored({ home: this.o.home, env: this.o.env });
    if (stored !== undefined && isNewer(stored, this.o.version)) this.center.set('link', stored);
    else this.center.set('none');
    this.heard();
    return Promise.resolve();
  }

  // A page never waits for the registry: what is known is answered at once, and the look goes on
  // behind it (the page asks again soon, and every minute).
  async view(): Promise<UpdateView> {
    void this.look();
    return this.center.view();
  }

  // Resolves when a look that is running has ended (for a test).
  async settled(): Promise<void> {
    await this.looking;
  }

  async told(version: unknown): Promise<UpdateView> {
    const claimed = this.center.told(version);
    return { ...this.center.view(), claimed };
  }

  async confirmed(): Promise<UpdateView> {
    this.center.confirmed();
    return this.center.view();
  }

  // The window was opened, or its command copied: the registry is asked again unless it was asked just
  // now (answered or not), then the words of the new version are read, from its release.
  async words(): Promise<UpdateView> {
    // The window only opens on a version already found; the look is waited for only if it was not.
    await this.look();
    const at = Math.max(
      this.answeredHere ?? 0,
      this.failedAt ?? 0,
      answeredAtStored(this.o.home) ?? 0,
    );
    if (!checkIsOff(this.o.env) && (this.o.now ?? Date.now)() - at >= FRESH_MS) await this.ask();
    await this.center.wantWords();
    return this.center.view();
  }
}
