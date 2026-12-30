import { THERE_FOR_MS } from '../agent-status.ts';
import type { Actor } from '../item.ts';
import { oneLine } from '../quote.ts';
import { timeText } from '../time.ts';

// An agent's question to the person (otea ask): asking hands the turn to the person without moving
// the item (the step, its round and the lease stay as they are); the person's answer hands it back
// to the agent, which reads it in next and show, as a send-back note, in the same round. A question
// is open while unanswered in the round of the step it was asked in. The thread is the item's
// question_asked and question_answered events; this module reads it and writes what agents read of
// it, in English, as the rest of what agents read (core/board/next.ts). Doubts never go in the
// person's notes thread (core/board/notes.ts): that one is the person's, and changes no turn.

export const QUESTION_ASKED = 'question_asked';
export const QUESTION_ANSWERED = 'question_answered';
// The person took back a tap on an option (Deshacer): it names the answer event it undoes
// (`undoes`), so readers drop the pair and the question is open again.
export const QUESTION_UNANSWERED = 'question_unanswered';

// How a question was answered: one of the options the agent gave (`option`, its 1-based number, and
// `text` its words), the person's own words, or the person leaving the decision to the agent
// (`text` is then 'delegated'). `dismissed` is only for a question of the assistant's: the person put
// it away (`text` is then 'no longer needed').
export type AnswerMode = 'option' | 'text' | 'delegated' | 'dismissed';

export const DELEGATED = 'delegated';
export const DISMISSED = 'no longer needed';

// What an item's drop says of why, when the person's tap on an option that drops it was the reason.
export const droppedOnAnswer = {
  en: "Dropped on the person's answer",
  es: 'Descartado con la respuesta de la persona',
};

// `via`: the agent that noted an answer the person gave in the chat (otea answer).
export type QuestionAnswer = {
  text: string;
  at: string;
  by: string;
  // Whose act recorded it: only a person's answer is a decision of theirs.
  byKind?: 'human' | 'agent' | 'otea';
  via?: string;
  mode: AnswerMode;
  option?: number;
};

// A question and the moment it was asked in: the step (by id and by name then) and its round.
// `options`: what the agent offers to pick with one tap (2 to 4), `recommended` the 1-based number
// of the one it would choose; a question with none is answered in words only.
export type ItemQuestion = {
  question: number;
  text: string;
  at: string;
  by: string;
  step: string;
  stepName: string;
  round: number;
  options?: string[];
  recommended?: number;
  // The numbers (from 1) of the options that need the person's own words: tapping one opens the
  // text box instead of answering at once (ask --option-text).
  optionText?: number[];
  // The numbers (from 1) of the options that drop the item: the person's tap on one is their own
  // discard, done in the same step that records the answer (ask --drop-option); `motive` is the
  // board's motive it goes with, by name, on a board that drops with one.
  drops?: number[];
  motive?: string;
  // The numbers (from 1) of the options that set the item aside for later: the person's tap on one
  // is their own words, and sets it aside in the same step that records the answer
  // (ask --later-option).
  later?: number[];
  // The agent the project's assistant asked it for, on an item that agent holds: the question is
  // the assistant's (`by`), the item stays the holder's, and the holder reads the answer.
  for?: string;
  // Said by the assistant of a question for a holder: that holder's worker came back and is not
  // working on the item any more (ask --returned). Its answer is then not held for the long time
  // a worker in a long step is given (app/answer-unread.ts).
  returned?: boolean;
  answer?: QuestionAnswer;
};

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;
export const MAX_OPTION_LENGTH = 120;

// The options an agent offers, trimmed, or what is wrong with them: a count outside 2 to 4, an
// empty or long one, a repeat, a recommendation that is no option's number (or one with no options).
export function checkOptions(
  options: readonly string[] | undefined,
  recommended: number | undefined,
): { options: string[]; recommended?: number } | { problem: string } {
  // An option is one line: control and format characters and line breaks become one space, so it
  // cannot break the layout of what next and show print, nor of a notice.
  const given = (options ?? []).map(oneLine);
  if (given.length === 0)
    return recommended === undefined
      ? { options: [] }
      : { problem: 'a recommendation needs options to point at: give 2 to 4 --option' };
  if (given.length < MIN_OPTIONS || given.length > MAX_OPTIONS)
    return { problem: `give ${MIN_OPTIONS} to ${MAX_OPTIONS} options, not ${given.length}` };
  if (given.some((option) => option === '')) return { problem: 'an option is empty' };
  const long = given.find((option) => option.length > MAX_OPTION_LENGTH);
  if (long !== undefined)
    return {
      problem: `an option is over ${MAX_OPTION_LENGTH} characters ("${long.slice(0, 20)}…"): make it short`,
    };
  const keys = given.map((option) => option.toLowerCase());
  if (new Set(keys).size !== keys.length) return { problem: 'two options are the same' };
  if (recommended === undefined) return { options: given };
  if (!Number.isInteger(recommended) || recommended < 1 || recommended > given.length)
    return { problem: `the recommendation is a number from 1 to ${given.length}` };
  return { options: given, recommended };
}

