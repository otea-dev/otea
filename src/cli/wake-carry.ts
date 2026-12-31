import { type AssistantWake, spokeThisSession } from '../app/assistant.ts';
import {
  conversationText,
  messagesText,
  type ReadCommit,
  readAsAssistant,
  unreadFromPerson,
} from '../app/conversation.ts';
import { type ItemView, showItem } from '../app/items.ts';
import { roundNotesOf } from '../app/notes.ts';
import { pendingText } from '../app/pending.ts';
import { progressPrinted } from '../app/progress.ts';
import type { Project } from '../app/project.ts';
import { projectLanguage } from '../app/project-language.ts';
import { readTopic, topicsAbout, withGaps } from '../app/topics.ts';
import type { Performer } from '../core/authority.ts';
import type { Message } from '../core/conversation.ts';
import { asksForDiagram } from '../core/diagram-asked.ts';
import { DRAWN_ANSWER_LINE } from '../core/diagram-guide.ts';
import type { Pending } from '../core/pending.ts';
import { findItem } from '../store/queries.ts';
import { formatItemState } from './item-state.ts';
import { itemWarnings } from './item-warnings.ts';

// What `otea wait --assistant` returns at a wake besides why it woke: what the assistant would ask
// for next. The person's new messages whole, as `otea conversation` gives them (read, with their
// topic, their files and the number to answer), and where each item the wake names stands, in a few
// lines (the state view of `otea show`, src/cli/item-state.ts).
//
// Nothing is lost for what it carries, and nothing is said before it is true. A message is looked at
// the way `conversation` reads it but marked read (and heard, and the items it names noted as read)
// only once its words are written out (`Output.after`): a wait killed or failing before that leaves
// it as it was, unread, and the next wait gives it whole as new; one killed after the words are out
// and before the mark gives it again, never less. A message read and not answered comes back whole as
// owed (assistantWake); one that does not fit is left unread and the next wait returns it; and a wake
// for a message that another wait of the assistant read meanwhile gives that message whole too. A kind
// the person changed is not read here: its own wake brings it, and `conversation` clears it. Anything
// that cannot be read leaves the wake as it was.

// The most characters of the person's new messages one wake gives (the first is always whole), and
// the most items whose state it adds, and how much of the page's size those may take before the rest
// are named for `otea show`.
export const WAKE_MESSAGE_CHARS = 6000;
export const WAKE_ITEMS = 3;
export const WAKE_STATE_CHARS = 5000;
const WAKE_EVENTS = 2;

// How much of the talk around a message the wake holds: the topics its words are about, the last turns
// of each (cut short), and the most of what waits for the person it lists.
const WAKE_TOPICS = 2;
const WAKE_TOPIC_TURNS = 3;
const WAKE_TURN_CHARS = 240;
const WAKE_PENDING_CHARS = 1800;

// What the wake of a message says it holds, so the assistant answers from it and reads nothing more
// but what is said below to be left out (agent-prompts.ts rule 2 says the same to the assistant).
export const WAKE_HOLDS =
  'This wake holds what you need to answer, read now: their whole new message(s), the last turns of the topic(s) they are about, the state of each item they name, and what waits for them. Answer from it: otea conversation, show and pending are not needed; read more only for what is listed as left out below.';

const ITEM_ID = /\b[A-Z][A-Z0-9]*-\d+\b/g;

// A test makes the process end at a named step of a wake, to look at what a kill leaves.
function crashPoint(step: string): void {
  if (process.env.OTEA_WAKE_CRASH === step) process.exit(97);
}

// ...and one after the words were written out, before anything says they were taken.
export const crashAfterWrite = (): void => crashPoint('printed');

// An item as its reader says it (its step and fields by name): `otea show`'s own reading.
export type View = (item: ItemView) => ItemView;

