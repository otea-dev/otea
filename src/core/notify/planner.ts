import type { NotifyKind, Signal } from './signals.ts';

// When and how the signals of one listener (a phone's subscription, the desktop app) go out:
// - the kinds the person turned off never do, nor anything from a project they muted;
// - a burst gathers for a moment and goes as one notice ("3 cosas te tocan en tienda-web");
// - after a notice the next waits 20 s, gathering all that comes meanwhile into one: what is new
//   reaches the person within about 20 s, and a project says three things a minute at most, never
//   a stream;
// - an item's news collapses into one notice (its turn first), and an item is told about at most
//   once every few minutes: news about it meanwhile waits, and goes if it still holds after;
// - in the quiet hours nothing goes, and nothing is caught up afterwards: the app has it all.

// "HH:MM", in this computer's time.
export type QuietHours = { from: string; to: string };

export type NotifyPrefs = Record<NotifyKind, boolean> & {
  // Whether the words of what is told go in its notice (a question, the assistant's reply), which
  // a lock screen shows to anyone.
  askText: boolean;
  quiet: QuietHours | null;
  // The projects (their ids) nothing is told from.
  muted: string[];
};

// What matters to the person on: what is theirs (a review, a question), an answer, a stuck item.
// An agent setting something aside is theirs to look up, not to be told about, until they ask.
export const DEFAULT_PREFS: NotifyPrefs = {
  turn: true,
  ask: true,
  replied: true,
  stuck: true,
  aside: false,
  unheard: true,
  assistant_reply: true,
  assistant_offline: true,
  askText: true,
  quiet: null,
  muted: [],
};

// The quiet hours offered when the person turns them on.
export const DEFAULT_QUIET: QuietHours = { from: '22:00', to: '08:00' };

export const GATHER_MS = 10_000;
export const ITEM_COOLDOWN_MS = 5 * 60_000;
// The least time between two notices to one listener from one project: three a minute at most,
// and what is new waits less than this (plus the server's look) after a notice.
export const SPACING_MS = 20_000;

export type ItemNotice = {
  kind: NotifyKind;
  item: string;
  title: string;
  by?: string;
  text?: string;
  // A question's options, said after its text when they fit.
  options?: string[];
  // The turn of Hablar an assistant reply opens; how many messages wait for an offline assistant.
  turn?: number;
  count?: number;
  // `item` is a Bandeja note (B-3), not an item.
  bandeja?: true;
};

export type GroupNotice = {
  kind: 'group';
  count: number;
  // What the items have in common, or mixed.
  of: NotifyKind | 'mixed';
  items: { item: string; title: string; kind: NotifyKind; bandeja?: true }[];
  // How many things wait for the person now, as `otea pending` counts them: a mixed burst says it
  // instead of its own count of notices (the server fills it in; text.ts falls back to the notices
  // other than the assistant's replies).
  waiting?: number;
};

// A burst of these items: one kind, or mixed.
export function groupOf(items: GroupNotice['items']): GroupNotice {
  const kinds = new Set(items.map(({ kind }) => kind));
  const [same] = kinds;
  return {
    kind: 'group',
    count: items.length,
    of: kinds.size === 1 && same ? same : 'mixed',
    items,
  };
}

export type Notice = ItemNotice | GroupNotice;

export const TIME_PATTERN = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function inQuietHours(quiet: QuietHours | null, minuteOfDay: number): boolean {
  if (!quiet) return false;
  const from = minutesOf(quiet.from);
  const to = minutesOf(quiet.to);
  if (from === to) return false;
  return from < to
    ? minuteOfDay >= from && minuteOfDay < to
    : minuteOfDay >= from || minuteOfDay < to;
}

export const localMinuteOfDay = (ms: number): number => {
  const date = new Date(ms);
  return date.getHours() * 60 + date.getMinutes();
};

// Of an item's news, the one told: a question first, its turn, that it got stuck, then the rest.
const RANK: Record<NotifyKind, number> = {
  ask: 0,
  turn: 1,
  stuck: 2,
  assistant_offline: 3,
  unheard: 4,
  assistant_reply: 5,
  replied: 6,
  aside: 7,
};

