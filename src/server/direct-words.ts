import type { AssistantWake } from '../app/assistant.ts';
import { hasOwnBoards } from '../app/boards.ts';
import {
  choiceHeads,
  fileLine,
  openQuestionsBefore,
  type ReadCommit,
  readAsAssistant,
  unreadFromPerson,
} from '../app/conversation.ts';
import { guideIndex } from '../app/guide.ts';
import { viewingText } from '../app/message-context.ts';
import { liveBoardOf } from '../app/next.ts';
import { lineOf, pendingOf, pendingText } from '../app/pending.ts';
import type { Project } from '../app/project.ts';
import { projectLanguage } from '../app/project-language.ts';
import { assistantRules } from '../app/rules.ts';
import { readTopic, readTopics, shortList, topicNotes, topicsAbout } from '../app/topics.ts';
import { readable } from '../cli/item-readable.ts';
import {
  asksHowThingsGo,
  asksWhatWaits,
  itemsOf,
  stateLines,
  WAKE_MESSAGE_CHARS,
} from '../cli/wake-carry.ts';
import { noBoardFitsLine } from '../core/agent-prompts.ts';
import { boardBrief } from '../core/board/next.ts';
import { type Message, STOPPED_MARK } from '../core/conversation.ts';
import { asksForDiagram } from '../core/diagram-asked.ts';
import { DRAWN_ANSWER_LINE } from '../core/diagram-guide.ts';
import type { Pending } from '../core/pending.ts';
import { clockText } from '../core/time.ts';
import { selectMessage, selectMessages } from '../store/conversation.ts';
import { selectTurnRows } from '../store/topics.ts';
import { howItStands, mayAlreadyDo } from './how-it-stands.ts';

// What a person's message is handed as to the program Otea holds: their words first, as typed, then
// only what is new for that session. Its own memory has the past, and its instructions say the rest.

// What the session in course has had. A new one begins with nothing.
export type SessionMemory = {
  // It has had its first turn, the only one that carries the talk from before it.
  past: boolean;
  // The messages it was handed or wrote.
  seen: Set<number>;
  // The topics as last told.
  topics?: string | undefined;
  // It has had the whole list of what waits, the first thing a new session is handed with its turn.
  listed: boolean;
  // The person's rules as last told ('' for none).
  rules?: string | undefined;
};

export const newSession = (): SessionMemory => ({ past: false, seen: new Set(), listed: false });

// What a turn adds to that memory once it is handed.
export type Told = { seen: number[]; topics?: string | undefined; rules: string };

// The person's rules, for a session that has not had them as they stand now: all of them, or none
// left. With no rule, nothing is said.
export function rulesToTell(
  project: Project,
  had: string | undefined,
): { lines: string[]; rules: string } {
  const rules = assistantRules(project);
  if (rules === (had ?? '')) return { lines: [], rules };
  if (rules === '')
    return { lines: ['I have no saved rules now: the ones you had no longer apply.'], rules };
  return {
    lines: [...(had ? ['My rules changed; these replace what you had.'] : []), rules],
    rules,
  };
}

const PAST_MESSAGES = 20;
const PAST_CHARS = 3000;
const PAST_MESSAGE_CHARS = 600;
const TOPIC_TURNS = 3;
const TOPIC_TURN_CHARS = 240;
const PENDING_CHARS = 1800;
const FIRST_PENDING_CHARS = 4000;
const BOARDS_CHARS = 1600;
const BOARD_ABOUT_CHARS = 200;

const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

// The person's boards and how an item is added to each, so that a request asks for none of it.
function boardLines(project: Project): string[] {
  if (!hasOwnBoards(project)) return [];
  // The rule about a request that fits none of them was said only by the first greeting.
  const lines = [
    'Boards (`otea board <name>` has the steps of each). A request that fits none of them is not created on one: say so, offer a board that does and wait for the answer.',
  ];
  let size = 0;
  for (const { name } of guideIndex(project)) {
    const live = liveBoardOf(project, name);
    if (live === undefined) continue;
    const { about, add } = boardBrief(live.def);
    const block = [`${name}: ${cut(about, BOARD_ABOUT_CHARS)}`, ...add];
    size += block.join('\n').length;
    // One that does not fit is still named.
    lines.push(...(size > BOARDS_CHARS ? [`${name}: \`otea board ${name}\``] : block));
  }
  return lines.length === 1 ? [] : lines;
}

