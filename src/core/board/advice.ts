import type { Actor } from '../item.ts';
import { withoutUndone } from './history.ts';

// What an agent tells the person about a delivery that waits for their review (s-real2 D-00b356):
// the assistant recommends sending it back, or the agent that delivered it doubts it. It is advice
// and never a block: the pages that offer Aprobar say it beside the button, in plain words, and the
// person's act stays theirs. It is about one delivery: a new handoff (the item came back and was
// handed in again) leaves it behind.

export const ADVICE = 'advice';

export const ADVICE_KINDS = ['send_back', 'doubt'] as const;
export type AdviceKind = (typeof ADVICE_KINDS)[number];

export function isAdviceKind(value: unknown): value is AdviceKind {
  return typeof value === 'string' && (ADVICE_KINDS as readonly string[]).includes(value);
}

// One short line: a reason the person reads beside the button, never a report.
export const MAX_ADVICE_CHARS = 400;

export type Advice = {
  kind: AdviceKind;
  note: string;
  // The agent that said it, and whether it is the project's assistant (the desk says «tu asistente»
  // for it and the agent's own name for any other).
  by: string;
  assistant: boolean;
  at: string;
};

type Event = { id: number; type: string; actor: Actor; at: string; data: Record<string, unknown> };

// The latest advice given after the last handoff, if any. A move the person took back (Aprobar, then
// Deshacer) never happened, so it starts no new delivery (D-787476). Whether the item waits for the
// person is the caller's to ask.
export function adviceAfterHandoff(events: readonly Event[]): Advice | undefined {
  const live = withoutUndone(events);
  const handoff = live.findLastIndex(({ type }) => type === 'transitioned');
  const given = live.slice(handoff + 1).findLast(({ type }) => type === ADVICE);
  if (given === undefined || !isAdviceKind(given.data.kind)) return undefined;
  return {
    kind: given.data.kind,
    note: String(given.data.note ?? ''),
    by: given.actor.name,
    assistant: given.data.assistant === true,
    at: given.at,
  };
}
