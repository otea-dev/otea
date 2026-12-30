import { readFileSync } from 'node:fs';
import { type AssistantWake, ackAssistantReturns, settleAssistantTold } from '../app/assistant.ts';
import { type ReadCommit, sayAsAssistant } from '../app/conversation.ts';
import { pendingOf } from '../app/pending.ts';
import type { Project } from '../app/project.ts';
import { rulesToTell } from '../app/rules.ts';
import { readable } from '../cli/item-readable.ts';
import { carryWake } from '../cli/wake-carry.ts';
import { MAX_MESSAGE_CHARS, type Message } from '../core/conversation.ts';
import type { Picture } from '../harness/types.ts';
import {
  selectCardAfter,
  selectMessage,
  setAnsweredWith,
  setStopped,
} from '../store/conversation.ts';
import { findItem } from '../store/queries.ts';
import {
  type DirectMessage,
  directMessage,
  firstPending,
  pastText,
  type SessionMemory,
  type Told,
} from './direct-words.ts';
import { type OteaLines, splitAnswer } from './otea-lines.ts';

// What the held program is handed for one wake, and how what it writes back is recorded. Both use
// the same reading and the same record as the CLI's wait and say (cli/wake-carry.ts,
// app/conversation.ts).

const PICTURE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_PICTURES = 5;
const MAX_PICTURE_BYTES = 5 * 1024 * 1024;

export type Turn = {
  wake: AssistantWake;
  text: string;
  pictures: Picture[];
  // The person's messages it answers.
  answers: number[];
  // Marked read once the answer is kept, never before: a turn that fails leaves them.
  commit?: ReadCommit | undefined;
  // The items whose state it was given.
  items: string[];
  // What of the whole list of what waits it was given, when this turn carries it.
  read: string[];
  // What the session has had once this is handed.
  told: Told;
};

// The pictures the person sent, for the harness to see; every file is also named by its path.
function picturesOf(messages: readonly Message[], paths: ReadonlyMap<number, string>): Picture[] {
  const pictures: Picture[] = [];
  for (const file of messages.flatMap(({ attachments }) => attachments)) {
    const path = paths.get(file.id);
    if (
      path === undefined ||
      !PICTURE_TYPES.has(file.contentType) ||
      file.size > MAX_PICTURE_BYTES ||
      pictures.length >= MAX_PICTURES
    )
      continue;
    try {
      pictures.push({ type: file.contentType, data: readFileSync(path) });
    } catch {
      // Named by its path in the words: the agent may still open it.
    }
  }
  return pictures;
}

const DONE_TWICE =
  'Some of it may already be done: look before you act, and do nothing twice. Nothing you wrote then was kept.';

// Said of what woke a turn that was let go for the person's message, as it is handed again.
const CUT_AGAIN = `Otea cut your turn on this so that the person’s message went first. ${DONE_TWICE}`;

const UNFINISHED = `Your last turn on this failed before it ended. ${DONE_TWICE}`;

// A turn the program began by itself has no wake of Otea's to hand again.
export const OWN_AGAIN = `Otea cut a turn you began on your own so that the person’s message went first. Go on with what it was about, if anything is left to say or do. ${DONE_TWICE}`;

// The turn for a wake, or none when its message could not be read (it stays unread, for later).
export function composeTurn(
  project: Project,
  {
    name,
    wake,
    dropped = [],
    session,
    again = false,
    wentFirst = false,
    unfinished = false,
  }: {
    name: string;
    wake: AssistantWake;
    dropped?: readonly string[];
    session: SessionMemory;
    // Its turn was let go before and it is handed again.
    again?: boolean;
    // A turn was let go so that this message went first.
    wentFirst?: boolean;
    // The turn before failed after it had done something (a session begun after an idle hour).
    unfinished?: boolean;
  },
): Turn | undefined {
  const pending = pendingOf(project, undefined, { blocks: false });
  const unkept =
    dropped.length > 0
      ? [`In your last answer these could not be done and were dropped: ${dropped.join(' · ')}`]
      : [];
  const first = session.listed ? undefined : firstPending(project, name);
  const read = first?.read ?? [];
  if (wake.kind === 'person_message') {
    let message: DirectMessage | undefined;
    try {
      message = directMessage(project, { name, wake, pending, session, first: first?.text });
    } catch {
      return undefined;
    }
    if (message === undefined) return undefined;
    const { text, messages, paths, answers, commit, items, told } = message;
    const paused = wentFirst
      ? ['Otea cut your turn so that this went first; what it was about comes to you again after.']
      : [];
    return {
      wake,
      text: [text, ...paused, ...(unfinished ? [UNFINISHED] : []), ...unkept].join('\n'),
      pictures: picturesOf(messages, paths),
      answers,
      commit,
      items,
      read,
      told,
    };
  }
  const carried = carryWake(
    project,
    {
      cwd: project.root,
      me: name,
      performer: { actor: { kind: 'agent', name }, channel: 'cli' },
      view: (item) => readable(project, item),
      pending,
      talk: 'direct',
    },
    wake,
  );
  if (carried.failed && wake.kind === 'kind_changed') return undefined;
  const past = session.past
    ? { text: [], seen: [] }
    : pastText(project, ({ delivery }) => delivery !== 'pending');
  const rules = rulesToTell(project, session.rules);
  return {
    wake,
    text: [
      ...(again ? [CUT_AGAIN] : []),
      ...(unfinished ? [UNFINISHED] : []),
      carried.text,
      ...(first !== undefined
        ? [first.text]
        : pending.count > 0
          ? [
              `${pending.count} ${pending.count === 1 ? 'thing waits' : 'things wait'} for me (otea pending lists them).`,
            ]
          : []),
      ...rules.lines,
      ...unkept,
      ...past.text,
    ].join('\n'),
    pictures: [],
    answers: wake.kind === 'kind_changed' ? [Number(wake.ref)] : [],
    commit: carried.commit,
    items: carried.items,
    read,
    told: { seen: past.seen, topics: session.topics, rules: rules.stamp },
  };
}

