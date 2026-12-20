// What is known about a new version of Otea, in one place: the window's capsule, the rail's row,
// Configuración and the «Qué hay de nuevo» window all read this and nothing else. Two things feed it
// and never both in one desk: the desktop app's main process (desktop/src/update-desk.ts, from the
// updater) and the npm package's server (src/server/npm-update.ts, from the daily registry check).
// The page only asks for it and is told when it changes: through the preload's bridge in the app,
// through the server's own routes in a browser.
import { type Notes, olderThan, type Read } from './whats-new.ts';

export type Phase = 'none' | 'checking' | 'available' | 'downloading' | 'ready' | 'link' | 'failed';

// How the app brings the terminal's otea to its version, as the window says it (the app's
// terminal-sync.ts makes it; the npm desk has no such thing and says nothing).
export type TerminalSay = {
  enabled: boolean;
  npm: boolean;
  state: 'idle' | 'updating' | 'done' | 'unpublished' | 'busy' | 'failed';
  version?: string;
  from?: string;
  next?: number;
  reason?: string;
  rolledBack?: boolean;
};

// The words of a version, as far as they are known: still being fetched, there, or missing (not
// published, not reachable, or not in the fixed shape: the window says so briefly and links to the
// release).
export type NotesView = { state: 'loading' } | { state: 'ok'; notes: Notes } | { state: 'missing' };

export type UpdateView = {
  phase: Phase;
  // The version that runs.
  current: string;
  // The newer one, from `available` to `link`.
  next?: string;
  // Where its release is read or downloaded.
  releaseUrl: string;
  // The capsule has said this version once (kept across restarts).
  told: boolean;
  // The words of `next`, fetched from its GitHub Release before it is applied.
  notes: NotesView;
  // The words of the version that runs, packed with the app.
  now: NotesView;
  // The app was updated and has not told so yet: from which version, when that is known.
  updated?: { from?: string };
  // Whether the terminal's `otea` is being brought to this version, and how that stands: only what
  // was verified (terminal-sync.ts).
  terminal: TerminalSay;
  // The version is told by the npm package's desk, not by the desktop app: the window gives the npm
  // command in place of «Restart and update».
  npm?: true;
  // How it was installed, when it is known: the window gives that tool's command (npm when it is not).
  via?: 'npm' | 'pnpm' | 'yarn' | 'volta';
  // The person tapped «Restart and update» and the app is finishing something first (the terminal's
  // otea): the button says so, at once.
  restarting?: 'waiting';
  // Only in the answer to `told`: this call was the one that told it (the other tabs say nothing).
  claimed?: boolean;
  // This one can look for a new version when asked (the window offers the button only then): the app
  // when packaged, the npm desk when its check is not turned off; a checkout or a development run
  // cannot.
  look?: true;
  // A look is under way (the person's or the automatic one).
  looking?: true;
  // The last look did not answer. Nothing says «the latest» while this stands.
  lookFailed?: true;
  // When the last look that really answered did (ms since the epoch), the automatic ones too.
  checkedAt?: number;
};

// What survives a restart. Read as untrusted: a wrong type is no memory.
export type Memory = { told?: string; ran?: string; confirmed?: string };

export const readMemory = (raw: unknown): Memory => {
  const o = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const text = (key: string) => (typeof o[key] === 'string' ? (o[key] as string) : undefined);
  const memory: Memory = {};
  for (const key of ['told', 'ran', 'confirmed'] as const) {
    const value = text(key);
    if (value !== undefined && /^\d+\.\d+\.\d+$/.test(value)) memory[key] = value;
  }
  return memory;
};

export type CenterOptions = {
  current: string;
  releasesUrl: string;
  store: { read(): Memory; write(memory: Memory): void };
  // Whether an earlier app left its files in the user data folder (an app that kept no memory of
  // what ran): the evidence that this one is an update, when `store` says nothing.
  earlierApp?: () => boolean;
  // The packed text of the running version.
  packed(version: string): Read | undefined;
  // The text of a newer version, from its Release.
  fetchNotes(version: string): Promise<Read>;
  onChange(view: UpdateView): void;
  // Words are fetched only when the window asks for them (`wantWords`), not when a version is found.
  lazyWords?: boolean;
  // The version is told by the npm package's desk.
  npm?: boolean;
  via?: 'npm' | 'pnpm' | 'yarn' | 'volta';
};

const viewOf = (read: Read | undefined): NotesView =>
  read?.ok ? { state: 'ok', notes: read.notes } : { state: 'missing' };

export class UpdateCenter {
  private phase: Phase = 'none';
  private waiting = false;
  private canLook_ = false;
  private isLooking = false;
  private failed = false;
  private heardAt: number | undefined;
  private terminal: TerminalSay = { enabled: true, npm: false, state: 'idle' };
  private next: string | undefined;
  private notes: NotesView = { state: 'loading' };
  private memory: Memory;
  private readonly now: NotesView;
  private readonly updated: { from?: string } | undefined;

  private readonly o: CenterOptions;

