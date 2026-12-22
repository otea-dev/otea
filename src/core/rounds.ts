import { isClosed, positionOf } from './board/engine.ts';
import { HANDOFF_AMENDED, historyOf, roundsOfStep, withoutUndone } from './board/history.ts';
import { type BoardDefinition, stepIndex } from './board/model.ts';
import type { Actor } from './item.ts';
import type { PairFile } from './pairing.ts';
import type { Closing, Turn } from './workflow.ts';

// The rounds of an item, read from its history: one reading for the desk, the phone and the server
// (the hand-in, src/app/hand-in.ts). It was the desk's alone until the hand-in needed it on the server.

// What a round reads of an event, a file attached and a state of the item's type: the desk's and the
// store's own records both fit.
export type RoundEvent = {
  id: number;
  type: string;
  actor: Actor;
  at: string;
  data: Record<string, unknown>;
};
export type RoundFile = PairFile & { createdAt: string; actor: Actor; module: string | null };
export type RoundState = { name: string; turn: Turn; closes?: Closing };

// The agent that relayed a decision, saying the human gave it in conversation (data.via).
function relayOf({ data }: RoundEvent): { via: string; quote: string | null } | null {
  if (typeof data.via !== 'string') return null;
  return { via: data.via, quote: typeof data.quote === 'string' ? data.quote : null };
}

// Rounds are read from an item's history, never stored. Round n ends with the agent's nth move into
// a state on the human's turn; that move's note (else its reason) is the round's note, and what was
// attached since the round before ended belongs to it. The human's next move is its verdict: back
// to a working state is "sent back", its reason the feedback; into a closed state ends the rounds.
// A move the person took back with Deshacer never happened.
//
// On a board the rounds are its step's, numbered as the step engine counts them
// (core/board/history.ts): only the handoffs of `step` (the step the item is on; once closed, the
// last one handed off), and a verdict that moves it on to a later step is "approved".

export type Verdict = {
  kind: 'sent-back' | 'approved' | 'closed';
  to: string;
  at: string;
  actor: Actor;
  reason?: string;
  closes?: Closing;
  // The agent that relayed it, saying the human gave it in conversation, and what it quoted: Otea
  // cannot check either, so a relayed verdict always reads as relayed.
  relayedBy?: string;
  relayQuote?: string;
};

export type Round<E extends RoundFile = RoundFile> = {
  n: number;
  // The event that handed it in: with the step, what tells it from every other round (a number
  // starts again on each step).
  handoff: number;
  // The move that ended it.
  endedAt: string;
  to: string;
  by: Actor;
  note?: string;
  evidence: E[];
  verdict?: Verdict;
  // On a board, the step it was handed off from.
  step?: string;
};

export type BoardRounds = { def: BoardDefinition; step?: string };

const textOf = (value: unknown) =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;
const reasonOf = (event: RoundEvent) => textOf(event.data.reason);
const noteOf = (event: RoundEvent) => textOf(event.data.note) ?? reasonOf(event);

// The step a move left, on a board; undefined off its steps.
const stepLeft = (event: RoundEvent): string | undefined => {
  const from = positionOf(String(event.data.from));
  return isClosed(from) ? undefined : from.step;
};

// A verdict's kind on a board: closed, back to this step or an earlier one, or on to a later one.
function boardVerdict(def: BoardDefinition, step: string, to: string): Verdict['kind'] {
  const target = positionOf(to);
  if (isClosed(target)) return 'closed';
  return stepIndex(def, target.step) <= stepIndex(def, step) ? 'sent-back' : 'approved';
}

export function roundsOf<E extends RoundFile>(
  events: readonly RoundEvent[],
  evidence: readonly E[],
  states: readonly RoundState[],
  board?: BoardRounds,
): Round<E>[] {
  const turn = new Map(states.map((state) => [state.name, state]));
  const live = withoutUndone([...events].sort((a, b) => a.id - b.id));
  const rounds: Round<E>[] = [];
  let since = '';
  for (const event of live) {
    // The agent amended its handoff's note while the review waited (P3C-11).
    if (event.type === HANDOFF_AMENDED) {
      const open = rounds.at(-1);
      const note = textOf(event.data.note);
      if (open && !open.verdict && note) open.note = note;
      continue;
    }
    if (event.type !== 'transitioned') continue;
    const to = String(event.data.to);
    const state = turn.get(to);
    const open = rounds.at(-1);
    const relay = relayOf(event);
    // On a board a round ends with the doer's handoff out of the step's doing, whoever reviews it
    // (an agent reviewer too); an agent's move out of a review is that review's verdict.
    const from = positionOf(String(event.data.from));
    const reviewing = !isClosed(from) && from.phase === 'review';
    const target = positionOf(to);
    const handoff = board
      ? !reviewing && (state?.turn === 'human' || (!isClosed(target) && target.phase === 'review'))
      : state?.turn === 'human';
    if (event.actor.kind === 'agent' && !relay && handoff) {
      const note = board ? noteOf(event) : reasonOf(event);
      const step = board ? stepLeft(event) : undefined;
      rounds.push({
        n: rounds.length + 1,
        handoff: event.id,
        endedAt: event.at,
        to,
        by: event.actor,
        ...(note ? { note } : {}),
        // What the person attached meanwhile (a reference) is theirs, no evidence of the round
        // (P5-R3-1): it is never compared with the next round, nor listed as gone from it. The
        // branch diff Otea computed for this handoff is the round's (D-c73951).
        evidence: evidence.filter(
          ({ createdAt, actor }) =>
            (actor.kind === 'agent' || actor.kind === 'otea') &&
            createdAt > since &&
            createdAt <= event.at,
        ),
        ...(step ? { step } : {}),
      });
      since = event.at;
      continue;
    }
    const agentReview = Boolean(board) && event.actor.kind === 'agent' && reviewing;
    if (open && !open.verdict && (event.actor.kind === 'human' || relay || agentReview)) {
      const reason = reasonOf(event);
      const closes = state?.closes;
      const kind =
        board && open.step
          ? boardVerdict(board.def, open.step, to)
          : state?.turn === 'none'
            ? 'closed'
            : 'sent-back';
      open.verdict = {
        kind,
        to,
        at: event.at,
        actor: event.actor,
        ...(reason ? { reason } : {}),
        ...(closes ? { closes } : {}),
        ...(relay ? { relayedBy: relay.via } : {}),
        ...(relay?.quote ? { relayQuote: relay.quote } : {}),
      };
    }
  }
  if (!board) return rounds;
  return stepRounds(board, live, rounds);
}

// A board's rounds of one step, numbered by the engine: each handoff is in the round of its step
// that was under way when it was made.
function stepRounds<E extends RoundFile>(
  board: BoardRounds,
  events: readonly RoundEvent[],
  rounds: Round<E>[],
): Round<E>[] {
  const step = board.step ?? rounds.at(-1)?.step;
  if (step === undefined) return [];
  const created = events.find(({ type }) => type === 'created');
  const history = historyOf(events, {
    initial: board.def.steps[0]?.id ?? step,
    createdAt: created?.at ?? '',
  });
  const starts = roundsOfStep(board.def, history, step);
  return rounds
    .filter((round) => round.step === step)
    .map((round) => ({
      ...round,
      n: starts.findLast(({ at }) => at <= round.endedAt)?.round ?? 1,
    }));
}
