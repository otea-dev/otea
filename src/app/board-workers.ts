import type { DatabaseSync } from 'node:sqlite';
import { isClosed, positionOf } from '../core/board/engine.ts';
import { type BoardDefinition, guardedBranch } from '../core/board/model.ts';
import { OteaError } from '../core/errors.ts';
import { activeLease } from '../core/lease.ts';
import { timeText } from '../core/time.ts';
import { selectRoles } from '../store/assistant.ts';
import { selectHolders } from '../store/bandeja.ts';
import {
  type NotedHarness,
  selectAgentHarnesses,
  selectItems,
  selectLeases,
  selectRecentAgentWork,
  selectUnreadReleases,
} from '../store/queries.ts';
import { assistantAgentsMax } from './assistant-agents.ts';
import type { Item } from './items.ts';
import type { AgentPresence } from './presence.ts';
import { keepLeasesOfAgentsThere, listAgents, processAlive } from './presence.ts';

// The agents working a board (F2, field study 3): the one holding an item of it on a live lease, at
// work however long its step runs between two otea calls, and the one that handed an item of it off
// or let it go a moment ago, between two items. Neither is «nobody listening», and neither is a
// worker to launch another beside. The assistant never counts: it does no item. Both must be
// there: a holder whose session ended, or that gave no sign for SILENT_AFTER_MS, left the board
// free (a crashed worker frees it by itself).
export const BETWEEN_ITEMS_MS = 5 * 60_000;

// An agent working a board, and until when it counts as there (its lease, or the time between two
// items) when that is known.
export type BoardWorker = { name: string; until: string | null };

// The agents working each board, by its collection.
export type TendedBy = ReadonlyMap<string, readonly BoardWorker[]>;

type WorkerFacts = Pick<AgentPresence, 'name' | 'role' | 'status' | 'ended' | 'live'> & {
  waitsOn?: string | null;
  waitsItem?: string | null;
};

// Whether the agent is there: connected, or at work on a lease with a sign of it lately. By its
// session (`ended`), never by whether it hears (`sessionEnded`): a killed wait ends no session.
const isThere = (agent: WorkerFacts): boolean =>
  !agent.ended && (agent.live || agent.status === 'working');

const isDoing = (state: string): boolean => {
  const at = positionOf(state);
  return !isClosed(at) && at.phase === 'doing';
};

// Per board (its collection), the agents working it now. Only the work of a step counts: a review,
// a send-back or an approval is another agent's by design and holds no worker.
export function workersByBoard(
  db: DatabaseSync,
  items: readonly Pick<Item, 'collection' | 'lease'>[],
  agents: readonly WorkerFacts[],
  at: string,
): TendedBy {
  // Neither the assistant nor the refiner does items: the refiner makes cards from notes and may set
  // one aside, which is no worker's release (D-a3e7aa).
  const byName = new Map(
    agents
      .filter(({ role }) => role !== 'assistant' && role !== 'refiner')
      .map((agent) => [agent.name, agent]),
  );
  const boards = new Map<string, Map<string, string | null>>();
  const add = (collection: string, agent: string, until: string | null) => {
    const names = boards.get(collection) ?? new Map<string, string | null>();
    const known = names.get(agent);
    if (known === undefined || (until !== null && (known === null || until > known))) {
      names.set(agent, until);
    }
    boards.set(collection, names);
  };
  for (const { collection, lease } of items) {
    const live = activeLease(lease, at);
    const holder = live ? byName.get(live.holder) : undefined;
    if (holder && isThere(holder)) add(collection, holder.name, live?.expiresAt ?? null);
  }
  const since = Date.parse(at) - BETWEEN_ITEMS_MS;
  // What an agent did on an item Otea then took back because the person's answer to its question
  // was never read is no work at the board: it ended its turn, and the item waits for a worker.
  const taken = selectUnreadReleases(db, new Date(since).toISOString());
  for (const work of selectRecentAgentWork(db, new Date(since).toISOString())) {
    const agent = byName.get(work.agent);
    // `live` is never true of a session that ended.
    if (!agent?.live || Date.parse(work.at) < since) continue;
    if (taken.some((t) => t.item === work.item && t.agent === work.agent && t.at >= work.at))
      continue;
    // Between two items of this board, unless it now waits for another one: it left this item and
    // will not come to this board (D-bbe4f3).
    if (!listensFor(agent.waitsOn, work.collection, agent.waitsItem)) continue;
    // The step it did: a claim or a release of an item still being done, or a move out of a doing
    // step (its handoff). A review's claim, a send-back or an approval is not its work.
    const did =
      work.type === 'transitioned' ? work.from !== null && isDoing(work.from) : isDoing(work.state);
    if (!did) continue;
    add(
      work.collection,
      agent.name,
      new Date(Date.parse(work.at) + BETWEEN_ITEMS_MS).toISOString(),
    );
  }
  return new Map(
    [...boards].map(([collection, names]) => [
      collection,
      [...names].map(([name, until]) => ({ name, until })),
    ]),
  );
}

