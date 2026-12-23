import type { FeedEvent } from '../activity.ts';
import type { AssistantStatus } from '../conversation.ts';
import { offItemEntries, type Waiting } from '../pending.ts';

// The assistant's living mark shows one of five states, and each is read from what the desk already
// knows, never made up (a mark that says «thinking» while nothing is thinking is a lie, the owner's
// rule: what is shown must be true):
//
//   offline    the assistant is offline, the project has none, or the PC cannot be reached (the phone
//              keeps only the last state it heard, which is no news)
//   message    something of the assistant's waits for the person: a question with options to tap
//              (pending's `assistant` entries, counted once with the rest of what waits for them)
//   acting     the assistant created or moved an item a moment ago (the project's events)
//   thinking   it holds the person's last message: read and not answered yet (`progressOf`)
//   listening  connected, and none of the above
//
// When two hold at once the person's side comes first: offline, message, acting, thinking.
export type OrbState = 'listening' | 'thinking' | 'acting' | 'message' | 'offline';

// How long the mark says «acting» after the assistant's last act on an item.
export const ACTING_MS = 12_000;

// The event types that are the assistant making something happen on the boards.
const ACTS = new Set(['created', 'transitioned']);

export type OrbFacts = {
  // The assistant as the desk shows it (app.assistant): null while the project has none, undefined
  // until it is read.
  assistant: Pick<AssistantStatus, 'name' | 'state'> | null | undefined;
  // The assistant's own questions that wait for the person, counted by the one rule (`askedOf`).
  asked: number;
  // The assistant holds the person's last message (`progressOf` found a turn that has not gone quiet).
  thinking: boolean;
  // When the assistant last created or moved an item (ms since epoch), null when it has not lately.
  actedAt: number | null;
  // The PC cannot be reached, and this is a phone: what it shows of the assistant is stale.
  unreachable: boolean;
  now: number;
};

export function orbStateOf(facts: OrbFacts): OrbState {
  const { assistant } = facts;
  if (!assistant || assistant.state === 'offline' || facts.unreachable) return 'offline';
  if (facts.asked > 0) return 'message';
  if (facts.actedAt !== null && facts.now - facts.actedAt < ACTING_MS) return 'acting';
  if (facts.thinking) return 'thinking';
  return 'listening';
}

// Whether the buttons say «Conectar asistente»: the assistant is away, or the project has none, by the
// same rule as the mark (`orbStateOf`), and only of what is known: before the first answer
// (`undefined`) the button keeps its plain look, and a phone that cannot reach the PC knows nothing.
export function connectsOf(facts: Pick<OrbFacts, 'assistant' | 'unreachable'>): boolean {
  if (facts.assistant === undefined || facts.unreachable) return false;
  return orbStateOf({ ...facts, asked: 0, thinking: false, actedAt: null, now: 0 }) === 'offline';
}

// How much the assistant asks of the person: the entries of kind `assistant` (its questions) and
// `permission` (what its program may not do without a yes) of the pending list, read through the
// same rule that counts Te toca (each is a decision of its own, even a question about an item that
// waits). The button on the phone's bar badges this number and the mark says «message» when it is
// not zero.
export function askedOf(waiting: Waiting): number {
  return offItemEntries(waiting).filter(({ kind }) => kind === 'assistant' || kind === 'permission')
    .length;
}

// The newest act of the assistant on an item, from the feed (newest events first or last: it reads
// them all): a creation or a move it signed. Its own name is what tells it from another agent.
export function lastActOf(
  feed: readonly Pick<FeedEvent, 'type' | 'actor' | 'at'>[],
  assistantName: string | undefined,
  // Only acts from this moment on (ms since epoch): what it did for the message it holds.
  since = Number.NEGATIVE_INFINITY,
): number | null {
  if (!assistantName) return null;
  let latest: number | null = null;
  for (const event of feed) {
    if (!ACTS.has(event.type)) continue;
    if (event.actor.kind !== 'agent' || event.actor.name !== assistantName) continue;
    const at = Date.parse(event.at);
    if (at >= since && (latest === null || at > latest)) latest = at;
  }
  return latest;
}

// When the «acting» window of an act ends: the hook sets a timer for it, so the mark settles back on
// its own without waiting for the next beat of the clock.
export function actingEndsAt(actedAt: number | null): number | null {
  return actedAt === null ? null : actedAt + ACTING_MS;
}

// What each state blends toward (the mock's TARGET): the mark eases between them, never jumps.
export type Blend = {
  speed: number;
  glow: number;
  ring: number;
  orbit: number;
  act: number;
  msg: number;
  life: number;
};

export const TARGET: Record<OrbState, Blend> = {
  listening: { speed: 1, glow: 0.55, ring: 0.5, orbit: 0.75, act: 0, msg: 0, life: 1 },
  thinking: { speed: 2.3, glow: 0.9, ring: 1, orbit: 1, act: 0, msg: 0, life: 1 },
  acting: { speed: 1.6, glow: 0.8, ring: 0.8, orbit: 0.95, act: 1, msg: 0, life: 1 },
  message: { speed: 0.9, glow: 0.6, ring: 0.55, orbit: 0.7, act: 0, msg: 1, life: 1 },
  offline: { speed: 0, glow: 0, ring: 0.25, orbit: 0, act: 0, msg: 0, life: 0 },
};
