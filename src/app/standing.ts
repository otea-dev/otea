import { positionOf } from '../core/board/engine.ts';
import { isStuck } from '../core/waiting.ts';
import type { Context } from './context.ts';
import { type Clock, type Item, workflowOf } from './items.ts';
import { liveBoardOf } from './next.ts';

// Whose turn an item is and what that means for the person, in one place: `otea pending` sorts the
// items on their turn by it, and what the assistant reads of the item a message was written about
// says it in words. A leaf module (no conversation or assistant import), so both may read it.

// The step of a board the person does themselves is theirs to do; a preset item they created and
// that has not moved is the same. Every other item on their turn is a review.
export function kindOfTurn(ctx: Context, item: Item): 'step' | 'review' {
  const board = liveBoardOf(ctx, item.collection);
  if (board) {
    const at = positionOf(item.state);
    return 'phase' in at && at.phase === 'doing' ? 'step' : 'review';
  }
  return item.createdBy.kind === 'human' && item.state === workflowOf(ctx, item).initial
    ? 'step'
    : 'review';
}

// Where an item stands, in plain words, from the same reading `otea pending` makes of it (kindOfTurn,
// isStuck).
export function standingWords(ctx: Context, item: Item, now: Clock): string {
  if (item.turn === 'human') {
    if (item.waitingOn?.checking) return 'Otea is checking the merge (not your turn yet)';
    if (item.waitingOn) return `waiting on ${item.waitingOn.who} (you marked it: not your turn)`;
    if (item.asks) return 'waiting for your answer';
    return kindOfTurn(ctx, item) === 'step' ? 'a step of your own' : 'in your review';
  }
  if (isStuck(item, Date.parse(now()))) return 'stuck, its agent went quiet';
  if (item.turn === 'agent') {
    return item.lease ? `with ${item.lease.holder}` : 'waiting for an agent';
  }
  return 'closed';
}