// Who the person's maximum counts, one judgement for a claim, the desk, `otea pending` and the wake:
// only whoever holds or just did the work of a step. The holder of a review takes no place.
export const workersAtWork = (
  db: DatabaseSync,
  items: readonly Pick<Item, 'collection' | 'lease' | 'state'>[],
  agents: readonly WorkerFacts[],
  at: string,
): TendedBy =>
  workersByBoard(
    db,
    items.filter(({ state }) => isDoing(state)),
    agents,
    at,
  );

// The agents that listen for the boards' work in otea wait (the assistant and the refiner are none):
// they hold nothing yet, and any of them takes the next item of a board, so a board with work and
// one of them listening is not nobody's (D-41e74d).
export function listeningWorkers(
  agents: readonly (Pick<AgentPresence, 'name' | 'waiting' | 'live' | 'sessionEnded' | 'role'> & {
    waitsOn?: string | null;
    waitsItem?: string | null;
  })[],
  // The board asked about: an agent whose wait is for another board (otea wait --collection) is
  // no worker of this one (D-bbe4f3). Absent: any board.
  board?: string,
): string[] {
  return agents
    .filter(
      ({ waiting, live, sessionEnded, role, waitsOn, waitsItem }) =>
        waiting &&
        live &&
        !sessionEnded &&
        role !== 'assistant' &&
        role !== 'refiner' &&
        listensFor(waitsOn, board, waitsItem),
    )
    .map(({ name }) => name);
}

// Whether a wait scoped to `waitsOn` (null: any board) is a wait for `board` (undefined: any). A wait
// for one item (`waitsItem`, otea wait <id>) hears that item and takes no other work: it listens for
// no board.
export const listensFor = (
  waitsOn: string | null | undefined,
  board: string | undefined,
  waitsItem?: string | null,
): boolean =>
  waitsItem == null &&
  (waitsOn == null || board === undefined || waitsOn.trim().toLowerCase() === board.toLowerCase());

// The agents still at work, each with the process noted as its harness: those that run inside a
// program (the background agents it launched, whose commands run under it) end with it. At work:
// holding an item on a live lease, waiting, or a command of its own a moment ago.
export function busyAgents(
  db: DatabaseSync,
  except: string | undefined,
  now: () => string,
  processes: (pid: number) => boolean = processAlive,
): NotedHarness[] {
  const noted = selectAgentHarnesses(db).filter(({ name }) => name !== except);
  if (noted.length === 0) return [];
  // One at a long step makes no call: its lease is kept while its session runs.
  keepLeasesOfAgentsThere(db, now, processes);
  const since = Date.parse(now()) - BETWEEN_ITEMS_MS;
  const busy = new Set(
    listAgents(db, now, processes)
      .filter(
        ({ holding, waiting, actedAt }) =>
          holding.length > 0 || waiting || (actedAt !== null && Date.parse(actedAt) >= since),
      )
      .map(({ name }) => name),
  );
  return noted.filter(({ name }) => busy.has(name));
}

// The agents that ran a command of their own a moment ago and are not waiting: at a step of theirs,
// or just done with it.
export function recentAgents(
  db: DatabaseSync,
  except: string | undefined,
  now: () => string,
  processes: (pid: number) => boolean = processAlive,
): NotedHarness[] {
  const noted = selectAgentHarnesses(db).filter(({ name }) => name !== except);
  if (noted.length === 0) return [];
  const since = Date.parse(now()) - BETWEEN_ITEMS_MS;
  const recent = new Set(
    listAgents(db, now, processes)
      .filter(
        ({ waiting, actedAt }) => !waiting && actedAt !== null && Date.parse(actedAt) >= since,
      )
      .map(({ name }) => name),
  );
  return noted.filter(({ name }) => recent.has(name));
}

