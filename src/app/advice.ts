import {
  ADVICE,
  type AdviceKind,
  advicesAfterHandoff,
  MAX_ADVICE_CHARS,
} from '../core/board/advice.ts';
import { OteaError } from '../core/errors.ts';
import { plainLine } from '../core/quote.ts';
import { appendEvent } from '../store/queries.ts';
import { assistantName } from './assistant.ts';
import { assertInReview } from './conversation-act.ts';
import { type Clock, getItem, systemClock } from './items.ts';
import type { Project } from './project.ts';
import { signalAdvice } from './review-signal.ts';

// An agent tells the person, on the item itself, what it thinks of a delivery that waits for their
// review (s-real2 D-00b356): the assistant recommends sending it back, or the agent that delivered it
// doubts it. The pages that offer Aprobar say it beside the button. It is advice: it moves nothing,
// blocks nothing, and the person's act stays theirs. Refused for an item that is not in their
// review now; the latest advice stands, and a new handoff leaves it behind.
export type AdviseInput = {
  id: string;
  agent: string;
  kind: AdviceKind;
  note: string;
  // Said under the assistant's name by a command Otea could not tie to the assistant's session:
  // the pages say the advice is unverified, never as the assistant's own (D-40865b).
  unverified?: boolean;
  // ...only because the check did not finish in time: the page says it could not be checked, not
  // that it came from another session.
  unchecked?: boolean;
};

export function adviseOnItem(project: Project, input: AdviseInput, now: Clock = systemClock) {
  const note = plainLine(input.note, MAX_ADVICE_CHARS);
  if (note === '') {
    throw new OteaError(
      'reason_required',
      'Not recorded: say the reason in one line, in plain words, as the person reads it beside Aprobar',
    );
  }
  assertInReview(project, input.id);
  const assistant = assistantName(project.db) === input.agent;
  const before = advicesAfterHandoff(getItem(project, input.id).events).find(
    ({ by }) => by === input.agent,
  );
  const at = now();
  appendEvent(project.db, {
    itemId: input.id,
    type: ADVICE,
    actor: { kind: 'agent', name: input.agent },
    at,
    data: {
      kind: input.kind,
      note,
      assistant,
      ...(assistant && input.unverified === true ? { unverified: true } : {}),
      ...(assistant && input.unverified === true && input.unchecked === true
        ? { unchecked: true }
        : {}),
    },
  });
  // The assistant knows its own; the same words again are nothing new.
  const own = assistant && input.unverified !== true;
  // Only what shows beside Aprobar: an unverified word under the assistant's name does not replace
  // the verified one there.
  const shown = advicesAfterHandoff(getItem(project, input.id).events).some(
    (advice) => advice.by === input.agent && advice.at === at && advice.note === note,
  );
  if (!own && shown && (before?.kind !== input.kind || before.note !== note))
    signalAdvice(project, input.id, input.agent, at);
  return { id: input.id, kind: input.kind, note, assistant };
}
