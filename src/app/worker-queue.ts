import { isClosed, positionOf } from '../core/board/engine.ts';
import { stepById } from '../core/board/model.ts';
import { activeLease } from '../core/lease.ts';
import { selectEvents } from '../store/queries.ts';
import type { Context } from './context.ts';
import type { Item } from './items.ts';
import { oteaLands } from './landing.ts';
import { linksOf, liveBoardOf } from './next.ts';
import { setAsideOf } from './set-aside.ts';

// What waits for a worker on the boards, as ONE judgement: `otea pending`'s queue of each board and
// the assistant's wake «launch a worker» both ask it, so the assistant is never told to launch a
// worker for what no worker could take.

export const isDoing = (state: string): boolean => {
  const at = positionOf(state);
  return !isClosed(at) && at.phase === 'doing';
};

// The open items that hold an item back from every agent (a `blocks` link, as `otea next` reads it:
// a step that itself waits for its blockers is taken and waits there, so it is held by none). Cheap:
// the records only, no question to git.
export function openBlockersOf(ctx: Context, item: Item): string[] {
  const board = liveBoardOf(ctx, item.collection);
  const position = positionOf(item.state);
  const step = board && !isClosed(position) ? stepById(board.def, position.step) : undefined;
  if (step?.waits.includes('blockers')) return [];
  return linksOf(ctx, item.id)
    .blockers.filter(({ closed, unmerged }) => !closed && !unmerged)
    .map(({ id }) => id);
}

// Whether an item waits for a worker to take it: on the agent turn, in a step an agent does, held
// by no lease, on a board that is live, not set aside for later and not held back by an open
// blocker. (What waits to land behind another item is the queue's too, said apart: landWaitOf.)
export function waitsForWorker(ctx: Context, item: Item, at: string): boolean {
  return (
    item.turn === 'agent' &&
    activeLease(item.lease, at) === null &&
    isDoing(item.state) &&
    liveBoardOf(ctx, item.collection) !== undefined &&
    setAsideOf(selectEvents(ctx.db, item.id)) === undefined &&
    openBlockersOf(ctx, item).length === 0 &&
    // Otea lands what the person approved (and looks again at what waits for the remote): no worker is
    // called for it, whoever it waits for.
    !oteaLands(ctx, item, at)
  );
}
