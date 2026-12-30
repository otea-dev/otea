import type { AnswerMode } from './board/questions.ts';
import type { EvidenceKind } from './evidence.ts';
import type { PictureMarks } from './marks.ts';
import { drawingLine } from './said-diagrams.ts';

// The conversation (0.8): the project's one chat between the person and its assistant, kept by
// Otea. The person posts only through the desk's authenticated routes; the assistant reads and
// answers with `otea conversation` and `otea say`. Messages are plain text (item ids stay as typed,
// nothing is rendered), each with its attachments, and the person's carry a delivery state.

// Who wrote it: the person (desk route only) or the project's assistant (otea say). `agent` is only
// in rows an older Otea kept from its side topics (an agent's recorded answer): nothing writes it.
export const MESSAGE_AUTHORS = ['person', 'assistant', 'agent'] as const;

export type MessageAuthor = (typeof MESSAGE_AUTHORS)[number];

// What a turn is, as the assistant classified it and the person may correct with one tap:
//   request       the person asked for work: the items and board drafts it produced are linked
//   consultation  the person asked a question: the question and the answer are kept
// A message with no kind is not classified (yet): ordinary talk.
export const MESSAGE_KINDS = ['request', 'consultation'] as const;

export type MessageKind = (typeof MESSAGE_KINDS)[number];

export function isMessageKind(value: unknown): value is MessageKind {
  return typeof value === 'string' && (MESSAGE_KINDS as readonly string[]).includes(value);
}

// Who set the kind: the assistant, or the person correcting it (which the assistant then keeps).
export type KindBy = 'assistant' | 'person';

// The person's messages are pending until the assistant read them.
export type Delivery = 'pending' | 'read';

export const MAX_MESSAGE_CHARS = 20_000;

// At most this many files come with one message, each within the evidence limit.
export const MAX_MESSAGE_FILES = 10;

export type MessageFile = {
  id: number;
  name: string;
  contentType: string;
  kind: EvidenceKind;
  size: number;
  sha256: string;
  // What the person marked on the picture (marks.ts).
  marks?: PictureMarks;
};

// How the person answered a question: tapped one of its options, wrote their own words, or left the
// decision to whoever asked (as an agent's question on an item is answered).
export type { AnswerMode };

// A message of the person's that is an answer to a question. `about` and `asked` are set when it
// only records an answer given to an agent's question on an item or a Bandeja entry (CAM-1, B-3): a
// trace in the thread, read at once, that wakes nobody; they are null when it answers a question
// of the assistant's own, which it wakes.
export type MessageChoice = {
  mode: AnswerMode;
  option: number | null;
  about: string | null;
  asked: string | null;
};

// What the person's tap on the first option of a question performs, as the person: the send-back or
// the discard of an item in their review, with the note the assistant drafted from their words (the
// person may edit it before they tap). The assistant never performs it, and nothing else takes an
// item out of their review (a relay never does).
// `round`: the round of the item's review when the card was asked: the tap is about that delivery.
// `to`: the name of the step it goes back to (a send-back) or the motive it is dropped with (a
// discard, empty when the board has none), which the desk says in its own words beside the first
// option (never the assistant's label). A `return` is the same for an item at a step of the person's
// own: their tap hands it back to an earlier agent step (`to`), with the note as the reason; the
// round is the one of that step.
// `rule`: a rule the assistant proposes, which only the person's tap adds; `rule_added`: its line
// saying it added one, which the page offers to undo (app/rules.ts).
export type MessageAsks = 'diagram_style' | 'rule' | 'rule_added' | 'rule_clash';

export const ACTION_KINDS = ['send_back', 'drop', 'return'] as const;
export type MessageAction = {
  kind: (typeof ACTION_KINDS)[number];
  item: string;
  note: string;
  round: number;
  to: string;
  // A discard on a board with motives: the one it goes with, by name.
  motive?: string;
};

// An option that already says «not needed»: the question offers to put itself away, in either
// language Otea speaks.
const NOT_NEEDED =
  /^\W*(?:no\s*[,.;:]\s*)?(?:(?:ya\s+)?no\s+(?:hace\s+falta|es\s+necesario)|(?:no\s+longer|not)\s+needed|no\s+need)\b/i;

// Whether the person may put a question of the assistant's away («Ya no hace falta»): not a card that
// acts on an item (its own tap decides), nor one that already offers it.
export function canPutAway(question: {
  card?: unknown;
  options?: readonly string[] | undefined;
}): boolean {
  return (
    !question.card &&
    (question.options?.length ?? 0) > 0 &&
    !question.options?.some((option) => NOT_NEEDED.test(option))
  );
}