// All that waits, as `otea pending` says it, and the boards, for a session that has had none of it:
// so it runs nothing to begin. `read` names each item and escalation whose own line it was given, the only ones
// a read is recorded for (app/assistant.ts, settleAssistantTold).
export function firstPending(project: Project, name: string): { text: string; read: string[] } {
  const pending = pendingOf(project, undefined, { held: true });
  const whole = pendingText(pending, projectLanguage(project), 'direct');
  const fits = whole.length <= FIRST_PENDING_CHARS;
  const text = fits
    ? whole
    : `${whole.slice(0, whole.lastIndexOf('\n', FIRST_PENDING_CHARS))}\n(Cut here: \`otea pending --as ${name}\` lists the rest.)`;
  const read = pending.entries.flatMap((entry) => {
    const { kind, ref, signal } = entry;
    // Its own line: an item may have more than one, and the cut may fall between them.
    if (!text.includes(`\n  ${lineOf(entry)}`)) return [];
    return kind === 'escalation' && signal !== undefined ? [ref, `esc:${signal}`] : [ref];
  });
  // What is done is one line near the end: given whole, or cut off.
  const done = fits ? (pending.done ?? []).map(({ id }) => id) : [];
  return {
    text: [text, ...boardLines(project)].join('\n'),
    read: [...new Set([...read, ...done])],
  };
}

// The talk before a new session, both sides, the latest that fit: said to be earlier.
export function pastText(
  project: Project,
  before: (message: Message) => boolean,
): { text: string[]; seen: number[] } {
  const lines: string[] = [];
  const seen: number[] = [];
  let size = 0;
  const { messages } = selectMessages(project.db, { limit: PAST_MESSAGES });
  for (const message of messages.filter(before).reverse()) {
    const who =
      message.author === 'person' ? 'me' : message.author === 'assistant' ? 'you' : message.by;
    const mark = message.stopped ? ` ${STOPPED_MARK}` : '';
    const line = `[${message.id}] ${who}: ${cut(message.text.trim(), PAST_MESSAGE_CHARS)}${mark}`;
    if (size + line.length > PAST_CHARS) break;
    size += line.length;
    lines.unshift(line);
    seen.push(message.id);
  }
  return { text: lines.length === 0 ? [] : ['Earlier, before this session:', ...lines], seen };
}

// The topics by number and name: what says whether the list changed.
const topicsNow = (project: Project) =>
  readTopics(project)
    .topics.map(({ id, name }) => `${id} ${name}`)
    .sort()
    .join('\n');

export type DirectMessage = {
  text: string;
  answers: number[];
  messages: Message[];
  paths: ReadonlyMap<number, string>;
  commit: ReadCommit | undefined;
  items: string[];
  told: Told;
};