// Of the agents, those a new session of the assistant would lose something of, when they run inside
// its program: whoever holds an item or a note of the Bandeja, also on a hold that ran out (a long
// step says nothing). One that only waits (for the person's review, for a note) holds nothing: it
// ends with the old session, and its item goes the usual way.
export function agentsHolding(db: DatabaseSync, except: string | undefined): NotedHarness[] {
  const noted = selectAgentHarnesses(db).filter(({ name }) => name !== except);
  if (noted.length === 0) return [];
  const holding = new Set([
    ...selectLeases(db).map(({ lease }) => lease.holder),
    // Every hold not ended: all of them run out after the empty time.
    ...selectHolders(db, ''),
  ]);
  return noted.filter(({ name }) => holding.has(name));
}

// The agents at work in the whole project, but for `except`: what the person's maximum counts
// (app/assistant-agents.ts). The assistant and the refiner are never among them.
export function agentsAtWork(workers: TendedBy, except?: string): string[] {
  const names = [...workers.values()].flatMap((board) => board.map(({ name }) => name));
  return [...new Set(names)].filter((name) => name !== except);
}

// Whether the person's maximum is reached: then no worker is asked for and no claim by another is
// taken, and every surface that says the assistant launches one says the work waits for a free place.
export const atMaximum = (most: number | undefined, workers: TendedBy, except?: string): boolean =>
  most !== undefined && agentsAtWork(workers, except).length >= most;

// One live worker per board (the canon of the assistant's project); a board that merges code (it
// protects a branch) allows two, since one can be rebasing while the other works.
export const WORKERS_PER_BOARD = 1;
export const WORKERS_PER_CODE_BOARD = 2;

export const workerLimitOf = (def: BoardDefinition): number =>
  guardedBranch(def) === undefined ? WORKERS_PER_BOARD : WORKERS_PER_CODE_BOARD;

// What refuses an agent an item of a board while it has its limit of other workers at work, or
// undefined when there is room. Only a project with an assistant keeps this canon: it launches the
// workers and obeys the refusal, so a second one is never started beside a live one (the duplicate
// branch of field study 3). The agent that already works the board is one of them, never refused
// for being there. The person's maximum of agents for the project refuses the same way, assistant
// or none. The facts (who is on each board) are read once, at the first question, and kept for the
// others: build one per look.
export type CrowdCheck = (
  item: { collection: string; state: string },
  agent: string,
  def: BoardDefinition,
) => OteaError | undefined;

export function crowdCheck(
  db: DatabaseSync,
  at: string,
  processes: (pid: number) => boolean = processAlive,
): CrowdCheck {
  let read: TendedBy | undefined;
  let keeps: boolean | undefined;
  let most: number | null | undefined;
  const workers = (): TendedBy =>
    (read ??= workersAtWork(
      db,
      selectItems(db, {}),
      listAgents(db, () => at, processes),
      at,
    ));
  return (item, agent, def) => {
    // Only the work of a step counts: a review is another agent's by design, and holds no worker.
    if (!isDoing(item.state)) return undefined;
    if (most === undefined) most = assistantAgentsMax({ db }) ?? null;
    if (most !== null) {
      const busy = agentsAtWork(workers(), agent);
      if (busy.length >= most) {
        return new OteaError(
          'not_claimable',
          `The person set at most ${most} ${most === 1 ? 'agent' : 'agents'} at work at a time in this project, and ${busy.join(', ')} ${busy.length === 1 ? 'is' : 'are'} at it: ${agent} takes no item until one frees up. Take other work, or wait: otea wait --turn agent --unclaimed --as ${agent}. The assistant starts no other worker.`,
        );
      }
    }
    keeps ??= [...selectRoles(db).values()].includes('assistant');
    if (!keeps) return undefined;
    const others = (workers().get(item.collection) ?? []).filter(({ name }) => name !== agent);
    const limit = workerLimitOf(def);
    if (others.length < limit) return undefined;
    const who = others
      .map(({ name, until }) => (until === null ? name : `${name} (until ${timeText(until)})`))
      .join(', ');
    const many = others.length > 1;
    return new OteaError(
      'not_claimable',
      `${who} already ${many ? 'work' : 'works'} the board ${def.name}, and a board has ${limit === 1 ? 'one worker' : 'two workers'} at a time${limit === 1 ? '' : ' (it merges code)'}: ${agent} takes no item of it while ${many ? 'those are' : 'that one is'} there. Take other work, or wait for it to free up: otea wait --turn agent --unclaimed --as ${agent}. The assistant starts no second worker for ${def.name}.`,
    );
  };
}

// One question: the same as a check built for it.
export function crowdedBoard(
  db: DatabaseSync,
  item: { collection: string; state: string },
  agent: string,
  def: BoardDefinition,
  at: string,
  processes: (pid: number) => boolean = processAlive,
): OteaError | undefined {
  return crowdCheck(db, at, processes)(item, agent, def);
}