export type Carried = {
  text: string;
  // The items whose state the wake printed: what the assistant read of them.
  items: string[];
  // The messages it read (the person's new ones) and how many stay unread for the size limit.
  read?: { fresh: number[]; waiting: number };
  // What marks the messages it printed as read, once they are written out (commitRead).
  commit?: ReadCommit;
  // It listed what waits for the person itself: the wait's closing count line is not said again.
  listed?: boolean;
  // The person's messages given here to be answered (new, or owed), with the paths of their files.
  given?: { messages: Message[]; paths: ReadonlyMap<number, string> };
  // It could not be read: `text` is the bare wake, which is not enough to answer from.
  failed?: boolean;
  // Agents' words printed in the text, kept as written over MCP (Output.theirs).
  theirs?: readonly string[];
};

// The items a wake is about, in order, as many as exist.
export function itemsOf(project: Project, wake: AssistantWake, said: readonly string[]): string[] {
  const named =
    wake.kind === 'ready_for_review' || wake.kind === 'escalation'
      ? [wake.ref ?? '']
      : wake.kind === 'landed'
        ? (wake.items ?? [])
        : wake.kind === 'person_message'
          ? said.flatMap((text) => text.match(ITEM_ID) ?? [])
          : [];
  const known = named.flatMap((id) => {
    const item = findItem(project.db, id);
    return item === undefined ? [] : [item.id];
  });
  return [...new Set(known)];
}

// The state of each item named, and the command for the rest. The program Otea holds is given them
// shorter: its instructions say how to name one and how to read more.
export function stateLines(
  project: Project,
  cwd: string,
  performer: Performer,
  ids: readonly string[],
  me: string,
  view: View,
  talk: 'direct' | undefined,
): { lines: string[]; shown: string[]; left: string[]; theirs: string[] } {
  if (ids.length === 0) return { lines: [], shown: [], left: [], theirs: [] };
  // Over MCP the server is the agent's: its commands name no `--as`.
  const flag = performer.channel === 'mcp' ? '' : ` --as ${me}`;
  const blocks: string[] = [];
  const shown: string[] = [];
  // The holders' progress notes as printed, which leave over MCP as they were written.
  const theirs: string[] = [];
  let used = 0;
  for (const id of ids) {
    if (shown.length >= WAKE_ITEMS || (shown.length > 0 && used > WAKE_STATE_CHARS)) break;
    try {
      const item = showItem(project, id, performer);
      const block = formatItemState(view(item), itemWarnings(project, cwd, item), {
        events: WAKE_EVENTS,
        origin: false,
        notes: roundNotesOf(project, id),
      });
      blocks.push(block);
      shown.push(id);
      used += block.length;
      if (item.progress) theirs.push(progressPrinted(item.progress));
    } catch {
      // Not read now: said, never silent. `otea show` reads it.
      blocks.push(`${id}: its state could not be read here; otea show ${id}${flag}`);
    }
  }
  const left = ids.filter(
    (id) => !shown.includes(id) && !blocks.some((b) => b.startsWith(`${id}:`)),
  );
  return {
    lines: [
      talk === 'direct'
        ? 'Items named:'
        : 'Where the items named stand, read now (name one in your answer: say --links <id>):',
      blocks.join('\n\n'),
      ...(left.length === 0
        ? []
        : [`Left out for its size: ${left.map((id) => `otea show ${id}${flag}`).join(' ; ')}`]),
      ...(talk === 'direct' ? [] : [`The whole page of one: otea show <id> --full${flag}`]),
    ],
    shown,
    left,
    theirs,
  };
}

// Whether the words ask about what waits, what is pending, left or to do today (or in Spanish): then the
// wake lists it. Loose on purpose: a miss only costs the assistant one `otea pending`, which the wake says.
const ASKS_WHAT_WAITS =
  /\b(wait(?:s|ing)?|pending|outstanding|to-?do|left|open|today)\b|esper|pendient|por hacer|falta|queda|abiert|\bhoy\b/i;
