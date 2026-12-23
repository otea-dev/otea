// What is worth a notification (a push to a phone, a desktop notification), read from the items as
// the lists show them. Each signal has a key that stays the same while the thing it says holds, so
// comparing two looks finds what is new:
// - turn: an item is yours to review, approve or do (your own step);
// - ask: an agent asks you something (otea ask), the turn yours until you answer;
// - replied: an agent answered one of your notes (otea reply);
// - stuck: an agent's lease ran out with nobody releasing it or taking the item again;
// - aside: an agent set the item aside for later (otea release --later);
// - unheard: the item waits for an agent and none is listening or at work (the desk's «nadie está
//   escuchando», core/agent-status.ts itemUnheard);
// - assistant_reply: the assistant answered the person in Hablar (assistantSignalsOf);
// - assistant_offline: the assistant is offline and the person's messages have waited long.

import { isStuck, landingWaitsForPerson } from '../waiting.ts';

export const NOTIFY_KINDS = [
  'turn',
  'ask',
  'replied',
  'stuck',
  'aside',
  'unheard',
  'assistant_reply',
  'assistant_offline',
] as const;

export type NotifyKind = (typeof NOTIFY_KINDS)[number];

type Lease = { holder: string; expiresAt: string };

// What an item says about itself in /api/items.
export type NotifyFacts = {
  id: string;
  title: string;
  state: string;
  turn: 'human' | 'agent' | 'none';
  round?: number;
  lease: Lease | null;
  expiredLease?: Lease & { connected?: true };
  asks?: { question: number; by: string; text?: string; options?: string[] };
  // Marked by the person as waiting on someone else: no notice asks them to act (core/waiting.ts).
  waitingOn?: { who: string; at: string };
  notes?: { replied?: { note: number; by: string; at: string } };
  // Set aside for later by an agent, while nothing lifted it (app/set-aside.ts).
  setAside?: { by: string; at: string };
  // Waits for an agent that nobody brings (the server works it out from the agents' statuses).
  unheard?: boolean;
  // Who lands what the person approved (core/waiting.ts): theirs when only they can settle it.
  landingBy?: { by: string; state?: string | undefined };
};

export type Signal = {
  key: string;
  kind: NotifyKind;
  item: string;
  title: string;
  // Who asks (a question), answered, went quiet or set it aside.
  by?: string;
  // The question, for an ask, and the options it offers to pick.
  text?: string;
  options?: string[];
  // assistant_reply: the turn in Hablar the notice opens. assistant_offline: how many messages wait.
  turn?: number;
  count?: number;
  // `item` is a Bandeja note (B-3), not an item: a 0.7 board named B has items B-1 too, so the id
  // alone does not say which it is.
  bandeja?: true;
};

// How long the person's messages must wait for an offline assistant before it is told.
export const ASSISTANT_WAIT_MS = 10 * 60_000;

// How long after it was said an assistant's reply may still be told: a reply held back by the
// spacing or an item's cooldown goes if it still holds, but never hours later.
export const REPLY_WINDOW_MS = 15 * 60_000;

// What the assistant and the conversation say, as the notifier reads it.
export type AssistantFacts = {
  name: string;
  state: 'listening' | 'connected' | 'offline';
  // When it was last heard, while offline.
  since: string | null;
  // The assistant's replies to the person from the last REPLY_WINDOW_MS: `turn` is the person's
  // message that began the turn, `text` the reply's first line.
  replies: { id: number; turn: number; by: string; text: string }[];
  // Its questions with options to tap that the person has not answered: an agent's question, told
  // as an item's is (not its plain notices, nor the replies above). `turn` is the turn they sit in.
  questions?: { id: number; turn: number; by: string; text: string; options: string[] }[];
  // The requests for permission of the program Otea holds that wait for the person, without what
  // they ask to run: a command can hold private things, and a notice goes through a push service.
  permissions?: { id: string; since: string }[];
  // What waits for the assistant unattended: the person's messages not read yet (and, with the
  // Bandeja, the captures not taken), and the oldest one's time.
  waiting: { count: number; since: string | null };
};

export function assistantSignalsOf(facts: AssistantFacts | undefined, now: number): Signal[] {
  if (!facts) return [];
  const out: Signal[] = facts.replies.map(({ id, turn, by, text }) => ({
    key: `assistant_reply:${id}`,
    kind: 'assistant_reply',
    item: `hablar:${turn}`,
    title: '',
    by,
    turn,
    ...(text === '' ? {} : { text }),
  }));
  for (const { id, turn, by, text, options } of facts.questions ?? []) {
    out.push({
      key: `assistant_ask:${id}`,
      kind: 'ask',
      item: `hablar:${turn}`,
      title: '',
      by,
      ...(text === '' ? {} : { text }),
      options,
      turn,
    });
  }
  // Told as a question: the person's switch for those, and it is closed once answered.
  for (const { id, since } of facts.permissions ?? []) {
    out.push({
      key: `permission:${since}:${id}`,
      kind: 'ask',
      item: `hablar:permission:${since}:${id}`,
      title: '',
      by: facts.name,
    });
  }
  const { waiting } = facts;
  // The key holds the time it was last heard: once it is back and goes offline again it is a new
  // stretch, and told anew; within one stretch it is told once.
  if (
    facts.state === 'offline' &&
    waiting.count > 0 &&
    waiting.since !== null &&
    now - Date.parse(waiting.since) >= ASSISTANT_WAIT_MS
  ) {
    out.push({
      key: `assistant_offline:${facts.name}:${facts.since ?? ''}`,
      kind: 'assistant_offline',
      item: 'hablar:offline',
      title: '',
      by: facts.name,
      count: waiting.count,
    });
  }
  return out;
}

