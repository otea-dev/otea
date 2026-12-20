import { BANDEJA_PREFIX } from './bandeja.ts';
import { OteaError } from './errors.ts';

// `otea` is Otea itself: what it does on its own (the branch diff it computes at a handoff). It is
// never the person's act, and no agent can act as it.
export type Actor = { kind: 'human' | 'agent' | 'otea'; name: string };

export const OTEA_ACTOR: Actor = { kind: 'otea', name: 'otea' };

export const isOteaActor = (actor: Pick<Actor, 'kind'>): boolean => actor.kind === 'otea';

// An agent's name is its identity, one per agent working at the same time: a slug of at most 40
// characters (a subagent's <name>-<role> runs long), lowercase letters and digits joined by single
// dashes, starting with a letter. The web UI says "you" for the human, so neither word names an
// agent, and "agent" names no one in particular.
const AGENT_NAME = /^[a-z](?:[a-z0-9]|-(?=[a-z0-9])){0,39}$/;
// `otea` is Otea itself (OTEA_ACTOR): an agent that called itself that would sign what Otea signs.
const RESERVED_AGENT_NAMES = ['you', 'human', 'agent', 'otea'];

export function isAgentName(name: string): boolean {
  return AGENT_NAME.test(name) && !RESERVED_AGENT_NAMES.includes(name);
}

export function assertAgentName(name: string): void {
  if (isAgentName(name)) return;
  throw new OteaError(
    'invalid_agent_name',
    `"${name}" cannot name an agent: use at most 40 lowercase letters, digits and single dashes, starting with a letter (not "you", "human", "agent" or "otea"), such as claude-b`,
    { kind: 'agent_name', name },
  );
}

// The agent acting under the name it gave, checked by the one rule every surface uses. `how` says
// how to give a name on that surface, for an agent that gave none: there is no default name.
export function agentActor(name: string | undefined, how: string): Actor {
  if (name === undefined || name === '') {
    throw new OteaError(
      'unnamed_agent',
      `Name yourself first: ${how}. otea whoami (MCP: whoami) gives back the name you worked under here before; else pick a short name no other agent working now uses, such as claude-b; subagents each use their own.`,
    );
  }
  assertAgentName(name);
  return { kind: 'agent', name };
}

// The person reading at a terminal: reads need no agent name, and are never recorded as an agent.
export const PERSON_READER: Actor = { kind: 'human', name: 'human' };

// Who reads: the agent the name gives (checked), or the person when no name was given.
export function readerActor(name: string | undefined): Actor {
  if (name === undefined || name === '') return PERSON_READER;
  assertAgentName(name);
  return { kind: 'agent', name };
}

export type ItemId = { prefix: string; seq: number };

const ID_PATTERN = /^([A-Z0-9]+)-([1-9][0-9]*)$/;

export function prefixFor(collectionName: string): string {
  const prefix = collectionName.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!prefix) throw new OteaError('invalid_name', `"${collectionName}" has no usable characters`);
  // B-3 is a Bandeja entry (core/bandeja.ts): no board may take the prefix, or an id would be two
  // things.
  if (prefix === BANDEJA_PREFIX) {
    throw new OteaError(
      'invalid_name',
      `"${collectionName}" would give its items the prefix ${BANDEJA_PREFIX}, which Notes keeps for its notes (B-3): give the board a longer name`,
    );
  }
  return prefix;
}

export function formatItemId(prefix: string, seq: number): string {
  return `${prefix}-${seq}`;
}

export function parseItemId(id: string): ItemId {
  const match = ID_PATTERN.exec(id);
  if (!match?.[1] || !match[2]) throw new OteaError('invalid_id', `"${id}" is not an item id`);
  return { prefix: match[1], seq: Number(match[2]) };
}
