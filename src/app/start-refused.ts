import type { Lang } from '../core/board/template-words.ts';
import { activeLease } from '../core/lease.ts';
import { waitsForPerson } from '../core/waiting.ts';
import { selectEvents } from '../store/queries.ts';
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
    tended: (who: string) => `${who} is at work on its board and takes it in turn`,
    coming: (who: string) => `${who} is already on the way to it`,
    full: 'as many agents are at work as the person allows',
    asked:
      'you were asked to start an agent for it a moment ago: if you did, it is on its way; if you did not, none is on it',
    changed: (id: string) => `somebody else wrote on it after you asked: otea show ${id}`,
    notNow: 'as it stands, Otea hands it to no agent',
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
    tended: (who: string) => `${who} está trabajando en su tablero y lo tomará en su turno`,
    coming: (who: string) => `${who} ya va en camino`,
    full: 'ya trabajan tantos agentes como permite la persona',
    asked:
      'hace un momento se te pidió iniciar un agente para él: si lo hiciste, va en camino; si no, no lo tiene ninguno',
    changed: (id: string) =>
      `alguien más escribió en él después de que lo pidieras: otea show ${id}`,
    notNow: 'tal como está, Otea no se lo entrega a ningún agente',
  },
} as const;

const SAID = {
  en: (also: boolean, list: string) =>
    `${also ? 'Also, even if the start above goes well: no' : 'No'} start was handed for these ids of your \`@otea start\`: ${list}. Tell the person in one line that no new agent was started for them, and why. Start no other agent on an item that one holds or is on the way to, and do not ask for them again now.`,
  es: (also: boolean, list: string) =>
    `${also ? 'Además, aunque el arranque de arriba salga bien: ' : ''}Otea no entregó el arranque de estos ids de tu \`@otea start\`: ${list}. Dile a la persona en una línea que no se inició ningún agente nuevo para ellos, y por qué. No inicies otro agente en un ítem que uno ya tiene o al que va en camino, y no vuelvas a pedirlos ahora.`,
} satisfies Record<Lang, unknown>;

export function startRefused(
  ctx: Context,
  // The ids handed no start, and whether each was asked a moment after it was told.
  refused: readonly { id: string; recent: boolean; changed: boolean }[],
  notHeard: ReadonlyMap<string, NotHeard>,
  // Whether the same turn hands a start for other items.
  also: boolean,
  now: Clock,
): string {
  const lang = projectLanguage(ctx);
  const say = REASONS[lang];
  const at = now();
  const nowMs = Date.parse(at);
  const items = new Map(listItems(ctx, {}, now).map((item) => [item.id, item]));
  const setting = assistantAgents(ctx);
  const reason = ({ id, recent, changed }: (typeof refused)[number]): string => {
    const item = items.get(id);
    if (item === undefined) return say.unknown;
    if (item.closes !== undefined) return item.closes === 'done' ? say.done : say.dropped;
    const lease = activeLease(item.lease, at);
    if (lease !== null) return say.held(lease.holder);
    if (waitsForPerson(item, nowMs)) return say.person;
    if (item.waitingOn) return say.other;
    if (setAsideOf(selectEvents(ctx.db, id)) !== undefined) return say.aside;
    const blockers = openBlockersOf(ctx, item);
    if (blockers.length > 0) return say.blocked(blockers.join(', '));
    const passed = notHeard.get(id);
    if (passed?.why === 'landing') return say.landing(passed.first);
    if (setting !== 'yes') return setting === 'ask' ? say.ask : say.none;
    if (passed?.why === 'tended') return say.tended(passed.who);
    if (passed?.why === 'coming') return say.coming(passed.who);
    if (passed?.why === 'full') return say.full;
    if (recent) return say.asked;
    return changed ? say.changed(id) : say.notNow;
  };
  const list = refused.map((each) => `${each.id} (${reason(each)})`).join('; ');
  return SAID[lang](also, list);
}
