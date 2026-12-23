import type { Channel } from '../core/authority.ts';
import { deliverables, isClosed, positionOf } from '../core/board/engine.ts';
import { SAME, stepById } from '../core/board/model.ts';
import {
  hangingFrom,
  type ItemNote,
  NOTE_ANSWERED,
  NOTE_EDITED,
  NOTE_LEFT,
  NOTE_WITHDRAWN,
  type NoteAnchor,
  newNotesText,
  notesOf,
  repliedText,
  unansweredOf,
  waitNoteText,
} from '../core/board/notes.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { activeLease } from '../core/lease.ts';
import { legacyOf, noteWhere, type Proposal, parsePlace } from '../core/note-place.ts';
import { joinTransaction, transaction } from '../store/database.ts';
import {
  appendEvent,
  findEvidence,
  type ItemRecord,
  selectEvents,
  selectLeases,
} from '../store/queries.ts';
import type { Context } from './context.ts';
import { type Files, type NewBox, placeOfNote } from './diagrams.ts';
import { handInIdOf, newestRound } from './hand-in-rounds.ts';
import { requireItem, requireWritableItem, systemClock } from './items.ts';
import { assertMayWriteItem } from './lease-take.ts';
import { itemOnBoard, type LiveBoard, liveBoardOf, type Worker, workerOf } from './next.ts';
import { liftSetAside } from './set-aside.ts';

// Notes from the person while an agent does a step (core/board/notes.ts): the person leaves one
// (the page, the phone included) without moving the item; the agent answers it with otea reply,
// and hands off only once every note of the round is answered. Agents never open a thread: what
// they ask the person goes through otea ask (questions.ts), which changes the turn.

type Why =
  | 'not_person'
  | 'not_agent'
  | 'empty'
  | 'not_working'
  | 'not_reviewing'
  | 'went'
  | 'anchor'
  | 'moved';

function refuse(
  code: 'forbidden' | 'reason_required' | 'invalid_transition' | 'invalid_fields',
  id: string,
  why: Why,
  message: string,
): never {
  throw new OteaError(code, message, { kind: 'note', item: id, why });
}

export type LeaveNoteInput = {
  id: string;
  text: string;
  // A piece of evidence of the item, of any step or round, by its id, and for a recording the moment seen.
  anchor?: {
    evidence: number;
    seconds?: number;
    line?: number;
    quote?: string;
    // The quote is a whole paragraph of a document, not a phrase of it (P5-R2-8).
    whole?: boolean;
    node?: string;
    // In a PDF, the page (from 1) the point or zone is on.
    page?: number;
    // A point (x, y) or a zone (x, y, w, h) of an image, in percent from its top left corner.
    x?: number;
    y?: number;
    w?: number;
    h?: number;
    // Where in the file, as one typed place (core/note-place.ts); it replaces the fields above, which
    // are what a note said before it. Checked here, whoever sends it.
    place?: unknown;
    // The round the note was drawn on, while two are compared.
    round?: number;
  };
  actor: Actor;
  channel: Channel;
  // The id the device that wrote it gave it: a note already left under it, with the same words, is
  // answered back and no second one is left (a phone closed in the middle of a send).
  client?: string;
  // What a note kept on a phone was written on; refused on any other. Absent for a note written
  // on the page it goes from.
  on?: NoteOn;
};

// The hand-in a note was written on, and whether it was a review comment or a note to the agent at
// work: null when the phone had not read it. A round's number starts again on each step, and a
// send-back keeps the hand-off's id until the next hand-in: all three are needed.
export type NoteStage = { round: number; handoff: string; phase: 'review' | 'work' };
export type NoteOn = NoteStage | null;

// What a note written on the item now would be written on; undefined where none goes.
export function noteStage(ctx: Context, item: ItemRecord): NoteStage | undefined {
  const at = noteTarget(ctx, item);
  return at
    ? {
        round: newestRound(ctx, item),
        handoff: handInIdOf(ctx, item),
        phase: at.review ? 'review' : 'work',
      }
    : undefined;
}

