import { useCallback, useEffect, useState } from 'react';
import { knowAgents } from './agent-mark.ts';
import { fetchAgents } from './api.ts';
import { type Connection, useReads } from './hooks.ts';
import { type Agent, PRESENCE_POLL_MS } from './presence.ts';
import { share } from './share.ts';

// The agents of this project, kept current: asked again on every presence event of the live stream
// (and every item change, since a lease is taken or given back with one), and every ten seconds
// besides, since time passing sends nothing and `live` and the ages are worked out on the server's
// clock. undefined until the first answer, null when the server has no presence endpoint (an older
// one). A failed ask keeps what was known: the pill never turns into an error.
export function useAgents(
  version: number,
  presence: number,
  connection: Connection,
): Agent[] | null | undefined {
  const [agents, setAgents] = useState<Agent[] | null | undefined>(undefined);
  const [tick, setTick] = useState(0);
  const absent = agents === null;
  useEffect(() => {
    if (absent || connection !== 'live') return;
    const timer = setInterval(() => setTick((count) => count + 1), PRESENCE_POLL_MS);
    return () => clearInterval(timer);
  }, [absent, connection]);
  const load = useCallback(
    (signal: AbortSignal) => (absent ? new Promise<never>(() => undefined) : fetchAgents(signal)),
    [absent],
  );
  useReads(
    load,
    // All three only grow, so their sum changes whenever one does.
    version + presence + tick,
    connection,
    (list) => {
      // Each agent's mark is its own among the project's agents (agent-mark.ts).
      if (list) knowAgents(list.map(({ name }) => name));
      setAgents((was) => share(was, list));
    },
    () => undefined,
  );
  return agents;
}
