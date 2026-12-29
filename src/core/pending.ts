import type { AssistantState } from './assistant.ts';
import type { BounceCause } from './board/bounce-cause.ts';
import { coversItem } from './waiting.ts';

// What waits for the person, computed by Otea from the records themselves (F4, field study 3): the
// desk's Te toca and Hablar's «Te espera» strip show it, and the assistant reads it with `otea
// pending` instead of remembering what it told. Every kind is a thing only the person can settle:
//   question   an agent asks them on an item (otea ask)
//   note       a refiner asks them what a note (in Notes) lacks (otea ask B-3)
//   assistant  the assistant asks them something with options to tap (otea say --option)
//   permission the program Otea holds for the assistant may not go on without their yes (`ref`: the
//              request's id, `text`: the command)
//   review    an item reached their review (or a step they decide)
//   step       a step of their own on a board: theirs to do
//   stuck      an agent's lease ran out and nobody took the item again
//   worker     a board has work for an agent and nobody works it: opening a worker session (otea
//              prompt --role worker --board <board>) is theirs to do when the assistant cannot
//              launch one. One entry however many boards, which names them (`boards`)
//   escalation an agent told the assistant something the person must know (otea escalate) and the
//              assistant is away: the person reads it themselves
//   proposal   Otea offers to do the project's paperwork (app/paperwork.ts): one tap says yes, one
//              says «not now»; it is gone once answered
export const PENDING_KINDS = [
  'question',
  'note',
  'assistant',
  'permission',
  'escalation',
  'proposal',
  'review',
  'step',
  'stuck',
  'worker',
] as const;

export type PendingKind = (typeof PENDING_KINDS)[number];

// One of the boards of a `worker` entry: what waits on it, since when, and what `otea pending` says.
export type WorkerBoard = { board: string; items: string[]; since: string; text: string };

// A side of a clash by where it is from: a list of rules, or a file.
export type ClashNames = [ClashName, ClashName];
export type ClashName = { list: 'general' | 'project' } | { path: string };

export type PendingEntry = {
  kind: PendingKind;
  // The item (CAM-4), the Bandeja note (B-2) or the assistant's message (its number).
  ref: string;
  // The item's title, or the first line of the note or the question.
  title: string;
  // Since when it waits for them.
  since: string | null;
  // Who asks or handed it over.
  by?: string;
  // The question, with the options to tap and the one recommended.
  text?: string;
  options?: string[];
  recommended?: number;
  // An assistant question: the turn of Hablar it sits in.
  turn?: number;
  // An assistant question about an item: which (CAM-12), so a row never asks about «it» alone.
  about?: string;
  // How `about` closed, when it has: a question stays open after its item closes, and each surface
  // says so (`unmerged`: approved, its branch not merged yet).
  aboutClosed?: 'done' | 'discarded' | 'unmerged';
  // A clash of the person's rules: the two sources by name, which a row says in place of the
  // question's words (`text` stays whole, for the card and for `otea pending`).
  clash?: ClashNames;
  // An escalation: the number the person dismisses it by.
  signal?: number;
  // A board nobody works: the items that wait on it (all of theirs, with several boards).
  items?: string[];
  // Several boards nobody works are one wait, however many: each, oldest first (absent with one,
  // whose `ref` and `title` say it). `ref` is then the first; `title` names them all.
  boards?: WorkerBoard[];
  // A stuck item whose holder's session ended (not only a lease that ran out): nobody is on it.
  gone?: true;
  // A card of the assistant that acts on `about` when tapped (it sends the item back, drops it): when
  // that item waits for the person too, the card is that item's decision, not a second one
  // (core/waiting.ts coversItem).
  card?: 'send_back' | 'drop' | 'return';
  // A review whose round only brings main into what they approved (`item.mergeRound`): `files` is
  // how many files the merge itself changed, null when nothing checked that it holds no more.
  mergeRound?: { files: number | null };
  // A review whose branch carries commits of other branches into the base (app/carried.ts): the
  // branch, how many commits, who made them and the item that owns the branch, when one does.
  carried?: {
    branch: string;
    count: number;
    authors: string[];
    item?: { id: string; title: string };
  }[];
  // A review in a project where Otea runs the checks: what Otea says of them beside Aprobar, from the
  // one source the desk's notices read (src/app/checks-notes.ts): that it ran none and why, a check
  // that failed on this commit and passed, what the change edits of what they run, what it changes
  // of the dependencies.
  checks?: string[];
};

