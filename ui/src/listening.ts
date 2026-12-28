import { itemUnheard } from '../../src/core/agent-status.ts';
import type { AgentsLimit, AssistantLink } from '../../src/core/assistant-link.ts';
import { OTEA_ACTOR } from '../../src/core/item.ts';
import { activeLease } from './active-lease.ts';
import type { App } from './app/context.tsx';
import { t } from './i18n/i18n.ts';
import { type Agent, hearsDesk, isConnected, statusOf } from './presence.ts';
import type { Item } from './types.ts';

// The holder of an item Otea itself works on (landing what the person approved).
const OTEA_HOLDER = OTEA_ACTOR.name;

// Whether the desk is heard (PLAN5 G3): only an agent waiting in otea wait wakes for what the person
// does here. One idle in its chat, even with its MCP server open, hears nothing until it is told to
// go on, so an approval or an answer would sit there with the item reading as on its way.

// Whether any agent waits now (the server's status listening). Before presence loads, or from a
// server that does not say, it is taken as yes: the desk never warns of a silence it cannot tell.
// `board`: the board asked about; an agent whose wait is for another board (otea wait --collection)
// does not hear this one (D-bbe4f3).
// `item`: the item asked about; an agent whose wait is for one item (otea wait <id>) hears that item
// and no board: it is no listener of the others.
export function anyoneWaits(
  agents: readonly Agent[] | null | undefined,
  board?: string,
  item?: string,
): boolean {
  if (!agents) return true;
  return takers(agents).some((a) => {
    if (!hearsDesk(a)) return false;
    if (a.waitsItem != null) return a.waitsItem === item;
    return a.waitsOn == null || board === undefined || a.waitsOn === board;
  });
}

// Whether a move the person can make here lands the item on an agent: only then does it matter
// that nobody listens. On a step of their own that closes the item or keeps it theirs, the desk
// says nothing of listening (P4-R3-5).
export function handsToAgent(
  choices: readonly ({ move: { turn: string } } | null | undefined)[],
  // The choices whose next step is Otea's, not an agent's (it lands what is approved): nobody has to
  // listen for them, so the silence of the agents is not said beside them.
  byOtea: (choice: { move: { turn: string } }) => boolean = () => false,
): boolean {
  return choices.some((choice) => choice?.move.turn === 'agent' && !byOtea(choice));
}

// The agents at work now (P7-R2-9, P7-R2-12), as the server says (status working): connected, and
// holding an item they work on (not one that only waits for their question to be answered). While
// one is, what the person hands to an agent reaches it when it waits again, and an item nobody
// hears waits its turn in a queue: the desk says so calmly, not as an alarm.
export function workingAgents(
  agents: readonly Agent[] | null | undefined,
  items: readonly Pick<Item, 'id' | 'asks' | 'collection'>[],
  now: number,
  // The board the queue is of: an agent at work only on another board never comes to it (field
  // study 4, U3: «en cola: ines-check-3 está trabajando» on a board nobody worked).
  board?: string,
): string[] {
  return takers(agents)
    .filter((a) => isWorking(a, items, now) && !worksOnlyElsewhere(a, items, board))
    .map((a) => a.name);
}

// Whether the agent holds items and none of them is on `board`: it works another board.
function worksOnlyElsewhere(
  agent: Agent,
  items: readonly Pick<Item, 'id' | 'collection'>[],
  board: string | undefined,
): boolean {
  if (board === undefined || agent.holding.length === 0) return false;
  const held = items.filter(({ id }) => agent.holding.includes(id));
  return held.length > 0 && held.every(({ collection }) => collection !== board);
}

// The agents that take items, the workers: every one but the assistant, which talks with the
// person, and the refiner, which turns the Bandeja's notes into items and waits for the next note
// (neither takes an item, so neither is the one an item waits in the queue for, and neither counts
// as a listener on the boards: field study 3, S2, and the review of F6).
//
// «Agents» is said of these and only these on every surface: the pill and its menu count them, and
// the notices say «no agent is connected» when none is. The assistant has its own place (the rail's
// dot, Hablar), so a project with the assistant alone never reads «1 listening» in the pill and «no
// agent connected» on its items at once (the owner's rule: what is shown must be true).
export function workersOf(agents: readonly Agent[] | null | undefined): Agent[] {
  return (agents ?? []).filter((a) => a.role !== 'assistant' && a.role !== 'refiner');
}

const takers = workersOf;

