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
  // Whether Otea can vouch for who said it: the project's assistant, or the agent that delivered
  // this item. Any other agent that wrote an `otea advise` on it is unknown: the desk says so
  // beside the words, and never lets them stand in for another's (D-bfc71e).
  verified: boolean;
  at: string;
};

type Event = { id: number; type: string; actor: Actor; at: string; data: Record<string, unknown> };

// Every advice given after the last handoff, the latest of each agent (it changes its mind, it does
// not add a second voice), the assistant's first, then the agent that delivered the item, then any
// other; the newest first within each. None is hidden by another: a doubt of the assistant stays
// beside a stranger's «approve it». A move the person took back (Aprobar, then Deshacer) never
// happened, so it starts no new delivery (D-787476). Whether the item waits for the person is the
// caller's to ask.
export function advicesAfterHandoff(events: readonly Event[]): Advice[] {
  const live = withoutUndone(events);
  const handoff = live.findLastIndex(({ type }) => type === 'transitioned');
  const deliveredBy = handoff < 0 ? undefined : live[handoff]?.actor.name;
  const latest = new Map<string, Advice>();
  for (const given of live.slice(handoff + 1)) {
    if (given.type !== ADVICE || !isAdviceKind(given.data.kind)) continue;
    const assistant = given.data.assistant === true;
    latest.set(given.actor.name, {
      kind: given.data.kind,
      note: String(given.data.note ?? ''),
      by: given.actor.name,
      assistant,
      verified: assistant || given.actor.name === deliveredBy,
      at: given.at,
    });
  }
  const rank = (advice: Advice) => (advice.assistant ? 0 : advice.verified ? 1 : 2);
  return [...latest.values()].sort((a, b) => rank(a) - rank(b) || b.at.localeCompare(a.at));
}