function assertWrittenOn(ctx: Context, item: ItemRecord, on: NoteOn): void {
  const now = noteStage(ctx, item);
  if (on && now && on.round === now.round && on.handoff === now.handoff && on.phase === now.phase)
    return;
  throw new OteaError(
    'hand_in_moved',
    `No note left on ${item.id}: it was written on another hand-in than the one on it now`,
    { kind: 'note', item: item.id, why: 'moved' },
  );
}

// The board and the step a note goes to, or the refusal of a note on the item: the step an agent
// is doing; or the step the person reviews, where the note is a review comment for the round a
// send-back would start (`review`).
function noteTarget(
  ctx: Context,
  item: ItemRecord,
):
  | { board: LiveBoard; step: string; review?: { for: { step: string; round: number } } }
  | undefined {
  const board = liveBoardOf(ctx, item.collection);
  const at = positionOf(item.state);
  const position = isClosed(at) ? undefined : at;
  const step = board && position ? stepById(board.def, position.step) : undefined;
  if (board && step && position?.phase === 'doing' && step.doer !== 'you')
    return { board, step: step.id };
  if (board && step && position?.phase === 'review' && step.reviewer === 'you') {
    const back = step.back === SAME ? step.id : step.back;
    const { rounds } = itemOnBoard(ctx, item, board.def);
    return {
      board,
      step: step.id,
      review: { for: { step: back, round: (rounds.rounds[back] ?? 0) + 1 } },
    };
  }
  return undefined;
}

function workedOn(ctx: Context, item: ItemRecord): NonNullable<ReturnType<typeof noteTarget>> {
  return (
    noteTarget(ctx, item) ??
    refuse(
      'invalid_transition',
      item.id,
      'not_working',
      `No note left on ${item.id}: notes go to an agent while it does a step, or with your review of one, and neither is happening on it`,
    )
  );
}

// A line quoted, or a node named, as seen: trimmed, and never longer than an agent needs to find it.
const QUOTE_MAX = 200;
const NODE_MAX = 120;