// The Notes refiners that are there (any status but away): no worker, so the pill and its count
// leave them out, but the menu says they are there, or it reads as if nothing ran for the Notes
// (n4: a refiner waiting for notes, and a menu that listed only the worker).
export function refinersOf(agents: readonly Agent[] | null | undefined): Agent[] {
  return (agents ?? []).filter((a) => a.role === 'refiner' && statusOf(a) !== 'away');
}

// Whether one agent is at work: the server's status, the one definition the pill, the menu and the
// queue note share (it holds an item it works on, not one that waits for its own question to be
// answered). `items` and `now` stay for the callers; the desk works out nothing of its own.
export function isWorking(
  a: Agent,
  _items?: readonly Pick<Item, 'id' | 'asks'>[],
  _now?: number,
): boolean {
  return statusOf(a) === 'working';
}

// The agents the server says are connected but not waiting (status connected): one that just handed
// off, or sits idle in its chat with its MCP server open. They hear nothing of the desk until they
// wait again, which is no fault: the desk says so calmly (P5-F12, P2-F4).
export function connectedAgents(agents: readonly Agent[] | null | undefined): string[] {
  return takers(agents)
    .filter((a) => statusOf(a) === 'connected')
    .map((a) => a.name);
}

// The agent that holds the item's live lease while it is no longer connected (P7-R3-10): its
// session ended, or it went quiet, and the lease alone keeps the item until it runs out. Null while
// it is connected, with no live lease, or before presence loads.
export function goneHolder(
  item: Pick<Item, 'lease'>,
  agents: readonly Agent[] | null | undefined,
  now: number,
): Agent | null {
  const lease = activeLease(item.lease, now);
  const holder = lease ? agents?.find((a) => a.name === lease.holder) : undefined;
  return holder && !isConnected(holder) ? holder : null;
}

// There is no judgement here of an answer its holder never picked up: when an answer nobody read
// frees the item, and what is known of a holder that went quiet, are the server's alone
// (src/app/answer-unread.ts, `item.quiet`), so the desk never says it with a window of its own.

// What the desk says beside a move that hands the item to an agent (P7-R2-9): nothing while an
// agent waits (it hears it at once); while none does, that the agents at work, or connected, will
// see it when they wait again (calm); with none there at all, that none is connected (calm too);
// and only when the agents left gave no signal, that nobody is listening (the alarm).
export type Hearing =
  | { kind: 'unheard' }
  // `assistant`: the project's assistant is there (listening, or connected), so «no workers» is said
  // beside it and never as an empty room (D-596db5).
  // `board`: the board an agent is to be opened on, where the person opens it.
  | { kind: 'nobody'; assistant?: AssistantHere; board?: string }
  | { kind: 'working'; agents: string[] }
  | { kind: 'connected'; agents: string[] }
  // The agent a question's answer is for, or that asked it, is not here, while others are: none of
  // them is named as who will see it (B19).
  | { kind: 'left'; agents: string[] }
  // None is known to have the answer: no agent is named for it.
  | { kind: 'anyone' }
  // The agent the answer is for holds the item and gave no sign for a while. `held`: Otea will
  // not take it from it (`item.answerHeld`); else it frees it if the agent does not come back.
  | { kind: 'holds'; agents: string[]; held: boolean };

// A question's answer is for one agent (`item.answerFor`, the server's judgement): what the desk
// says of who will see it is said of that one alone, never of another at work.

// That agent, while it is here to see it: working, connected or waiting.
function answererHere(
  agents: readonly Agent[] | null | undefined,
  to: string | undefined,
): Agent | undefined {
  const one = to === undefined ? undefined : takers(agents).find((a) => a.name === to);
  return one && statusOf(one) !== 'away' && statusOf(one) !== 'silent' ? one : undefined;
}

// The agents a sentence about such an item speaks of: that one while it is here, else all of them.
export function speakingOf(
  agents: readonly Agent[] | null | undefined,
  to: string | undefined,
): readonly Agent[] | null | undefined {
  const one = answererHere(agents, to);
  return one ? [one] : agents;
}

// `names` (the agents at work a row's mark speaks of), kept to those `speakingOf` speaks of.
function spokenNames(
  names: readonly string[],
  agents: readonly Agent[] | null | undefined,
  to: string | undefined,
): readonly string[] {
  const from = speakingOf(agents, to);
  return from ? names.filter((name) => from.some((a) => a.name === name)) : names;
}

// Whether an agent is here that a calm sentence would name.
function namesOne(agents: readonly Agent[]): boolean {
  return connectedAgents(agents).length > 0 || takers(agents).some((a) => isWorking(a));
}

type Answered = Pick<Item, 'id' | 'answerFor' | 'answerHeld' | 'answerOpen'>;

