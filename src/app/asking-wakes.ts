import { isClosed, positionOf } from '../core/board/engine.ts';
import { NOTE_LEFT } from '../core/board/notes.ts';
import type { Actor } from '../core/item.ts';
import { selectEvents, selectRelationsOf, selectStateEntries } from '../store/queries.ts';
import { askingItems } from './asking.ts';
import type { Context } from './context.ts';
import { requireItem } from './items.ts';
import { itemOnBoard, liveBoardOf } from './next.ts';
import { SET_ASIDE_LIFTED } from './set-aside.ts';

// What an agent that asked the person something is woken for, while its question waits. Kept apart
// from app/questions.ts, which the conversation reads: the assistant's wake needs it and must not
// need that.

// While a question this agent asked waits for the person, the agent work that still wakes its wait
// (P4-R2-1): an item sent back that it worked on, and work that reached its state after it first
// asked. Work already free when it asked does not: it would wake the agent at once, only for it to
// end its turn there with the answer unread. Undefined while no question of its waits.
export function wakesWhileAsking(
  ctx: Context,
  agent: string,
): ((item: { id: string; createdAt: string }) => boolean) | undefined {
  const asking = askingItems(ctx.db);
  const asked = [...asking.values()]
    .filter((open) => open.by === agent)
    .map(({ at }) => at)
    .sort()[0];
  if (asked === undefined) return undefined;
  const entered = selectStateEntries(ctx.db);
  return (item) => {
    // An item a question waits on is the person's until they answer it.
    if (asking.has(item.id)) return false;
    if ((entered.get(item.id) ?? item.createdAt) > asked) return true;
    const record = requireItem(ctx.db, item.id);
    const events = selectEvents(ctx.db, item.id);
    const mine = ({ actor }: { actor: Actor }) => actor.kind === 'agent' && actor.name === agent;
    // What happened since it asked, while it did nothing on the item after it (P7-R3-9): the
    // person took the item up (a note, Retomar, any act of theirs that lifted a set-aside), or,
    // on an item it holds, the parts or blockers it waited for closed: its work again.
    const since = (at: string | undefined) =>
      at !== undefined && at > asked && !events.some((event) => event.at > at && mine(event));
    if (since(events.findLast(tookUp)?.at)) return true;
    if (record.lease?.holder === agent && since(waitsClosedAt(ctx, item.id))) return true;
    const board = liveBoardOf(ctx, record.collection);
    if (!board || itemOnBoard(ctx, record, board.def).sentBack === undefined) return false;
    return events.some(mine);
  };
}

// The person's own acts that take an item up: a note, or what lifted a set-aside (P7-R3-9).
function tookUp({ type, actor }: { type: string; actor: Actor }): boolean {
  return actor.kind === 'human' && (type === NOTE_LEFT || type === SET_ASIDE_LIFTED);
}

// When the last of the item's parts and blockers closed, while every one of them is closed;
// undefined while one is open or it has none.
function waitsClosedAt(ctx: Context, id: string): string | undefined {
  let last: string | undefined;
  for (const relation of selectRelationsOf(ctx.db, id)) {
    if (relation.to !== id || (relation.kind !== 'parent' && relation.kind !== 'blocks')) continue;
    const other = requireItem(ctx.db, relation.from);
    if (!isClosed(positionOf(other.state))) return undefined;
    const closed = selectEvents(ctx.db, other.id).findLast(({ type }) => type === 'transitioned');
    if (closed && (last === undefined || closed.at > last)) last = closed.at;
  }
  return last;
}