// What the person was looking at when they wrote a message: data stored with it and shown to the
// assistant, never an instruction (nothing follows or executes it). `items` are item ids (the one in
// view, or the card of Triage), `board` a board's name, `filter` the words of the filter on it,
// `about` the part of the open item the words are about (a box of a diagram), as the page names it.
export const CONTEXT_VIEWS = ['item', 'board', 'toca', 'triage'] as const;
export type ContextView = (typeof CONTEXT_VIEWS)[number];
export type MessageContext = {
  view: ContextView;
  items?: string[];
  board?: string;
  filter?: string;
  about?: string;
};

export const MAX_CONTEXT_ITEMS = 8;
export const MAX_CONTEXT_ITEM_CHARS = 64;
export const MAX_CONTEXT_BOARD_CHARS = 120;
export const MAX_CONTEXT_FILTER_CHARS = 200;
export const MAX_CONTEXT_ABOUT_CHARS = 200;
export const MAX_CONTEXT_BYTES = 1024;

export type Message = {
  id: number;
  author: MessageAuthor;
  // The agent's name for the assistant and an agent; the person's own for the person.
  by: string;
  text: string;
  at: string;
  // The message it answers, when it answers one.
  replyTo: number | null;
  // A person's message answered by one reply together with later ones (handed to the assistant in
  // one turn): that reply's number. It waits for no answer of its own.
  answeredWith?: number;
  // The person stopped the turn. On the assistant's message: it is what had been written, its
  // words as they came. On the person's: nothing had been written, and it waits for no answer.
  stopped?: true;
  // The turn it belongs to: the person's message that began it (an assistant message is in the turn
  // of the one it answers; one that answers nothing begins its own). The kind and the links are the
  // turn's, shown on each of its messages.
  root: number;
  kind: MessageKind | null;
  kindBy: KindBy | null;
  // The items (and the Pedidos of board drafts) the turn produced.
  links: string[];
  // Those of `links` that were made from the turn (create --from-message, or created after it began):
  // the others are only mentioned by it, and say nothing of whether the turn's request is done.
  made: string[];
  attachments: MessageFile[];
  // The person's messages only (null for the others): pending until the assistant read it.
  delivery: Delivery | null;
  readAt: string | null;
  // A question of the assistant's with 2 to 4 options to tap (and the one it recommends), and the
  // person's answer to one (or to an agent's, as a trace).
  options: string[];
  recommended: number | null;
  // What the first option does when the person taps it, when the question carries an action.
  action: MessageAction | null;
  // The assistant's message that Otea could not tie to the session noted for it (the desk marks it).
  unverified: boolean;
  // ...because the check timed out (a slow machine), not because another session was found: the
  // desk says it could not check, never that the message is a stranger's.
  unchecked?: boolean;
  // The numbers (from 1) of the options that need the person's own words: tapping one opens the
  // text box instead of answering at once.
  optionText: number[];
  // A question whose answers Otea drew: how the person likes their diagrams (four pictures).
  asks?: MessageAsks;
  // A question that stopped being asked: withdrawn by the assistant, or settled by what the person
  // did (it sent the item back, the turn became an item). It no longer waits for them.
  closed: { at: string; why: string } | null;
  choice: MessageChoice | null;
  // The person's messages only: when the assistant's wait returned it, before it read it.
  heardAt: string | null;
  // The turn's kind was changed by the person and the assistant has not read that yet.
  kindNews: boolean;
  // The person's messages only: what they were looking at when they wrote it (null for the others,
  // and for a message sent with none).
  context: MessageContext | null;
  // The topics its turn stands in (core/topics.ts: t12), and the message it cites, when it cites one.
  topics: string[];
  cites: number | null;
  // The message it cites was taken back (Deshacer): its words stay and say so.
  citesGone: boolean;
};

// What the assistant reads after a message of a turn the person stopped, wherever it is printed.
export const STOPPED_MARK = '(stopped by the person)';

// The first line of a message, shortened: what lists, wake-ups and backlinks quote. A message with
// a drawing says so in `word` (the reader's language), never its source.
export function messageSnippet(text: string, max = 100, word = 'diagram'): string {
  const line = drawingLine(text, word) ?? (text.trim().split(/\r?\n/)[0] ?? '').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
}

// The item or draft's side of a link: the turn it came from.
export type FromMessage = {
  id: number;
  at: string;
  author: MessageAuthor;
  kind: MessageKind | null;
  snippet: string;
  // How many files the person sent in this turn (their photo of the problem), when any: they are
  // attached to the item as evidence.
  files?: number;
  // What the person wrote in this turn, as typed (cut past a limit), when a worker is given it: it
  // may not read the conversation.
  words?: string;
};