function clip(text: string | undefined, max: number): string | undefined {
  const trimmed = text?.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function anchorFor(
  ctx: Files,
  item: ItemRecord,
  board: LiveBoard,
  given: NonNullable<LeaveNoteInput['anchor']>,
  together: readonly NewBox[],
): NoteAnchor {
  // Any file of the item, of this round or an earlier step's: the reader lists them all.
  const evidence = findEvidence(ctx.db, given.evidence);
  const { seconds, line, page } = given;
  const fits =
    evidence !== undefined &&
    evidence.itemId === item.id &&
    (seconds === undefined || (Number.isFinite(seconds) && seconds >= 0)) &&
    (line === undefined || (Number.isInteger(line) && line > 0)) &&
    (page === undefined || (Number.isInteger(page) && page > 0));
  if (!fits)
    refuse(
      'invalid_fields',
      item.id,
      'anchor',
      `No note left on ${item.id}: evidence #${given.evidence} is not attached to it`,
    );
  const typed = given.place === undefined ? undefined : parsePlace(given.place);
  if (typed && 'error' in typed)
    refuse('invalid_fields', item.id, 'anchor', `No note left on ${item.id}: ${typed.error}`);
  if (given.round !== undefined && !(Number.isInteger(given.round) && given.round > 0))
    refuse(
      'invalid_fields',
      item.id,
      'anchor',
      `No note left on ${item.id}: the round a note was drawn on counts from 1`,
    );
  const spot = spotOf(given);
  if (spot === null)
    refuse(
      'invalid_fields',
      item.id,
      'anchor',
      `No note left on ${item.id}: a point needs x and y between 0 and 100, and a zone a width and a height that keep it inside the image`,
    );
  const part = evidence.module ?? undefined;
  const partName = part === undefined ? undefined : board.def.parts[part]?.name;
  const quote = clip(given.quote, QUOTE_MAX);
  const node = clip(given.node, NODE_MAX);
  if (typed && 'place' in typed) {
    // On a diagram, the place is checked against the file and takes its names from it.
    const on = placeOfNote(ctx, evidence, typed.place, together);
    if ('error' in on)
      refuse('invalid_fields', item.id, 'anchor', `No note left on ${item.id}: ${on.error}`);
    return {
      evidence: evidence.id,
      filename: evidence.filename,
      ...(part === undefined ? {} : { part }),
      ...(partName === undefined ? {} : { partName }),
      // The old fields stay what the place implies: otea crop and today's desk read them.
      ...legacyOf(on.place),
      place: on.place,
      ...(given.round === undefined ? {} : { round: given.round }),
    };
  }
  return {
    evidence: evidence.id,
    filename: evidence.filename,
    ...(part === undefined ? {} : { part }),
    ...(partName === undefined ? {} : { partName }),
    ...(given.round === undefined ? {} : { round: given.round }),
    ...(seconds === undefined ? {} : { seconds }),
    ...(line === undefined ? {} : { line }),
    ...(quote === undefined ? {} : { quote }),
    ...(quote !== undefined && given.whole === true ? { whole: true as const } : {}),
    ...(node === undefined ? {} : { node }),
    ...(page === undefined ? {} : { page }),
    ...spot,
  };
}

const tenth = (n: number) => Math.round(n * 10) / 10;

// The point or zone of an image a note is on, to a tenth of a percent; {} when it is on none, null
// when what was given is no point or zone inside the image.
function spotOf(given: {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}): { x?: number; y?: number; w?: number; h?: number } | null {
  const { x, y, w, h } = given;
  if (x === undefined && y === undefined && w === undefined && h === undefined) return {};
  const inside = (n: number | undefined): n is number =>
    typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;
  if (!inside(x) || !inside(y)) return null;
  if (w === undefined && h === undefined) return { x: tenth(x), y: tenth(y) };
  if (!inside(w) || !inside(h) || w <= 0 || h <= 0 || x + w > 100.05 || y + h > 100.05) return null;
  return { x: tenth(x), y: tenth(y), w: tenth(w), h: tenth(h) };
}

// The person leaves a note on an item an agent is doing: the step, its round and the lease stay as
// they are. The note keeps its moment: the step and round, how many of the step's required
// deliverables were in, the agent at work and the evidence it is on.
export function leaveNote(
  ctx: Files,
  input: LeaveNoteInput,
  now = systemClock,
  // The new boxes proposed in the same batch, when the note comes in one (app/send-back.ts).
  together: readonly NewBox[] = [],
): ItemNote {
  const { id } = input;
  if (input.actor.kind !== 'human')
    refuse(
      'forbidden',
      id,
      'not_person',
      `No note left on ${id}: only the person leaves notes. To ask the person something: otea ask ${id} "<question>"`,
    );
  // Kept as it was written: only a note with nothing in it is refused (truth audit: a trimmed note
  // was no longer the person's text).
  const text = input.text;
  // A change proposed on a diagram says itself; every other note is its words.
  const proposes = (input.anchor?.place as { kind?: unknown } | undefined)?.kind === 'proposal';
  if (text.trim() === '' && !proposes)
    refuse('reason_required', id, 'empty', `No note left on ${id}: it has no text`);
  return joinTransaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, id);
    const before =
      input.client === undefined ? undefined : leftAs(ctx, item.id, input.client, text);
    if (before) return before;
    const at = now();
    if (input.on !== undefined) assertWrittenOn(ctx, item, input.on);
    const { board, step, review } = workedOn(ctx, item);
    // A change goes with a send-back: to an agent at work it would go at once, with no way back.
    if (proposes && !review)
      refuse(
        'invalid_transition',
        id,
        'not_reviewing',
        `No change proposed on ${id}: a change goes with your review of it, and it is not waiting for your review now. Propose it when it is handed in`,
      );
    const on = itemOnBoard(ctx, item, board.def);
    const anchor =
      input.anchor === undefined ? undefined : anchorFor(ctx, item, board, input.anchor, together);
    // Numbered past every note ever left, a withdrawn one too: a number never names two notes.
    const note = Math.max(0, ...leftNumbers(ctx, item.id)) + 1;
    const to = activeLease(item.lease, at)?.holder;
    appendEvent(ctx.db, {
      itemId: item.id,
      type: NOTE_LEFT,
      actor: input.actor,
      at,
      data: {
        note,
        text,
        step,
        stepName: stepById(board.def, step)?.name ?? step,
        round: on.round,
        delivered: deliverables(board.def, step, on.facts),
        ...(to === undefined ? {} : { to }),
        ...(anchor === undefined ? {} : { anchor }),
        ...(review === undefined ? {} : { review }),
        ...(input.client === undefined ? {} : { client: input.client }),
        channel: input.channel,
      },
    });
    // A note on an item an agent set aside is the person taking it up again (P7-R3-1).
    liftSetAside(ctx.db, { id: item.id, actor: input.actor, at, cause: 'note' }, { note });
    const left = notesOf(selectEvents(ctx.db, item.id)).find((each) => each.note === note);
    if (!left) throw new Error(`note ${note} on ${item.id} was not kept`);
    return left;
  });
}

