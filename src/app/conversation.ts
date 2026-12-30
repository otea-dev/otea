import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { noBoardFitsLine } from '../core/agent-prompts.ts';
import type { AssistantView, AssistantWaiting } from '../core/assistant.ts';
import type { Performer } from '../core/authority.ts';
import { bandejaRef } from '../core/bandeja.ts';
import { checkOptions, DELEGATED, DISMISSED } from '../core/board/questions.ts';
import type { Lang } from '../core/board/templates.ts';
import {
  type AnswerMode,
  CONTEXT_VIEWS,
  canPutAway,
  type FromMessage,
  MAX_CONTEXT_ABOUT_CHARS,
  MAX_CONTEXT_BOARD_CHARS,
  MAX_CONTEXT_BYTES,
  MAX_CONTEXT_FILTER_CHARS,
  MAX_CONTEXT_ITEM_CHARS,
  MAX_CONTEXT_ITEMS,
  MAX_MESSAGE_CHARS,
  MAX_MESSAGE_FILES,
  type Message,
  type MessageAction,
  type MessageAsks,
  type MessageAuthor,
  type MessageContext,
  type MessageFile,
  type MessageKind,
  messageSnippet,
  STOPPED_MARK,
} from '../core/conversation.ts';
import { STYLE_OPTIONS } from '../core/diagram-look.ts';
import { OteaError } from '../core/errors.ts';
import { evidenceTypeOf, MAX_EVIDENCE_BYTES, MAX_EVIDENCE_MB } from '../core/evidence.ts';
import type { Actor } from '../core/item.ts';
import { markLines, type PictureMarks } from '../core/marks.ts';
import { checkMarks } from '../core/marks-check.ts';
import { plainLine, quoteAgent } from '../core/quote.ts';
import { drawingWord } from '../core/said-diagrams.ts';
import { clockText, timeText } from '../core/time.ts';
import type { NoteCode } from '../core/topics.ts';
import { selectRenewals, selectTakeovers } from '../store/assistant.ts';
import { selectEntryOfItem, selectOrders } from '../store/bandeja.ts';
import {
  clearKindNews,
  closeQuestions,
  countPending,
  deleteMessage,
  insertAttachment,
  insertLink,
  insertMessage,
  isAnswered,
  itemsMadeFrom,
  markRead,
  markUnansweredTold,
  messageOfClientKey,
  type NewFile,
  type Page,
  selectAnswerOf,
  selectDefaultTurn,
  selectKindNews,
  selectLastAssistantBefore,
  selectLastTraceOf,
  selectLatestUnanswered,
  selectMessage,
  selectMessages,
  selectOpenQuestions,
  selectPending,
  selectRootKind,
  selectTurn,
  selectTurnsOfItem,
  setKind,
} from '../store/conversation.ts';
import { joinTransaction, transaction } from '../store/database.ts';
import { unfree } from '../store/disk.ts';
import { findItem, listCollections, selectEvents, selectEvidence } from '../store/queries.ts';
import { addAssistantSource, requireAssistant } from './assistant.ts';
import { assistantView } from './assistant-waiting.ts';
import type { Context } from './context.ts';
import {
  COPY_PROBLEM,
  evidenceFile,
  namedReadCopy,
  placeFile,
  readEvidence,
  recordEvidence,
  refuseChanged,
  storeAttached,
} from './evidence.ts';
import { DiskFile, type FileContent, sha256Of } from './file-content.ts';
import { type Clock, requireItem, requireWritableItem, systemClock } from './items.ts';
import { viewingText } from './message-context.ts';
import type { Project } from './project.ts';
import { projectLanguage, storedProjectLang } from './project-language.ts';
import {
  type Gap,
  placeAssistantTopics,
  placeByItem,
  placePersonTurn,
  readTopic,
  shortList,
  type TopicSaid,
  topicNotes,
  topicsOfTurn,
  withGaps,
} from './topics.ts';

// The conversation between the person and the project's assistant (core/conversation.ts).
//
// Who may write what is decided here, not by the callers: a message of the person's is made only by
// postPersonMessage, which only the desk's authenticated routes call (server/server.ts); the
// assistant's by sayAsAssistant, which refuses anyone who is not the declared assistant. No command
// of the command line or of MCP makes a person's message, so an agent can never post as the person.

// A file already read: its name and its bytes (what the desk's form and `otea say --file` hand in).
// `marks`: what the person marked on a picture, as their request said it (only the desk's and the
// phone's carry it; core/marks.ts checks it).
export type MessageFileInput = { filename: string; bytes: FileContent; marks?: unknown };

// How many messages one look at the conversation gives, unless it asks for fewer.
export const PAGE_SIZE = 50;

// What the assistant reads before the first message it has not read: the talk it answers into.
export const CONTEXT_SIZE = 5;

function invalid(message: string): never {
  throw new OteaError('invalid_fields', message);
}

function checkedText(text: string, files: readonly MessageFileInput[]): string {
  const trimmed = text.trim();
  if (trimmed === '' && files.length === 0) invalid('A message needs some text or a file');
  if (trimmed.length > MAX_MESSAGE_CHARS) {
    invalid(
      `A message takes at most ${MAX_MESSAGE_CHARS} characters; put the rest in a file (--file)`,
    );
  }
  return trimmed;
}

// The most a name to show keeps; longer is cut, its extension kept.
const MAX_NAME = 200;

function cutName(name: string): string {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : '';
  return `${name.slice(0, MAX_NAME - extension.length - 1)}…${extension}`;
}

function checkedFiles(files: readonly MessageFileInput[]): MessageFileInput[] {
  if (files.length > MAX_MESSAGE_FILES) invalid(`Send at most ${MAX_MESSAGE_FILES} files`);
  return files.map(({ filename, bytes, marks }) => {
    // The name to show: as it came, its folder dropped, a lone space or a very long one made fit.
    // The path an agent opens is made safe apart from it (core/evidence.ts safeFileName).
    const shown = basename(filename.replaceAll('\\', '/')).trim();
    if (shown === '.' || shown === '..') invalid('Each file needs a name');
    const name = shown === '' ? 'file' : shown.length > MAX_NAME ? cutName(shown) : shown;
    if (bytes.length > MAX_EVIDENCE_BYTES) {
      throw new OteaError(
        'evidence_too_large',
        `${name} is over the ${MAX_EVIDENCE_MB} MB evidence limit`,
      );
    }
    return { filename: name, bytes, ...(marks === undefined ? {} : { marks }) };
  });
}

// The files, stored once by hash under evidence/ (as the items' evidence is), and their rows.
// `marks`: each file's, checked (checkMarks).
function keepFiles(
  project: Project,
  messageId: number,
  files: readonly MessageFileInput[],
  marks: readonly (PictureMarks | undefined)[] = [],
): void {
  for (const [at, { filename, bytes }] of files.entries()) {
    const sha256 = sha256Of(bytes);
    storeAttached(project, sha256, bytes);
    unfree(project.db, sha256);
    const { kind, contentType } = evidenceTypeOf(filename);
    const file: NewFile = { name: filename, contentType, kind, size: bytes.length, sha256 };
    const marked = marks[at];
    insertAttachment(project.db, messageId, marked ? { ...file, marks: marked } : file);
  }
}

// Runs `say` with the files on the agent's disk that `otea say --file` names, each within the same
// limit as evidence; what was not stored of their copies goes after it.
export function withFilesAt<T>(
  dataDir: string,
  paths: readonly string[],
  say: (files: MessageFileInput[]) => T,
): T {
  const staged: DiskFile[] = [];
  try {
    return say(
      paths.map((path) => {
        const bytes = readEvidence(dataDir, path);
        staged.push(bytes);
        return { filename: basename(path), bytes };
      }),
    );
  } finally {
    for (const file of staged) file.discard();
  }
}

export function requireMessage(ctx: Context, id: number): Message {
  const message = selectMessage(ctx.db, id);
  if (!message) throw new OteaError('not_found', `Message ${id} not found`);
  return message;
}