// The agent the answer is for while it holds the item and gave no sign. Quiet is not gone: a long
// step makes no call, and nobody else takes the item meanwhile.
function quietHolder(
  agents: readonly Agent[] | null | undefined,
  { id, answerFor }: Answered,
): string | undefined {
  return takers(agents).find(
    (a) => a.name === answerFor && statusOf(a) === 'silent' && a.holding.includes(id),
  )?.name;
}

// What to say of a question's answer in place of a sentence that names the agents here: that its
// quiet holder has the item, promising it the answer only where Otea will not free the item; that
// the one it is for, or that asked it, is not here; or, where none
// is known to have it (`item.answerOpen`), only that whoever takes the item reads it.
export function answerSaid(
  agents: readonly Agent[] | null | undefined,
  about: Answered,
): Extract<Hearing, { kind: 'holds' | 'left' | 'anyone' }> | undefined {
  const holder = quietHolder(agents, about);
  if (holder !== undefined)
    return { kind: 'holds', agents: [holder], held: about.answerHeld === true };
  if (!agents || !namesOne(agents)) return undefined;
  const { answerFor, answerOpen } = about;
  const to = answerFor ?? answerOpen?.asked;
  if (to !== undefined && !answererHere(agents, to)) return { kind: 'left', agents: [to] };
  return answerOpen ? { kind: 'anyone' } : undefined;
}

// The words of it, the same on the item's header and beside its moves.
export function answerWords(said: NonNullable<ReturnType<typeof answerSaid>>): string {
  if (said.kind === 'anyone') return t('listen.anyone');
  const agent = said.agents[0] ?? '';
  if (said.kind === 'left') return t('listen.left', { agent });
  return t(said.held ? 'listen.holds' : 'listen.mayFree', { agent });
}

// What a row's mark may name of an item nobody hears (`working`: the agents at work it would speak
// of). With a question's answer: the one known to have it alone, and never an asker it is not kept
// for. Null where that leaves nothing true to say: its quiet holder has it, or only its asker would
// be named.
export function markNames(
  agents: readonly Agent[] | null | undefined,
  working: readonly string[],
  about: Answered,
): { busy: readonly string[]; connected: readonly string[] } | null {
  if (quietHolder(agents, about) !== undefined) return null;
  const busy = spokenNames(working, agents, about.answerFor);
  const connected = connectedAgents(speakingOf(agents, about.answerFor));
  const other = (name: string) => name !== about.answerOpen?.asked;
  const named = { busy: busy.filter(other), connected: connected.filter(other) };
  const emptied = named.busy.length + named.connected.length === 0;
  return emptied && busy.length + connected.length > 0 ? null : named;
}

// The assistant as the desk shows it. One that Otea holds is read by its connection, whatever its
// session last said: resting it is there (it starts by itself with the next message), failed it is
// not. One connected by hand is shown as it is.
export function shownAssistant<A extends { state: 'listening' | 'connected' | 'offline' }>(
  assistant: A | null | undefined,
  link: Pick<AssistantLink, 'mode' | 'state'> | undefined,
): A | null | undefined {
  if (!assistant || link?.mode !== 'direct' || !link.state || link.state === 'starting') {
    return assistant;
  }
  if (link.state === 'failed') return { ...assistant, state: 'offline' };
  return assistant.state === 'offline' ? { ...assistant, state: 'connected' } : assistant;
}

// Where the assistant stands for a sentence about the workers: there (listening or connected) or
// not (offline, none declared). It reads `app.assistant`, the one object every surface shows, never
// the agents list: «agents» are the workers, the assistant has its own place, and a notice that says
// nobody is connected while Talk says it listens is false (the owner's rule).
export type AssistantHere = 'listening' | 'connected';

// How the sentences say where it stands: «escuchando», «conectado».
export const assistantWord = (here: AssistantHere): string => t(`listen.assistant.${here}`);

export function assistantHere(
  assistant: { state: 'listening' | 'connected' | 'offline' } | null | undefined,
): AssistantHere | undefined {
  return assistant && assistant.state !== 'offline' ? assistant.state : undefined;
}

// Whether nothing can be said of the assistant: what was last read of a computer nobody reaches is
// not news. The phone says nothing at once (its offline line says it); the desk once the cut has
// lasted, so a second or two of it changes nothing.
type Reach = Partial<Pick<App, 'phone' | 'sync' | 'pcLost'>>;

export const assistantUnknown = (app: Reach): boolean =>
  app.phone ? app.sync?.offline === true : app.pcLost === true;