export type Answer = {
  name: string;
  wake: AssistantWake;
  answers: readonly number[];
  // All it wrote in the turn, the lines for Otea included.
  text: string;
  // Said before a command and followed by nothing: kept, unless a card it posted takes its place.
  aside?: string | undefined;
  stopped: boolean;
  // The last message there was when the turn began: what it posted since is of this turn.
  after: number;
};

export type Recorded = {
  // The message kept, or none.
  message: number | null;
  // It wrote nothing to a message of the person's: a failure, to be said.
  silent: boolean;
  // What it asked for and could not be done, to tell it in its next turn.
  dropped: string[];
  // `aside` is in the words kept.
  aside?: true;
  // The items it asked to have an agent started for (`@otea start`).
  start?: string[];
};

const answered = (message: Message | undefined): boolean =>
  message === undefined || message.links.length > 0;

export function recordAnswer(
  project: Project,
  { name, wake, answers, text, aside, stopped, after }: Answer,
): Recorded {
  const { shown: words, lines } = splitAnswer(text);
  const dropped = [...lines.dropped];
  const person = wake.kind === 'person_message';
  const refs = wake.ref === undefined ? [] : [wake.ref];
  // A bare line is the items linked, which the links path reports; a named one is reported here.
  const named = lines.start?.filter((id) => {
    if (findItem(project.db, id) !== undefined) return true;
    dropped.push(`@otea start ${id} (no such item)`);
    return false;
  });
  const asked = lines.start?.length === 0 ? lines.links : named;
  const start = asked === undefined || asked.length === 0 ? {} : { start: asked };
  // A card it posted while it ran, with no words of its own, is its answer.
  const card = words === '' && person ? selectCardAfter(project.db, after) : undefined;
  if (card !== undefined) {
    setAnsweredWith(project.db, answers, card);
    ackAssistantReturns(project.db, name, undefined, refs);
    return { message: card, silent: false, dropped, ...start };
  }
  const shown = [words, aside].filter(Boolean).join('\n\n');
  if (shown === '' || (lines.nothing && !person)) {
    // Nothing kept. One the person stopped before a word is done with: theirs are marked so.
    if (stopped) setStopped(project.db, answers);
    // Else a message the person waits on is only done when what it made answers it.
    const silent =
      !stopped && person && !answers.every((id) => answered(selectMessage(project.db, id)));
    // It read what woke it and chose to say nothing; an escalation stays open for the person.
    if (!silent && !person) ackAssistantReturns(project.db, name);
    return { message: null, silent, dropped, ...(silent ? {} : start) };
  }
  const said = record(project, name, shown, lines, answers, dropped);
  if (stopped) setStopped(project.db, [said.id]);
  if (answers.length > 1) setAnsweredWith(project.db, answers.slice(0, -1), said.id);
  ackAssistantReturns(project.db, name, undefined, [...said.links, ...refs]);
  settleAssistantTold(project.db, name, said.links);
  return { message: said.id, silent: false, dropped, ...start, ...(aside ? { aside: true } : {}) };
}

function record(
  project: Project,
  agent: string,
  words: string,
  lines: OteaLines,
  answers: readonly number[],
  dropped: string[],
): { id: number; links: string[] } {
  const long = words.length > MAX_MESSAGE_CHARS;
  const text = long ? `${words.slice(0, MAX_MESSAGE_CHARS - 1)}…` : words;
  if (long) dropped.push(`what your answer had past ${MAX_MESSAGE_CHARS} characters`);
  const replyTo = answers.at(-1);
  const links = lines.links.filter((id) => {
    if (findItem(project.db, id) !== undefined) return true;
    dropped.push(`@otea links ${id} (no such item)`);
    return false;
  });
  const options = lines.options.length >= 2 && lines.options.length <= 4 ? lines.options : [];
  if (lines.options.length > 0 && options.length === 0)
    dropped.push('@otea option (a question takes 2 to 4 options)');
  const plain = { agent, text, ...(replyTo === undefined ? {} : { replyTo }) };
  try {
    const said = sayAsAssistant(project, {
      ...plain,
      ...(lines.kind === undefined || replyTo === undefined ? {} : { kind: lines.kind }),
      links,
      topics: lines.topics,
      newTopics: lines.newTopics,
      ...(options.length === 0 ? {} : { options, recommended: 1 }),
    });
    dropped.push(...said.warnings);
    return { id: said.message.id, links };
  } catch (error) {
    // What the lines asked for was refused: the words are the answer all the same.
    dropped.push(error instanceof Error ? error.message : String(error));
    return { id: sayAsAssistant(project, plain).message.id, links: [] };
  }
}