// A message id as a person or an agent writes it: 12, #12 or m12.
export function messageIdOf(text: string): number {
  const id = Number(text.trim().replace(/^(#|m(sg)?-?)/i, ''));
  if (!Number.isInteger(id) || id < 1) {
    throw new OteaError(
      'invalid_fields',
      `Not a message number: ${text}. Pass the number, such as 12`,
    );
  }
  return id;
}

export type PostInput = {
  text: string;
  files?: MessageFileInput[];
  // The message it answers or follows up.
  replyTo?: number;
  // A phone that sends again what it never heard back about gets the first message, not a second.
  // The key counts per `scope` (the device, or the desk's session); the same key with another
  // message is refused, not answered with the first.
  clientKey?: { scope: string; key: string };
  // The person's name as the desk shows it.
  by?: string;
  // What they were looking at, as the desk sent it: checked here (checkedContext), never trusted.
  context?: unknown;
  // The open topic it is written in (t12): the person's word, final against the assistant's later say.
  topic?: string;
  // The earlier message it cites: the assistant reads the words, who said them and when, and the
  // turn stands where the cited one stands unless the person said a topic.
  cites?: number;
};

const CONTEXT_KEYS = ['view', 'items', 'board', 'filter', 'about'];

// What the person was looking at when they wrote, checked against this project: the shape, the
// sizes, and that every item and the board exist (an unknown one is refused, not dropped). It is
// data: stored and shown to the assistant, never followed.
export function checkedContext(project: Project, raw: unknown): MessageContext | undefined {
  if (raw === undefined || raw === null) return undefined;
  const refuse = (why: string): never => invalid(`Not sent: the context ${why}`);
  if (typeof raw !== 'object' || Array.isArray(raw)) return refuse('must be an object');
  if (Buffer.byteLength(JSON.stringify(raw)) > MAX_CONTEXT_BYTES) {
    return refuse(`takes at most ${MAX_CONTEXT_BYTES} bytes`);
  }
  const given = raw as Record<string, unknown>;
  const unknown = Object.keys(given).find((key) => !CONTEXT_KEYS.includes(key));
  if (unknown !== undefined)
    return refuse(`has no "${unknown}" (it takes view, items, board, filter, about)`);
  const view = CONTEXT_VIEWS.find((each) => each === given.view);
  if (view === undefined) return refuse(`view must be one of ${CONTEXT_VIEWS.join(', ')}`);
  const context: MessageContext = { view };
  if (given.items !== undefined) {
    const { items } = given;
    if (!Array.isArray(items) || items.some((id) => typeof id !== 'string')) {
      return refuse('items must be a list of item ids');
    }
    if (items.length > MAX_CONTEXT_ITEMS) return refuse(`takes at most ${MAX_CONTEXT_ITEMS} items`);
    context.items = (items as string[]).map((id) => {
      if (id.length === 0 || id.length > MAX_CONTEXT_ITEM_CHARS) {
        return refuse(`item ids take 1 to ${MAX_CONTEXT_ITEM_CHARS} characters`);
      }
      const item = findItem(project.db, id) ?? findItem(project.db, id.toUpperCase());
      return item === undefined ? refuse(`names an item that does not exist: ${id}`) : item.id;
    });
  }
  if (given.board !== undefined) {
    const { board } = given;
    if (typeof board !== 'string' || board.length === 0 || board.length > MAX_CONTEXT_BOARD_CHARS) {
      return refuse(`board must be a name of 1 to ${MAX_CONTEXT_BOARD_CHARS} characters`);
    }
    if (!listCollections(project.db, { archived: true }).some(({ name }) => name === board)) {
      return refuse(`names a board that does not exist: ${board}`);
    }
    context.board = board;
  }
  if (given.filter !== undefined) {
    const { filter } = given;
    if (typeof filter !== 'string' || filter.length > MAX_CONTEXT_FILTER_CHARS) {
      return refuse(`filter must be text of at most ${MAX_CONTEXT_FILTER_CHARS} characters`);
    }
    context.filter = filter;
  }
  if (given.about !== undefined) {
    const { about } = given;
    if (typeof about !== 'string' || about.length === 0 || about.length > MAX_CONTEXT_ABOUT_CHARS) {
      return refuse(`about must be text of 1 to ${MAX_CONTEXT_ABOUT_CHARS} characters`);
    }
    if (view !== 'item') return refuse('takes about only with the item view');
    context.about = about;
  }
  if (view === 'item' && context.items?.length !== 1) {
    return refuse('of an item view names exactly one item');
  }
  if (view === 'board' && context.board === undefined)
    return refuse('of a board view names the board');
  if ((view === 'toca' || view === 'triage') && context.board !== undefined) {
    return refuse(`of the ${view} view takes no board`);
  }
  return context;
}

// The person's message, to wait for the assistant: pending until it reads it. Only the desk's
// authenticated routes call this.
export function postPersonMessage(
  project: Project,
  input: PostInput,
  now: Clock = systemClock,
): { message: Message; replayed: boolean; notes: string[]; noteCodes: NoteCode[] } {
  const files = checkedFiles(input.files ?? []);
  const marks = checkMarks(files);
  const text = checkedText(input.text, files);
  const context = checkedContext(project, input.context);
  const client =
    input.clientKey === undefined
      ? undefined
      : {
          ...input.clientKey,
          digest: createHash('sha256')
            .update(
              JSON.stringify([
                text,
                input.replyTo ?? null,
                files.map(({ filename, bytes }, at) => [
                  filename,
                  sha256Of(bytes),
                  ...(marks[at] ? [marks[at]] : []),
                ]),
                ...(context === undefined ? [] : [context]),
                ...(input.topic === undefined && input.cites === undefined
                  ? []
                  : [{ topic: input.topic ?? null, cites: input.cites ?? null }]),
              ]),
            )
            .digest('hex'),
        };
  if (client !== undefined) {
    const sent = messageOfClientKey(project.db, client.scope, client.key);
    if (sent !== undefined) {
      if (sent.digest !== client.digest) {
        throw new OteaError(
          'already_exists',
          'This Idempotency-Key already sent another message: send this one under a new key',
        );
      }
      const message = selectMessage(project.db, sent.id);
      if (message) return { message, replayed: true, notes: [], noteCodes: [] };
    }
  }
  if (input.replyTo !== undefined) requireMessage(project, input.replyTo);
  // The person's words always go in: a topic or a cite that is gone is left out, and the answer says so.
  const notes: string[] = [];
  const noteCodes: NoteCode[] = [];
  const cites =
    input.cites !== undefined && selectMessage(project.db, input.cites) === undefined
      ? undefined
      : input.cites;
  if (input.cites !== undefined && cites === undefined) {
    notes.push(
      `Message ${input.cites} is gone: the cite was left out and the message sent without it`,
    );
    noteCodes.push({ code: 'cite_gone', message: input.cites });
  }
  const at = now();
  const id = transaction(project.db, () => {
    const made = insertMessage(project.db, {
      author: 'person',
      name: input.by ?? 'human',
      text,
      at,
      ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
      client,
      context,
      cites,
    });
    keepFiles(project, made, files, marks);
    notes.push(...placePersonTurn(project.db, made, { ...input, cites }, at, noteCodes));
    return made;
  });
  return { message: requireMessage(project, id), replayed: false, notes, noteCodes };
}

export type SayInput = {
  agent: string;
  text: string;
  files?: MessageFileInput[];
  replyTo?: number;
  // The turn is a request or a consultation. Without --reply-to it is the person's latest message.
  kind?: MessageKind;
  // The items (and the Pedidos of board drafts) it produced; with --reply-to they imply a request
  // unless the turn is already classified. Without --reply-to the message is a notice and the items
  // are what it mentions: they never become the origin of anything.
  links?: string[];
  // A question with 2 to 4 options to tap, and the number of the one the assistant recommends.
  options?: readonly string[];
  recommended?: number;
  // What the person's tap on the FIRST option performs for them (their send-back of an item in
  // their review, with a note the assistant drafted from their words). It needs the options: the
  // first does it, the others only answer. Only the person's tap performs it (conversation-act.ts).
  action?: MessageAction;
  // The numbers (from 1) of the options that need the person's own words ("I'll explain when I
  // answer"): tapping one opens the text box instead of answering at once.
  optionText?: readonly number[];
  // The one question of how the person likes their diagrams (say --diagram-style): the answers
  // are Otea's own four, drawn by the page. It takes no options of the assistant's.
  asks?: MessageAsks;
  // Otea could not tie this to the session noted for the assistant: the desk marks it.
  unverified?: boolean;
  // ...and only because the check did not finish in time (a slow machine): it found nothing
  // against the message, and the desk says so instead of marking it like a stranger's.
  unchecked?: boolean;
  // The topics it stands in, when the assistant says (--topic, --new-topic, --topic-name).
} & TopicSaid;

export type Said = {
  message: Message;
  // The kind the turn has now, and whether the person's own correction was kept instead of the one
  // asked for.
  kind: MessageKind | null;
  kept: boolean;
  // What was said but not done: a link that cannot hang from the message it answers. A `say` posts
  // whatever it can and warns, never failing for it (the person waited ten minutes on «pensando…»
  // for an answer a refused link kept from posting).
  warnings: string[];
  // The latest message of the person's the assistant read and has not answered, after this one was
  // said: said is no answer unless it had --reply-to, so this tells which one still waits.
  unanswered?: { id: number; text: string };
  // The topics the turn stands in now (none when no topic applies); what was refused about them is in
  // `warnings`, never the words of the say.
  topics: { id: string; name: string }[];
};

// Gives the turn a kind, unless the person set it (their correction stands). True when it did. A
// kind the assistant already gave is not turned into the other by saying something else about the
// turn (a notice about items is a message of its own), and a notice has no kind.
function classify(project: Project, root: number, kind: MessageKind): boolean {
  const current = selectRootKind(project.db, root);
  if (current.by === 'person' && current.kind !== null) return current.kind === kind;
  if (current.kind !== null && current.kind !== kind) {
    invalid(
      `Message ${root} is already a ${current.kind}: saying more about it does not make it a ${kind} (the person corrects a kind with one tap). To tell them about items, send a notice: otea say "<text>" --links <item ids> with no --reply-to`,
    );
  }
  if (selectMessage(project.db, root)?.author === 'assistant') {
    invalid(
      `Message ${root} is your own notice, and a notice has no kind: say it about the person's message it follows`,
    );
  }
  setKind(project.db, root, kind, 'assistant');
  return true;
}

// `made`: the items were made from the turn (create --from-message). Otherwise an item counts as
// made when the assistant that says so created it after the turn began, as it does when it makes the
// item and then says so; an older one is only mentioned (D-274c07), and so is one another agent made
// while the turn was open: the person never asked for it (D-00cf75). `by`: the assistant that says.
function linkItems(
  project: Project,
  root: number,
  items: readonly string[],
  at: string,
  by: string,
  made = false,
): string[] {
  const began = selectMessage(project.db, root)?.at;
  for (const id of items) {
    const item = requireItem(project.db, id);
    // An item already made from another turn is only mentioned here, however late it was made: a
    // summary that lists a day's items made none of them (and must not make its topic wait for the
    // person: topics hold the items made from their turns, store/topics.ts HOLDS).
    const madeElsewhere =
      project.db
        .prepare(
          'SELECT 1 FROM conversation_links WHERE item_id = ? AND made = 1 AND message_id <> ? LIMIT 1',
        )
        .get(item.id, root) !== undefined;
    insertLink(
      project.db,
      root,
      item.id,
      at,
      made ||
        (!madeElsewhere &&
          began !== undefined &&
          item.createdAt >= began &&
          item.createdBy.name === by),
    );
  }
  return carryFiles(project, root, items, at);
}

// What the person sent in a turn belongs to what the turn became, when it became one thing: the
// files of their messages (a photo of the problem) go with the FIRST item made from the turn, as the
// person's own evidence, so the worker that opens the item sees them (field study 7). A message that
// asks for several things sent one screenshot that concerns one of them, and Otea cannot tell which
// (D-808a25, D-75bba5): the second item made from the same turn takes nothing, and the answer tells
// the assistant to attach what belongs to it. An item only mentioned (made before) takes nothing,
// silently. A file the item already holds is not added twice. An item that cannot take them (closed,
// archived, the part that takes them is full) is still linked: the reason comes back as a warning
// for the assistant to tell the person.
function carryFiles(
  project: Project,
  root: number,
  items: readonly string[],
  at: string,
): string[] {
  const sent = selectTurn(project.db, root)
    .filter(({ author }) => author === 'person')
    .flatMap(({ id, attachments }) => attachments.map((file) => ({ ...file, message: id })));
  if (sent.length === 0) return [];
  const warnings: string[] = [];
  const made = itemsMadeFrom(project.db, root);
  for (const id of items) {
    const item = requireItem(project.db, id);
    if (item.id !== made[0]) {
      if (made.includes(item.id)) {
        const names = [...new Set(sent.map(({ name }) => name))];
        warnings.push(
          `${item.id} did not take the file${names.length === 1 ? '' : 's'} the person sent (${names.join(', ')}): the message made more than one item and Otea does not guess which one they belong to (${made[0]} took them). If they belong to ${item.id}, attach them yourself: otea attach ${item.id} <file> (the path is in otea conversation).`,
        );
      }
      continue;
    }
    const held = new Set(selectEvidence(project.db, item.id).map(({ sha256 }) => sha256));
    const fresh = [...new Map(sent.map((file) => [file.sha256, file])).values()].filter(
      ({ sha256 }) => !held.has(sha256),
    );
    if (fresh.length === 0) continue;
    try {
      const placed = fresh.map((file) => {
        // Changed bytes are never put on an item as the file the person sent.
        refuseChanged(project.dataDir, file.sha256, file.name);
        return {
          ...placeFile(
            project,
            requireWritableItem(project.db, item.id),
            {
              filename: file.name,
              bytes: new DiskFile(
                evidenceFile(project.dataDir, file.sha256),
                file.size,
                file.sha256,
                false,
              ),
            },
            PERSON.actor,
            at,
          ),
          // What the person marked on it goes with it, with the message it came from.
          ...(file.marks ? { marks: { ...file.marks, from: { message: file.message } } } : {}),
        };
      });
      for (const file of placed) recordEvidence(project, item.id, file, PERSON, at);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      warnings.push(
        `${item.id} did not take the file${fresh.length === 1 ? '' : 's'} the person sent (${fresh.map(({ name }) => name).join(', ')}): ${why}. Tell the person, or attach them yourself with otea attach.`,
      );
    }
  }
  return warnings;
}

// The files came from the person, through the desk: they are theirs on the item.
const PERSON: Performer = { actor: { kind: 'human', name: 'human' }, channel: 'ui' };

// The action a question carries: its note is the person's own change, in a few words, and the first
// option is what performs it, so there must be options to tap.
function checkedAction(
  action: MessageAction | undefined,
  options: readonly string[],
): MessageAction | undefined {
  if (action === undefined) return undefined;
  const does =
    action.kind === 'drop'
      ? 'drops an item'
      : action.kind === 'return'
        ? 'returns an item to an earlier step'
        : 'sends an item back';
  if (options.length === 0) {
    invalid(
      `Not said: a question that ${does} needs its options: the first one does it, the other says no (--option "<do it>" --option "<leave it>")`,
    );
  }
  const note = action.note.trim();
  if (note === '')
    invalid(
      `Not said: the note to ${action.kind === 'drop' ? 'drop' : action.kind === 'return' ? 'return' : 'send back'} the item with is empty`,
    );
  if (note.length > MAX_MESSAGE_CHARS)
    invalid(`Not said: the note takes at most ${MAX_MESSAGE_CHARS} characters`);
  return { ...action, note };
}

// What the first button of a card says: Otea writes it from what the tap does, never the assistant
// (field study rc10, U8: «Confirmar y dejar listo», recommended, dropped the item). The assistant's
// words for it are dropped; the other options and the recommendation stay as it gave them.
const CARD_FIRST: Record<MessageAction['kind'], Record<Lang, string>> = {
  drop: { en: 'Drop', es: 'Descartar' },
  send_back: { en: 'Send back', es: 'Devolver' },
  return: { en: 'Return', es: 'Devolver' },
};

export function cardOptions(
  action: MessageAction | undefined,
  options: readonly string[],
  lang: Lang,
): string[] {
  if (action === undefined) return [...options];
  return [`${CARD_FIRST[action.kind][lang]} ${action.item}`, ...options.slice(1)];
}

// A message Otea could not tie to the assistant's session never carries a card: the person's tap
// would do what a process of unknown origin drafted.
export function refuseUnverifiedCard(
  unverified: boolean | undefined,
  card: MessageAction['kind'] | undefined,
): void {
  if (!unverified || card === undefined) return;
  throw new OteaError(
    'forbidden',
    `Not said: this message could not be tied to the assistant's session, and a card (--${card === 'drop' ? 'drop' : card === 'return' ? 'return' : 'send-back'}) only goes from it. If you are the assistant, declare your session first (otea profile --role assistant) and say it again; otherwise use otea escalate`,
  );
}

// What Otea could not check only adds its words (marked, no card): it answers no message of the
// person's, classifies and links nothing and places in no topic, since those are acts of the
// assistant's own session and nothing says this one is it.
function asNews(input: SayInput): { news: SayInput; dropped: boolean } {
  const { replyTo, kind, links, topics, newTopics, name, ...rest } = input;
  const dropped =
    replyTo !== undefined ||
    kind !== undefined ||
    (links?.length ?? 0) > 0 ||
    (topics?.length ?? 0) > 0 ||
    (newTopics?.length ?? 0) > 0 ||
    name !== undefined;
  return { news: rest, dropped };
}

// The assistant's message: only the project's declared assistant says anything.
export function sayAsAssistant(project: Project, said: SayInput, now: Clock = systemClock): Said {
  const { news, dropped } = said.unchecked === true ? asNews(said) : { news: said, dropped: false };
  const input = news;
  requireAssistant(project.db, input.agent, 'speaks for the project (say)');
  const files = checkedFiles(input.files ?? []);
  const text = checkedText(input.text, files);
  const links = [...new Set((input.links ?? []).map((id) => id.trim()).filter((id) => id !== ''))];
  const checked = checkOptions(input.options, input.recommended);
  if ('problem' in checked) invalid(`Not said: ${checked.problem}`);
  refuseUnverifiedCard(input.unverified, input.action?.kind);
  const action = checkedAction(input.action, checked.options);
  const { asks } = input;
  if (
    asks === 'diagram_style' &&
    (checked.options.length > 0 || action !== undefined || input.optionText?.length)
  )
    invalid('Not said: --diagram-style brings its own two answers, give only the question');
  // A card's first button is named by what it does, in the project's language.
  const options =
    asks === 'diagram_style'
      ? STYLE_OPTIONS.map((option) => option[projectLanguage(project)])
      : cardOptions(action, checked.options, projectLanguage(project));
  const optionText = [...new Set(input.optionText ?? [])].sort((a, b) => a - b);
  for (const number of optionText) {
    if (!Number.isInteger(number) || number < 1 || number > checked.options.length) {
      invalid(
        `Not said: --option-text ${number} names no option (${checked.options.length} given, numbered from 1)`,
      );
    }
    if (action !== undefined && number === 1) {
      invalid('Not said: the first option performs the card for the person, it takes no words');
    }
  }
  // Classifying is about a turn of the person's. Without --reply-to it is the latest message
  // already read, and only when that is no guess: another message not read yet, or another read
  // turn not classified, and the assistant says which (a reply to the wrong turn would tie the
  // items to it). Links alone, with no --reply-to, are no classifying: the message is a notice that
  // mentions the items.
  const classifies = input.kind !== undefined;
  let replyTo = input.replyTo;
  if (classifies && replyTo === undefined) {
    const { latest, unread, otherUnclassified } = selectDefaultTurn(project.db);
    if (unread > 0 || otherUnclassified > 0) {
      invalid(
        `Which message does this classify or link? ${unread > 0 ? `${unread} of the person's messages are not read yet` : `${otherUnclassified + 1} read messages are not classified`}: say it with --reply-to <id> (otea conversation shows the numbers)`,
      );
    }
    if (latest === undefined) {
      invalid(
        'There is no message of the person to classify or link: say it with no --request, --consultation or --links',
      );
    }
    replyTo = latest;
  }
  // Only --reply-to answers (or --request / --consultation, which name the turn they classify): a say
  // with none is news of its own, never the answer to a message that waits, which a news line used
  // to close (field report 2). The result says which message is still unanswered (`unanswered`).
  if (replyTo !== undefined) requireMessage(project, replyTo);
  const warnings: string[] = [];
  if (dropped) {
    warnings.push(
      "Otea could not check which session this came from, so it was said as news only: it answers no message, classifies and links nothing, and is in no topic. Say it again from the assistant's own session if it should",
    );
  }
  const hung: string[] = [];
  for (const id of links) {
    const item = requireItem(project.db, id);
    // An item that came from a Bandeja note hangs from that note: never from a turn of the person's.
    // The answer is posted all the same, without that link, and the warning says so.
    const note = replyTo === undefined ? undefined : selectEntryOfItem(project.db, item.id);
    if (note !== undefined) {
      warnings.push(
        `${item.id} came from the note B-${note.id}: it does not hang from a message, so this was said without that link. Mention it in a notice if the person must see it: otea say "<text>" --links ${item.id} with no --reply-to`,
      );
    } else hung.push(item.id);
  }
  const at = now();
  // Part of a larger act when one is open (a rule added and told at once, app/rules.ts).
  return joinTransaction(project.db, () => {
    const id = insertMessage(project.db, {
      author: 'assistant',
      name: input.agent,
      text,
      at,
      read: true,
      ...(replyTo === undefined ? {} : { replyTo }),
      options,
      recommended: checked.recommended,
      action,
      asks,
      unverified: input.unverified,
      unchecked: input.unchecked,
      optionText,
    });
    keepFiles(project, id, files);
    // What it answers is read: it answered from what the wake showed, without `otea conversation`,
    // and the next wait must not bring the same message back.
    if (replyTo !== undefined) markRead(project.db, [replyTo], at);
    const root = requireMessage(project, id).root;
    // Answering into a turn is acting on it: a kind the person changed there is no news any more.
    if (replyTo !== undefined) clearKindNews(project.db, [root]);
    // Items linked to a turn make it a request unless it is classified; a notice's links are its own.
    const wanted =
      input.kind ?? (replyTo !== undefined && hung.length > 0 ? ('request' as const) : undefined);
    const kept = wanted === undefined ? false : !classify(project, root, wanted);
    // Where the turn stands: what the person set or its cite first, then what the assistant says,
    // then the one item it is about.
    const said = placeAssistantTopics(project, root, input, at);
    warnings.push(...said.notes);
    // A notice mentions every item it names; an answer hangs only the ones that can hang from it.
    warnings.push(
      ...linkItems(project, root, replyTo === undefined ? links : hung, at, input.agent),
    );
    placeByItem(project.db, root, at);
    const message = requireMessage(project, id);
    // What still waits for an answer, so a news line never leaves a question open unseen.
    // Once per message: the owed wakes bring it back, the next news line does not repeat it.
    const found = input.unchecked ? undefined : selectLatestUnanswered(project.db, at);
    const waiting = found?.told === false ? found : undefined;
    if (waiting !== undefined) markUnansweredTold(project.db, waiting.id, at);
    const unanswered =
      waiting === undefined
        ? undefined
        : {
            id: waiting.id,
            text: requireMessage(project, waiting.id)
              .text.replace(/\s+/g, ' ')
              .trim()
              .slice(0, 120),
          };
    return {
      message,
      kind: message.kind,
      kept,
      warnings,
      topics: topicsOfTurn(project.db, root),
      ...(unanswered === undefined ? {} : { unanswered }),
    };
  });
}

// How long the person may take back a tap on a question, while the assistant has not read it.
export const RETRACT_ANSWER_MS = 30_000;

// The person takes back the answer they just gave to a question (Deshacer): the question waits for
// them again. Only while the assistant has not heard it, within a few seconds, and never a card's
// tap, which already did what it said.
export function retractAnswer(project: Project, id: number, now: Clock = systemClock): Message {
  return joinTransaction(project.db, () => {
    const question = requireMessage(project, id);
    const answer = selectAnswerOf(project.db, id);
    const refuse = (why: string): never => {
      throw new OteaError('not_undoable', `Message ${id}: ${why}`);
    };
    if (answer === undefined) return refuse('there is no answer to take back');
    if (question.action !== null) return refuse('its tap already did what the card says');
    // A tap on an option or on «Ya no hace falta» only: what the person typed, or left to the
    // assistant, is a message of their own.
    if (answer.choice?.mode !== 'option' && answer.choice?.mode !== 'dismissed')
      return refuse('only a tap on one of its options is taken back, not words you wrote');
    if (answer.readAt !== null || answer.heardAt !== null)
      return refuse('the assistant already has your answer');
    if (Date.parse(now()) - Date.parse(answer.at) > RETRACT_ANSWER_MS)
      return refuse('the answer is too old to take back');
    deleteMessage(project.db, answer.id);
    return requireMessage(project, id);
  });
}

// The assistant takes back a question of its own that nobody needs to answer any more (what it
// asked was settled some other way): it stops waiting for the person, who sees it was withdrawn.
export function withdrawQuestion(
  project: Project,
  input: { agent: string; id: number },
  now: Clock = systemClock,
): Message {
  requireAssistant(project.db, input.agent, 'withdraws its own question (say --withdraw)');
  const question = requireMessage(project, input.id);
  if (question.author !== 'assistant' || question.options.length === 0) {
    invalid(`Message ${input.id} is not a question of yours with options to tap`);
  }
  if (question.closed !== null)
    invalid(`Message ${input.id} is already closed (${question.closed.why})`);
  if (isAnswered(project.db, input.id)) invalid(`Message ${input.id} was already answered`);
  closeQuestions(project.db, { id: input.id }, now(), 'withdrawn');
  return requireMessage(project, input.id);
}

// Links the turn a message belongs to with an item the assistant made out of it (otea create
// --from-message): the item says where it came from and the turn lists it. A turn not classified
// yet becomes a request.
export function linkMessageToItem(
  project: Project,
  agent: string,
  messageId: number,
  item: string,
  now: Clock = systemClock,
): Message & { warnings: string[] } {
  const message = requireLinkableMessage(project, agent, messageId);
  return joinTransaction(project.db, () => {
    const warnings = linkItems(project, message.root, [item], now(), agent, true);
    placeByItem(project.db, message.root, now());
    if (selectRootKind(project.db, message.root).kind === null)
      classify(project, message.root, 'request');
    // The questions of this turn stay open: whether the item answers them is for the assistant to
    // say (openQuestionsOfTurn tells it, and say --withdraw closes one), not for Otea to guess.
    // Making an item out of a turn is acting on it, whether or not it was read.
    clearKindNews(project.db, [message.root]);
    return { ...requireMessage(project, messageId), warnings };
  });
}

// The assistant's questions still waiting for the person in a turn, by message id.
export function openQuestionsOfTurn(project: Project, root: number): number[] {
  return selectOpenQuestions(project.db)
    .filter((question) => question.root === root)
    .map(({ id }) => id);
}

// The assistant's questions that a message of the person's may have answered in their own words: still
// open, asked before it, and either about one of `links` or the last thing the assistant asked or
// answered before they wrote (a line of news since does not count). A tap answers its own question
// and no other. Whether they did is for the assistant to say.
export function openQuestionsBefore(
  project: Project,
  typed: number,
  links: readonly string[],
): number[] {
  const message = requireMessage(project, typed);
  const mode = message.choice?.mode;
  if (message.author !== 'person' || mode === 'option' || mode === 'dismissed') return [];
  const last = selectLastAssistantBefore(project.db, typed);
  return selectOpenQuestions(project.db)
    .filter(
      (question) =>
        question.id < typed &&
        (question.id === last || question.links.some((item) => links.includes(item))),
    )
    .map(({ id }) => id);
}

// The message an item may be made from: the assistant's to ask, and a message of the person's turn
// (a tap on a question included), never one of the assistant's own notices. Checked before the item
// is made, so a refusal leaves nothing behind.
export function requireLinkableMessage(
  project: Project,
  agent: string,
  messageId: number,
): Message {
  requireAssistant(project.db, agent, 'links the conversation to items');
  const message = requireMessage(project, messageId);
  if (selectMessage(project.db, message.root)?.author === 'assistant') {
    invalid(
      `Message ${messageId} is your own notice, not something the person asked: make the item from the person's message (a tap on your question is one)`,
    );
  }
  return message;
}

// The person corrects what the assistant made of a turn, with one tap: it keeps the correction, and
// the assistant's later say of that turn does not undo it. A change wakes the assistant (kind_changed,
// from the turn's own state) until it reads the turn.
export function correctKind(project: Project, id: number, kind: MessageKind): Message {
  const message = requireMessage(project, id);
  if (selectMessage(project.db, message.root)?.author === 'assistant') {
    invalid(`Message ${id} is a notice of the assistant's: a notice has no kind to correct`);
  }
  const changed = selectRootKind(project.db, message.root).kind !== kind;
  setKind(project.db, message.root, kind, 'person', changed);
  // Taking the turn as the person means it is settled: what the assistant asked about it (is it
  // worth noting?) no longer waits for them.
  if (changed) closeQuestions(project.db, { root: message.root }, systemClock(), 'settled');
  return requireMessage(project, id);
}

// What the person gives to a question of the assistant's: one of its options (the number from 1),
// their own words, or the decision left to the assistant. Exactly one.
// `note`: with the first option of a question that carries an action, the person's own edit of the
// note it performs with.
// `explain`: with an option that needs the person's own words (say --option-text), what they added.
export type GivenAnswer =
  | {
      option: number;
      note?: string | undefined;
      explain?: string | undefined;
      text?: never;
      delegate?: never;
      dismiss?: never;
    }
  | {
      text: string;
      option?: never;
      delegate?: never;
      dismiss?: never;
      note?: never;
      explain?: never;
    }
  | {
      delegate: true;
      text?: never;
      option?: never;
      dismiss?: never;
      note?: never;
      explain?: never;
    }
  | {
      dismiss: true;
      text?: never;
      option?: never;
      delegate?: never;
      note?: never;
      explain?: never;
    };

// The person's answer to a question of the assistant's (say --option): their own message, in reply
// to it, that wakes the assistant like any message. Answered once: by a reply to that question;
// other questions and what else the person says leave it open. Only the desk's authenticated routes
// call this.
export function answerAssistantQuestion(
  project: Project,
  id: number,
  given: GivenAnswer,
  now: Clock = systemClock,
  by = 'human',
): Message {
  const question = requireMessage(project, id);
  if (question.author !== 'assistant' || question.options.length === 0) {
    throw new OteaError('invalid_fields', `Message ${id} is not a question with options to tap`);
  }
  // A question the assistant took back is not answered. One that was settled some other way may
  // still be: the person's words reach the assistant all the same.
  if (question.closed?.why === 'withdrawn') {
    throw new OteaError(
      'invalid_transition',
      `Message ${id} was withdrawn by the assistant: it no longer waits for an answer`,
      { kind: 'answer', why: 'withdrawn' },
    );
  }
  const refuse = (why: 'needs_words' | 'empty' | 'too_long', message: string): never => {
    throw new OteaError('invalid_fields', message, { kind: 'answer', why });
  };
  let words: string;
  let mode: AnswerMode;
  let option: number | undefined;
  if (given.delegate && question.action !== null) {
    invalid(
      `Message ${id} ${question.action.kind === 'drop' ? 'drops' : 'sends'} ${question.action.item}${question.action.kind === 'drop' ? '' : ' back'}: only you decide that, so it is not left to the assistant`,
    );
  }
  if (given.note !== undefined && (question.action === null || given.option !== 1)) {
    invalid(`Message ${id} has no note to edit: a note goes with the first option of its action`);
  }
  if (given.dismiss && !canPutAway({ card: question.action, options: question.options })) {
    invalid(`Message ${id} is answered by one of its options or your own words`);
  }
  if (given.dismiss) {
    words = DISMISSED;
    mode = 'dismissed';
  } else if (given.delegate) {
    words = DELEGATED;
    mode = 'delegated';
  } else if (given.option !== undefined) {
    const chosen = question.options[given.option - 1];
    if (chosen === undefined) invalid(`Message ${id} has no option ${given.option}`);
    const explained = (given.explain ?? '').trim();
    if (question.optionText.includes(given.option) && explained === '') {
      refuse(
        'needs_words',
        `Option ${given.option} of message ${id} needs your own words: say them`,
      );
    }
    // Words that come with any other option are taken too. The page opens the box also for an option
    // whose label promises them («Te paso la carpeta...», core/own-words.ts) though the assistant did
    // not mark it, and what the person wrote is never refused for that.
    words = explained === '' ? chosen : `${chosen} — ${explained}`;
    if (words.length > MAX_MESSAGE_CHARS)
      refuse('too_long', `An answer takes at most ${MAX_MESSAGE_CHARS} characters`);
    mode = 'option';
    option = given.option;
  } else {
    words = (given.text ?? '').trim();
    if (words === '') refuse('empty', 'Say your answer');
    if (words.length > MAX_MESSAGE_CHARS)
      refuse('too_long', `An answer takes at most ${MAX_MESSAGE_CHARS} characters`);
    mode = 'text';
  }
  return joinTransaction(project.db, () => {
    if (isAnswered(project.db, id)) {
      throw new OteaError('invalid_transition', `Message ${id} was already answered`, {
        kind: 'answer',
        why: 'answered',
      });
    }
    const made = insertMessage(project.db, {
      author: 'person',
      name: by,
      text: words,
      at: now(),
      replyTo: id,
      choice: { mode, option },
    });
    // The answer stands where the question stands.
    placePersonTurn(project.db, made, { replyTo: id }, now());
    return requireMessage(project, made);
  });
}

// What the person answered to an agent's question on an item or a Bandeja entry (CAM-1, B-3), kept
// in the thread as their own message, already read: a trace of what they chose, which wakes nobody
// (the agent is told by the item).
export function traceAnswer(
  ctx: Context,
  trace: {
    about: string;
    asked: string;
    text: string;
    mode: AnswerMode;
    option?: number | undefined;
    by: string;
  },
  now: Clock = systemClock,
): void {
  insertMessage(ctx.db, {
    author: 'person',
    name: trace.by,
    text: trace.text,
    at: now(),
    read: true,
    choice: {
      mode: trace.mode,
      option: trace.option,
      about: trace.about,
      // Kept whole (the thread is the record): it is made one short quoted line only when printed.
      asked: trace.asked,
    },
  });
}

// The trace of a tap goes when the person takes the tap back (Deshacer): the latest one about `about`
// (an item or a note), and only one of an option they tapped.
export function dropTraceOf(ctx: Context, about: string): void {
  const id = selectLastTraceOf(ctx.db, about);
  if (id !== undefined) deleteMessage(ctx.db, id);
}

export type Look = {
  since?: number | undefined;
  before?: number | undefined;
  limit?: number | undefined;
  search?: string | undefined;
  kind?: MessageKind | undefined;
};

export type Conversation = {
  messages: Message[];
  // More messages lie beyond this page (after `since`, before `before`, else earlier than the first).
  more: boolean;
  // When the assistant role passed to a new session (oldest first; the project's first session is
  // none): Talk says each in one line. Otea cannot tell that from a restart, and so tells the person.
  takeovers: string[];
  // Those of them that Otea began after an idle hour (one of `takeovers` each), which the line says
  // so; `back`: the person left it for the session before.
  renewals: { at: string; back?: true }[];
  // The notes that carried orders for the agents that only the person may give (approve, land,
  // dismiss...): the refiner did not follow them and said so when it filed or closed the note. Talk
  // says each in one line (D-b46846); oldest first.
  noteOrders: { ref: string; orders: string; at: string }[];
  // The assistant as M1 tells it, and what waits for it (the same object GET /api/assistant gives).
  assistant: AssistantView | null;
  waiting: AssistantWaiting;
};

// With no assistant nothing is read, so only the person's own messages wait.
function withoutAssistant(db: DatabaseSync): AssistantWaiting {
  const messages = countPending(db);
  return { ...messages, messages: messages.count, notes: 0, reports: 0 };
}

// How many of the person's messages the assistant has not read: what it says after each say, so
// what they wrote while it worked is never left waiting for the next wait (D-f98d3d).
export function unreadFromPerson(project: Project): number {
  return countPending(project.db).count;
}

function limitOf(limit: number | undefined): number {
  if (limit === undefined) return PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200)
    invalid('limit is a number from 1 to 200');
  return limit;
}

// What the desk shows: the newest page (or the one after `since`, or before `before`), in order,
// beside the assistant's state and how many messages wait for it. Reading it marks nothing.
export function listConversation(
  project: Project,
  look: Look = {},
  now: Clock = systemClock,
): Conversation {
  const page: Page = { limit: limitOf(look.limit) };
  if (look.since !== undefined) page.since = look.since;
  if (look.before !== undefined) page.before = look.before;
  if (look.search !== undefined) page.search = look.search;
  if (look.kind !== undefined) page.kind = look.kind;
  if (look.since !== undefined && look.before !== undefined)
    invalid('Give since or before, not both');
  const { messages, more } = selectMessages(project.db, page);
  const assistant = assistantView(project.db, now) ?? null;
  // What waits for the assistant is one count with the assistant's own state, never a second one:
  // with none, only the person's messages wait for it.
  return {
    messages,
    more,
    takeovers: selectTakeovers(project.db),
    renewals: selectRenewals(project.db),
    // Derived from the notes themselves, so every reader gets the same line.
    noteOrders: selectOrders(project.db).map(({ id, orders, at }) => ({
      ref: bandejaRef(id),
      orders,
      at,
    })),
    assistant,
    waiting: assistant?.waiting ?? withoutAssistant(project.db),
  };
}

export type Read = {
  messages: Message[];
  // The person's messages this look marked as read.
  fresh: number[];
  more: boolean;
  // The path each attachment can be opened at, and why one has none: worked out before anything is
  // marked read, so a file that cannot be made available never costs the assistant its message.
  paths: Map<number, string>;
  problems: Map<number, string>;
  // What each message's context says now, in words (viewingText), by message number.
  contexts: Map<number, string>;
  // The topics it may put the turn in (core/topics.ts), with each one's standing: with new messages.
  topicList: string;
  // The person's messages still unread after this look: the ones it left out for its size limit.
  waiting: number;
  // The latest message of the person's that was read before this look and has no answer yet.
  unanswered?: number | undefined;
  // One topic's read: what lies between its turns, and how many of its earlier messages were left out.
  gaps?: Gap[];
  earlier?: number;
  // With `defer`: what commitRead marks (the messages read, the news of a kind the person changed).
  commit?: ReadCommit;
};

export type ReadCommit = { read: number[]; news: number[] };

// Marks what a deferred look gave as read, once its words are written out: a message that was read
// meanwhile stays as it is, and one that fails to mark stays unread, which only brings it again.
export function commitRead(project: Project, { read, news }: ReadCommit, now: Clock = systemClock) {
  transaction(project.db, () => {
    clearKindNews(project.db, news);
    markRead(project.db, read, now());
  });
}

// What a look is asked to leave out or add, for the assistant's wake and a session that has spoken:
// never a message that is new or owed.
export type ReadOptions = {
  agent: string;
  since?: number;
  limit?: number;
  topic?: string;
  // The most characters of the person's new messages one look gives (the first is always whole):
  // the rest stay unread, for the next look. None: no limit.
  budget?: number;
  // The assistant has spoken in this session: its own older messages are left out of the talk
  // before the new ones, which it wrote and knows.
  lean?: boolean;
  // A kind the person changed is read and its news cleared, unless a wake that did not give the
  // turn leaves the news to its own wake.
  kindNews?: boolean;
  // Messages to give whole whatever else is read (the ones a wake brings back as owed).
  include?: readonly number[];
  // Mark nothing read: the look gives `commit`, which marks them once the words are written out. A
  // kill or a failure before it leaves the messages as they were, so the next look gives them again.
  defer?: boolean;
};

// The new messages up to `budget` characters, the first always whole; the talk before them is
// context and costs nothing here. `more` says some were left.
function withinBudget(
  messages: Message[],
  first: number,
  budget: number,
): { messages: Message[]; cut: boolean } {
  const kept: Message[] = [];
  let used = 0;
  for (const message of messages) {
    if (message.id >= first && message.author === 'person') {
      const cost = message.text.length + 160;
      if (used > 0 && used + cost > budget) return { messages: kept, cut: true };
      used += cost;
    }
    kept.push(message);
  }
  return { messages: kept, cut: false };
}

// The assistant reads the conversation, which marks the person's messages it returns as read. Without
// `since`: the person's unread messages (the few before them, for context), else the latest ones.
// With it: the messages after it. A look that does not reach every unread message leaves the rest
// pending, so the next one finds them.
export function readAsAssistant(
  project: Project,
  input: ReadOptions,
  now: Clock = systemClock,
): Read {
  requireAssistant(project.db, input.agent, 'reads the conversation');
  const limit = limitOf(input.limit);
  return transaction(project.db, () => {
    let messages: Message[];
    let more = false;
    let topic: { gaps: Gap[]; earlier: number } | undefined;
    if (input.topic !== undefined) {
      // One topic's talk, whenever it was said: its latest messages, oldest first.
      const read = readTopic(project, input.topic, { limit }, now);
      ({ messages, more } = read);
      topic = { gaps: read.gaps, earlier: read.earlier };
    } else if (input.since !== undefined) {
      ({ messages, more } = selectMessages(project.db, { since: input.since, limit }));
      // A message of the person's still unread behind `since` comes with this read: a look that
      // started after it must not leave it «waiting» on the desk while the assistant answers later
      // ones (D-f98d3d).
      const behind = selectPending(project.db).flatMap(({ id }) => {
        const message = id <= (input.since ?? 0) ? selectMessage(project.db, id) : undefined;
        return message === undefined ? [] : [message];
      });
      if (behind.length > 0) messages = [...behind, ...messages];
    } else {
      const first = selectPending(project.db)[0];
      if (first === undefined) {
        ({ messages } = selectMessages(project.db, { limit: Math.min(limit, CONTEXT_SIZE * 2) }));
        // Nothing is new: of what was said, the person's words only, when the assistant knows its own.
        if (input.lean) messages = messages.filter(({ author }) => author === 'person');
      } else {
        const before = selectMessages(project.db, {
          before: first.id,
          limit: CONTEXT_SIZE,
        }).messages;
        const after = selectMessages(project.db, { since: first.id - 1, limit });
        messages = [
          ...(input.lean ? before.filter(({ author }) => author === 'person') : before),
          ...after.messages,
        ];
        more = after.more;
        if (input.budget !== undefined) {
          const within = withinBudget(messages, first.id, input.budget);
          messages = within.messages;
          more = more || within.cut;
        }
      }
    }
    // What the wake brings back as owed, whole, though it was read before.
    const owed = (input.include ?? []).flatMap((id) => {
      const message = messages.some((each) => each.id === id)
        ? undefined
        : selectMessage(project.db, id);
      return message === undefined ? [] : [message];
    });
    if (owed.length > 0) messages = [...owed, ...messages].sort((a, b) => a.id - b.id);
    // A kind the person changed is read with its turn, wherever it lies, so the assistant sees what
    // they decided and the news stops waking it.
    const news = input.kindNews === false ? [] : selectKindNews(project.db).map(({ root }) => root);
    const have = new Set(messages.map(({ id }) => id));
    const turns = news.flatMap((root) =>
      selectTurn(project.db, root).filter(({ id }) => !have.has(id)),
    );
    if (turns.length > 0) messages = [...messages, ...turns].sort((a, b) => a.id - b.id);
    // The files first: the messages are marked read only once they are in hand.
    const { paths, problems } = openablePaths(project, messages);
    const toRead = messages
      .filter(({ author, delivery }) => author === 'person' && delivery === 'pending')
      .map(({ id }) => id);
    // Deferred: nothing is marked until the caller has written the words out and commits (a message
    // is «read» for the person only once the assistant really has it in front of it).
    const fresh = input.defer === true ? toRead : markRead(project.db, toRead, now());
    if (input.defer !== true) clearKindNews(project.db, news);
    const commit = { read: toRead, news };
    const marked = new Set(fresh);
    const read = messages.map((message) =>
      withQuestion(
        project,
        marked.has(message.id) ? { ...message, delivery: 'read' as const, readAt: now() } : message,
      ),
    );
    const contexts = new Map(
      read.flatMap((message) =>
        message.context === null
          ? []
          : [[message.id, viewingText(project, message.context, now)] as const],
      ),
    );
    // What a message sent in a topic, or citing one, carries (the topic's last messages, the words
    // cited), after what it was looking at.
    const carried = topicNotes(
      project,
      read.filter(({ id }) => marked.has(id)),
      now,
    );
    for (const [id, text] of carried) {
      const seen = contexts.get(id);
      contexts.set(id, seen === undefined ? text : `${seen}\n  ${text}`);
    }
    // The short list of topics rides with new messages from the person, and only with them.
    const topicList =
      fresh.length === 0
        ? ''
        : shortList(
            project,
            {
              text: read
                .filter(({ id }) => marked.has(id))
                .map(({ text }) => text)
                .join('\n'),
              items: read
                .filter(({ id }) => marked.has(id))
                .flatMap(({ context }) => context?.items ?? []),
            },
            now,
          );
    return {
      messages: read,
      fresh,
      more,
      paths,
      problems,
      contexts,
      topicList,
      // What this look leaves unread: a deferred look has not marked its own yet.
      waiting: Math.max(
        0,
        countPending(project.db).count - (input.defer === true ? toRead.length : 0),
      ),
      unanswered: fresh.length === 0 ? selectLatestUnanswered(project.db, now())?.id : undefined,
      ...topic,
      ...(input.defer === true ? { commit } : {}),
    };
  });
}

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// A text this long (about 8,000 tokens) stays in the assistant's context for the rest of its
// session: a helper of its harness reads it cheaper, where the harness has one. Otea makes no model
// call of its own for it.
const LONG_READ_BYTES = 32 * 1024;
const LONG_READ =
  '    long: if your harness has a cheap subagent, have it read this and give you only what answers the message';

// A file of a message as the assistant reads it, with the path to open it by and, under it, what the
// person marked on it: the same whether the assistant waits by hand or Otea holds it.
export function fileLine(
  file: MessageFile,
  paths: ReadonlyMap<number, string>,
  problems: ReadonlyMap<number, string>,
): string {
  const path = paths.get(file.id);
  const where =
    path === undefined ? ` (no path: ${problems.get(file.id) ?? 'not available'})` : `: ${path}`;
  const seen = file.kind === 'image' || file.kind === 'video';
  return [
    `  attached: ${file.name} (${file.kind}, ${sizeText(file.size)})${where}`,
    ...(path !== undefined && !seen && file.size > LONG_READ_BYTES ? [LONG_READ] : []),
    ...(file.marks ? markLines(file.marks, '    ') : []),
  ].join('\n');
}

// How a message of the person's answers a question, for the assistant's read of it.
export function choiceHeads(message: Message): string[] {
  const { choice } = message;
  if (choice === null) return [];
  if (choice.about !== null)
    return [
      `answered ${choice.about}'s question${choice.asked ? ` ${quoteAgent(choice.asked)}` : ''}`,
    ];
  // The session that reads it may not be the one that asked.
  const asked = choice.asked ? `; the question was ${quoteQuestion(choice.asked)}` : '';
  if (choice.mode === 'delegated')
    return [`answer to your question: left the decision to you, your call${asked}`];
  if (choice.mode === 'dismissed')
    return [`answer to your question: it is no longer needed, they put it away${asked}`];
  if (choice.mode === 'option')
    return [`answer to your question: chose option ${choice.option}${asked}`];
  return [`answer to your question, in their own words${asked}`];
}

const QUESTION_CHARS = 600;

// The question is what a long text ends with: past the size it is the end that is kept.
function quoteQuestion(text: string): string {
  const line = plainLine(text, Number.POSITIVE_INFINITY);
  return line.length <= QUESTION_CHARS
    ? `«${line}»`
    : `«…${line.slice(1 - QUESTION_CHARS).trimStart()}»`;
}

// An answer to a question of the assistant's is read with the question's own words (the record of
// the message holds them only for an agent's question).
function withQuestion(project: Project, message: Message): Message {
  const { choice, replyTo } = message;
  if (choice === null || choice.about !== null || replyTo === null) return message;
  const question = selectMessage(project.db, replyTo);
  return question === undefined
    ? message
    : { ...message, choice: { ...choice, asked: question.text } };
}

// The messages as the assistant reads them: plain text, each with its number, who wrote it and
// when, the kind and the items of its turn, and each file with a path it can open.
export function messagesText(
  messages: readonly Message[],
  fresh: ReadonlySet<number>,
  paths: ReadonlyMap<number, string>,
  problems: ReadonlyMap<number, string>,
  contexts: ReadonlyMap<number, string> = new Map(),
  gaps: readonly Gap[] = [],
): string {
  return withGaps(messages, gaps, (message) => {
    const who =
      message.author === 'person' ? 'person' : `${message.author} ${plainLine(message.by, 60)}`;
    const heads = [
      `${who}, ${timeText(message.at)}`,
      ...(message.replyTo === null ? [] : [`reply to ${message.replyTo}`]),
      ...(fresh.has(message.id) ? ['new'] : []),
      ...(message.kind === null
        ? []
        : [
            `${message.kind}${message.kindNews && message.id === message.root ? ' (changed by the person)' : ''}${message.links.length === 0 ? '' : ` -> ${message.links.join(', ')}`}`,
          ]),
      ...choiceHeads(message),
      ...(message.options.length === 0
        ? []
        : [
            `question with options to tap: ${message.options.map((each, at) => `${at + 1}) ${each}`).join(' · ')}`,
          ]),
    ];
    const files = message.attachments.map((file) => fileLine(file, paths, problems));
    return [
      `[${message.id}] ${heads.join(', ')}`,
      ...message.text.split('\n').map((line) => `  ${line}`),
      ...(message.stopped ? [`  ${STOPPED_MARK}`] : []),
      ...(contexts.has(message.id) ? [`  ${contexts.get(message.id)}`] : []),
      ...files,
    ].join('\n');
  }).join('\n');
}

// What `otea conversation` prints: what is new, the talk before it, and how to answer.
export function conversationText(
  agent: string,
  read: Read,
  now: number = Date.now(),
  zone?: string,
  // `howTo: false`: the assistant was told how to answer in this session, so it gets the reply
  // line only. What is new, what is owed and what waits is said every time.
  // `direct`: read by the program Otea holds, which answers by writing: no line names a command
  // that answers, waits or reads the conversation.
  look: { howTo?: boolean; direct?: boolean } = {},
): string {
  const fresh = new Set(read.fresh);
  const last = read.messages.at(-1);
  const heading =
    fresh.size === 0 ? 'Nothing new from the person.' : `${fresh.size} new from the person.`;
  // What was read and has no answer yet is said when nothing is new, so it is never taken for done.
  const owedNow =
    fresh.size === 0 && read.unanswered !== undefined
      ? [`Message ${read.unanswered} was read and has no answer yet.`]
      : [];
  const more =
    read.waiting > 0
      ? [
          look.direct
            ? `${read.waiting} more from the person did not fit here: they come in your next turn.`
            : `${read.waiting} more from the person did not fit here and stay waiting: otea conversation --as ${agent} gives them, and so does the next wait.`,
        ]
      : !look.direct && read.more && !read.earlier && last !== undefined
        ? [`More after message ${last.id}: otea conversation --since ${last.id} --as ${agent}`]
        : [];
  const replyTo = look.howTo === false ? (read.fresh.at(-1) ?? last?.id) : last?.id;
  const answer =
    look.direct || last === undefined || replyTo === undefined
      ? []
      : look.howTo === false
        ? [`Answer with: otea say "<text>" --reply-to ${replyTo} --as ${agent}`]
        : [
            `Answer with: otea say "<text>" --reply-to ${replyTo} --as ${agent}. Mark the turn a request with --request --links <item ids>, or a consultation (a question you answer) with --consultation; plain text with item ids, short, the conclusion first. News of your own (an item ready for review, something that went wrong) is a message with no --reply-to: otea say "<text>" --links <item ids> --as ${agent}. A question with options to tap: --option "<a>" --option "<b>" --recommend <n>.`,
          ];
  const changed = read.messages.filter(
    ({ id, root, kind, kindNews }) => kindNews && id === root && kind !== null,
  );
  const changes = changed.map(
    ({ id, kind }) =>
      `The person changed message ${id} to a ${kind}: act on it (a request becomes items, a consultation is answered) and do not ask again what they decided.`,
  );
  return [
    heading,
    ...owedNow,
    ...changes,
    ...(read.earlier
      ? [
          `(${read.earlier} earlier message${read.earlier === 1 ? ' of this topic is' : 's of this topic are'} left out; --limit <n> reads more)`,
        ]
      : []),
    ...(read.messages.length === 0
      ? []
      : [messagesText(read.messages, fresh, read.paths, read.problems, read.contexts, read.gaps)]),
    ...(read.topicList === '' ? [] : [read.topicList]),
    ...(read.problems.size === 0
      ? []
      : [
          `${read.problems.size} file(s) could not be made available at a path; they are still on the desk, and the person can send them again.`,
        ]),
    ...more,
    // With every message of the person's, however late in the session: it is told nowhere else.
    ...(fresh.size > 0 || read.unanswered !== undefined ? [noBoardFitsLine(!look.direct)] : []),
    // The messages' times are UTC, as every text's: what the person reads is their own clock.
    ...(read.messages.length === 0
      ? []
      : [
          `The person's clock now: ${clockText(now, zone)}. The times above are UTC: tell the person times as their clock reads.`,
        ]),
    ...answer,
  ].join('\n');
}

// A registered source of the assistant's wait: while the person has a message the assistant has not
// read, the wait returns it, from the messages' own state (not a signal that can be lost): it stops
// when the assistant reads them.
addAssistantSource((ctx) => {
  const pending = selectPending(ctx.db);
  const [first] = pending;
  if (first === undefined) return undefined;
  const more = pending.length > 1 ? ` (and ${pending.length - 1} more)` : '';
  return {
    kind: 'person_message',
    ref: String(first.id),
    // The topics it may go in ride with the message, so the answer needs no other read.
    text: `"${messageSnippet(first.text, 120)}"${first.context === null ? '' : ` ${viewingText(ctx, first.context)}`}${more}\n${shortList(ctx, { text: pending.map(({ text }) => text).join('\n'), items: pending.flatMap(({ context }) => context?.items ?? []) })}`,
  };
});

// A kind the person changed wakes the assistant from the turn's own state, as a message of theirs
// does, until it reads the turn.
addAssistantSource((ctx) => {
  const [first] = selectKindNews(ctx.db, true);
  if (first === undefined) return undefined;
  const kind = selectRootKind(ctx.db, first.root).kind;
  return {
    kind: 'kind_changed',
    ref: String(first.root),
    text: `"${messageSnippet(first.text, 120)}" is now a ${kind ?? 'turn'}`,
  };
});

// The turns an item came from, newest last: what show, next and the item's page tell. An item made
// with no message has none.
export function turnsOfItem(ctx: Context, item: string): FromMessage[] {
  const held = new Set(selectEvidence(ctx.db, item).map(({ sha256 }) => sha256));
  return selectTurnsOfItem(ctx.db, item).map((message) => {
    // The files the person sent in the turn that the item holds as evidence.
    const files = new Set(
      selectTurn(ctx.db, message.root)
        .filter(({ author }) => author === 'person')
        .flatMap(({ attachments }) => attachments.map(({ sha256 }) => sha256))
        .filter((sha256) => held.has(sha256)),
    ).size;
    return {
      id: message.id,
      at: message.at,
      author: message.author,
      kind: message.kind,
      snippet: messageSnippet(
        message.text,
        undefined,
        drawingWord(storedProjectLang(ctx.db) ?? 'en'),
      ),
      ...(files === 0 ? {} : { files }),
    };
  });
}

const turnLabel = ({ id, kind }: FromMessage) =>
  `message ${id}${kind === null ? '' : ` (${kind})`}`;

// Where the worker finds the files of the turns: the item's own evidence, with the path to open each.
function sentFiles(turns: readonly FromMessage[]): string {
  const files = turns.reduce((sum, { files: n }) => sum + (n ?? 0), 0);
  return files === 0
    ? ''
    : `${files} file${files === 1 ? '' : 's'} the person sent ${files === 1 ? 'is' : 'are'} attached to this item as evidence: open ${files === 1 ? 'it' : 'them'} from the paths listed under Evidence.`;
}

// What is told of where an item came from, or nothing: the first line of each turn and, to who may
// run it (the assistant, the person), the command that reads them.
export function fromMessageLine(
  turns: readonly FromMessage[],
  { command = true }: { command?: boolean } = {},
): string | undefined {
  if (turns.length === 0) return undefined;
  const said = turns.map((turn) => `${turnLabel(turn)}: "${turn.snippet}"`);
  const read = command
    ? `Read the turn with otea conversation --since ${Math.max(0, (turns[0]?.id ?? 1) - 1)}.`
    : '';
  return [`Asked in the conversation, ${said.join('; ')}.`, read, sentFiles(turns)]
    .filter(Boolean)
    .join(' ');
}

// The most of the person's words a worker is given with an item, which it reads at every claim.
export const ASKED_MAX_CHARS = 1500;

// The lines of a text, whatever separates them, with nothing left in them that moves the cursor or
// turns the reading around: none of its characters starts a line of Otea's own.
const safeLines = (text: string): string[] =>
  text
    .split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/)
    .map((line) => line.replace(/[^\P{Cc}\t]|[\u202A-\u202E\u2066-\u2069]/gu, ' '));