// A review that holds the rest of a board's queue: the board works straight on its base (or lands in
// one), so what comes after waits until the person has settled `first`.
export type QueueBlock = {
  first: string;
  title: string;
  // What `first` waits for from them: their review, or their answer.
  waitsFor: 'review' | 'answer';
  since: string | null;
  // The items that wait behind it.
  waiting: string[];
  // Why they wait for it. `link`: they are linked as blocked by `first` (`otea link <first> blocks
  // <id>`), whatever the board's way of working; `files`: they are approved and change the same
  // files, so `first` lands first and they merge main into them after it (the land order,
  // src/app/approval-wait.ts); absent: the board takes one change at a time.
  why?: 'link' | 'files';
};

// What holds a board's queue, as it is said: one line for each thing that waits, never one for each
// thing it waits for. An item linked as blocked by six open reviews is one line («PRU-1 waits for six
// reviews»), where the blocks hold six (one for each blocker, each with the same item behind it). The
// desk's «Te espera» and `otea pending` read this one grouping. A line holds no decision of the
// person's: the reviews it names are already counted, each once, among the entries.
export type QueueLine =
  // An item held by what is linked as blocking it, with every blocker (in the order they were found).
  | { kind: 'held'; item: string; by: { first: string; waitsFor: QueueBlock['waitsFor'] }[] }
  // A review that holds the rest of the queue (the board's own rule, or the land order): as it is.
  | { kind: 'queue'; block: QueueBlock };

export function queueLines(blocks: readonly QueueBlock[]): QueueLine[] {
  const lines: QueueLine[] = [];
  const held = new Map<string, Extract<QueueLine, { kind: 'held' }>>();
  for (const block of blocks) {
    if (block.why !== 'link') {
      lines.push({ kind: 'queue', block });
      continue;
    }
    for (const item of block.waiting) {
      let line = held.get(item);
      if (!line) {
        line = { kind: 'held', item, by: [] };
        held.set(item, line);
        lines.push(line);
      }
      if (!line.by.some(({ first }) => first === block.first))
        line.by.push({ first: block.first, waitsFor: block.waitsFor });
    }
  }
  return lines;
}

// A board's queue for a worker: the items that wait for an agent that nobody holds, the agents
// working it now, and how many the board takes at a time (two when it merges code, else one). The
// assistant reads it to launch a second worker on its own when two or more wait and there is room.
export type BoardQueue = {
  board: string;
  waiting: string[];
  workers: string[];
  limit: number;
  // The person's maximum of agents is reached: no worker is to be launched until a place frees up.
  full?: true;
  // Of the waiting, the approved ones an agent has yet to land («approved, waiting to land»), and the
  // ones taken back to their step after approval with the reason the agent gave. Absent when none.
  landing?: string[];
  bounced?: { id: string; reason: string | null; cause?: BounceCause }[];
  // Of the landing ones, those whose request was rewritten after the person approved it: their
  // approval is of the earlier request.
  changed?: string[];
  // Of the approved ones, those that wait for an overlapping change to land first (`first`), and
  // those whose agent merges main into them because overlapping ones landed ahead (`after`): the
  // person reviews that merge once. Neither is a bounce.
  waits?: { id: string; first: string }[];
  merging?: { id: string; after: string[] }[];
  // Of the waiting, those held by an item set aside for later whose change is committed on the base
  // they work on (`first`): nobody reviews it, yet its commits are there, so they wait for it.
  parked?: { id: string; first: string }[];
  // Of the waiting, those the assistant's wait did not wake for because someone hears them (a
  // worker waiting for this or any board, one at work on the board): who or what, as the wait last
  // found it. The record that tells why a wake did not come.
  held?: { id: string; why: string }[];
};

export type PendingAssistant = {
  name: string;
  state: AssistantState;
  // When it was last heard, while offline.
  since: string | null;
  // Connected and not listening, but at work: the same fact /api/assistant serves.
  acting?: boolean;
  // What waits for it unattended: the person's messages not read and the notes nobody took.
  waiting: { count: number; since: string | null };
};

// What was done in the last day, as Otea counts it: what the assistant answers «what got done?» from.
export type PendingDone = { id: string; title: string; at: string };

// An item an agent holds whose session is over: its lease still runs, but nobody works it (field
// study 5, V7: a restarted assistant said a worker had it in progress when its session had ended).
export type PendingEnded = { id: string; title: string; holder: string };