// The note already left from the device under this id with these words; none if it was taken back.
function leftAs(ctx: Context, item: string, client: string, text: string): ItemNote | undefined {
  const events = selectEvents(ctx.db, item);
  const numbers = events
    .filter((e) => e.type === NOTE_LEFT && e.data.client === client && e.data.text === text)
    .map((e) => e.data.note);
  return notesOf(events).find((note) => numbers.includes(note.note));
}

// The board and the step an agent does on the item now: where a note to its worker can be left.
// None for an item on no board, in a review or in a step of the person's own.
export function agentStepOf(
  ctx: Context,
  item: ItemRecord,
): { board: LiveBoard; step: NonNullable<ReturnType<typeof stepById>> } | undefined {
  const board = liveBoardOf(ctx, item.collection);
  const at = positionOf(item.state);
  const step =
    board && !isClosed(at) && at.phase === 'doing' ? stepById(board.def, at.step) : undefined;
  return board && step && step.doer !== 'you' ? { board, step } : undefined;
}

// The assistant tells the agent doing a step what the person changed, as a note it must answer
// before it hands off (the person's own words, relayed: the change reached the item first). Only
// while an agent does the step; undefined for an item nobody is working on, which a worker reads
// as changed when it takes it.
export function relayChange(
  ctx: Context,
  input: { id: string; text: string; actor: Actor; channel: Channel; role?: 'assistant' },
  now = systemClock,
): ItemNote | undefined {
  const text = input.text;
  if (text.trim() === '')
    refuse(
      'reason_required',
      input.id,
      'empty',
      `Worker not told on ${input.id}: say what changed`,
    );
  const item = requireWritableItem(ctx.db, input.id);
  const found = agentStepOf(ctx, item);
  if (!found) return undefined;
  const { board, step } = found;
  const when = now();
  const on = itemOnBoard(ctx, item, board.def);
  const note = Math.max(0, ...leftNumbers(ctx, item.id)) + 1;
  const to = activeLease(item.lease, when)?.holder;
  appendEvent(ctx.db, {
    itemId: item.id,
    type: NOTE_LEFT,
    actor: input.actor,
    at: when,
    data: {
      note,
      text,
      step: step.id,
      stepName: step.name,
      round: on.round,
      delivered: deliverables(board.def, step.id, on.facts),
      relayed: true,
      // Who wrote it: shown beside the person's words, never as the person (the thread's «for you»).
      ...(input.role === undefined ? {} : { role: input.role }),
      ...(to === undefined ? {} : { to }),
      channel: input.channel,
    },
  });
  return notesOf(selectEvents(ctx.db, item.id)).find((each) => each.note === note);
}

function leftNumbers(ctx: Context, id: string): number[] {
  return selectEvents(ctx.db, id)
    .filter(({ type, data }) => type === NOTE_LEFT && typeof data.note === 'number')
    .map(({ data }) => Number(data.note));
}

export type EditNoteInput = {
  id: string;
  note: number;
  text: string;
  actor: Actor;
  channel: Channel;
};
export type WithdrawNoteInput = { id: string; note: number; actor: Actor; channel: Channel };

