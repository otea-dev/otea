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
// Why an item on the agent turn is NOT unheard, in a few words, or undefined when it is unheard (or
// not on the agent turn): the record that says, the next time a wake did not come, which listener
// or condition held it back. The same facts as unheardOf, in the same order of weight.
export function heldBackBy(
  item: Pick<Item, 'turn' | 'lease'> & Partial<Pick<Item, 'collection'>>,
  agents: readonly (Pick<AgentPresence, 'name' | 'status'> & { waitsOn?: string | null })[],
  at: string,
  setAside: boolean,
  workers?: TendedBy,
): string | undefined {
  if (item.turn !== 'agent') return undefined;
  if (setAside) return 'set aside for later';
  const tending = item.collection === undefined ? undefined : workers?.get(item.collection);
  if (tending && tending.length > 0) {
    return `the board is tended by ${tending.map(({ name }) => name).join(', ')}`;
  }
  const listening = agents.filter(
    ({ status, waitsOn }) => status === 'listening' && listensFor(waitsOn, item.collection),
  );
  const first = listening[0];
  if (first) {
    const scope = first.waitsOn == null ? 'any board' : `board ${first.waitsOn}`;
    return `${first.name} waits for ${scope}${listening.length > 1 ? ` (and ${listening.length - 1} more)` : ''}`;
  }
  const lease = activeLease(item.lease, at);
  const holder = lease ? agents.find(({ name }) => name === lease.holder) : undefined;
  return holder?.status === 'working' ? `${holder.name} is working on it` : undefined;
}

export function unheardOf(
  item: Pick<Item, 'turn' | 'lease'> & Partial<Pick<Item, 'collection'>>,
  agents: readonly (Pick<AgentPresence, 'name' | 'status'> & { waitsOn?: string | null })[],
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
      anyoneWaits: agents.some(
        ({ status, waitsOn }) => status === 'listening' && listensFor(waitsOn, item.collection),
      ),
      holderWorking: holder?.status === 'working',
    })
  );
}
