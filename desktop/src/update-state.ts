// What the desktop app knows about updates, in one place: the window's capsule, the rail's row,
// Configuración and the «Qué hay de nuevo» window all read this and nothing else. The main process
// owns it (updates.ts says what the updater found; whats-new.ts reads the words); the page only
// asks for it and is told when it changes, through the preload's one named bridge.
import type { Phase } from './updates.ts';
import { type Notes, olderThan, type Read } from './whats-new.ts';

export type { Phase };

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
};

const viewOf = (read: Read | undefined): NotesView =>
  read?.ok ? { state: 'ok', notes: read.notes } : { state: 'missing' };

export class UpdateCenter {
  private phase: Phase = 'none';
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
    if (next !== undefined && (!again || this.notes.state === 'missing')) this.askWords(next);
    this.emit();
  }

  private askWords(next: string): void {
    this.notes = { state: 'loading' };
    void this.o.fetchNotes(next).then(
      (read) => this.heard(next, read),
      () => this.heard(next, { ok: false, reason: 'not reached' }),
    );
  }

  private heard(version: string, read: Read): void {
    if (this.next !== version) return;
    this.notes = read.ok && read.notes.version === version ? viewOf(read) : { state: 'missing' };
    this.emit();
  }

  // The capsule said it for this version: only the one that is ready (or only to download), once.
  told(version: unknown): void {
    if (typeof version !== 'string' || version !== this.next) return;
    if (this.phase !== 'ready' && this.phase !== 'link') return;
    this.save({ told: version });
    this.emit();
  }

  // The capsule that says the app was updated has been said.
  confirmed(): void {
    this.save({ confirmed: this.o.current, ran: this.o.current });
    this.emit();
  }
}