// A review comment of the review still open, the one the person may change or take back: once a
// send-back took it to the agent, or an approval kept it, it stays as it went.
function pendingComment(ctx: Context, item: ItemRecord, n: number, actor: Actor): ItemNote {
  if (actor.kind !== 'human')
    refuse(
      'forbidden',
      item.id,
      'not_person',
      `Note ${n} on ${item.id} unchanged: only the person changes their notes`,
    );
  const board = liveBoardOf(ctx, item.collection);
  const on = board ? itemOnBoard(ctx, item, board.def) : undefined;
  const note = on?.thread.find((each) => each.note === n);
  if (!on || !note) throw new OteaError('not_found', `${item.id} has no note ${n}`);
  const open =
    note.review !== undefined &&
    !isClosed(on.position) &&
    on.position.phase === 'review' &&
    on.position.step === note.step &&
    on.round === note.round;
  if (!open)
    refuse(
      'invalid_transition',
      item.id,
      'went',
      `Note ${n} on ${item.id} unchanged: it already went with the review it was left in`,
    );
  return note;
}

// The person changes the words of a review comment while the review is open; where it is stays.
export function editNote(ctx: Context, input: EditNoteInput, now = systemClock): ItemNote {
  const text = input.text;
  if (text.trim() === '')
    refuse(
      'reason_required',
      input.id,
      'empty',
      `Note ${input.note} on ${input.id} unchanged: it has no text`,
    );
  return joinTransaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, input.id);
    pendingComment(ctx, item, input.note, input.actor);
    appendEvent(ctx.db, {
      itemId: item.id,
      type: NOTE_EDITED,
      actor: input.actor,
      at: now(),
      data: { note: input.note, text, channel: input.channel },
    });
    const note = notesOf(selectEvents(ctx.db, item.id)).find((each) => each.note === input.note);
    if (!note) throw new Error(`note ${input.note} on ${item.id} was not kept`);
    return note;
  });
}

export type ChangeProposalInput = {
  id: string;
  note: number;
  place: unknown;
  actor: Actor;
  channel: Channel;
};

// Whether two proposals ask something of the same thing: only then is one a change of the other.
function aboutTheSame(a: Proposal, b: Proposal): boolean {
  if (a.op === 'add-node') return b.op === a.op && a.id === b.id;
  if (a.op === 'add-edge') return b.op === a.op && a.from === b.from && a.to === b.to;
  if (a.op === 'move-zone') return b.op === a.op && a.node === b.node;
  return b.op === a.op && a.node === b.node && a.edge === b.edge && a.zone === b.zone;
}

// The person changes something they proposed on a diagram while the review is open: the same note,
// under its number, about the same box or arrow. With `withdrawNote`, the one way a proposal is
// changed or taken back, so what hangs from it follows.
export function changeProposal(
  ctx: Files,
  input: ChangeProposalInput,
  now = systemClock,
): ItemNote {
  const { id } = input;
  const no = (why: string) =>
    refuse('invalid_fields', id, 'anchor', `Note ${input.note} on ${id} unchanged: ${why}`);
  return transaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, id);
    const { anchor } = pendingComment(ctx, item, input.note, input.actor);
    const was = anchor?.place;
    if (!anchor || was?.kind !== 'proposal') return no('it is no proposed change');
    const typed = parsePlace(input.place);
    if ('error' in typed) return no(typed.error);
    const wanted = typed.place;
    if (wanted.kind !== 'proposal' || !aboutTheSame(was, wanted))
      return no('it is not about the same thing');
    const file = findEvidence(ctx.db, anchor.evidence);
    if (!file) return no('its file is gone');
    const on = placeOfNote(ctx, file, wanted, [], input.note);
    if ('error' in on) return no(on.error);
    appendEvent(ctx.db, {
      itemId: item.id,
      type: NOTE_EDITED,
      actor: input.actor,
      at: now(),
      data: { note: input.note, anchor: { ...anchor, place: on.place }, channel: input.channel },
    });
    const note = notesOf(selectEvents(ctx.db, item.id)).find((each) => each.note === input.note);
    if (!note) throw new Error(`note ${input.note} on ${item.id} was not kept`);
    return note;
  });
}