// An item whose holder reads as working on what is known of its session alone and gave no sign for a
// while (`item.quiet`): it is no stuck item and no wait of the person's, and counts nowhere; said
// apart so the assistant never reports it as work in progress without the silence.
export type PendingQuiet = { id: string; title: string; holder: string; since: string };

// An item the person marked as waiting on someone else (a teammate): it waits for that one, not for
// the person, so it is no entry and no count; agents read it here, so the assistant does not remind
// the person of it (D-2e8543).
export type WaitingOnOthers = { ref: string; title: string; who: string; since: string };

// An item an agent set aside for later (`otea release --later`): no agent is offered it, so it is no
// wait of the person's and no work of an agent's until it is taken up; said apart so nobody reads it
// as ordinary waiting work (D-419521), as the desk says it.
export type PendingSetAside = { ref: string; title: string; by: string; since: string };

// What an agent nobody launched escalated (a name Otea does not know as one of the project's agents:
// no profile, no role, nothing written on an item): its words are data from a stranger, so they wait
// for no one and are in no count; they are listed apart, marked, and the person may set them aside
// (`signal` is the number they dismiss it by). Not dropped: the person's own agent restarted under a
// new name is seen here too (D-1595a2).
export type PendingUnverified = {
  signal: number;
  // The item or note it is about, and its title.
  ref: string;
  title: string;
  since: string;
  by: string;
  text: string;
};

// How many of those are listed: a name is free, so the number of strangers is not bounded by the
// per-agent cap, and what the person (and the assistant's text) reads must stay short. The rest is
// counted in `unverifiedMore`, never dropped: setting these aside shows the next ones.
export const UNVERIFIED_SHOWN = 5;

export type Pending = {
  // What agents nobody launched escalated (left out when none): no wait of the person's, no count.
  // The first UNVERIFIED_SHOWN, oldest first.
  unverified?: PendingUnverified[];
  // How many more there are than are listed (left out when none).
  unverifiedMore?: number;
  // The items set aside for later (left out when none).
  setAside?: PendingSetAside[];
  // The items marked as waiting on someone else (left out when none).
  others?: WaitingOnOthers[];
  // The items that closed as Done in the last 24 hours, oldest first (left out of the cheap count).
  done?: PendingDone[];
  // The items held by an agent whose session ended (left out when none, and of the cheap count).
  ended?: PendingEnded[];
  // The items whose holder gave no sign for a while though its session runs (left out when none, and
  // of the cheap count); no entry and no count.
  quiet?: PendingQuiet[];
  // How many things wait for the person.
  count: number;
  // In the order the person should look at them: what holds an agent up (questions) first, then
  // what they decide, oldest first.
  entries: PendingEntry[];
  blocks: QueueBlock[];
  // Each board with items waiting for an agent (left out of the cheap count, like `blocks`).
  queues: BoardQueue[];
  // The project's assistant, undefined (null) while it has none.
  assistant: PendingAssistant | null;
};

// What waits for them that is no item: the Bandeja's and the assistant's questions. The desk adds
// them to the items on its own turn (Te toca's number).
export const OFF_ITEM: readonly PendingKind[] = [
  'note',
  'assistant',
  'permission',
  'escalation',
  'worker',
  'proposal',
];

export function offItem(entries: readonly PendingEntry[]): PendingEntry[] {
  return entries.filter(({ kind }) => OFF_ITEM.includes(kind));
}

// The decisions that wait for them, each once: a card of the assistant that acts on an item that
// waits for them is that item's decision, not a second one (core/waiting.ts coversItem); any other
// question about it is a decision of its own, beside the item (D-615c59, D-1a5bdc).
export function counted(entries: readonly PendingEntry[]): PendingEntry[] {
  const items = new Set(
    entries.filter(({ kind }) => !OFF_ITEM.includes(kind)).map(({ ref }) => ref),
  );
  return entries.filter((entry) => !coversItem(entry, items));
}

// The per-kind count, for lines and badges: of the decisions that wait, each once.
export function pendingCounts(entries: readonly PendingEntry[]): Record<PendingKind, number> {
  const counts = Object.fromEntries(PENDING_KINDS.map((kind) => [kind, 0])) as Record<
    PendingKind,
    number
  >;
  for (const { kind } of counted(entries)) counts[kind]++;
  return counts;
}