// A question a refiner asked the person on a Bandeja entry (otea ask B-3), still unanswered. It is
// told as an item's question is: the same `ask` kind, so the person's switch, the text preference,
// quiet hours and muting apply; its `item` is the entry's ref (B-3), and it opens Hablar's Bandeja.
export type BandejaAskFacts = {
  ref: string;
  // The first line of the note captured.
  snippet: string;
  question: number;
  by: string;
  text: string;
  options?: string[] | undefined;
};

export function bandejaSignalsOf(asks: readonly BandejaAskFacts[]): Signal[] {
  return asks.map(({ ref, snippet, question, by, text, options }) => ({
    key: `bandeja:${ref}:q${question}`,
    kind: 'ask',
    item: ref,
    bandeja: true,
    title: snippet,
    by,
    ...(text === '' ? {} : { text }),
    ...(options === undefined || options.length === 0 ? {} : { options }),
  }));
}

export function signalsOf(items: readonly NotifyFacts[], now: number): Signal[] {
  const out: Signal[] = [];
  for (const facts of items) {
    const { id: item, title } = facts;
    if (facts.turn === 'human' && !facts.waitingOn) {
      const base = `turn:${item}:${facts.state}:${facts.round ?? ''}`;
      out.push(
        facts.asks
          ? {
              key: `${base}:q${facts.asks.question}`,
              kind: 'ask',
              item,
              title,
              by: facts.asks.by,
              ...(facts.asks.text ? { text: facts.asks.text } : {}),
              ...(facts.asks.options ? { options: facts.asks.options } : {}),
            }
          : { key: base, kind: 'turn', item, title },
      );
    }
    // An approved item Otea could not land, for a reason only the person can settle: told as a turn.
    if (landingWaitsForPerson(facts)) {
      out.push({ key: `landing:${item}:${facts.state}`, kind: 'turn', item, title });
    }
    // Stuck as the desk counts it (core/waiting.ts): never a push for a lapse the desk calls calm.
    const quiet = facts.expiredLease;
    if (quiet && isStuck(facts, now)) {
      out.push({
        key: `stuck:${item}:${quiet.holder}:${quiet.expiresAt}`,
        kind: 'stuck',
        item,
        title,
        by: quiet.holder,
      });
    }
    if (facts.turn === 'agent' && facts.unheard) {
      out.push({
        key: `unheard:${item}:${facts.state}:${facts.round ?? ''}`,
        kind: 'unheard',
        item,
        title,
      });
    }
    const aside = facts.setAside;
    if (aside) {
      out.push({
        key: `aside:${item}:${aside.by}:${aside.at}`,
        kind: 'aside',
        item,
        title,
        by: aside.by,
      });
    }
    const replied = facts.notes?.replied;
    if (replied) {
      out.push({
        key: `replied:${item}:${replied.note}:${replied.at}`,
        kind: 'replied',
        item,
        title,
        by: replied.by,
      });
    }
  }
  return out;
}

// How long an item must stay unheard, without a break, before it is told: an agent between two
// steps is back in otea wait well within it.
export const UNHEARD_GRACE_MS = 2 * 60_000;

// The key an item's unheard stretch is counted under: a new state or round starts it over.
export const unheardKey = (facts: Pick<NotifyFacts, 'id' | 'state' | 'round'>): string =>
  `${facts.id}:${facts.state}:${facts.round ?? ''}`;

// Which of the items unheard now (`unheard`, by unheardKey) have been so for the grace. `since`
// is the state kept between looks: when each stretch began. Those unheard at the first look
// (`starting`) were there before the watching began and are never told, until heard again.
export function settleUnheard(
  since: Map<string, number | null>,
  unheard: ReadonlySet<string>,
  now: number,
  starting: boolean,
): Set<string> {
  for (const key of since.keys()) if (!unheard.has(key)) since.delete(key);
  const told = new Set<string>();
  for (const key of unheard) {
    if (!since.has(key)) since.set(key, starting ? null : now);
    const began = since.get(key);
    if (typeof began === 'number' && now - began >= UNHEARD_GRACE_MS) told.add(key);
  }
  return told;
}

// The signals that were not there the last time; the first look (`before` undefined) is where
// watching starts, so a server that starts or a phone that subscribes is not told the past.
export function freshSignals(
  before: ReadonlySet<string> | undefined,
  now: readonly Signal[],
): Signal[] {
  if (before === undefined) return [];
  return now.filter(({ key }) => !before.has(key));
}