  constructor(options: CenterOptions) {
    const o = options;
    this.o = o;
    this.memory = o.store.read();
    this.now = viewOf(o.packed(o.current));
    const { ran, confirmed } = this.memory;
    // Updated: an earlier version ran (an older one than this, never a newer: that is a downgrade,
    // and says nothing) and this one has not told so yet. An app that kept no memory (0.11.0 wrote
    // no update.json) left other files in the user data folder: they prove an earlier one ran, not
    // which, so the earlier version is named only when it is known.
    if (confirmed === o.current) this.updated = undefined;
    else if (ran !== undefined)
      this.updated = olderThan(ran, o.current) ? { from: ran } : undefined;
    else this.updated = o.earlierApp?.() ? {} : undefined;
    // `ran` is the last version that ran and has told so: an app started again before it said it
    // was updated still has it to say.
    if (!this.updated) this.save({ ran: o.current });
  }

  view(): UpdateView {
    const { next } = this;
    return {
      phase: this.phase,
      current: this.o.current,
      ...(next === undefined ? {} : { next }),
      releaseUrl: this.o.releasesUrl,
      told: next !== undefined && this.memory.told === next,
      notes: this.notes,
      now: this.now,
      terminal: this.terminal,
      ...(this.waiting ? { restarting: 'waiting' as const } : {}),
      ...(this.canLook_ ? { look: true as const } : {}),
      ...(this.isLooking ? { looking: true as const } : {}),
      ...(this.failed ? { lookFailed: true as const } : {}),
      ...(this.heardAt === undefined ? {} : { checkedAt: this.heardAt }),
      ...(this.o.npm ? { npm: true as const } : {}),
      ...(this.o.npm && this.o.via ? { via: this.o.via } : {}),
      ...(this.updated && this.memory.confirmed !== this.o.current
        ? { updated: this.updated }
        : {}),
    };
  }

  private save(change: Memory): void {
    this.memory = { ...this.memory, ...change };
    try {
      this.o.store.write(this.memory);
    } catch {
      // A memory that cannot be kept only means the capsule may speak again.
    }
  }

  private emit(): void {
    this.o.onChange(this.view());
  }

  // What the updater found. A version found again keeps what is known of its words.
  set(phase: Phase, next?: string): void {
    const again = next !== undefined && next === this.next;
    this.phase = phase;
    if (next !== undefined) this.next = next;
    if (phase === 'none') this.next = undefined;
    // Its words are asked for when it is new, and again when it is seen again with them missing.
    if (this.o.lazyWords) {
      // Nothing is fetched until the window asks (wantWords); a new version starts with none.
      if (next !== undefined && !again) {
        this.notes = { state: 'loading' };
        this.asked = undefined;
      }
    } else if (next !== undefined && (!again || this.notes.state === 'missing'))
      this.askWords(next);
    this.emit();
  }

  // This center can look for a new version when asked.
  canLook(on: boolean): void {
    if (this.canLook_ === on) return;
    this.canLook_ = on;
    this.emit();
  }

  // A look began.
  looking(): void {
    this.isLooking = true;
    this.emit();
  }

  // A look was answered, at `at`: whatever it found, it is the last word, and a failure before it is over.
  answered(at: number): void {
    this.isLooking = false;
    this.failed = false;
    this.heardAt = at;
    this.emit();
  }

  // A look did not answer: the time of the last that did stays, and so does what was offered.
  failedLook(): void {
    this.isLooking = false;
    this.failed = true;
    this.emit();
  }

  // The restart is waiting for something to finish (or no longer is).
  setWaiting(on: boolean): void {
    if (this.waiting === on) return;
    this.waiting = on;
    this.emit();
  }

  // How the terminal's otea stands (terminal-sync.ts says it; this only carries it to the window).
  setTerminal(view: TerminalSay, quiet = false): void {
    this.terminal = view;
    if (!quiet) this.emit();
  }

  private asked: Promise<void> | undefined;

  private askWords(next: string): Promise<void> {
    this.notes = { state: 'loading' };
    this.asked = this.o.fetchNotes(next).then(
      (read) => this.heard(next, read),
      () => this.heard(next, { ok: false, reason: 'not reached' }),
    );
    return this.asked;
  }

  // The window was opened: the words of the new version are fetched now, once (and again only when
  // they could not be read). Resolves when they are heard.
  wantWords(): Promise<void> {
    const { next } = this;
    if (next === undefined) return Promise.resolve();
    if (this.asked === undefined || this.notes.state === 'missing') return this.askWords(next);
    return this.asked;
  }

  private heard(version: string, read: Read): void {
    if (this.next !== version) return;
    this.notes = read.ok && read.notes.version === version ? viewOf(read) : { state: 'missing' };
    this.emit();
  }

  // The capsule said it for this version: only the one that is ready (or only to download), once.
  // True when this call is the one that told it (a second call, from another tab, is not).
  told(version: unknown): boolean {
    if (typeof version !== 'string' || version !== this.next) return false;
    if (this.phase !== 'ready' && this.phase !== 'link') return false;
    const first = this.memory.told !== version;
    this.save({ told: version });
    this.emit();
    return first;
  }

  // The capsule that says the app was updated has been said.
  confirmed(): void {
    this.save({ confirmed: this.o.current, ran: this.o.current });
    this.emit();
  }
}