export type QuestionEvent = {
  id?: number;
  type: string;
  actor: Actor;
  at: string;
  data: Record<string, unknown>;
};

// The events as they stand once the moves the person took back are gone, as the item's history
// reads them (core/board/history.ts withoutUndone): a move and its undo (which names it by id) are
// dropped, and with them every question asked or answered between them, in a round that never
// happened. Needs the events' ids: an undo among events without them is no history to read, so it
// fails loudly rather than leaving a question open or closed by a move that was undone.
function liveEvents(events: readonly QuestionEvent[]): readonly QuestionEvent[] {
  const spans: Array<[number, number]> = [];
  for (const { id, data } of events) {
    if (typeof data.undoes !== 'number') continue;
    if (id === undefined) throw new Error('an undo event without its id cannot be read');
    spans.push([data.undoes, id]);
  }
  if (spans.length === 0) return events;
  return events.filter(({ id, type }) => {
    if (id === undefined) throw new Error('an event without its id cannot be read next to an undo');
    return !spans.some(
      ([from, to]) =>
        id === from || id === to || (id > from && id < to && type.startsWith('question_')),
    );
  });
}

// The options a question was asked with, as its event kept them.
function optionsOf(
  data: Record<string, unknown>,
): Pick<ItemQuestion, 'options' | 'recommended' | 'optionText' | 'drops' | 'motive' | 'later'> {
  const options = Array.isArray(data.options)
    ? data.options.filter((option): option is string => typeof option === 'string')
    : [];
  if (options.length === 0) return {};
  const { recommended } = data;
  const numbers = (value: unknown): number[] =>
    Array.isArray(value) ? value.filter((n): n is number => typeof n === 'number') : [];
  const words = numbers(data.optionText);
  const drops = numbers(data.drops);
  const later = numbers(data.later);
  return {
    options,
    ...(typeof recommended === 'number' ? { recommended } : {}),
    ...(words.length === 0 ? {} : { optionText: words }),
    ...(drops.length === 0 ? {} : { drops }),
    ...(drops.length > 0 && typeof data.motive === 'string' ? { motive: data.motive } : {}),
    ...(later.length === 0 ? {} : { later }),
  };
}

// The item's questions, oldest first, each with its answer once there is one.
export function questionsOf(all: readonly QuestionEvent[]): ItemQuestion[] {
  const events = liveEvents(all);
  const out = new Map<number, ItemQuestion>();
  for (const { type, actor, at, data } of events) {
    if (typeof data.question !== 'number') continue;
    if (type === QUESTION_ASKED) {
      out.set(data.question, {
        question: data.question,
        text: String(data.text ?? ''),
        at,
        by: actor.name,
        step: String(data.step ?? ''),
        stepName: String(data.stepName ?? data.step ?? ''),
        round: typeof data.round === 'number' ? data.round : 1,
        ...(typeof data.for === 'string' && data.for !== '' ? { for: data.for } : {}),
        ...(data.returned === true ? { returned: true } : {}),
        ...optionsOf(data),
      });
    } else if (type === QUESTION_ANSWERED) {
      const asked = out.get(data.question);
      if (!asked || asked.answer) continue;
      const mode = data.mode === 'option' || data.mode === 'delegated' ? data.mode : 'text';
      asked.answer = {
        text: String(data.text ?? ''),
        at,
        by: actor.name,
        byKind: actor.kind,
        mode,
        ...(mode === 'option' && typeof data.option === 'number' ? { option: data.option } : {}),
        ...(typeof data.via === 'string' ? { via: data.via } : {}),
      };
    }
  }
  return [...out.values()];
}

// The person's decisions on an item: each question they answered, with their answer as the event
// kept it (the option they tapped and their words, or leaving it to the agent), oldest first. Read
// from the answer events alone and only from an act of the person's own: nothing an agent writes on
// the item (a field, a note, a handoff) is ever shown as their decision.
export function decisionsOf(events: readonly QuestionEvent[]): ItemQuestion[] {
  return questionsOf(events).filter(({ answer }) => answer?.byKind === 'human');
}