// The turn for a person's message, or none when there is nothing to read.
export function directMessage(
  project: Project,
  {
    name,
    wake,
    pending,
    session,
    first: all,
  }: {
    name: string;
    wake: AssistantWake;
    pending: Pending;
    session: SessionMemory;
    // The whole list of what waits, for a session that has not had it.
    first?: string | undefined;
  },
): DirectMessage | undefined {
  // As the by-hand wait: a message another look read meanwhile is given whole all the same.
  const named = Number(wake.ref);
  const meanwhile =
    wake.owed === undefined && Number.isInteger(named) && unreadFromPerson(project) === 0;
  const owed = wake.owed ?? (meanwhile ? named : undefined);
  const got = readAsAssistant(project, {
    agent: name,
    budget: WAKE_MESSAGE_CHARS,
    // A kind the person changed has its own wake.
    kindNews: false,
    // Marked read once the answer is kept.
    defer: true,
    ...(owed === undefined ? {} : { include: [owed] }),
  });
  const own = new Set([...got.fresh, ...(owed === undefined ? [] : [owed])]);
  const mine = got.messages.filter(({ id, author }) => own.has(id) && author === 'person');
  const [first] = mine;
  if (first === undefined) return undefined;

  const seen = new Set([...session.seen, ...mine.map(({ id }) => id)]);
  const past = session.past ? { text: [], seen: [] } : pastText(project, ({ id }) => id < first.id);
  for (const id of past.seen) seen.add(id);

  const sent = ({ id, at }: Message) => `[${id}] ${clockText(Date.parse(at))}`;
  const words =
    mine.length === 1
      ? first.text
      : mine.map((message) => `${sent(message)}\n${message.text}`).join('\n\n');

  const notes = topicNotes(project, mine, undefined, seen);
  const about = mine.map((message) => {
    const cited = message.replyTo === null ? undefined : selectMessage(project.db, message.replyTo);
    return [
      ...(wake.owed === message.id
        ? [`[${message.id}] was read before and has no answer yet.`]
        : []),
      ...(cited === undefined ? [] : [`reply to [${cited.id}]`]),
      ...choiceHeads(message),
      ...(message.context === null ? [] : [viewingText(project, message.context)]),
      ...(notes.has(message.id) ? [notes.get(message.id) as string] : []),
      // Only the indent goes: the end of a note on the picture is the person's.
      ...message.attachments.map((file) => fileLine(file, got.paths, got.problems).trimStart()),
    ];
  });
  const head =
    mine.length === 1
      ? [`Message [${first.id}], sent ${clockText(Date.parse(first.at))}`, ...(about[0] ?? [])]
      : mine.flatMap(({ id }, at) => {
          const lines = about[at] ?? [];
          return lines.length === 0 ? [] : [`About [${id}]:`, ...lines];
        });

  const said = mine.flatMap(({ text, context }) => [text, ...(context?.items ?? [])]);
  const states = stateLines(
    project,
    project.root,
    { actor: { kind: 'agent', name }, channel: 'cli' },
    itemsOf(project, wake, said),
    name,
    (item) => readable(project, item),
    'direct',
  );

  // A topic their words are about that the message is not in yet: its last turns, once.
  const around: string[] = [];
  const unplaced = mine.every(({ root }) => selectTurnRows(project.db, root).length === 0);
  const [match] = unplaced
    ? topicsAbout(project, { text: said.join('\n') }, 1).topics
    : [undefined];
  if (match !== undefined) {
    const turns = readTopic(project, match.id, { limit: TOPIC_TURNS + mine.length })
      .messages.filter(({ id }) => !seen.has(id))
      .slice(-TOPIC_TURNS);
    if (turns.length > 0) {
      around.push(`Topic ${match.id} «${match.name}», which may be it, has:`);
      for (const turn of turns) {
        const line = turn.text.replace(/\s+/g, ' ').trim();
        around.push(`  [${turn.id}] ${turn.author}: ${cut(line, TOPIC_TURN_CHARS)}`);
        seen.add(turn.id);
      }
    }
  }

  const topics = topicsNow(project);
  const list =
    topics === '' || topics === session.topics
      ? []
      : [
          shortList(
            project,
            { text: said.join('\n'), items: mine.flatMap(({ context }) => context?.items ?? []) },
            undefined,
            { heading: 'Topics:', none: '' },
          ),
        ];

  const asked = said.join('\n');
  const already = mayAlreadyDo(project, asked, states.shown);
  // Read only when asked: `pending` comes without what was done, which every turn would pay for.
  const stands = asksHowThingsGo(asked) ? howItStands(project) : [];
  const waits: string[] = [];
  if (all !== undefined) waits.push(all);
  else if (pending.count > 0) {
    waits.push(`${pending.count} ${pending.count === 1 ? 'thing waits' : 'things wait'} for me.`);
    if (asksWhatWaits(asked) || stands.length > 0) {
      const listed = pendingText({ ...pending, done: [] }, projectLanguage(project), 'direct');
      waits.push(cut(listed, PENDING_CHARS));
    }
  }

  // What the wait by hand is told with each message, in this way's words.
  const links = mine.flatMap(({ context }) => context?.items ?? []);
  const typed = [...new Set(mine.flatMap(({ id }) => openQuestionsBefore(project, id, links)))];
  const left = typed.map(
    (id) =>
      `Your question in message ${id} still waits for me: if what I wrote answers it, take it back: otea say --withdraw ${id} --as ${name}`,
  );

  const rules = rulesToTell(project, session.rules);

  return {
    text: [
      words,
      '',
      '--- Otea ---',
      noBoardFitsLine(false),
      ...left,
      ...head,
      ...(asksForDiagram(mine.map(({ text }) => text)) ? [DRAWN_ANSWER_LINE] : []),
      ...states.lines,
      ...already,
      ...around,
      ...list,
      ...stands,
      ...waits,
      ...rules.lines,
      ...(got.waiting > 0
        ? [`${got.waiting} more from me did not fit here: they come in your next turn.`]
        : []),
      ...past.text,
    ].join('\n'),
    answers: mine.map(({ id }) => id).sort((a, b) => a - b),
    messages: mine,
    paths: got.paths,
    commit: got.commit,
    items: states.shown,
    told: { seen: [...seen], topics, rules: rules.rules },
  };
}
