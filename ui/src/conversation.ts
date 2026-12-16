import type { AssistantStatus, AssistantView, AssistantWaiting } from '../../src/core/assistant.ts';
import type { BounceCause } from '../../src/core/board/bounce-cause.ts';
import { type LandingState, landingStateOf } from '../../src/core/board/landing-state.ts';
import {
  type FromMessage,
  type Message,
  type MessageContext,
  type MessageFile,
  type MessageKind,
  messageSnippet,
} from '../../src/core/conversation.ts';
import { activeLease } from './active-lease.ts';
import type { FeedEvent } from './activity.ts';
import type { Look } from './lanes/looks.ts';
import { lookOf } from './lanes/looks.ts';
import type { Item } from './types.ts';

// Hablar on the page (src/app/conversation.ts): the project's one conversation with its assistant
// worked into turns, and what a turn produced worked into what the view draws: the thinking state,
// the folded reply, the branch of items, the cards of «Lo que salió».

export type {
  AssistantStatus,
  AssistantView,
  AssistantWaiting,
  FromMessage,
  Message,
  MessageContext,
  MessageFile,
  MessageKind,
};
export { messageSnippet };

// A snippet of a message to quote in one line («sobre «…»», a title): the code marks of its backticks
// go, as a cut in the middle of a span would leave a backtick with no mate.
export function quotedSnippet(text: string, max: number): string {
  return messageSnippet(text.replaceAll('`', ''), max);
}

export type NoteOrders = { ref: string; orders: string; at: string };

// What GET /api/conversation answers: the messages in order. The assistant and what waits for it
// come with it (the same object GET /api/assistant gives), but the desk never reads them here: it
// reads them once, as `app.assistant`, so no screen shows a state another one has moved past.
export type ConversationView = {
  messages: Message[];
  more: boolean;
  // When the assistant role passed to a new session, oldest first.
  takeovers: string[];
  // The notes that carried orders for the agents which only the person may give, not followed: one
  // line each in the thread (a refiner said it when it filed or closed the note).
  noteOrders: NoteOrders[];
  assistant: AssistantStatus | null;
  waiting: { count: number; since: string | null };
};

// The composer's three static suggestions (SPEC §7), by their message keys.
export const SUGGESTIONS = ['hablar.sugg.today', 'hablar.sugg.done', 'hablar.sugg.board'] as const;

// A turn: what the person said and what came back, ordered, with the kind and the links they share.
export type Turn = {
  // The message that began it: the turn's key, and what a link to it carries.
  root: number;
  messages: Message[];
  person: Message[];
  // The assistant's (and an agent's) messages, in order.
  replies: Message[];
  kind: MessageKind | null;
  // Who set the kind: a kind the person set (a correction) stays whatever the assistant says.
  kindBy: Message['kindBy'];
  // The items (and board drafts) it produced.
  links: string[];
  // Those of them made from the turn: the others are only mentioned by it.
  made: string[];
  // Those of the others the person sent back or dropped, or the assistant changed, after the turn
  // began (D-7d4331, D-ba1e41): a change of mind makes nothing, it acts on an item, which is then what
  // the request came to.
  acted: string[];
  at: string;
  // The last message is the person's: still on its way (pending), or heard or read and not answered
  // yet (reading, the assistant holds the turn).
  waits: 'pending' | 'reading' | null;
};