// What otea show says of them, so an agent reads what the person decided as they gave it.
export function decisionLines(events: readonly QuestionEvent[]): string[] {
  const decided = decisionsOf(events);
  if (decided.length === 0) return [];
  const lines = decided.flatMap(({ text, answer }) => {
    if (!answer) return [];
    const what =
      answer.mode === 'delegated'
        ? 'left it to the agent'
        : answer.mode === 'option'
          ? `chose option ${answer.option ?? ''}, ${oneLine(answer.text)}`
          : `in their words, ${oneLine(answer.text)}`;
    // An answer an agent noted from the chat is the agent's record of what they said there, never
    // «the person chose»: it says who noted it.
    const said =
      answer.via === undefined
        ? `the person ${what}`
        : `noted by ${answer.via} from the chat (not given on the desk), the person's answer: ${what}`;
    return [`  "${oneLine(text)}": ${said} (${timeText(answer.at)})`];
  });
  return ["The person's answers, as given (one an agent noted from the chat says so):", ...lines];
}

// The question an item's events leave open (oldest first): asked, not answered, and the item not
// moved since. A move ends the round it was asked in, and with it the question.
export function openQuestion(all: readonly QuestionEvent[]): ItemQuestion | undefined {
  const events = liveEvents(all);
  let open: number | undefined;
  for (const { type, data } of events) {
    if (type === 'transitioned') open = undefined;
    else if (type === QUESTION_ASKED && typeof data.question === 'number') open = data.question;
    else if (type === QUESTION_ANSWERED && data.question === open) open = undefined;
  }
  if (open === undefined) return undefined;
  return questionsOf(events).find(({ question }) => question === open);
}

// The text quoted: its first line opens the quote, later lines indented under it.
function quoted(head: string, text: string, indent: string): string[] {
  const [first = '', ...rest] = text.trim().split(/\r?\n/);
  const lines = [`${head}"${first}`, ...rest.map((line) => `${indent}${line}`)];
  lines[lines.length - 1] += '"';
  return lines;
}

const WAKE = 'otea wait --turn agent wakes you when they answer';

// What otea ask --wait says of the question while it waits for the answer in the same command.
export function askedWaitText(id: string): string {
  return `Asked the person on ${id}; the turn is theirs until they answer. If they answer in the chat instead, put their words on it: otea answer ${id} "<their words>".`;
}

// What otea ask says once the question is asked.
export function askedText(id: string): string {
  return `Asked the person on ${id}: the turn is theirs until they answer; the step, round and lease stay as they are. They answer it in Otea (on the item page or the phone); if they answer in the chat instead, put their words on it: otea answer ${id} "<their words>". ${WAKE}; read it then: otea show ${id}`;
}

// What otea answer says once the person's answer from the chat is on the question. `asker`: the
// agent that asked, when another agent noted the answer, and whether its session ended: the item
// then waits for whoever claims it (P3C-R3-11).
export function chatAnswerText(id: string, asker?: { name: string; gone: boolean }): string {
  const noted = `Noted the person's answer on ${id}, as given in the chat.`;
  if (asker?.gone)
    return `${noted} ${asker.name}, which asked, is gone (its session ended): claim it to carry on: otea claim ${id}; then address it and hand off as the step says.`;
  if (asker)
    return `${noted} It goes back to ${asker.name}, which asked, in the same round; its wait wakes it.`;
  return `${noted} The turn is yours again in the same round: address it, then hand off as the step says.`;
}

// What next and show say of an item whose question waits for the person.
export function waitingAnswerText(question: ItemQuestion, me?: string): string[] {
  const who = question.by === me ? 'your' : `${question.by}'s`;
  const forWhom =
    question.for === undefined
      ? ''
      : question.for === me
        ? ' (asked for you)'
        : ` (asked for ${question.for})`;
  return [
    ...quoted(`Waiting for the person to answer ${who} question${forWhom}: `, question.text, '  '),
    ...optionsLine(question),
    `  The turn is theirs: do not hand it off yet; ${WAKE}.`,
  ];
}

// The options of a question that waits, numbered as the person sees them.
function optionsLine(question: ItemQuestion): string[] {
  const { options, recommended } = question;
  if (options === undefined) return [];
  const list = options.map(
    (option, i) => `${i + 1}. ${option}${recommended === i + 1 ? ' (recommended)' : ''}`,
  );
  return [`  Options: ${list.join(' · ')}`];
}