// The person takes back a review comment while the review is open: it never reaches the agent, and
// neither does what only made sense with it.
export function withdrawNote(ctx: Context, input: WithdrawNoteInput, now = systemClock): void {
  joinTransaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, input.id);
    const note = pendingComment(ctx, item, input.note, input.actor);
    const thread = notesOf(selectEvents(ctx.db, item.id));
    for (const each of [note, ...hangingFrom(note, thread)])
      appendEvent(ctx.db, {
        itemId: item.id,
        type: NOTE_WITHDRAWN,
        actor: input.actor,
        at: now(),
        data: { note: each.note, channel: input.channel },
      });
  });
}

// The answer keeps the agent's name and, as every event does, the profile it declared.
export type ReplyNoteInput = {
  id: string;
  note: number;
  text: string;
  actor: Actor;
  channel: Channel;
};

export type ReplyNoteResult = { note: ItemNote; unanswered: number[]; text: string };

// The notes of the round a note was left in.
function roundOf(thread: readonly ItemNote[], note: ItemNote): ItemNote[] {
  return thread.filter(({ step, round }) => step === note.step && round === note.round);
}

// The agent answers a note: once, while no other agent holds the item. The answer says what of the
// round is still unanswered, or that the item may be handed off.
export function replyNote(ctx: Context, input: ReplyNoteInput, now = systemClock): ReplyNoteResult {
  const { id } = input;
  if (input.actor.kind !== 'agent')
    refuse('forbidden', id, 'not_agent', `Not answered: the agent answers the notes on ${id}`);
  return transaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, id);
    const at = now();
    const left = notesOf(selectEvents(ctx.db, item.id)).find(({ note }) => note === input.note);
    if (!left)
      throw new OteaError(
        'not_found',
        `${item.id} has no note ${input.note}: the person's notes are numbered (next and show print them), and a send-back reason is not one: address it, then say what you did in the note of your next handoff`,
      );
    if (left.answer)
      throw new OteaError(
        'invalid_transition',
        `Note ${input.note} on ${item.id} is already answered`,
      );
    assertMayWriteItem(ctx, item, input.actor, at);
    const text = input.text;
    if (text.trim() === '')
      refuse('reason_required', id, 'empty', `Not answered: say your answer to note ${input.note}`);
    appendEvent(ctx.db, {
      itemId: item.id,
      type: NOTE_ANSWERED,
      actor: input.actor,
      at,
      data: { note: input.note, text, channel: input.channel },
    });
    const thread = notesOf(selectEvents(ctx.db, item.id));
    const note = thread.find((each) => each.note === input.note) ?? left;
    const unanswered = unansweredOf(roundOf(thread, note));
    return { note, unanswered, text: repliedText(item.id, input.note, unanswered) };
  });
}

// The notes still unanswered in the round of the step being done.
function waiting(ctx: Context, item: ItemRecord): ItemNote[] {
  const board = liveBoardOf(ctx, item.collection);
  if (!board) return [];
  const on = itemOnBoard(ctx, item, board.def);
  if (isClosed(on.position) || on.position.phase !== 'doing') return [];
  return on.roundNotes.filter(({ answer }) => !answer);
}

// What a heartbeat or an attach adds while notes of the round wait for an answer: the text block
// and the notes; undefined when none waits.
export function agentNotes(
  ctx: Context,
  id: string,
): { text: string; notes: ItemNote[] } | undefined {
  const open = waiting(ctx, requireItem(ctx.db, id));
  if (open.length === 0) return undefined;
  return { text: newNotesText(id, open), notes: open };
}

export type NoteWaiting = { item: string; unanswered: number[]; notes: ItemNote[]; text: string };

