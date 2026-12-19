import { itemUnheard } from '../core/agent-status.ts';
import { activeLease } from '../core/lease.ts';
import { listensFor, type TendedBy } from './board-workers.ts';
import type { Item } from './items.ts';
import type { AgentPresence } from './presence.ts';

// Whether an item waits for an agent that nobody brings (the desk's «nadie está escuchando»): the
// one place the notifier and the assistant's wait ask it. Only an agent in otea wait on the boards
// is listening (status `listening`), never the assistant, whose wait presence says it is not (see
// AgentPresence.waiting); an item whose holder is at work is heard. `setAside`: left for later.
// `workers`: who works each board (workersByBoard): a board with a worker at work on another item,
// or between two items, is not unheard, the worker comes to it when its step ends.
export function unheardOf(
  item: Pick<Item, 'turn' | 'lease'> & Partial<Pick<Item, 'collection' | 'id'>>,
  agents: readonly (Pick<AgentPresence, 'name' | 'status'> & {
    waitsOn?: string | null;
    waitsItem?: string | null;
  })[],
  at: string,
  setAside: boolean,
  workers?: TendedBy,
): boolean {
  const lease = activeLease(item.lease, at);
  const holder = lease ? agents.find(({ name }) => name === lease.holder) : undefined;
  const tended = item.collection !== undefined && (workers?.get(item.collection)?.length ?? 0) > 0;
  return (
    !tended &&
    itemUnheard({
      turn: item.turn,
      setAside,
      // Waiting for this board: a worker that waits for another board never comes to it.
      // A wait for one item hears only that one.
      anyoneWaits: agents.some(
        ({ status, waitsOn, waitsItem }) =>
          status === 'listening' &&
          (waitsItem == null ? listensFor(waitsOn, item.collection) : waitsItem === item.id),
      ),
      holderWorking: holder?.status === 'working',
    })
  );
}