// What the agent reads of the person's answer: the option they chose, their own words, or the
// decision left to it, with the option it recommended when it gave one.
export function answerLines(question: ItemQuestion, answer: QuestionAnswer): string[] {
  if (answer.mode === 'delegated') {
    const { options, recommended } = question;
    const pick = recommended === undefined ? undefined : options?.[recommended - 1];
    return [
      pick === undefined
        ? 'The person left the decision to you (you recommended nothing): decide it yourself and say what you chose in your handoff.'
        : `The person left the decision to you: go with your recommendation, option ${recommended} "${pick}", unless you know better, and say what you chose in your handoff.`,
    ];
  }
  if (answer.mode === 'option')
    return quoted(`The person chose option ${answer.option ?? ''}: `, answer.text, '  ');
  const head =
    question.options === undefined
      ? 'The person answered: '
      : 'The person answered in their own words: ';
  return quoted(head, answer.text, '  ');
}

// next's and show's block for the round's answered questions, in the order they were asked (a
// conversation reads forward): each question and the person's answer, which the agent addresses as
// a send-back note.
export function answersBlock(questions: readonly ItemQuestion[], me?: string): string[] {
  return questions.flatMap((question) => {
    const { text, by, answer } = question;
    if (!answer) return [];
    const who = by === me ? 'You' : by;
    const head =
      question.for === undefined
        ? `${who} asked the person: `
        : question.for === me
          ? `${who} asked the person for you: `
          : `${who} asked the person for ${question.for}: `;
    return [
      '',
      ...quoted(head, text, '  '),
      ...answerLines(question, answer),
      `  ${timeText(answer.at)}; address it in this round.`,
    ];
  });
}

// What otea wait says when an answer wakes it.
export function waitAnswerText(id: string): string {
  return `${id}: the person answered your question. Read it: otea show ${id}`;
}

// How long Otea waited for an answer nobody read, as the event that freed the item recorded it:
// `minute` (the asker ran no command in the minute after the answer), `long` (none in the long time
// of an asker that may be at a long step), `delivered` (its wait returned the answer to it, and it
// gave no sign for the long time after) or `old` (the answer was given before Otea watched it, and
// there was no sign of the asker for the long time).
export type UnreadHow = 'minute' | 'long' | 'delivered' | 'old';

// How it was, read from the data of the `released` event Otea wrote (one that predates `how` says
// only what it recorded then).
export function unreadHowOf(data: Record<string, unknown>): UnreadHow {
  if (data.old === true) return 'old';
  if (data.delivered === true) return 'delivered';
  return data.long === true ? 'long' : 'minute';
}

// What was known when the item was given back, said of `who` (the asker's name, or «you» to the
// asker itself; `whom` is the pronoun of the answer's reaching it). Never that it did not read it:
// a delivered answer was read by whoever ran the wait, and one given before Otea watched is not
// known to have been read or not.
export function unreadClause(how: UnreadHow, who: string, whom: string): string {
  const long = `${THERE_FOR_MS / 60_000} minutes`;
  if (how === 'delivered')
    return `${who} gave no sign for ${long} after the answer reached ${whom}`;
  if (how === 'old') return `there was no sign of ${who} for ${long}`;
  if (how === 'long') return `${who} ran no command for ${long} after the answer`;
  return `${who} ran no command in the minute after the answer`;
}

// The same, to an asker that came back to an item Otea freed for its answer: the item is in the
// queue, nobody has taken it, and it is free for the asker to take again.
export function waitAnswerFreeText(id: string, how: UnreadHow = 'minute'): string {
  return `${id}: the person answered your question. Otea gave the item back to the queue (${unreadClause(how, 'you', 'you')}); nobody has taken it yet, so it is free: take it again with otea claim ${id}, then read the answer: otea show ${id}`;
}

// What otea ask says when the project's assistant asked on an item another agent holds: it asked
// for that holder and took nothing. `returned`: it said the holder's worker came back and is gone.
export function askedForText(id: string, holder: string, returned = false): string {
  const long = `${THERE_FOR_MS / 60_000} minutes`;
  const rest = returned
    ? `You said its worker came back and is not working on it any more: if ${holder} runs no command in the minute after the person answers, Otea puts the item back in the queue and whoever takes it reads the question and the answer.`
    : `If ${holder} gives no sign for ${long} after the person answers, Otea puts the item back in the queue and whoever takes it reads the question and the answer; a worker in a long step is never taken from sooner. If its worker came back and is gone, ask with --returned and it is a minute.`;
  return `Asked the person on ${id} for ${holder}, which holds it: the turn is theirs until they answer; the lease, the step and the round stay ${holder}'s, and the assistant took nothing. ${holder} is told at its next command and reads the answer with otea wait --turn agent or otea show ${id}. ${rest}`;
}

// Whether a handoff's words ask the person something: how an agent asked before otea ask, kept only
// to read old events that way.
export function legacyAsks(reason: string | undefined): boolean {
  return (reason ?? '').trim().endsWith('?');
}