// A note waiting for an answer from this agent: on an item it holds (its lease, even run out),
// while the step is being done. otea wait stops on it.
export function noteWaiting(ctx: Context, agent: string): NoteWaiting | undefined {
  for (const { id, lease } of selectLeases(ctx.db)) {
    if (lease.holder !== agent) continue;
    const open = waiting(ctx, requireItem(ctx.db, id));
    if (open.length === 0) continue;
    const unanswered = open.map(({ note }) => note);
    return { item: id, unanswered, notes: open, text: waitNoteText(id, open) };
  }
  return undefined;
}

export type NotesFilter = { step?: string; round?: number };

// `where`: «file · place» of a note on a file, said as the agent reads it in `otea show` (the one
// function, core/note-place.ts), so the desk and the command line name the same place.
export type NoteView = ItemNote & { where?: string };

export type NotesView = { item: string; notes: NoteView[]; worker: Worker | null };

const withWhere = (note: ItemNote): NoteView =>
  note.anchor ? { ...note, where: noteWhere(note.anchor) } : note;

// The item's notes for the page: every round's, or those of a step (its name or id; the step it
// stands on when only a round is given) and round; with the agent at work and its last sign of life.
export function notesView(
  ctx: Context,
  id: string,
  filter: NotesFilter = {},
  now = systemClock,
): NotesView {
  const item = requireItem(ctx.db, id);
  const board = liveBoardOf(ctx, item.collection);
  if (!board) return { item: item.id, notes: [], worker: null };
  const on = itemOnBoard(ctx, item, board.def);
  const wanted = filter.step?.trim().toLocaleLowerCase();
  const current = isClosed(on.position) ? undefined : on.position.step;
  const stepNamed = (id: string) => stepById(board.def, id)?.name.toLocaleLowerCase() ?? id;
  // A note is in a step and round where it was left, or, a review comment sent back, in the round
  // it went to.
  const lies = (stepId: string, name: string, round: number) => {
    if (wanted !== undefined) {
      if (stepId !== filter.step && name !== wanted) return false;
    } else if (filter.round !== undefined && current !== undefined && stepId !== current)
      return false;
    return filter.round === undefined || round === filter.round;
  };
  const notes = on.thread.filter(
    (note) =>
      lies(note.step, note.stepName.toLocaleLowerCase(), note.round) ||
      (note.review !== undefined &&
        lies(note.review.for.step, stepNamed(note.review.for.step), note.review.for.round)),
  );
  return {
    item: item.id,
    notes: notes.map(withWhere),
    worker: workerOf(ctx, item, board.def, now()) ?? null,
  };
}

// A list's mark for an item whose current round has notes: how many, how many wait for an answer,
// and the latest answer, so a page can say the agent replied without the turn changing.
export type NotesSummary = {
  count: number;
  unanswered: number;
  replied?: { note: number; by: string; at: string };
};

export function notesSummary(
  ctx: Context,
  item: ItemRecord,
  boards?: readonly LiveBoard[],
): NotesSummary | undefined {
  const board =
    boards === undefined
      ? liveBoardOf(ctx, item.collection)
      : boards.find(({ collection }) => collection === item.collection);
  if (!board) return undefined;
  const { roundNotes } = itemOnBoard(ctx, item, board.def);
  if (roundNotes.length === 0) return undefined;
  const latest = roundNotes
    .filter((note) => note.answer !== undefined)
    .sort((a, b) => (a.answer?.at ?? '').localeCompare(b.answer?.at ?? ''))
    .at(-1);
  // Only while the agent does the step is a note waiting for its answer: comments left while you
  // review go with the send-back, and a list counted them «sin respuesta» before (P5-8).
  const position = positionOf(item.state);
  const doing = !isClosed(position) && position.phase === 'doing';
  return {
    count: roundNotes.length,
    unanswered: doing ? unansweredOf(roundNotes).length : 0,
    ...(latest?.answer
      ? { replied: { note: latest.note, by: latest.answer.by, at: latest.answer.at } }
      : {}),
  };
}

// The notes of the round of the step the item stands on (show gives them as data).
export function roundNotesOf(ctx: Context, id: string): ItemNote[] {
  const item = requireItem(ctx.db, id);
  const board = liveBoardOf(ctx, item.collection);
  return board ? itemOnBoard(ctx, item, board.def).roundNotes : [];
}