// What the agent that holds an item is told of where it came from: it may not read the conversation,
// so it is given the person's own words, as typed, of the turns the record ties to the item for sure
// (create --from-message); of one tied by inference (made after it began and linked in a reply) only
// its first line, as it may be about something else. Past `max` characters the words are cut and said
// to be, with `rest`, the command that gives the whole. `printed`: the lines that are the person's.
export function fromMessageWords(
  ctx: Context,
  item: string,
  turns: readonly FromMessage[],
  { max, rest }: { max: number; rest: string },
): { line: string; turns: FromMessage[]; printed: string[] } | undefined {
  if (turns.length === 0) return undefined;
  const made = selectEvents(ctx.db, item).find(({ type }) => type === 'created')?.data.fromMessage;
  let room = max;
  let total = 0;
  // A person's message begins its own turn (store/conversation.ts), so their words of a turn are
  // the message that began it; a turn an agent began holds none of theirs.
  const told = turns.map((turn) => {
    const sure = turn.id === made && turn.author === 'person';
    const text = sure ? (selectMessage(ctx.db, turn.id)?.text ?? '') : '';
    if (text === '') return turn;
    total += text.length;
    if (room <= 0) return { ...turn, words: '…' };
    // Never half of a character that takes two.
    const words = text.length <= room ? text : `${text.slice(0, room).replace(/\p{Cs}$/u, '')}…`;
    room -= text.length;
    return { ...turn, words };
  });
  const cut =
    total <= max
      ? ''
      : `(The person's words are cut at ${max} of ${total} characters; all of it: ${rest}).`;
  const sent = sentFiles(turns);
  const lined = told.map((turn) => ({
    turn,
    lines: turn.words === undefined ? undefined : safeLines(turn.words),
  }));
  const printed = lined.flatMap(({ lines }) => lines ?? []);
  const short = ({ turn, lines }: (typeof lined)[number]) =>
    `${turnLabel(turn)}: "${lines?.[0] ?? safeLines(turn.snippet).join(' ')}"`;
  if (lined.every(({ lines }) => (lines?.length ?? 1) === 1)) {
    const line = `Asked in the conversation, ${lined.map(short).join('; ')}.`;
    return { line: [line, cut, sent].filter(Boolean).join(' '), turns: told, printed };
  }
  const blocks = lined.flatMap((each) =>
    each.lines === undefined
      ? [short(each)]
      : [`[${turnLabel(each.turn)}]`, ...each.lines.map((line) => `  ${line}`)],
  );
  const line = ["Asked in the conversation, in the person's words:", ...blocks, cut, sent]
    .filter(Boolean)
    .join('\n');
  return { line, turns: told, printed };
}