export const asksWhatWaits = (text: string): boolean => ASKS_WHAT_WAITS.test(text);

// Whether the words ask how the work goes: then the direct way hands how each board stands. Loose too.
const ASKS_HOW_THINGS_GO =
  /\bhow(?:'s|s| is| are)? +(?:it|things|everything|the (?:work|project))\b|\b(?:status|progress|summary)\b|c[oó]mo (?:viene|va|van|vamos|anda|andamos|est[aá] todo)\b|en qu[eé] (?:anda|est[aá]|van|vamos)|avance|resumen|novedades/i;
export const asksHowThingsGo = (text: string): boolean => ASKS_HOW_THINGS_GO.test(text);

export function carryWake(
  project: Project,
  {
    cwd,
    me,
    performer,
    view,
    pending,
    talk,
  }: {
    cwd: string;
    me: string;
    performer: Performer;
    view: View;
    pending?: Pending;
    talk?: 'direct' | undefined;
  },
  wake: AssistantWake,
): Carried {
  // A topic's talk is named, not given.
  const leftTopic = (id: string, name?: string) =>
    `topic ${id}${name === undefined ? '' : ` «${name}»`}: otea conversation --topic ${id} --as ${me}`;
  crashPoint('taken');
  try {
    let lead = wake.text;
    let read: Carried['read'];
    let commit: ReadCommit | undefined;
    let said: string[] = [];
    const around: string[] = [];
    const topicItems: string[] = [];
    const left: string[] = [];
    let holds = false;
    let wholeList = false;
    // A message of the person's that waits, or one brought back as owed: a wake that names one that
    // is not there (a signal) is left as it was. A wake that came for a message another wait read
    // meanwhile (two waits of the assistant look at once) gives that message whole too, as owed: no
    // wait prints less than the message it woke for.
    const named = Number(wake.ref);
    const meanwhile =
      wake.kind === 'person_message' &&
      wake.owed === undefined &&
      Number.isInteger(named) &&
      unreadFromPerson(project) === 0
        ? named
        : undefined;
    const owed = wake.owed ?? meanwhile;
    let given: Carried['given'];
    // A held program is not sent to read the turn whose kind the person changed: it is given here,
    // and its news goes once these words are.
    if (talk === 'direct' && wake.kind === 'kind_changed' && Number.isInteger(named)) {
      const got = readAsAssistant(project, { agent: me, defer: true, include: [named] });
      commit = got.commit;
      const turn = got.messages.filter(({ root }) => root === named);
      lead = [wake.text, messagesText(turn, new Set(), got.paths, got.problems, got.contexts)].join(
        '\n',
      );
    }
    if (wake.kind === 'person_message' && (owed !== undefined || unreadFromPerson(project) > 0)) {
      const lean = spokeThisSession(project.db, me);
      const got = readAsAssistant(project, {
        agent: me,
        lean,
        budget: WAKE_MESSAGE_CHARS,
        kindNews: false,
        // Marked read only once the words are written out (Output.after).
        defer: true,
        ...(owed === undefined ? {} : { include: [owed] }),
      });
      crashPoint('read');
      read = { fresh: got.fresh, waiting: got.waiting };
      commit = got.commit;
      const own = new Set([...got.fresh, ...(owed === undefined ? [] : [owed])]);
      const mine = got.messages.filter(({ id, author }) => own.has(id) && author === 'person');
      given = { messages: mine, paths: got.paths };
      said = got.messages
        .filter(({ id }) => own.has(id))
        .flatMap(({ text, context }) => [text, ...(context?.items ?? [])]);
      const words = conversationText(me, got, Date.now(), undefined, { howTo: !lean });
      lead = wake.owed === undefined ? words : `${wake.text}\n${words}`;
      holds = true;
      // The talk around it: the last turns of the topics its words are about (or the latest topic,
      // for a short word that matches none), so `conversation --topic` is not needed to answer.
      const have = new Set(got.messages.map(({ id }) => id));
      const about = topicsAbout(project, { text: said.join('\n') }, WAKE_TOPICS);
      for (const topic of about.topics.slice(0, 1)) {
        try {
          const said = readTopic(project, topic.id, { limit: WAKE_TOPIC_TURNS + have.size });
          const turns = said.messages.filter(({ id }) => !have.has(id)).slice(-WAKE_TOPIC_TURNS);
          around.push(
            `Topic ${topic.id} «${topic.name}» (${about.latest ? 'the latest, in case it is what they mean' : 'their words are about it'}), its last turns before this:`,
            ...withGaps(
              turns,
              said.gaps,
              ({ id, author, text }) =>
                `  [${id}] ${author}: ${text.replace(/\s+/g, ' ').trim().slice(0, WAKE_TURN_CHARS)}`,
            ),
          );
          topicItems.push(
            ...topic.items
              .filter(({ state }) => state !== 'done' && state !== 'discarded')
              .map(({ id }) => id),
          );
        } catch {
          left.push(leftTopic(topic.id));
        }
      }
      // The other topics its words match are named, not read.
      for (const other of about.topics.slice(1)) left.push(leftTopic(other.id, other.name));
      // What waits for the person, counted now (the same list as otea pending, without the day's done),
      // for a message that asks about it: any other message gets the count at the foot of the wake, and
      // a request does not carry a list it does not use.
      if (pending !== undefined && pending.count > 0 && !asksWhatWaits(said.join('\n'))) {
        left.push(`what waits for them (the count is at the foot): otea pending --as ${me}`);
      } else if (pending !== undefined && pending.count > 0) {
        const listed = pendingText({ ...pending, done: [] }, projectLanguage(project));
        around.push(
          listed.length <= WAKE_PENDING_CHARS ? listed : `${listed.slice(0, WAKE_PENDING_CHARS)}…`,
        );
        if (listed.length > WAKE_PENDING_CHARS)
          left.push(`the rest of what waits: otea pending --as ${me}`);
        else wholeList = true;
      }
    }
    // Something best seen: that a drawing can be answered, and how.
    if (asksForDiagram(given?.messages.map(({ text }) => text) ?? []))
      around.push(DRAWN_ANSWER_LINE);
    const namedItems = itemsOf(project, wake, said);
    const states = stateLines(
      project,
      cwd,
      performer,
      [
        ...new Set([
          ...namedItems,
          ...topicItems.filter((id) => findItem(project.db, id) !== undefined),
        ]),
      ],
      me,
      view,
      talk,
    );
    left.push(...states.left.map((id) => `item ${id}: otea show ${id}`));
    if (read !== undefined && read.waiting > 0)
      left.push(`${read.waiting} more message(s): said above`);
    crashPoint('composed');
    return {
      text: [
        ...(holds ? [WAKE_HOLDS] : []),
        lead,
        ...around,
        ...states.lines,
        ...(holds
          ? [
              left.length === 0
                ? 'Left out of this wake: nothing.'
                : `Left out of this wake: ${left.join(' ; ')}`,
            ]
          : []),
      ].join('\n'),
      items: states.shown,
      ...(states.theirs.length === 0 ? {} : { theirs: states.theirs }),
      ...(read === undefined ? {} : { read }),
      ...(commit === undefined ? {} : { commit }),
      ...(wholeList ? { listed: true } : {}),
      ...(given === undefined ? {} : { given }),
    };
  } catch {
    // What could not be read stays as the wake had it: nothing is marked read that was not printed.
    // A review's notice says its state follows, so it says that here it does not.
    const text =
      wake.kind === 'ready_for_review' && wake.ref !== undefined
        ? `${wake.text}\n${wake.ref}: its state could not be read here; otea show ${wake.ref}`
        : wake.text;
    return { text, items: [], failed: true };
  }
}