// `assistantHere` as a page may say it now.
export const assistantHereNow = (
  app: Reach & Partial<Pick<App, 'assistant'>>,
): AssistantHere | undefined => (assistantUnknown(app) ? undefined : assistantHere(app.assistant));

// Who starts a worker for the work that waits, one judgement for every surface that offers the
// worker's text (the agents' menu and the «connect» dialog, Your turn, Talk's strip, an item's
// notice, a board with none): the assistant, at once (`assistant`) or asking first (`asks`), while
// it is here, hears what comes and the project lets it; else the person, with the assistant there but
// set to start none (`off`) or not listening (`idle`), or without one (`you`). Before all of them,
// `full`: the person's maximum of agents is at work (the server's word, never counted here), so the
// work waits for a free place, whoever starts agents. Where the assistant starts them, or the
// maximum is reached, nothing asks the person to paste; the manual way stays, as the second choice.
// No row for the setting reads as yes (app/assistant-agents.ts).
export type Starter = 'assistant' | 'asks' | 'full' | 'off' | 'idle' | 'you';

export function starterOf(
  here: AssistantHere | undefined,
  mode: AgentsLimit['mode'] | undefined,
  // Whether what comes reaches it.
  hears = true,
  full = false,
): Starter {
  // At the maximum a claim is refused, whoever starts the agent: nobody is asked to.
  if (full) return 'full';
  if (here === undefined) return 'you';
  if (mode === 'no') return 'off';
  if (!hears) return 'idle';
  return mode === 'ask' ? 'asks' : 'assistant';
}

// Of the link only how it is held: a project seen from another's page sends no more than that.
type Starting = Reach &
  Partial<Pick<App, 'assistant' | 'agentsLimit'>> & {
    assistantLink?: (Pick<AssistantLink, 'mode'> & Partial<AssistantLink>) | undefined;
  };

// One Otea holds is started by the next thing for it. One connected by hand hears only in its wait,
// or once back to it after the work it is at (`acting`): idle in its chat it reads `connected` for
// half an hour and more, and hears nothing.
const hearsNews = ({ assistant, assistantLink }: Starting): boolean =>
  assistantLink?.mode === 'direct' ||
  assistant?.state === 'listening' ||
  assistant?.acting === true;

export const whoStarts = (app: Starting): Starter =>
  starterOf(
    assistantHereNow(app),
    app.agentsLimit?.mode,
    hearsNews(app),
    // What was read of a computer nobody reaches is not news.
    app.agentsLimit?.full === true && !assistantUnknown(app),
  );

// Whether the person is to paste nothing now: the assistant starts them, or nobody does until a
// place frees up.
export const assistantStarts = (starter: Starter): starter is 'assistant' | 'asks' | 'full' =>
  starter === 'assistant' || starter === 'asks' || starter === 'full';

// Whether no agent is here at all (none connected, none silent on a lease): an empty room, which
// the desk says calmly, never as a silence to fix. Before presence loads it is not.
export function noAgents(agents: readonly Agent[] | null | undefined): boolean {
  return !!agents && takers(agents).every((a) => statusOf(a) === 'away');
}

// Whether an agent is here: the other side of «No agent connected», and not known before presence
// loads (a line that must not stand beside that notice waits until it is known).
export function agentsHere(agents: readonly Agent[] | null | undefined): boolean {
  return !!agents && !noAgents(agents);
}

export function hearing(
  agents: readonly Agent[] | null | undefined,
  items: readonly Pick<Item, 'id' | 'asks' | 'collection'>[],
  now: number,
  board?: string,
  assistant?: AssistantHere,
  // The item the sentence stands on: where its answer is for one agent, it speaks of that one, and
  // where none is known to have it, of none.
  about?: Answered,
): Hearing | null {
  const to = about?.answerFor;
  const from = speakingOf(agents, to);
  const said = about && answerSaid(agents, about);
  // Its quiet holder has the answer, whoever else listens.
  if (said?.kind === 'holds') return said;
  const answers = to !== undefined || about?.answerOpen !== undefined;
  if (anyoneWaits(from, board, answers ? about?.id : undefined)) return null;
  if (said) return said;
  const working = workingAgents(from, items, now, board);
  if (working.length > 0) return { kind: 'working', agents: working };
  const connected = connectedAgents(from);
  if (connected.length > 0) return { kind: 'connected', agents: connected };
  if (!noAgents(agents)) return { kind: 'unheard' };
  return {
    kind: 'nobody',
    ...(assistant === undefined ? {} : { assistant }),
    ...(board === undefined ? {} : { board }),
  };
}

