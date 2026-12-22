// The light listener (docs/specs/2026-12-22-assistant-light.md): where the assistant's harness has
// helpers, a message of the person's is not printed to the listening session but handed to a helper with
// a fresh context, so the listener does not drag the day. Otea keeps no state of its own for it: a
// message is handed over unread, and what says whether it arrived is what already says it for every
// message (read, heard, owed).

import type { AgentChannel } from '../core/authority.ts';
import {
  countHeardPending,
  countPending,
  OWED_RETURNS,
  selectOwedReturns,
} from '../store/conversation.ts';
import type { AssistantWake } from './assistant.ts';
import { hasOwnBoards } from './boards.ts';
import type { Context } from './context.ts';

// The message a wake is handed over for, or undefined when the listening session takes it itself:
// - the project has no board of its own: the onboarding is an interview the listener holds;
// - a message that was handed over (heard) and never read: the helper did not start or died first, so it
//   is not handed over again and no loop can form;
// - one read and left unanswered for the last time it is brought back.
export function messageToHandOver(ctx: Context, wake: AssistantWake): number | undefined {
  if (wake.kind !== 'person_message' || !hasOwnBoards(ctx)) return undefined;
  if (wake.owed !== undefined) {
    return selectOwedReturns(ctx.db, wake.owed) < OWED_RETURNS ? wake.owed : undefined;
  }
  if (countPending(ctx.db).count === 0 || countHeardPending(ctx.db) > 0) return undefined;
  return Number(wake.ref);
}

// What the listener is told: the helper's task, whose instructions and material are one command away,
// so the listener copies one line and reads nothing. Over MCP the commands name no `--as`: the server
// is the agent's.
export function handOffText(agent: string, channel: AgentChannel, message: number): string {
  const flag = channel === 'mcp' ? '' : ` --as ${agent}`;
  return [
    `The person's message ${message} is here. A helper answers it, not you: do not read or answer it yourself. Start one helper (a subagent), in the foreground (never in the background), wait until it ends, and give it exactly this task:`,
    `You answer the person in the Otea chat of this project as its assistant, then you end. First run: otea attend ${message}${flag} (it prints your instructions and all you need to answer).`,
    'Then do what its last line asks of you.',
  ].join('\n');
}

// What the listener reads above a message no helper took.
export const NOT_HANDED_OVER = 'No helper took this message: answer it yourself.';