// How a reader is told of the turns an item came from: the person's words (the agent that holds the
// item), the first lines alone (any other agent, to which the command that reads them is refused),
// or, left out, the first lines and that command (the assistant, a reader with no agent name).
export type Asked = { max: number; rest: string } | 'snippet' | undefined;

export function askedLine(
  ctx: Context,
  item: string,
  turns: FromMessage[],
  asked: Asked,
): { line: string | undefined; turns: FromMessage[]; printed: string[] } {
  if (typeof asked === 'object') {
    const told = fromMessageWords(ctx, item, turns, asked);
    if (told) return told;
  }
  const line = fromMessageLine(turns, { command: asked === undefined });
  return { line, turns, printed: [] };
}

// The consultations, newest last: each a question and its answer. A search keeps those whose words
// are in it.
export function listConsultations(project: Project, search?: string, limit?: number): Conversation {
  return listConversation(project, {
    kind: 'consultation',
    ...(search === undefined ? {} : { search }),
    ...(limit === undefined ? {} : { limit }),
  });
}

// One attachment as the desk serves it: its entry and the stored file's path.
export function attachmentToServe(
  project: Project,
  id: string,
): { file: MessageFile & { messageId: number }; path: string } {
  const row = /^[1-9]\d{0,14}$/.test(id)
    ? (project.db
        .prepare(
          `SELECT id, message_id AS messageId, filename AS name, content_type AS contentType, kind, size, sha256
           FROM conversation_attachments WHERE id = ?`,
        )
        .get(Number(id)) as (MessageFile & { messageId: number }) | undefined)
    : undefined;
  const path = row && evidenceFile(project.dataDir, row.sha256);
  if (!row || !path || !existsSync(path)) {
    throw new OteaError('not_found', `Attachment "${id}" not found`);
  }
  refuseChanged(project.dataDir, row.sha256, row.name);
  return { file: row, path };
}

// A path an agent can open for each attachment of a message: a copy of the stored file under the
// name it came with, in files/m<its number>/.
// A file that cannot be made available (the stored copy is gone, the disk refuses) is a problem noted
// for it, never an error that stops the rest.
export function openablePaths(
  project: Project,
  messages: readonly Message[],
): { paths: Map<number, string>; problems: Map<number, string> } {
  const paths = new Map<number, string>();
  const problems = new Map<number, string>();
  for (const message of messages) {
    for (const file of message.attachments) {
      try {
        const stored = { sha256: file.sha256, filename: file.name };
        const copy = namedReadCopy(project.dataDir, `m${file.id}`, stored, project.db);
        if ('problem' in copy) problems.set(file.id, COPY_PROBLEM[copy.problem]);
        else paths.set(file.id, copy.path);
      } catch (error) {
        problems.set(file.id, error instanceof Error ? error.message : String(error));
      }
    }
  }
  return { paths, problems };
}

export function attachmentPaths(project: Project, message: Message): Map<number, string> {
  return openablePaths(project, [message]).paths;
}
