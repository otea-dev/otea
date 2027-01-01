import type { Lang } from '../core/board/template-words.ts';
import { activeLease } from '../core/lease.ts';
import { landingWaitsForPerson } from '../core/waiting.ts';
import { findItem, selectEvents } from '../store/queries.ts';
import { assistantAgents } from './assistant-agents.ts';
import type { Context } from './context.ts';
import { type Clock, listItems } from './items.ts';
import { projectLanguage } from './project-language.ts';
import { setAsideOf } from './set-aside.ts';
import type { NotHeard } from './wake-hearing.ts';
import { openBlockersOf } from './worker-queue.ts';

// What the assistant is told of the ids its `@otea start` named that are handed no start: why,
// read from the records at this moment by the judgements the desk and the queue already use.

const REASONS = {
  en: {
    unknown: 'there is no such item',
    done: 'it is done already',
    dropped: 'it was dropped',
    held: (who: string) => `${who} holds it`,
    person: 'it waits for the person, not for an agent',
    other: 'it waits on someone else',
    aside: 'it is set aside for later',
    blocked: (by: string) => `it is blocked by ${by}`,
    landing: (first: string) => `it waits for ${first} to land first`,
    ask: 'the person set that you ask them before an agent starts',
    none: 'the person set that you start no agent',
    archived: 'its board is archived',
    holds: (who: string, id: string) => `${who} holds ${id} on its board, so it still counts there`,
    released: (who: string, id: string) =>
      `${who} let ${id} go a moment ago and still counts on its board`,
    moved: (who: string, id: string) =>
      `${who} moved ${id} on a moment ago and still counts on its board`,
    claimed: (who: string, id: string) =>
      `${who} took ${id} a moment ago and still counts on its board`,
    woken: (who: string) => `${who} was woken for it a moment ago and has not claimed it`,
    listening: (who: string) => `${who} is waiting for this work and has not claimed it`,
    full: 'as many agents are at work as the person allows',
    asked: 'you were asked a moment ago to start an agent for it, and none holds it',
    changed: (id: string) => `it was written on after you asked, not by you: otea show ${id}`,
    notNow: 'as it stands, Otea hands no start for it',
  },
  es: {
    unknown: 'no existe ese ítem',
    done: 'ya está terminado',
    dropped: 'se descartó',
    held: (who: string) => `lo tiene ${who}`,
    person: 'espera a la persona, no a un agente',
    other: 'espera a otra persona',
    aside: 'está apartado para más tarde',
    blocked: (by: string) => `está bloqueado por ${by}`,
    landing: (first: string) => `espera a que antes se integre ${first}`,
    ask: 'la persona pidió que le preguntes antes de iniciar un agente',
    none: 'la persona pidió que no inicies agentes',
    archived: 'su tablero está archivado',
    holds: (who: string, id: string) =>
      `${who} tiene ${id} en su tablero, así que sigue contando ahí`,
    released: (who: string, id: string) =>
      `${who} soltó ${id} hace un momento y sigue contando en su tablero`,
    moved: (who: string, id: string) =>
      `${who} avanzó ${id} hace un momento y sigue contando en su tablero`,
    claimed: (who: string, id: string) =>
      `${who} tomó ${id} hace un momento y sigue contando en su tablero`,
    woken: (who: string) => `se avisó a ${who} para él hace un momento y todavía no lo tomó`,
    listening: (who: string) => `${who} está esperando este trabajo y todavía no lo tomó`,
    full: 'ya trabajan tantos agentes como permite la persona',
    asked: 'hace un momento se te pidió iniciar un agente para él, y ninguno lo tiene',
    changed: (id: string) =>
      `se escribió en él después de que lo pidieras, y no fuiste tú: otea show ${id}`,
    notNow: 'tal como está, Otea no entrega un arranque para él',
  },
} as const;

const SAID = {
  en: (also: boolean, list: string) =>
    `${also ? 'Also, even if the start above goes well: no' : 'No'} start was handed for these ids of your \`@otea start\`: ${list}. Tell the person in one line that Otea handed no start for them, and why. Start no other agent on an item that one holds or is on the way to, and do not ask for them again now.`,
  es: (also: boolean, list: string) =>
    `${also ? 'Además, aunque el arranque de arriba salga bien: ' : ''}Otea no entregó el arranque de estos ids de tu \`@otea start\`: ${list}. Dile a la persona en una línea que Otea no entregó el arranque para ellos, y por qué. No inicies otro agente en un ítem que uno ya tiene o al que va en camino, y no vuelvas a pedirlos ahora.`,
} satisfies Record<Lang, unknown>;

export function startRefused(
  ctx: Context,
  // The ids handed no start: whether each was asked a moment after it was told, and whether a turn
  // let go may have started an agent for it.
  refused: readonly { id: string; recent: boolean; changed: boolean; ran: boolean }[],
  notHeard: ReadonlyMap<string, NotHeard>,
  // Whether the same turn hands a start for other items.
  also: boolean,
  now: Clock,
): string | undefined {
  const lang = projectLanguage(ctx);
  const say = REASONS[lang];
  const at = now();
  const items = new Map(listItems(ctx, {}, now).map((item) => [item.id, item]));
  const setting = assistantAgents(ctx);
  // Undefined: what holds it may be the agent started for it, so nothing is said.
  const reason = ({ id, recent, changed, ran }: (typeof refused)[number]): string | undefined => {
    const item = items.get(id);
    // The list leaves an archived board's items out.
    if (item === undefined) return findItem(ctx.db, id) ? say.archived : say.unknown;
    if (item.closes === 'done') return ran ? undefined : say.done;
    if (item.closes !== undefined) return say.dropped;
    const lease = activeLease(item.lease, at);
    if (lease !== null) return ran ? undefined : say.held(lease.holder);
    // Theirs by the turn or by its landing: a stuck item counts for them and is no such wait.
    if ((item.turn === 'human' && !item.waitingOn) || landingWaitsForPerson(item))
      return ran ? undefined : say.person;
    if (item.waitingOn) return say.other;
    if (setAsideOf(selectEvents(ctx.db, id)) !== undefined) return say.aside;
    const blockers = openBlockersOf(ctx, item);
    if (blockers.length > 0) return say.blocked(blockers.join(', '));
    const passed = notHeard.get(id);
    if (passed?.why === 'landing') return say.landing(passed.first);
    if (setting !== 'yes') return setting === 'ask' ? say.ask : say.none;
    if (ran) return undefined;
    if (passed?.why === 'tended')
      return passed.there.map(({ who, did, id }) => say[did](who, id)).join(', ');
    if (passed?.why === 'woken') return say.woken(passed.who);
    if (passed?.why === 'listening') return say.listening(passed.who);
    if (passed?.why === 'full') return say.full;
    if (recent) return say.asked;
    return changed ? say.changed(id) : say.notNow;
  };
  const list = refused.flatMap((each) => {
    const why = reason(each);
    return why === undefined ? [] : [`${each.id} (${why})`];
  });
  return list.length === 0 ? undefined : SAID[lang](also, list.join('; '));
}