// The messages of every page loaded, once each by id, in order. A later list wins: a message read
// since or a turn corrected shows as it stands now.
export function mergeMessages(...lists: readonly (readonly Message[])[]): Message[] {
  const byId = new Map<number, Message>();
  for (const list of lists) for (const message of list) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

// A message of the person's that only records what they chose on an agent's question on an item or
// a Bandeja note: it is in the thread so they can see it, and asks nothing of anyone.
export function isTrace(message: Message): boolean {
  return message.choice !== null && message.choice.about !== null;
}

// The items a turn only mentions that the request acted on after it began (D-7d4331, D-ba1e41): the
// person sent them back or dropped them in their own words (their own act on the desk or by a card's
// tap, never an agent's relay of it), or the assistant that answered changed them (its `update`: the
// title, the request's fields), which is how a change of mind reshapes an item in flight.
function actedOn(
  links: readonly string[],
  made: ReadonlySet<string>,
  since: string,
  feed: readonly FeedEvent[],
  assistants: ReadonlySet<string>,
): string[] {
  return links.filter(
    (id) =>
      !made.has(id) &&
      feed.some(
        (e) =>
          e.itemId === id &&
          e.at >= since &&
          ((e.type === 'transitioned' &&
            e.actor.kind === 'human' &&
            (e.data.via === undefined || e.data.via === 'page') &&
            typeof e.data.reason === 'string' &&
            e.data.reason.trim() !== '') ||
            (e.type === 'updated' && e.actor.kind === 'agent' && assistants.has(e.actor.name))),
      ),
  );
}

// The messages grouped by turn, the turns in the order they began.
export function turnsOf(messages: readonly Message[], feed: readonly FeedEvent[] = []): Turn[] {
  const byRoot = new Map<number, Message[]>();
  for (const message of [...messages].sort((a, b) => a.id - b.id)) {
    const list = byRoot.get(message.root);
    if (list) list.push(message);
    else byRoot.set(message.root, [message]);
  }
  const turns: Turn[] = [];
  for (const [root, group] of byRoot) {
    const first = group[0];
    const last = group.at(-1);
    if (!first || !last) continue;
    const person = group.filter((m) => m.author === 'person');
    // A trace of an answer given to an agent's question is read at once and asks nothing of the
    // assistant; any other message of the person's is heard, then read, then answered.
    const heard = last.delivery !== 'pending' || last.heardAt !== null;
    // Items made from the turn are an answer as much as words for the assistant's wait (selectOwed),
    // but not for the desk: one item is not the request done. The turn stays `reading` until a reply
    // comes; `progressOf` says how long that is true and what the desk says meanwhile.
    const waits = last.author !== 'person' || isTrace(last) ? null : heard ? 'reading' : 'pending';
    turns.push({
      root,
      messages: group,
      person,
      replies: group.filter((m) => m.author !== 'person'),
      // The turn's kind and links are shown on each of its messages; one that was read before
      // the assistant classified the turn still has none.
      kind: group.findLast((m) => m.kind !== null)?.kind ?? null,
      kindBy: group.findLast((m) => m.kind !== null)?.kindBy ?? null,
      links: [...new Set(group.flatMap((m) => m.links))],
      made: [...new Set(group.flatMap((m) => m.made))],
      acted: actedOn(
        [...new Set(group.flatMap((m) => m.links))],
        new Set(group.flatMap((m) => m.made)),
        first.at,
        feed,
        new Set(group.filter((m) => m.author === 'assistant').map((m) => m.by)),
      ),
      at: first.at,
      waits,
    });
  }
  return turns.sort((a, b) => a.root - b.root);
}

// What the desk says of the turn the assistant holds: it took the person's message and has not
// replied to it yet. ONE judgement, read by the thread's row, the header's «está trabajando», the
// mark's thinking state and the mark's words, so they never disagree.
export type Progress = {
  // The turn's root.
  root: number;
  // The items made from the turn since the assistant took the held message, in the order they were
  // made. What was made before it (an earlier round of the same turn) is no progress on it.
  made: string[];
  // When the assistant last made one of them (ms since epoch, the PC's clock); null when none.
  lastAct: number | null;
  // The last sign of life it gave for the message (an item made, a message of its own, a command of
  // its session: `workedAt`), or when it took the message (ms, the PC's clock).
  lastSign: number;
  // It went quiet: the row says so and what it made, and the assistant is not «working».
  silent: boolean;
  // It has done something for the message since it took it: made an item or said a word.
  worked: boolean;
  // The moment this was judged (ms, the PC's clock): the row's «hace 1 min» counts from it.
  now: number;
};

// How long the assistant that works (took the message and acted or spoke since) may stay quiet
// before the desk stops saying it works, while it is in its wait: its commands come within seconds
// of each other, and a model between two acts takes about a minute (measured).
export const WORKING_QUIET_MS = 2 * 60_000;

// How long it may stay quiet while not in its wait before the desk says nothing is heard from it: a
// session that is stuck, or that ended the way a closed laptop does, would otherwise read «working»
// for as long as the person watched (field study 4: ten minutes).
export const SILENT_AFTER_MS = 4 * 60_000;

// How long a message may stay read and unanswered while the assistant listens, with nothing done
// for it, before the desk says it has not answered (its wait brings the message back well within it).
export const LISTENING_QUIET_MS = 20_000;

// The answer and the moment it next changes with no event but time passing (ms, the PC's clock; null
// when only an event can change it). A surface that shows the answer sets a timer for it.
export type Judged = { progress: Progress | undefined; until: number | null };

// The turn the assistant holds now, and what is true of it. While the assistant is offline nothing
// is held: the banner says it is away. `now` is the PC's clock.
//
// A sign of life is an item made from the turn at or after the moment the message was taken, a
// message of the assistant's own (a short acknowledgement is news: it answers nothing and ends
// nothing), or the last command of its own session that the server proved (`workedAt`, whatever the
// command and whatever name the session has). Quiet is judged from the last sign, never from when
// the message was heard.
//
// The turn ends, for the desk, when:
//  - a reply to it comes (the turn is no longer `reading`), or
//  - the assistant is in its wait and has been quiet WORKING_QUIET_MS since its last sign, having
//    done something for the message. «In its wait» is only a hint, never the end by itself: a
//    harness may keep a wait running in the background while it works, so the clock decides, or
//  - it has been quiet SILENT_AFTER_MS and is not in its wait: with items made the row says nothing
//    is heard since and what it made; with only words of its own since, the turn is let go (D-a05c81:
//    no «not answered» under its own words); with nothing, the row says it has not answered (U8).
// Nothing done and nothing said: an assistant in its wait holds nothing, its wait brings the message
// back within seconds (U6): after LISTENING_QUIET_MS the row says it has not answered.
export function judgeProgress(
  turns: readonly Turn[],
  assistant: AssistantStatus | null,
  feed: readonly FeedEvent[],
  now: number = Date.now(),
): Judged {
  const none: Judged = { progress: undefined, until: null };
  if (!assistant || assistant.state === 'offline') return none;
  const turn = turns.findLast((each) => each.waits === 'reading');
  const last = turn?.messages.at(-1);
  if (turn === undefined || last === undefined) return none;
  const taken = Date.parse(last.heardAt ?? last.readAt ?? last.at);
  // What was made for this message: created at or after it was taken, by whoever signed it.
  const madeAt = new Map<string, number>();
  for (const event of feed) {
    if (event.type !== 'created' || !turn.made.includes(event.itemId)) continue;
    const at = Date.parse(event.at);
    if (at >= taken) madeAt.set(event.itemId, Math.max(madeAt.get(event.itemId) ?? at, at));
  }
  const made = turn.made.filter((id) => madeAt.has(id));
  const lastAct = made.length === 0 ? null : Math.max(...made.map((id) => madeAt.get(id) ?? 0));
  // What the assistant said since, outside the turn: its news.
  const news = turns
    .flatMap((each) => each.replies)
    .filter((m) => m.id > last.id)
    .map((m) => Date.parse(m.at))
    .filter((at) => !Number.isNaN(at));
  const workedAt = assistant.workedAt === undefined ? Number.NaN : Date.parse(assistant.workedAt);
  const sign = Math.max(taken, lastAct ?? taken, workedAt >= taken ? workedAt : taken, ...news);
  const quiet = Number.isNaN(sign) ? Number.POSITIVE_INFINITY : now - sign;
  const at = (limit: number) => (Number.isNaN(sign) ? null : sign + limit);
  const listening = assistant.state === 'listening';
  const worked = made.length > 0 || news.length > 0;
  const progress = (silent: boolean): Progress => ({
    root: turn.root,
    made,
    lastAct,
    lastSign: Number.isNaN(sign) ? now : sign,
    silent,
    worked,
    now,
  });
  if (worked) {
    if (listening) {
      return quiet >= WORKING_QUIET_MS
        ? none
        : { progress: progress(false), until: at(WORKING_QUIET_MS) };
    }
    if (quiet < SILENT_AFTER_MS) return { progress: progress(false), until: at(SILENT_AFTER_MS) };
    return made.length > 0 ? { progress: progress(true), until: null } : none;
  }
  if (listening) {
    return quiet >= LISTENING_QUIET_MS
      ? { progress: progress(true), until: null }
      : { progress: undefined, until: at(LISTENING_QUIET_MS) };
  }
  return quiet >= SILENT_AFTER_MS
    ? { progress: progress(true), until: null }
    : { progress: progress(false), until: at(SILENT_AFTER_MS) };
}

export function progressOf(
  turns: readonly Turn[],
  assistant: AssistantStatus | null,
  feed: readonly FeedEvent[],
  now: number = Date.now(),
): Progress | undefined {
  return judgeProgress(turns, assistant, feed, now).progress;
}

// The assistant holds the person's message and has not gone quiet: the mark thinks and the row says
// so, with no «not answered» in it.
export function isHolding(progress: Progress | undefined): boolean {
  return progress !== undefined && !progress.silent;
}

// Whether the header and the mark's words say «está trabajando»: it holds the message, has not gone
// quiet and has done something for it (an item made, a word said), in or out of a wait, so it never
// contradicts the row under the message. A message only read says no more than the server does.
export function saysWorking(progress: Progress | undefined): boolean {
  return isHolding(progress) && progress?.worked === true;
}

// Whether the assistant is «working» as the header and the mark's words say it: it works on the
// held message (`saysWorking`), or the server says it acted lately (`acting`, out of its wait) and
// the row has not said it went quiet. The one reading both read.
export function assistantWorks(
  assistant: Pick<AssistantStatus, 'state' | 'acting'> | null | undefined,
  progress: Progress | undefined,
): boolean {
  if (!assistant || assistant.state === 'offline') return false;
  return (
    saysWorking(progress) ||
    (assistant.state === 'connected' && assistant.acting === true && progress?.silent !== true)
  );
}

// How much of a reply shows before «ver más»: the first line (the conclusion), then at most this
// many short lines. It is the assistant's own rule (its text, `otea prompt --role assistant`: one
// line, then at most 3 short lines, anything longer as a file or on the item); the page folds a
// reply that breaks it. A line is short up to about 80 characters, so the rest is 240 at most.
// Blank lines between paragraphs are not lines.
export const FOLD_LINES = 3;
export const FOLD_CHARS = 240;

export type Reply = {
  // The one-line conclusion.
  lead: string;
  // The rest, apart from the lead.
  rest: string;
  // The rest is long: it folds behind «ver más».
  folds: boolean;
};

// The most a conclusion is, in characters: a headline, never a paragraph.
export const LEAD_CHARS = 140;

// Words after which a full stop does not end a sentence (e.g., p. ej., etc., vs.), and a bare
// number: the «1.» of a list item.
const ABBREVIATIONS =
  /(?:^|[\s([{«"“'])(?:[A-Za-zÁÉÍÓÚáéíóú]|\d+|e\.g|i\.e|ej|etc|vs|sr|sra|dr|dra|aprox|nº)$/i;

// Where the first sentence of a line ends: after . ! ? or … followed by a space or the end, and not
// at an abbreviation. A line with no such end is one sentence.
function sentenceEnd(line: string): number {
  for (const match of line.matchAll(/[.!?…]+(?=\s|$)/g)) {
    const end = match.index + match[0].length;
    if (match[0] === '.' && ABBREVIATIONS.test(line.slice(0, match.index))) continue;
    return end;
  }
  return line.length;
}

// A reply as the page sets it: the conclusion is the first sentence only (cut at a word when it is
// itself too long), whatever the reply's lines are; the rest is body text.
export function splitReply(text: string): Reply {
  const trimmed = text.trim();
  const cut = trimmed.indexOf('\n');
  const first = (cut < 0 ? trimmed : trimmed.slice(0, cut)).trim();
  const below = cut < 0 ? '' : trimmed.slice(cut + 1).trim();
  let end = sentenceEnd(first);
  let lead = first.slice(0, end).trim();
  let skip = 0;
  if (lead.length > LEAD_CHARS) {
    // Too long for a headline: it ends where its thought turns (the last comma, semicolon, colon or
    // dash within the budget, past its first words), never cut mid-clause, which left the last
    // words falling to the body. The cut carries «…» where the comma was (owner decision D-7102b5,
    // D-0d8ceb), so the headline does not read as finished. With no such turn it stays whole.
    const budget = lead.slice(0, LEAD_CHARS + 1);
    const turn = [...budget.matchAll(/[,;:]\s|\s[—–]\s/g)].findLast(({ index }) => index >= 40);
    if (turn) {
      end = turn.index;
      lead = `${first.slice(0, end).trim()}…`;
      skip = turn[0].length;
    }
  }
  const remainder = first.slice(end + skip).trim();
  const rest = [remainder, below].filter((part) => part !== '').join('\n');
  const lines = rest.split(/\r?\n/).filter((line) => line.trim() !== '').length;
  return { lead, rest, folds: lines > FOLD_LINES || rest.length > FOLD_CHARS };
}

// A first sentence this short says nothing by itself («Hi!», «Listo.»): the next one is read with it.
const GREETING_CHARS = 16;
// Less than this is not worth a tap: it stays in sight.
const HIDDEN_CHARS = 200;
const HIDDEN_LINES = 2;

// A reply as the thread shows it: the conclusion, the first lines under it, and what folds behind
// «ver más», only when there is enough of it. What the reply asks is never folded: closed, it is
// read under the first lines (`asks`), so the person knows what is wanted of them without a tap.
export type ReplyView = { lead: string; head: string; tail: string; asks: string };

export function replyView(text: string): ReplyView {
  let { lead, rest } = splitReply(text);
  if (lead.length <= GREETING_CHARS && rest !== '') {
    const next = splitReply(rest);
    const joined = `${lead} ${next.lead}`;
    // (a line of a list, of code or a cut sentence stays where it is)
    if (joined.length <= LEAD_CHARS && /[.!?…]$/.test(next.lead) && !next.lead.endsWith('…')) {
      const below = rest.slice(next.lead.length);
      // Only a sentence that shares its line with more: «Listo.» over lines of its own is a heading.
      if (/^ +\S/.test(below)) {
        lead = joined;
        rest = next.rest;
      }
    }
  }
  const lines = rest.split(/\r?\n/);
  const spoken = (from: readonly string[]) => from.filter((line) => line.trim() !== '');
  let at = 0;
  let size = 0;
  let shown = 0;
  while (at < lines.length && shown < FOLD_LINES) {
    const line = lines[at] ?? '';
    // A block of code is drawn whole, never cut in two.
    if (line.trim().startsWith('```') || size + line.length > FOLD_CHARS) break;
    size += line.length;
    if (line.trim() !== '') shown += 1;
    at += 1;
  }
  let head = lines.slice(0, at).join('\n').trim();
  let tail = lines.slice(at).join('\n').trim();
  if (head === '' && !tail.startsWith('```')) {
    // One long paragraph: its first sentence, when that is not the whole of the room.
    const end = sentenceEnd(lines[at] ?? '');
    if (end <= FOLD_CHARS) {
      head = tail.slice(0, end).trim();
      tail = tail.slice(end).trim();
    }
  }
  if (tail.length <= HIDDEN_CHARS && spoken(tail.split(/\r?\n/)).length <= HIDDEN_LINES) {
    return { lead, head: rest, tail: '', asks: '' };
  }
  return { lead, head, tail, asks: askedIn(tail) };
}

// The last question of some words, from its «¿» when it has one; none inside a block of code.
function askedIn(text: string): string {
  let asked = '';
  let code = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().startsWith('```')) code = !code;
    if (code) continue;
    let from = 0;
    while (from < line.length) {
      const end = from + sentenceEnd(line.slice(from));
      const sentence = line.slice(from, end);
      if (/[?？]\s*$/.test(sentence)) {
        asked = sentence.slice(Math.max(0, sentence.lastIndexOf('¿'))).trim();
      }
      from = end;
      while (line[from] === ' ') from += 1;
    }
  }
  return asked;
}

// What a question to you leads with: the question itself (its last sentence that ends in «?», from
// its «¿» when it has one), never the sentence that happens to come first. The buttons under a card
// answer it, so it is read before them; the context (what was approved, what it would change) is
// what folds. A text with no such question, or whose question already leads, is set as any reply.
export function splitQuestion(text: string): Reply {
  const usual = splitReply(text);
  const lines = text.trim().split(/\r?\n/);
  let found: { line: number; from: number; to: number } | undefined;
  for (const [at, line] of lines.entries()) {
    let from = 0;
    while (from < line.length) {
      const end = from + sentenceEnd(line.slice(from));
      const sentence = line.slice(from, end);
      if (/[?？]\s*$/.test(sentence)) {
        found = { line: at, from: from + Math.max(0, sentence.lastIndexOf('¿')), to: end };
      }
      from = end;
      while (line[from] === ' ') from += 1;
    }
  }
  if (!found) return usual;
  const question = (lines[found.line] ?? '').slice(found.from, found.to).trim();
  // The question already is the first sentence.
  if (found.line === 0 && found.from === 0) return usual;
  const context = lines
    .map((line, at) =>
      at === found?.line
        ? `${line.slice(0, found.from)}${line.slice(found.to)}`.trim()
        : line.trim(),
    )
    .filter((line) => line !== '')
    .join('\n');
  // What is left of the text is only a label («CAM-2:» before the question): it is no context to
  // fold. The question stands whole, begun as a sentence, never a lowercase title with the label
  // loose under it (D-214272).
  if (/^\S{1,24}:$/.test(context)) {
    return {
      lead: question.replace(
        /^(¿?)(\p{Ll})/u,
        (_, mark, letter) => `${mark}${letter.toUpperCase()}`,
      ),
      rest: '',
      folds: false,
    };
  }
  return { lead: question, rest: context, folds: context !== '' };
}

// A text to copy inside a message: what the assistant pastes for another session to read (the
// text of a worker or a refiner, when its harness cannot launch subagents). The assistant sets
// each in a fenced block under its number (the assistant text says so); the page draws it apart,
// with the line above as its caption and a button that copies it, and never folds it.
// `number` is the assistant's own (the «2.» of «2. Refinador:»), `caption` the words after it.
export type TextBlock = { number: number; caption: string; text: string };

// Where a fenced block opens and closes in a list of lines: the fence is three backticks or more,
// and only a line of at least as many closes it, so a block can hold a shorter fence. A fence that
// never closes is not one. `at` is the line it opens on, `end` the line that closes it.
function fenceAt(lines: readonly string[], at: number): { end: number; inner: string[] } | null {
  const open = /^\s*(`{3,})/.exec(lines[at] ?? '');
  if (!open?.[1]) return null;
  const size = open[1].length;
  const close = new RegExp(`^\\s*\`{${size},}\\s*$`);
  const end = lines.findIndex((line, index) => index > at && close.test(line));
  return end < 0 ? null : { end, inner: lines.slice(at + 1, end) };
}

// The numbered line of words above a block of text to paste: «1. Trabajador de Cambios: …».
const NUMBERED = /^\s*(\d+)[.)]\s*(.*)$/;

// Only a fenced block under a numbered line is a text to paste (the assistant's rule for the
// sessions it asks the person to open); any other fence is a code block of an ordinary reply and
// stays in its words.
export function blocksOf(text: string): { rest: string; blocks: TextBlock[] } {
  const lines = text.split(/\r?\n/);
  const rest: string[] = [];
  const blocks: TextBlock[] = [];
  // Lines of words since the last block: its caption comes from them, never from what stands
  // above an earlier block.
  let since = 0;
  let at = 0;
  while (at < lines.length) {
    const fence = fenceAt(lines, at);
    if (fence) {
      let caption: RegExpExecArray | null = null;
      let blanks = 0;
      while (since > blanks && (rest[rest.length - 1 - blanks] ?? '').trim() === '') blanks += 1;
      if (since > blanks) caption = NUMBERED.exec(rest[rest.length - 1 - blanks] ?? '');
      if (caption) {
        rest.length -= blanks + 1;
        blocks.push({
          number: Number(caption[1]),
          caption: (caption[2] ?? '').trim(),
          text: fence.inner.join('\n'),
        });
        since = 0;
        at = fence.end + 1;
        continue;
      }
      // An ordinary code block: its lines stay with the words.
      rest.push(...lines.slice(at, fence.end + 1));
      since += fence.end + 1 - at;
      at = fence.end + 1;
      continue;
    }
    rest.push(lines[at] ?? '');
    since += 1;
    at += 1;
  }
  return blocks.length === 0 ? { rest: text, blocks } : { rest: rest.join('\n').trim(), blocks };
}

// A text as words and code, in order: the code of an ordinary reply is drawn as code.
export function fencesOf(text: string): { code: boolean; text: string }[] {
  const lines = text.split(/\r?\n/);
  const parts: { code: boolean; text: string }[] = [];
  let words: string[] = [];
  const flush = () => {
    const joined = words.join('\n').trim();
    if (joined !== '') parts.push({ code: false, text: joined });
    words = [];
  };
  let at = 0;
  while (at < lines.length) {
    const fence = fenceAt(lines, at);
    if (fence) {
      flush();
      parts.push({ code: true, text: fence.inner.join('\n') });
      at = fence.end + 1;
    } else {
      words.push(lines[at] ?? '');
      at += 1;
    }
  }
  flush();
  return parts;
}

// The text as pieces: item ids of this project (they link to the item), web addresses (they open),
// and plain words. Messages are plain text; nothing is rendered as markup.
export type Piece =
  | { kind: 'text'; text: string }
  | { kind: 'item'; id: string }
  | { kind: 'url'; url: string };

// An item id is a word of its own: inside a branch name or a path (change/CHA-5-undo-delete) it is
// not one.
const WORDS =
  /(https?:\/\/[^\s<>"')\]]+)|((?<![\w/.-])[A-Za-z][A-Za-z0-9]*-\d+(?![\w/]|-[A-Za-z0-9]))/g;
const TRAILING = /[.,;:!?]+$/;

// A word that looks like an item id after «carpeta» or «folder»: the name of a folder (a test's
// working folder is often called as the item), not the item.
const FOLDER = /(?:carpeta|folder|directorio|directory|ruta|path)\s+$/i;
const namesAFolder = (text: string, at: number): boolean =>
  FOLDER.test(text.slice(Math.max(0, at - 16), at));

export function piecesOf(text: string, known: ReadonlySet<string>): Piece[] {
  const out: Piece[] = [];
  let from = 0;
  for (const match of text.matchAll(WORDS)) {
    const at = match.index;
    const [found, address] = match;
    const isItem = address === undefined && known.has(found) && !namesAFolder(text, at);
    if (address === undefined && !isItem) continue;
    // A sentence's own punctuation after an address is not part of it.
    const url = address?.replace(TRAILING, '');
    const whole = url ?? found;
    if (at > from) out.push({ kind: 'text', text: text.slice(from, at) });
    out.push(url === undefined ? { kind: 'item', id: found } : { kind: 'url', url });
    from = at + whole.length;
  }
  if (from < text.length) out.push({ kind: 'text', text: text.slice(from) });
  return out;
}

// A link piece with the marks that hold to it: «(CAM-1),» is one unbreakable unit, so a line never
// ends on a lone «(» nor starts with a lone «)».
export type Glued =
  | { kind: 'text'; text: string }
  | { kind: 'item'; id: string; open?: string; close?: string }
  | { kind: 'url'; url: string };

const OPENING = /[([«“"¿¡]+$/;
const CLOSING = /^[)\]»”",.;:!?…]+/;

export function gluePunctuation(pieces: readonly Piece[]): Glued[] {
  const out: Glued[] = pieces.map((piece) => ({ ...piece }));
  const text = (at: number) => {
    const piece = out[at];
    return piece?.kind === 'text' ? piece : undefined;
  };
  out.forEach((piece, at) => {
    // An address is long and breaks where it must: only an id holds its marks.
    if (piece.kind !== 'item') return;
    const before = text(at - 1);
    const open = before ? OPENING.exec(before.text)?.[0] : undefined;
    const after = text(at + 1);
    const close = after ? CLOSING.exec(after.text)?.[0] : undefined;
    if (before && open) before.text = before.text.slice(0, -open.length);
    if (after && close) after.text = after.text.slice(close.length);
    if (open) piece.open = open;
    if (close) piece.close = close;
  });
  return out.filter((piece) => piece.kind !== 'text' || piece.text !== '');
}

// The words of a message and, between backticks, the code the assistant wrote: `otea pending` is
// drawn as code, not with its marks. A backtick with no mate stays a backtick.
export function codeSpans(text: string): { code: boolean; text: string }[] {
  const parts: { code: boolean; text: string }[] = [];
  let from = 0;
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    if (match.index > from) parts.push({ code: false, text: text.slice(from, match.index) });
    parts.push({ code: true, text: match[1] ?? '' });
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push({ code: false, text: text.slice(from) });
  return parts;
}

// Whether a file shows as a thumbnail that opens large: only the formats an image is served in.
export function isPicture(file: Pick<MessageFile, 'kind' | 'contentType'>): boolean {
  return file.kind === 'image' && /^image\/(png|jpe?g|gif|webp)$/.test(file.contentType);
}

// What a turn produced, as one chip of its branch: the item, how it looks as a node, and the words
// of its state. An id no item answers to (a board draft) has no look.
export type Chip = {
  id: string;
  look: Look | null;
  title: string;
  // The agent holding it while it works.
  agent: string | null;
  // The state's word key; it asks you (`asks`) when an agent's question waits for your answer.
  state: StateWord;
  asks: boolean;
  // The items an approved item waits for, or merges main after: the word names them.
  first?: string;
  // The turn only mentions this item, it did not make it: its state is the item's, not the
  // request's progress, and the chip says «mencionado» instead of it (D-274c07).
  mention?: true;
};

export type StateWord =
  | 'hablar.st.waits'
  | 'hablar.st.merging'
  | 'hablar.st.working'
  | 'hablar.st.queued'
  | 'hablar.st.waiting'
  | 'hablar.st.stuck'
  | 'hablar.st.aside'
  | 'hablar.st.landing'
  | 'hablar.st.landingChanged'
  | 'hablar.st.bounced'
  | 'hablar.st.bouncedRequest'
  | 'hablar.st.bouncedNote'
  | 'hablar.st.bouncedRequestNote'
  | 'hablar.st.done'
  | 'hablar.st.dropped'
  | 'hablar.st.yours'
  | 'hablar.st.yoursMerge'
  | 'hablar.st.yoursBack'
  | 'hablar.st.asks'
  | 'hablar.st.mentioned'
  | 'hablar.st.draft';

const BOUNCED_WORDS = {
  returned: 'hablar.st.bounced',
  request: 'hablar.st.bouncedRequest',
  note: 'hablar.st.bouncedNote',
  requestNote: 'hablar.st.bouncedRequestNote',
} as const satisfies Record<BounceCause, StateWord>;

const LANDING_WORDS = {
  changed: 'hablar.st.landingChanged',
  waits: 'hablar.st.waits',
  merging: 'hablar.st.merging',
  landing: 'hablar.st.landing',
} as const satisfies Record<LandingState, StateWord>;

export function chipOf(id: string, items: ReadonlyMap<string, Item>, now: number): Chip {
  const item = items.get(id);
  if (!item)
    return { id, look: null, title: '', agent: null, state: 'hablar.st.draft', asks: false };
  const look = lookOf(item, now);
  const asks = item.asks !== undefined && item.turn === 'human' && !item.waitingOn;
  // A set-aside item is not queued, an approved one is not done until it lands, and one an agent took
  // back after approving it says why it is on its step again (H2, field study 4).
  const waits = item.turn === 'agent' && !activeLease(item.lease, now);
  // Approved and not landed: one order for every surface (core/board/landing-state.ts).
  const landing = landingStateOf({
    landing: item.landing === true,
    changed: item.changedAfterApproval !== undefined,
    waits: item.landsAfter?.overlap === true,
    merging: item.merging !== undefined && look !== 'working',
  });
  const state: StateWord = asks
    ? 'hablar.st.asks'
    : look === 'yours'
      ? item.mergeRound
        ? item.mergeRound.files === null
          ? 'hablar.st.yoursBack'
          : 'hablar.st.yoursMerge'
        : 'hablar.st.yours'
      : waits && item.setAside
        ? 'hablar.st.aside'
        : landing
          ? LANDING_WORDS[landing]
          : item.bounced && look !== 'working'
            ? BOUNCED_WORDS[item.bounced.cause ?? 'returned']
            : (`hablar.st.${look}` as StateWord);
  return {
    id,
    look,
    title: item.title,
    agent: look === 'working' ? (activeLease(item.lease, now)?.holder ?? null) : null,
    state,
    asks,
    ...(state === 'hablar.st.waits' && item.landsAfter ? { first: item.landsAfter.first } : {}),
  };
}

// The branch of a turn: its links as chips, in the order the assistant linked them.
export function branchOf(turn: Turn, items: ReadonlyMap<string, Item>, now: number): Chip[] {
  return turn.links.map((id) => {
    const chip = chipOf(id, items, now);
    // An item the turn only mentions is no progress of it: «mencionado», unless it asks you something.
    return chip.look === null || turn.made.includes(id) || turn.acted.includes(id) || chip.asks
      ? chip
      : { ...chip, state: 'hablar.st.mentioned' as const, mention: true as const };
  });
}

// What a request came to (D-274c07): done only when every item made from it is done, «sin ítem»
// while nothing was made from it, else nothing to say (its items say how they stand). A consultation
// has none.
export type Outcome = 'done' | 'none' | 'open';

export function outcomeOf(turn: Turn, items: ReadonlyMap<string, Item>, now: number): Outcome {
  const made = [...turn.made, ...turn.acted].map((id) => chipOf(id, items, now));
  if (made.length === 0) return 'none';
  return made.every((chip) => chip.look === 'done') ? 'done' : 'open';
}

// The questions of agents (otea ask) that wait for the person on items this turn produced.
export function asksOf(turn: Turn, items: ReadonlyMap<string, Item>): Item[] {
  return turn.links.flatMap((id) => {
    const item = items.get(id);
    return item?.asks && item.turn === 'human' && !item.waitingOn ? [item] : [];
  });
}

export type Filter = 'all' | 'request' | 'consultation';

// A card of «Lo que salió»: a request with its items, or a consultation with its answer.
export type Card = {
  root: number;
  // Null: the assistant answered the turn and never said what it is; one tap on the card sets it.
  kind: MessageKind | null;
  title: string;
  at: string;
  // A consultation's one-line answer.
  answer: string | null;
  chips: Chip[];
  // Some item of it asks you something: «te pregunta».
  asks: boolean;
  // A request's outcome; null for the rest.
  outcome: Outcome | null;
  // A request you set yourself that nothing came out of yet: the assistant is taking it.
  taking: boolean;
  // A consultation (you corrected it from a request) whose items are still open: the card says
  // they are waiting for the assistant to set them aside.
  leftover: boolean;
};

const isOpenLook = (look: Look): boolean => look !== 'done' && look !== 'dropped';

export function titleOf(turn: Turn): string {
  // A turn the assistant began with a question: it is titled by that question, not by the person's
  // tap on one of its options («Sí, encárgalo»).
  const root = turn.messages[0];
  if (root && root.author !== 'person' && root.options.length > 0) {
    return quotedSnippet(splitQuestion(root.text).lead, 90);
  }
  const first = turn.person[0] ?? turn.messages[0];
  return first ? quotedSnippet(first.text, 90) : '';
}

// A turn the person began and the assistant answered, and never classified: ordinary talk it did
// not mark, or a request it forgot to. A turn still on its way (unanswered), a trace of a tap, one
// an assistant's question began are not this.
function isUnclassified(turn: Turn): boolean {
  const root = turn.messages[0];
  return (
    turn.kind === null &&
    turn.waits === null &&
    root?.author === 'person' &&
    root.choice === null &&
    turn.replies.length > 0
  );
}

function unclassifiedCard(turn: Turn, items: ReadonlyMap<string, Item>, now: number): Card {
  const reply = turn.replies[0];
  return {
    root: turn.root,
    kind: null,
    title: titleOf(turn),
    at: turn.at,
    answer: reply ? quotedSnippet(reply.text, 140) : null,
    chips: branchOf(turn, items, now),
    asks: false,
    outcome: null,
    taking: false,
    leftover: false,
  };
}

// A tap on one of the assistant's options (or words written on its question) is an answer, never a new
// request or consultation (D-9f3dd6). The person's message always begins a turn, so the tap did, and
// History listed it as a card of its own while the message it answered stayed unsorted. Here such a
// turn is folded into the turn of the message it answers: what came out of it (the kind the assistant
// gave it, the items it made) belongs to that turn's card; the assistant's own card or question that
// the person answered has no card unless the tap made items. Without that turn on the page (it is
// older than the page loaded) the tap has no card.
function withAnswersFolded(turns: readonly Turn[]): Turn[] {
  const rootOf = new Map<number, number>();
  for (const turn of turns) for (const message of turn.messages) rootOf.set(message.id, turn.root);
  const answerOf = (turn: Turn): number | null => {
    const first = turn.messages[0];
    if (first?.author !== 'person' || first.root !== turn.root) return null;
    if (first.choice === null || first.choice.about !== null || first.replyTo === null) return null;
    return first.replyTo;
  };
  const into = new Map<number, Turn[]>();
  const answers = new Set<number>();
  for (const turn of turns) {
    const asked = answerOf(turn);
    if (asked === null) continue;
    answers.add(turn.root);
    const parent = rootOf.get(asked);
    if (parent === undefined || parent === turn.root) continue;
    into.set(parent, [...(into.get(parent) ?? []), turn]);
  }
  const folded = new Map<number, Turn>();
  for (const turn of turns) {
    if (answers.has(turn.root)) continue;
    const taps = into.get(turn.root) ?? [];
    // What the tap made counts as the request when the message answered was the assistant's own: the
    // person said nothing else for the turn to be titled by.
    const own = turn.messages[0]?.author === 'person';
    const counted = taps.filter((tap) => own || tap.made.length > 0);
    if (counted.length === 0) {
      folded.set(turn.root, turn);
      continue;
    }
    const by = turn.kind === null ? counted.findLast((tap) => tap.kind !== null) : undefined;
    folded.set(turn.root, {
      ...turn,
      replies: [...turn.replies, ...counted.flatMap((tap) => tap.replies)],
      kind: turn.kind ?? by?.kind ?? null,
      kindBy: turn.kind === null ? (by?.kindBy ?? null) : turn.kindBy,
      links: [...new Set([...turn.links, ...counted.flatMap((tap) => tap.links)])],
      made: [...new Set([...turn.made, ...counted.flatMap((tap) => tap.made)])],
      acted: [...new Set([...turn.acted, ...counted.flatMap((tap) => tap.acted)])],
    });
  }
  return turns.flatMap((turn) => folded.get(turn.root) ?? []);
}

// A consultation is a question the person asked: a turn the assistant began with its own question and
// the person answered by a tap is none, whatever the assistant filed it as (D-2b77ae).
export function askedByPerson(turn: Turn): boolean {
  return turn.messages[0]?.author === 'person';
}

// The cards, newest first: every turn that is a request or a consultation and, for a request, has
// produced something (a request with nothing linked yet is still being worked out), unless it is
// one the person made themselves by correcting a consultation: that one stays in sight, saying the
// assistant is taking it.
export function cardsOf(
  turns: readonly Turn[],
  items: ReadonlyMap<string, Item>,
  now: number,
  filter: Filter = 'all',
): Card[] {
  const cards: Card[] = [];
  for (const turn of withAnswersFolded(turns)) {
    const { kind } = turn;
    if (kind === null) {
      if (filter === 'all' && isUnclassified(turn)) cards.push(unclassifiedCard(turn, items, now));
      continue;
    }
    if (filter !== 'all' && kind !== filter) continue;
    if (kind === 'consultation' && !askedByPerson(turn)) continue;
    const taking = kind === 'request' && turn.links.length === 0 && turn.kindBy === 'person';
    if (kind === 'request' && turn.links.length === 0 && !taking) continue;
    // What came out of a turn stays with it when the person corrects a request to a consultation:
    // those items exist, and the card says they are still there (`leftover`).
    const chips = branchOf(turn, items, now);
    // A consultation's answer is the last thing said to it (a notice of what the assistant did
    // comes before the answer, never after), and never a question it asks back.
    const reply = turn.replies.findLast((each) => each.options.length === 0) ?? turn.replies[0];
    cards.push({
      root: turn.root,
      kind,
      title: titleOf(turn),
      at: turn.at,
      answer: kind === 'consultation' && reply ? quotedSnippet(reply.text, 140) : null,
      chips,
      asks: chips.some((chip) => chip.asks),
      // A request that is being taken (nothing linked yet) says so; its outcome is for the others.
      outcome: kind === 'request' && !taking ? outcomeOf(turn, items, now) : null,
      taking,
      // Only after the person's own correction: items that stay open when they turn a request into
      // a consultation. A consultation the assistant sorted that way has nothing «left over».
      leftover:
        kind === 'consultation' &&
        turn.kindBy === 'person' &&
        chips.some((chip) => chip.look !== null && isOpenLook(chip.look)),
    });
  }
  return cards.reverse();
}

// What the thread is, row by row, in the order things were said. A turn groups what belongs
// together (the kind, the branch of items), never where it is drawn: a message stands where it was
// said, whatever it answers.
export type Row =
  | { type: 'person'; message: Message; turn: Turn }
  | {
      type: 'reply';
      message: Message;
      turn: Turn;
      // The first reply of its turn: it carries the turn's kind and its branch of items.
      head: boolean;
      // The older message it answers, when it is not the one right above it.
      answers: Message | null;
      // A question with options to tap: open until the person has replied to it.
      // `closed`: the assistant withdrew it, or what it asked was settled some other way.
      question: 'open' | 'answered' | 'closed' | null;
    }
  // What the person chose or answered: their own row.
  | { type: 'choice'; message: Message; turn: Turn; asked: Message | null };

export function rowsOf(messages: readonly Message[], turns: readonly Turn[]): Row[] {
  const byRoot = new Map(turns.map((turn) => [turn.root, turn]));
  const byId = new Map(messages.map((message) => [message.id, message]));
  const sorted = [...messages].sort((a, b) => a.id - b.id);
  return sorted.flatMap((message, index): Row[] => {
    const turn = byRoot.get(message.root);
    if (!turn) return [];
    if (message.choice !== null) {
      return [
        {
          type: 'choice',
          message,
          turn,
          asked: message.replyTo === null ? null : (byId.get(message.replyTo) ?? null),
        },
      ];
    }
    if (message.author === 'person') return [{ type: 'person', message, turn }];
    const above = sorted[index - 1];
    const answers =
      message.replyTo === null || above?.id === message.replyTo
        ? null
        : (byId.get(message.replyTo) ?? null);
    // Answered by a reply to this very question; anything else the person says leaves it open.
    const spoke = sorted.some((each) => each.author === 'person' && each.replyTo === message.id);
    return [
      {
        type: 'reply',
        message,
        turn,
        head: turn.replies[0]?.id === message.id,
        answers,
        question:
          message.options.length === 0
            ? null
            : spoke
              ? 'answered'
              : message.closed !== null
                ? 'closed'
                : 'open',
      },
    ];
  });
}

// How many of each kind the cards hold, for the filter's counts.
export function cardCounts(
  turns: readonly Turn[],
  items: ReadonlyMap<string, Item>,
  now: number,
): Record<Filter, number> {
  const all = cardsOf(turns, items, now);
  return {
    all: all.length,
    request: all.filter((card) => card.kind === 'request').length,
    consultation: all.filter((card) => card.kind === 'consultation').length,
  };
}

// The other kind: what one tap on the label turns a turn into.
export function otherKind(kind: MessageKind): MessageKind {
  return kind === 'request' ? 'consultation' : 'request';
}

// The turn a link points at: by the number of its message.
export function turnAt(
  turns: readonly Turn[],
  at: { turn?: number | undefined },
): Turn | undefined {
  const turn = at.turn;
  if (turn === undefined) return undefined;
  return turns.find((each) => each.root === turn || each.messages.some((m) => m.id === turn));
}

// Whether the assistant is away, and since when: what the banner says.
export function awayOf(assistant: AssistantStatus | null): { since: string | null } | null {
  return assistant?.state === 'offline' ? { since: assistant.since } : null;
}