// What the desk says of an item nobody hears: «nadie está escuchando» (a warning, only when the
// agents there gave no signal), or, while an agent is at work on another item, or connected, that
// it waits in the queue for it (calm); with no agent connected at all, that none is (calm).
export function unheardWords(
  busy: readonly string[],
  nobody = false,
  connected: readonly string[] = [],
  assistant?: AssistantHere,
  // The board an agent is to be opened on, when none is connected and there is no assistant.
  board?: string,
): { text: string; calm: boolean } {
  if (busy.length === 0 && connected.length > 0)
    return {
      text: t('listen.connectedQueue', { count: connected.length, agent: connected[0] ?? '' }),
      calm: true,
    };
  if (busy.length === 0 && nobody)
    return {
      text: assistant
        ? t('listen.noWorkers')
        : board === undefined
          ? t('listen.noAgents')
          : t('listen.noAgentsOpen', { board }),
      calm: true,
    };
  if (busy.length === 0) return { text: t('listen.none'), calm: false };
  return { text: t('listen.busy', { count: busy.length, agent: busy[0] ?? '' }), calm: true };
}

// The same, as a sentence for the header of item `id`. «Busy with another item» only when each of
// them holds an item other than this one; one holding none (between two items, or claiming this
// one) is only at work (P6-R3-5).
export function unheardLead(
  busy: readonly string[],
  agents: readonly Agent[] | null | undefined,
  id: string,
  assistant?: AssistantHere,
  board?: string,
): string {
  if (busy.length === 0) {
    const connected = connectedAgents(agents);
    if (connected.length > 0)
      return t('listen.connected', { count: connected.length, agent: connected[0] ?? '' });
    if (noAgents(agents) && assistant)
      return t('listen.noWorkersLead', { assistant: assistantWord(assistant) });
    if (noAgents(agents) && board !== undefined) return t('listen.noAgentsLeadOpen', { board });
    return t(noAgents(agents) ? 'listen.noAgentsLead' : 'listen.lead');
  }
  const elsewhere = busy.every((name) =>
    agents?.find((a) => a.name === name)?.holding.some((held) => held !== id),
  );
  return t(elsewhere ? 'listen.busyLead' : 'listen.activeLead', {
    count: busy.length,
    agent: busy[0] ?? '',
  });
}

// How many items an agent could take now, for «No agent connected»: on the agent's turn, held by none,
// not set aside, and not blocked by an open item (it waits for that one). What Otea holds or retries
// (landing what the person approved, or the remote making it wait) and what waits for the person (a
// landing only they can settle, main holding what they sent back) is on no agent's turn to take, and is
// in no count or sentence about agents: the same judgement `unheard` makes of an item.
export function waitingForAnAgent(items: readonly Item[], now: number): number {
  const open = new Set(items.filter((it) => it.turn !== 'none').map((it) => it.id));
  return items.filter(
    (it) =>
      it.turn === 'agent' &&
      !activeLease(it.lease, now) &&
      !it.setAside &&
      !(it.landingBy !== undefined && it.landingBy.by !== 'agent') &&
      it.heldInMain === undefined &&
      !it.relations?.some((r) => r.kind === 'blocked_by' && open.has(r.id)),
  ).length;
}

// Whether an item waits for an agent that nobody will bring: on the agent turn, no agent waiting,
// and no agent at work on it (none holds it, or its holder has gone idle or is no longer connected,
// P7-R3-10). One an agent set aside for later is not: the desk says who set it aside instead, with
// Retomar (P7-R3-1).
export function unheard(
  item: Pick<Item, 'turn' | 'lease' | 'setAside'> &
    Partial<Pick<Item, 'collection' | 'id' | 'landingBy'>>,
  agents: readonly Agent[] | null | undefined,
  now: number,
): boolean {
  const lease = activeLease(item.lease, now);
  // Approved where Otea lands it, the hold is Otea's own (the name is reserved: no agent has it): the
  // next step is Otea's, so nothing waits for an agent to listen. When Otea cannot land it, it lets
  // the hold go, and the item is an agent's again.
  if (lease?.holder === OTEA_HOLDER) return false;
  // Or it waits for the remote (Otea asks again by itself) or for the person: no agent is to be
  // brought for it either. Only once Otea gave it up for a reason an agent can solve is it an agent's.
  if (item.landingBy !== undefined && item.landingBy.by !== 'agent') return false;
  const holder = lease ? agents?.find((a) => a.name === lease.holder) : undefined;
  return itemUnheard({
    turn: item.turn,
    setAside: !!item.setAside,
    anyoneWaits: anyoneWaits(agents, item.collection, item.id),
    holderWorking: !!holder && statusOf(holder) === 'working',
  });
}
