import { isClosed, positionOf } from '../../src/core/board/engine.ts';
import { relayOf } from './format.ts';
import { t } from './i18n/i18n.ts';
import { activeLease } from './lease.ts';
import { isSetAside, SET_ASIDE_LIFTED } from './set-aside.ts';
import type { CollectionView, Item, ItemEvent, Turn } from './types.ts';

// An event of the project's log, as GET /api/events serves it: an item event that names its item.
export type FeedEvent = ItemEvent & { itemId: string };

// What the feed filters by. Everything else (created, edited, linked) shows under all.
export const ACTIVITY_KINDS = ['all', 'lease', 'handoff', 'evidence'] as const;

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

// How many of the newest events the drawer reads when it opens, and keeps as more arrive.
export const FEED_SIZE = 200;

// Whose turn a state of an item is, from the item's type in its collection.
export type TurnOf = (itemId: string, state: string) => Turn | undefined;

// Where a state stands among its type's states (a board's steps in order); -1 when unknown.
export type RankOf = (itemId: string, state: string) => number;

function typeLookup(items: readonly Item[], collections: readonly CollectionView[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  return (itemId: string) => {
    const item = byId.get(itemId);
    const collection = collections.find((each) => each.name === item?.collection);
    return collection?.types.find((each) => each.name === item?.type);
  };
}

export function turnLookup(items: readonly Item[], collections: readonly CollectionView[]): TurnOf {
  const typeOf = typeLookup(items, collections);
  return (itemId, state) => typeOf(itemId)?.states.find((each) => each.name === state)?.turn;
}

export function rankLookup(items: readonly Item[], collections: readonly CollectionView[]): RankOf {
  const typeOf = typeLookup(items, collections);
  return (itemId, state) => typeOf(itemId)?.states.findIndex((each) => each.name === state) ?? -1;
}

// One line of the feed: the lane its dot sits in (an agent's acts on the left; yours, and what it
// hands you, on the right),
// who acted (an agent's name; none when you did), and the sentence, as a message key and its holes.
export type FeedLine = {
  event: FeedEvent;
  kind: Exclude<ActivityKind, 'all'> | 'other';
  lane: 'agent' | 'you';
  relayed: boolean;
  agent: string | null;
  phrase: Phrase;
};

export type Phrase =
  | { key: 'activity.claimed'; time: string }
  | { key: 'activity.claimedOver'; previous: string }
  | { key: 'activity.released' }
  | { key: 'activity.restarted' }
  | { key: 'activity.reassigned'; agent: string }
  | { key: 'activity.setAside' }
  | { key: 'activity.resumed' }
  | { key: 'activity.handed'; state: string; name?: string }
  | {
      key: 'activity.moved' | 'activity.sentBack' | 'activity.approved' | 'activity.closed';
      state: string;
      name?: string;
    }
  | { key: 'activity.created' | 'activity.createdTerminal'; state: string; name?: string }
  | { key: 'activity.attached'; file: string }
  | { key: 'activity.edited' }
  | { key: 'activity.linked' | 'activity.unlinked'; kind: string; from: string; to: string }
  | {
      key:
        | 'activity.asked'
        | 'activity.answered'
        | 'activity.noteLeft'
        | 'activity.progress'
        | 'activity.noteAnswered'
        | 'activity.noteEdited'
        | 'activity.handoffAmended'
        | 'activity.noteWithdrawn'
        | 'activity.merged'
        | 'activity.proved'
        | 'activity.chose'
        | 'activity.waived'
        | 'activity.touched';
    };

const MINUTE = 60_000;

// A span of minutes as a row writes it: 1 h 42, 2 h (the minutes go under ten), 9 min.
function spanText(minutes: number): string {
  if (minutes < 60) return t('when.minutes', { minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest >= 10 ? t('when.hoursMinutes', { hours, minutes: rest }) : t('when.hours', { hours });
}

// A lease's length as the feed says it: 15 min, 2 h, 1 h 42 (never under a minute).
export function spanOf(ms: number): string {
  return spanText(Math.max(1, Math.round(Math.max(ms, 0) / MINUTE)));
}

// The hour as the drawer's head and feed say it: 09:05.
export function clockOf(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// The lease's arc (mock:3541-3544): the share left of a 12 px circle, as a stroke-dasharray.
const ARC = 2 * Math.PI * 12;
export function arcDash(share: number): string {
  const f = Math.max(0, Math.min(1, share));
  return `${(ARC * f).toFixed(1)} ${ARC.toFixed(1)}`;
}

function phraseOf(
  event: FeedEvent,
  turnOf: TurnOf,
  rankOf?: RankOf,
): Pick<FeedLine, 'kind' | 'phrase'> {
  const { type, data, at } = event;
  const text = (value: unknown) => String(value ?? '');
  if (type === 'claimed') {
    if (typeof data.previous === 'string') {
      return { kind: 'lease', phrase: { key: 'activity.claimedOver', previous: data.previous } };
    }
    const time = spanOf(Date.parse(text(data.expiresAt)) - Date.parse(at));
    return { kind: 'lease', phrase: { key: 'activity.claimed', time } };
  }
  if (type === 'released') {
    // A stuck item you took in hand: back in the queue of its step, or left for an agent.
    if (event.actor.kind === 'human' && data.cause === 'restart')
      return { kind: 'lease', phrase: { key: 'activity.restarted' } };
    if (event.actor.kind === 'human' && data.cause === 'reassign')
      return { kind: 'lease', phrase: { key: 'activity.reassigned', agent: text(data.next) } };
    if (isSetAside(event)) return { kind: 'lease', phrase: { key: 'activity.setAside' } };
    return { kind: 'lease', phrase: { key: 'activity.released' } };
  }
  // Retomar on an item an agent set aside (feedLines keeps only that lift).
  if (type === SET_ASIDE_LIFTED) return { kind: 'lease', phrase: { key: 'activity.resumed' } };
  if (type === 'transitioned') {
    const state = text(data.to);
    const name = named(data.toName);
    const handed = event.actor.kind === 'agent' && turnOf(event.itemId, state) === 'human';
    const from = text(data.from);
    // Into a closed state: closed (an approval into Done, a publish, an agent's last step).
    const closes = turnOf(event.itemId, state) === 'none' || isClosed(positionOf(state));
    if (closes) return { kind: 'other', phrase: { key: 'activity.closed', state, ...name } };
    // Out of a board's review: back to its step or an earlier one with what to change, or
    // approved on to a later step.
    if (/__review$/.test(from)) {
      const reviewed = from.replace(/__review$/, '');
      const at = rankOf?.(event.itemId, state);
      const earlier =
        state === reviewed ||
        (at !== undefined && at !== -1 && at < (rankOf?.(event.itemId, reviewed) ?? -1));
      const reason = typeof data.reason === 'string' && data.reason !== '';
      if (earlier || (rankOf === undefined && reason))
        return { kind: 'other', phrase: { key: 'activity.sentBack', state, ...name } };
      if (!handed) return { kind: 'other', phrase: { key: 'activity.approved', state, ...name } };
    }
    return handed
      ? { kind: 'handoff', phrase: { key: 'activity.handed', state, ...name } }
      : { kind: 'other', phrase: { key: 'activity.moved', state, ...name } };
  }
  if (type === 'evidence_added') {
    return { kind: 'evidence', phrase: { key: 'activity.attached', file: text(data.filename) } };
  }
  if (type === 'created')
    return {
      kind: 'other',
      phrase: {
        key: data.via === 'terminal' ? 'activity.createdTerminal' : 'activity.created',
        state: text(data.state),
        ...named(data.stateName),
      },
    };
  if (type === 'updated') return { kind: 'other', phrase: { key: 'activity.edited' } };
  if (type === 'relation_added' || type === 'relation_removed') {
    const key = type === 'relation_added' ? 'activity.linked' : 'activity.unlinked';
    return {
      kind: 'other',
      phrase: { key, kind: text(data.kind), from: text(data.from), to: text(data.to) },
    };
  }
  const said = SAID[type];
  if (said) return said;
  // A kind of event this page does not know yet: said plainly, never by its type.
  return { kind: 'other', phrase: { key: 'activity.touched' } };
}

// The events the feed says in words of their own: a question and its answer go with handoffs,
// since the item waits on one side while they are open.
const SAID: Record<string, Pick<FeedLine, 'kind' | 'phrase'>> = {
  question_asked: { kind: 'handoff', phrase: { key: 'activity.asked' } },
  question_answered: { kind: 'handoff', phrase: { key: 'activity.answered' } },
  note_left: { kind: 'other', phrase: { key: 'activity.noteLeft' } },
  progress: { kind: 'other', phrase: { key: 'activity.progress' } },
  note_answered: { kind: 'other', phrase: { key: 'activity.noteAnswered' } },
  note_edited: { kind: 'other', phrase: { key: 'activity.noteEdited' } },
  handoff_amended: { kind: 'other', phrase: { key: 'activity.handoffAmended' } },
  note_withdrawn: { kind: 'other', phrase: { key: 'activity.noteWithdrawn' } },
  merged: { kind: 'other', phrase: { key: 'activity.merged' } },
  point_proved: { kind: 'other', phrase: { key: 'activity.proved' } },
  option_chosen: { kind: 'other', phrase: { key: 'activity.chose' } },
  evidence_waived: { kind: 'other', phrase: { key: 'activity.waived' } },
};

// The name a move wrote for its step, kept beside the step's key.
function named(value: unknown): { name?: string } {
  return typeof value === 'string' && value !== '' ? { name: value } : {};
}

// A lease released on a handoff is not drawn apart: the handoff says it. Nor is a set-aside lifted
// by what the person did there (a note, an answer, the order) or by what it waited for closing:
// that act has its own line. Retomar has none but its lift. Nor is Otea finding that its diff is
// the one already attached: the handoff and the attached file say what there is.
function drawn({ type, data }: FeedEvent): boolean {
  if (type === 'evidence_computed') return false;
  if (type === 'released') return data.cause !== 'handoff';
  return type !== SET_ASIDE_LIFTED || data.cause === 'resume';
}

// The feed, newest first.
export function feedLines(
  events: readonly FeedEvent[],
  turnOf: TurnOf,
  rankOf?: RankOf,
): FeedLine[] {
  return events
    .filter(drawn)
    .map((event) => {
      const relay = relayOf(event);
      // Otea's own acts (the branch diff it computes) are Otea's: not an agent's, and never yours.
      const otea = event.actor.kind === 'otea';
      const agent = relay
        ? relay.via
        : otea
          ? 'Otea'
          : event.actor.kind === 'agent'
            ? event.actor.name
            : null;
      const said = phraseOf(event, turnOf, rankOf);
      // A handoff lands in your lane: from then on the item is yours.
      // A relayed move is the agent's word that the person said it: its lane is the agent's.
      const yours =
        relay === null && !otea && (event.actor.kind !== 'agent' || said.kind === 'handoff');
      return {
        event,
        ...said,
        lane: yours ? 'you' : 'agent',
        relayed: relay !== null,
        agent,
      } satisfies FeedLine;
    })
    .reverse();
}

export function shownLines(
  lines: readonly FeedLine[],
  kind: ActivityKind,
  agent: string | null,
): FeedLine[] {
  return lines.filter(
    (line) => (kind === 'all' || line.kind === kind) && (agent === null || line.agent === agent),
  );
}

// A lease an agent holds now: how long it was granted for (from its claim, 15m when the claim is
// older than the feed), when it was claimed and when it was last renewed, as far as the log tells.
// A heartbeat writes no event: a renewal shows as an expiry later than the claim's own.
export type HeldLease = {
  holder: string;
  item: Item;
  expiresAt: string;
  ttlMs: number;
  claimedAt?: string;
  renewedAt?: string;
};

const DEFAULT_TTL_MS = 15 * MINUTE;

export function heldLeases(
  items: readonly Item[],
  events: readonly FeedEvent[],
  now: number,
): HeldLease[] {
  return items
    .flatMap((item) => {
      const lease = activeLease(item.lease, now);
      if (!lease) return [];
      const claim = events.findLast(
        (event) =>
          event.itemId === item.id &&
          event.type === 'claimed' &&
          event.data.holder === lease.holder,
      );
      const granted = claim ? Date.parse(String(claim.data.expiresAt)) : Number.NaN;
      const ttlMs =
        claim && granted > Date.parse(claim.at) ? granted - Date.parse(claim.at) : DEFAULT_TTL_MS;
      const expires = Date.parse(lease.expiresAt);
      const renewed =
        claim && expires > granted ? new Date(expires - ttlMs).toISOString() : undefined;
      return [
        {
          holder: lease.holder,
          item,
          expiresAt: lease.expiresAt,
          ttlMs,
          ...(claim ? { claimedAt: claim.at } : {}),
          ...(renewed ? { renewedAt: renewed } : {}),
        },
      ];
    })
    .sort((a, b) => a.holder.localeCompare(b.holder) || a.item.id.localeCompare(b.item.id));
}

// A row of the drawer's Reservas activas: a lease held now, or one that ran out with nobody taking
// the item again (Atasco). The expired first, then the one that runs out soonest.
export type LeaseRow = HeldLease & { expired: boolean };

export function leaseRows(
  items: readonly Item[],
  events: readonly FeedEvent[],
  now: number,
): LeaseRow[] {
  const held = heldLeases(items, events, now).map((lease) => ({ ...lease, expired: false }));
  const ran = items.flatMap((item): LeaseRow[] => {
    if (item.turn !== 'agent' || !item.expiredLease || activeLease(item.lease, now)) return [];
    const { holder, expiresAt } = item.expiredLease;
    return [{ holder, item, expiresAt, ttlMs: DEFAULT_TTL_MS, expired: true }];
  });
  const at = (row: LeaseRow) => Date.parse(row.expiresAt);
  return [...ran.sort((a, b) => at(a) - at(b)), ...held.sort((a, b) => at(a) - at(b))];
}

// What the row says on its right (mock:3551): the time left, "expires soon" under twenty
// minutes; "expired" in warn, not renewed.
export const SOON_MS = 20 * MINUTE;
export function leaseLeft(
  row: Pick<LeaseRow, 'expiresAt' | 'expired'>,
  now: number,
): { main: string; sub: 'left' | 'soon' | 'unrenewed'; warn: boolean } {
  const left = Date.parse(row.expiresAt) - now;
  if (row.expired || left <= 0) return { main: t('when.expired'), sub: 'unrenewed', warn: true };
  const minutes = Math.max(1, Math.ceil(left / MINUTE));
  return { main: spanText(minutes), sub: left < SOON_MS ? 'soon' : 'left', warn: false };
}

// The share of the lease still left, for its dial: 1 just claimed or renewed, 0 once it runs out.
export function leftShare(lease: Pick<HeldLease, 'expiresAt' | 'ttlMs'>, now: number): number {
  const left = Date.parse(lease.expiresAt) - now;
  return Math.max(0, Math.min(1, left / lease.ttlMs));
}

// The most events the feed holds to keep a whole day (a busy one) whole.
export const FEED_DAY_MAX = 5000;

// New events after the cursor join the feed; it keeps the newest FEED_SIZE, and every event since
// `today` (the start of the person's day, in ms) too: the day's recap counts them, and a figure of
// «today» that drops events as the afternoon goes on says less than it said (s-real2, D-a55c6d).
export function mergeFeed(
  current: readonly FeedEvent[],
  arrived: readonly FeedEvent[],
  today?: number,
): FeedEvent[] {
  const last = current.at(-1)?.id ?? 0;
  const fresh = arrived.filter((event) => event.id > last);
  const all = [...current, ...fresh];
  if (today === undefined || all.length <= FEED_SIZE) return all.slice(-FEED_SIZE);
  const newest = all.length - FEED_SIZE;
  return all
    .filter((event, i) => i >= newest || Date.parse(event.at) >= today)
    .slice(-FEED_DAY_MAX);
}