function noticeOf(signal: Signal, prefs: NotifyPrefs): ItemNotice {
  const { kind, item, title, by } = signal;
  const text = prefs.askText ? signal.text : undefined;
  // The options are the question's words too: hidden with it.
  const options = text === undefined ? undefined : signal.options;
  return {
    kind,
    item,
    title,
    ...(by === undefined ? {} : { by }),
    ...(text === undefined ? {} : { text }),
    ...(options === undefined ? {} : { options }),
    ...(signal.turn === undefined ? {} : { turn: signal.turn }),
    ...(signal.count === undefined ? {} : { count: signal.count }),
    ...(signal.bandeja ? { bandeja: true as const } : {}),
  };
}

// What a signal is about: an item, or a Bandeja note that may have the same id as one.
export const aboutOf = ({ item, bandeja }: Pick<Signal, 'item' | 'bandeja'>): string =>
  bandeja ? `bandeja:${item}` : item;

export class Planner {
  private pending: Signal[] = [];
  private due: number | null = null;
  private readonly told = new Map<string, number>();
  private sentAt: number | null = null;
  private readonly minuteOfDay: (ms: number) => number;
  // The project whose signals this planner hears, for the person's muted projects.
  private readonly project: string | undefined;

  constructor(minuteOfDay: (ms: number) => number = localMinuteOfDay, project?: string) {
    this.minuteOfDay = minuteOfDay;
    this.project = project;
  }

  private wants(kind: NotifyKind, prefs: NotifyPrefs): boolean {
    return prefs[kind] && !(this.project !== undefined && prefs.muted.includes(this.project));
  }

  hasPending(): boolean {
    return this.pending.length > 0;
  }

  offer(signals: readonly Signal[], prefs: NotifyPrefs, now: number): void {
    const wanted = signals.filter(
      ({ kind, key }) => this.wants(kind, prefs) && !this.pending.some((held) => held.key === key),
    );
    if (wanted.length === 0) return;
    this.pending.push(...wanted);
    this.due ??= now + GATHER_MS;
  }

  // What goes out now, if anything: one notice, for one item or for the burst. `holding` are the
  // keys of what is true now.
  take(now: number, holding: ReadonlySet<string>, prefs: NotifyPrefs): Notice[] {
    if (this.due === null || now < this.due) return [];
    const spaced = this.sentAt === null ? now : this.sentAt + SPACING_MS;
    if (now < spaced) {
      this.due = spaced;
      return [];
    }
    for (const [item, at] of this.told) if (at + ITEM_COOLDOWN_MS <= now) this.told.delete(item);
    this.pending = this.pending.filter(
      ({ key, kind }) => holding.has(key) && this.wants(kind, prefs),
    );
    const byItem = new Map<string, Signal>();
    for (const signal of this.pending) {
      const held = byItem.get(aboutOf(signal));
      if (!held || RANK[signal.kind] < RANK[held.kind]) byItem.set(aboutOf(signal), signal);
    }
    const ready: Signal[] = [];
    let wait: number | null = null;
    for (const [item, signal] of byItem) {
      const free = (this.told.get(item) ?? Number.NEGATIVE_INFINITY) + ITEM_COOLDOWN_MS;
      if (free <= now) ready.push(signal);
      else wait = Math.min(wait ?? free, free);
    }
    const out = new Set(ready.map(aboutOf));
    this.pending = this.pending.filter((signal) => !out.has(aboutOf(signal)));
    this.due = wait;
    if (ready.length === 0 || inQuietHours(prefs.quiet, this.minuteOfDay(now))) return [];
    for (const signal of ready) this.told.set(aboutOf(signal), now);
    this.sentAt = now;
    const [only] = ready;
    if (ready.length === 1 && only) return [noticeOf(only, prefs)];
    return [
      groupOf(
        ready.map(({ item, title, kind, bandeja }) => ({
          item,
          title,
          kind,
          ...(bandeja ? { bandeja: true as const } : {}),
        })),
      ),
    ];
  }
}
