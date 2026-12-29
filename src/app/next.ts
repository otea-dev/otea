import type { Channel } from '../core/authority.ts';
import { choiceOf, type ItemChoice } from '../core/board/choices.ts';
import {
  approve,
  backWaysOf,
  type DropVia,
  drop,
  type GateAnswer,
  gateAt,
  groupStates,
  handoff,
  handoffCheck,
  type ItemFacts,
  initialPosition,
  isClosed,
  isLandStep,
  type Linked,
  laterFields,
  type Missing,
  type MoveResult,
  mayReview,
  mayTake,
  NOTE_REF,
  openWaits,
  type Position,
  positionOf,
  type Rounds,
  refusalCode,
  reopenedAt,
  roundsOf,
  sendBack,
  sentBackAt,
  stateOf,
  turnAt,
  WAIT_PARTS,
  waysOf,
} from '../core/board/engine.ts';
import {
  HANDOFF_AMENDED,
  type History,
  handoffNotes,
  historyOf,
  roundAfter,
} from '../core/board/history.ts';
import { requiredParent } from '../core/board/joins.ts';
import { type Merged, mergedFrom } from '../core/board/merged.ts';
import {
  type BoardDefinition,
  DONE,
  DROPPED,
  guardedBranch,
  type Reviewer,
  SAME,
  type Step,
  stepById,
  stepIndex,
  type Target,
} from '../core/board/model.ts';
import {
  approvalRefusalText,
  closedName,
  createdText,
  droppedText,
  dropRefusalText,
  handedText,
  idleText,
  itemAsksDiagram,
  mergeFirstText,
  mergeLines,
  type NextInput,
  NOT_TAKEN_BACK,
  nextText,
  noWayText,
  parentRequiredText,
  placeText,
  refusalText,
  reviewAgainText,
  type SentBack,
  sentBackText,
  takenBackText,
  targetName,
  wayByName,
} from '../core/board/next.ts';
import {
  type ItemNote,
  laterNotesRefusal,
  notesBlock,
  notesOf,
  notesOfRound,
  unansweredOf,
} from '../core/board/notes.ts';
import { type Proof, proofsFrom, provedPoints } from '../core/board/proofs.ts';
import { type ItemQuestion, openQuestion, questionsOf } from '../core/board/questions.ts';
import { evidenceByName, readFieldInput, stateByName, stateName } from '../core/board/reading.ts';
import { repeatedFresh, repeatedLines } from '../core/board/repeats.ts';
import { readDefinition } from '../core/board/schema.ts';
import { boardLang, type Lang } from '../core/board/templates.ts';
import { type Waiver, waiversFrom } from '../core/board/waivers.ts';
import { OteaError } from '../core/errors.ts';
import { type Actor, OTEA_ACTOR, PERSON_READER } from '../core/item.ts';
import { type Reason, reasonText } from '../core/landing-reason.ts';
import { activeLease, type Lease } from '../core/lease.ts';
import { RULES_HEADING } from '../core/rules.ts';
import type { Surface } from '../core/surface.ts';
import { closesOf, turnOf } from '../core/workflow.ts';
import { findBoardOfCollection, findVersion, listBoards } from '../store/boards.ts';
import { joinTransaction, transaction } from '../store/database.ts';
import {
  appendEvent,
  type EventRecord,
  findAgent,
  findItem,
  type ItemRecord,
  type ProfileView,
  saveOffer,
  selectEvents,
  selectEvidence,
  selectItems,
  selectOffers,
  selectRelationsOf,
  selectStartedOne,
  selectStateEntries,
} from '../store/queries.ts';
import { answeredTo, answerUnread } from './answer-unread.ts';
import { landedAhead, mergeAfterText, mergeFirstLines } from './approval-wait.ts';
import { crowdCheck } from './board-workers.ts';
import type { Carried } from './carried.ts';
import { collectionNamed } from './collections.ts';
import type { Context } from './context.ts';
import { earlierDiagrams } from './diagram-since.ts';
import { styleFor } from './diagram-style.ts';
import { type DraftRequest, draftGoneOf, draftRequestOf, handInCommand } from './draft-request.ts';
import { assertStoredWhole } from './evidence.ts';
import { assertAsksNothing } from './first-board.ts';
import {
  getItem,
  type Item,
  landMove,
  requireItem,
  requireWritableItem,
  systemClock,
  workflowOf,
} from './items.ts';
import { type LandsFirst, landsFirst, landsFirstLine, landsFirstText } from './land-order.ts';
import { landingOf, oteaLands } from './landing.ts';
import { assertMayWriteItem, type BaseTips, takeItem } from './lease-take.ts';
import { scanned } from './overlap.ts';
import { leftAt, sessionAlive, sessionOver, sessionRuns } from './presence.ts';
import { priorityOf } from './priority.ts';
import { acceptedResponsive } from './responsive.ts';
import { liftSetAside, retakeOf, retakeText, SET_ASIDE_LIFTED, setAsideOf } from './set-aside.ts';
import { earlierCaptures } from './shots.ts';
import { alreadyGiven, recordGiven, rulesFor } from './task-rules.ts';
import { approvedTipOf, type Recorded } from './tips.ts';

// What agents meet on a published board: the facts the step engine reads of an item, `next` (the
// item to take and its text) and the three moves an agent makes on a board (handoff, approve and
// send-back), each checked by the engine and worded by the one agent text writer
// (core/board/next.ts), so the CLI, MCP and Studio's preview say the same words.

export type LiveBoard = { id: string; version: number; collection: string; def: BoardDefinition };

// What a stored version says, kept by its stored words: every list asks for the board of each item,
// and reading it each time held the server. The words are read from the database on every call and
// are the key, so a kept answer is never an old one. Frozen, since every reader shares it.
const definitions = new Map<string, BoardDefinition>();
const KEPT_DEFINITIONS = 64;

function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const each of Object.values(value)) frozen(each);
    Object.freeze(value);
  }
  return value;
}

function definitionOf(stored: string): BoardDefinition {
  let def = definitions.get(stored);
  if (def === undefined) {
    if (definitions.size >= KEPT_DEFINITIONS) definitions.clear();
    def = frozen(readDefinition(stored));
    definitions.set(stored, def);
  }
  return def;
}

// The live version of the board a collection is on; undefined for a collection still on a preset.
export function liveBoardOf(ctx: Context, collection: string): LiveBoard | undefined {
  const row = findBoardOfCollection(ctx.db, collection);
  if (!row || row.liveVersion === null) return undefined;
  const version = findVersion(ctx.db, row.id, row.liveVersion);
  if (!version) return undefined;
  return {
    id: row.id,
    version: row.liveVersion,
    collection,
    def: definitionOf(version.definition),
  };
}

// Whether an agent may record the person's words on a collection (otea relay): a board can turn it
// off. A collection still on a preset has no such setting.
export function relayAllowed(ctx: Context, collection: string): boolean {
  return liveBoardOf(ctx, collection)?.def.relay !== false;
}

// Every published board that is on a collection.
export function liveBoards(ctx: Context): LiveBoard[] {
  return listBoards(ctx.db).flatMap((row) =>
    row.collection === null ? [] : (liveBoardOf(ctx, row.collection) ?? []),
  );
}

// The item's moves as the engine replays them (core/board/history.ts), the moves taken back left
// out.
function historyFor(
  item: ItemRecord,
  def: BoardDefinition,
  events: ReturnType<typeof selectEvents>,
): History {
  return historyOf(events, {
    initial: def.steps[0]?.id ?? item.state,
    createdAt: item.createdAt,
  });
}

// The live board with this id, when it is published on a collection.
export function liveBoardById(ctx: Context, id: string): LiveBoard | undefined {
  const row = listBoards(ctx.db).find((board) => board.id === id);
  return row?.collection == null ? undefined : liveBoardOf(ctx, row.collection);
}

// The board an item's parts are on: the one its board divides into (itself for SAME).
export function partsBoardOf(ctx: Context, board: LiveBoard): LiveBoard | undefined {
  const split = board.def.split;
  if (!split) return undefined;
  return split.board === SAME ? board : liveBoardById(ctx, split.board);
}

// Another item as a wait reads it: its board and, while open, its step, by name. `blocking`: read
// as a blocker or a part, whose work must be in before the item waiting for it goes on: a Done item
// whose protected branch is not merged yet (on a board with no land step, where Done is merged
// already) still holds it, as `unmerged`.
function linkedOf(ctx: Context, id: string, waited = false): Linked {
  const item = requireItem(ctx.db, id);
  const board = liveBoardOf(ctx, item.collection);
  if (!board) {
    const closed = closesOf(workflowOf(ctx, item), item.state) !== undefined;
    return { id, board: item.collection, ...(closed ? {} : { step: item.state }), closed };
  }
  const position = positionOf(item.state);
  if (isClosed(position)) {
    if (waited && waitsToMerge(ctx, board, item))
      return { id, board: board.def.name, closed: false, unmerged: true };
    return { id, board: board.def.name, closed: true };
  }
  const step = stepById(board.def, position.step)?.name ?? position.step;
  return { id, board: board.def.name, step, closed: false };
}

export type Links = { parts: Linked[]; blockers: Linked[]; blocking: Linked[] };

// An item's parts (its children, on any board), what blocks it and what it blocks, oldest first.
export function linksOf(ctx: Context, id: string): Links {
  const relations = selectRelationsOf(ctx.db, id);
  const into = (kind: string) =>
    relations
      .filter((r) => r.kind === kind && r.to === id)
      .map(({ from }) => linkedOf(ctx, from, true));
  return {
    parts: into('parent'),
    blockers: into('blocks'),
    blocking: relations
      .filter((r) => r.kind === 'blocks' && r.from === id)
      .map(({ to }) => linkedOf(ctx, to)),
  };
}

export type RoundNote = { step: string; round: number; note: string; at: string; by: string };

export type ItemOnBoard = {
  position: Position;
  facts: ItemFacts;
  rounds: Rounds;
  round: number;
  notes: RoundNote[];
  links: Links;
  // While a step is being done, the send-back that started its round, or the approval that did
  // when the reviewer said something with it.
  sentBack?: SentBack;
  approved?: SentBack;
  // Every note the person left on the item (core/board/notes.ts), oldest first, and those of the
  // round of the step it stands on now.
  thread: ItemNote[];
  roundNotes: ItemNote[];
  // Every question an agent asked the person on the item (core/board/questions.ts), oldest first,
  // those of the round of the step it stands on now, and the one of them still unanswered while the
  // step is being done: the person has the turn until they answer it.
  questions: ItemQuestion[];
  roundQuestions: ItemQuestion[];
  asking?: ItemQuestion;
  // The checklist points proved in the round of the step it stands on (core/board/proofs.ts).
  proofs: Proof[];
  // The files the person waived for this item (core/board/waivers.ts).
  waivers: Waiver[];
  // The option the person picked last, on an item that carries options (core/board/choices.ts).
  chosen?: ItemChoice;
};

// The approval that started the round of the step being done, when the reviewer said something
// with it (P6-11): its note, who, when and the review it came from.
function approvedOf(
  def: BoardDefinition,
  position: Position,
  history: History,
): SentBack | undefined {
  if (isClosed(position) || position.phase !== 'doing') return undefined;
  const index = history.moves.length - 1;
  const move = history.moves[index];
  const said = history.said[index];
  if (!move || !said?.text?.trim()) return undefined;
  const from = positionOf(move.from);
  const to = positionOf(move.to);
  if (isClosed(from) || from.phase !== 'review' || isClosed(to) || to.step !== position.step)
    return undefined;
  if (from.step === position.step) return undefined;
  return {
    note: said.text,
    by: { kind: said.by.kind, name: said.by.name },
    ...(said.relayedBy === undefined ? {} : { relayedBy: said.relayedBy }),
    at: move.at,
    step: stepById(def, from.step)?.name ?? from.step,
    round: roundAfter(def, history, from.step, index),
  };
}

// The send-back that started the round of the step being done, with its note, who sent it, when
// and the review it came from; undefined when the round began any other way.
function sentBackOf(
  def: BoardDefinition,
  position: Position,
  history: History,
): SentBack | undefined {
  if (isClosed(position) || position.phase !== 'doing') return undefined;
  const reopened = reopenedAt(history.moves, position.step);
  const reopen = history.moves[reopened];
  const why = history.said[reopened];
  if (reopen && why) {
    return {
      note: why.text ?? '',
      by: { kind: why.by.kind, name: why.by.name },
      ...(why.relayedBy === undefined ? {} : { relayedBy: why.relayedBy }),
      at: reopen.at,
      step: closedName(def, positionOf(reopen.from)),
      round: roundAfter(def, history, position.step, reopened + 1),
      reopened: true,
    };
  }
  const index = sentBackAt(def, history.moves, position.step);
  const move = history.moves[index];
  const said = history.said[index];
  if (!move || !said) return undefined;
  const from = positionOf(move.from);
  if (isClosed(from)) return undefined;
  return {
    note: said.text ?? '',
    by: { kind: said.by.kind, name: said.by.name },
    ...(said.relayedBy === undefined ? {} : { relayedBy: said.relayedBy }),
    at: move.at,
    step: stepById(def, from.step)?.name ?? from.step,
    round: roundAfter(def, history, from.step, index),
  };
}

// What an agent does while doing a step, short of handing it off: taking the item, attaching its
// evidence, changing its fields.
const STEP_WORK = new Set(['evidence_added', 'updated']);

// The agents that did the step the item stands in, in its current round (since `since`): each one
// that handed the item off out of the step's doing or, while the item stood in that doing,
// attached evidence to it or changed its fields (the step's work, even when another agent handed
// it off). Claiming it and letting it go untouched is not work: that agent may still review it. Work of an earlier round, or done in another step, does not count. None of them
// reviews the step, nor relays the decision on it.
function roundWorkers(
  position: Position,
  events: readonly EventRecord[],
  since: string | undefined,
): string[] {
  if (isClosed(position) || since === undefined) return [];
  const doing = (state: unknown) => {
    const at = positionOf(String(state));
    return !isClosed(at) && at.step === position.step && at.phase === 'doing';
  };
  const out = new Set<string>();
  let state: unknown;
  for (const event of events) {
    const before = state;
    if (event.type === 'created') state = event.data.state;
    if (event.type === 'transitioned') state = event.data.to;
    if (event.at < since || event.actor.kind !== 'agent') continue;
    const moved = event.type === 'transitioned' && doing(event.data.from);
    if (moved || (STEP_WORK.has(event.type) && doing(before))) out.add(event.actor.name);
  }
  return [...out];
}

// The moves a board item offers as the engine reads the item: a way on that a lead that holds
// leaves out is no move, and the ways it keeps come in the engine's order (the lead first), so the
// page's primary takes the lead (P4-R3-1). The rest of the moves stay as the workflow lists them.
export function boardMoves<M extends { to: string }>(
  ctx: Context,
  item: ItemRecord,
  moves: readonly M[],
): M[] {
  const board = liveBoardOf(ctx, item.collection);
  const position = positionOf(item.state);
  if (!board || isClosed(position)) return [...moves];
  const step = stepById(board.def, position.step);
  if (!step?.lead) return [...moves];
  const all = waysOf(board.def, step.id);
  const kept = waysOf(board.def, step.id, { fields: item.fields });
  const on = moves.filter(({ to }) => all.includes(to));
  const ordered = kept.flatMap((way) => on.filter(({ to }) => to === way));
  let next = 0;
  return moves.flatMap((move) => {
    if (!all.includes(move.to)) return [move];
    const taken = ordered[next++];
    return taken === undefined ? [] : [taken];
  });
}

// The item as the engine reads it: its fields (title included), its evidence by part and when, the
// rounds of each step, read from its moves, its parts and what blocks it, the note of each round
// handed off, and the send-back its current round started with.
export function itemOnBoard(ctx: Context, item: ItemRecord, def: BoardDefinition): ItemOnBoard {
  const position = positionOf(item.state);
  const events = selectEvents(ctx.db, item.id);
  const history = historyFor(item, def, events);
  const rounds = roundsOf(def, history.initial, history.createdAt, history.moves);
  const evidence = selectEvidence(ctx.db, item.id).flatMap((entry) =>
    entry.module === null
      ? []
      : [{ part: entry.module, at: entry.createdAt, size: entry.size, sha256: entry.sha256 }],
  );
  const step = isClosed(position) ? undefined : position.step;
  const startedAt = step === undefined ? undefined : rounds.startedAt[step];
  const links = linksOf(ctx, item.id);
  const sentBack = sentBackOf(def, position, history);
  const approved = sentBack === undefined ? approvedOf(def, position, history) : undefined;
  const round = step === undefined ? 0 : (rounds.rounds[step] ?? 1);
  const thread = notesOf(events);
  const roundNotes = notesOfRound(thread, step, round);
  const unanswered =
    isClosed(position) || position.phase !== 'doing' ? [] : unansweredOf(roundNotes);
  const questions = questionsOf(events);
  const roundQuestions = questions.filter((q) => q.step === step && q.round === round);
  const asking =
    isClosed(position) || position.phase !== 'doing' ? undefined : openQuestion(events);
  const did = roundWorkers(position, events, startedAt);
  const proofs = step === undefined ? [] : proofsFrom(events, startedAt);
  const chosen = choiceOf(events);
  const waivers = step === undefined ? [] : waiversFrom(events, startedAt);
  const facts: ItemFacts = {
    fields: { ...item.fields, title: item.title },
    evidence,
    ...(startedAt === undefined ? {} : { roundStartedAt: startedAt }),
    ...(sentBack === undefined ? {} : { sentBack: true }),
    parts: links.parts,
    blockers: links.blockers,
    ...(unanswered.length === 0 ? {} : { unanswered }),
    ...(did.length === 0 ? {} : { did }),
    ...(proofs.length === 0 ? {} : { proofs: provedPoints(proofs) }),
    ...(waivers.length === 0 ? {} : { waived: waivers.map(({ part }) => part) }),
  };
  const notes = handoffNotes(def, history).map(({ step: id, round: n, note, at, by }) => ({
    step: stepById(def, id)?.name ?? id,
    round: n,
    note,
    at,
    by: by.name,
  }));
  return {
    position,
    facts,
    rounds,
    round,
    notes,
    links,
    ...(sentBack === undefined ? {} : { sentBack }),
    ...(approved === undefined ? {} : { approved }),
    thread,
    roundNotes,
    questions,
    roundQuestions,
    ...(asking === undefined ? {} : { asking }),
    proofs,
    waivers,
    ...(chosen === undefined ? {} : { chosen }),
  };
}

// What an item's page reads of it on a board (PLAN §9.1): its parts and the board they are on,
// what blocks it and what it blocks, each round's note, and, on a board that protects a branch,
// the branch and what its gates allow now.
export type BoardBlock = {
  parts: Linked[];
  partsBoard: string | null;
  blockers: Linked[];
  blocking: Linked[];
  notes: RoundNote[];
  gates: { push: GateAnswer; merge: GateAnswer } | null;
  branch: { value: string; repo?: string } | null;
  // While its step is being done: what the handoff still lacks, as the engine checks it.
  missing: Missing[];
  // While its step is being done after a send-back: the note it came back with, and from whom.
  sentBack?: SentBack;
  // On a Pedido an agent drafts a board on: that board, and how the draft is handed in.
  request?: DraftRequest;
  // On a Pedido whose handed-in draft is no longer there (draft-request.ts).
  draftGone?: true;
  // The notes the person left on the item, every round's, oldest first, when there are any.
  thread?: ItemNote[];
  // The questions agents asked the person on the item, every round's, oldest first, and the one
  // that waits for the person's answer now, when there are any.
  questions?: ItemQuestion[];
  asking?: ItemQuestion;
  // The option the person picked last, on an item that carries options.
  chosen?: ItemChoice;
  // While an agent's step is being done: the agent at work on it and when it last gave a sign of
  // life (any call, a heartbeat included), so the page can warn that a note may go unread.
  worker?: Worker;
  // Once closed: the agent that did its last step's work and who approved it, as the moves say.
  closedBy?: ClosedBy;
  // Once Done: that its branch was merged (otea merged), with the PR and commit when given.
  merged?: Merged;
  // The checklist points proved in the round of the step it stands on (otea tick).
  proofs?: Proof[];
  // The files the person waived for the item: its handoff went (or goes) without them.
  waived?: Waiver[];
  // Each checklist that asks for proof, point by point: ticked or not, and its proof this round.
  checklists?: ProvedChecklist[];
};

export type ProvedPoint = { id: string; name: string; ticked: boolean; proof?: Proof };
// `asks`: the checklist asks for proof («pide prueba»); one that does not is listed only once a
// point of it was proved anyway, so the proof shows on the page and not only in the history.
export type ProvedChecklist = {
  part: string;
  name: string;
  asks: boolean;
  points: ProvedPoint[];
};

// The checklists of the board that ask for proof, and those with a point proved anyway, each point with whether it is ticked and the
// proof it has in the round.
function provedChecklists(
  def: BoardDefinition,
  fields: Readonly<Record<string, unknown>>,
  proofs: readonly Proof[],
): ProvedChecklist[] {
  return Object.values(def.parts)
    .filter(
      (part) =>
        part.kind === 'check' &&
        (part.proof === true || proofs.some((one) => one.part === part.id)),
    )
    .map((part) => {
      const ticked = new Set(tickedOf(fields[part.id]));
      return {
        part: part.id,
        name: part.name,
        asks: part.proof === true,
        points: part.options.map(({ id, name }) => {
          const proof = proofs.find((one) => one.part === part.id && one.point === id);
          return { id, name, ticked: ticked.has(id), ...(proof === undefined ? {} : { proof }) };
        }),
      };
    });
}

function tickedOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'string' || value.trim() === '') return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

// `doerProfile`: the profile the doer handed the work off under (P3C-R2-5), not the one it has now.
// `doneByPerson`: the person did its last step's work, a step of theirs (P4-R3-3); no agent is named.
export type ClosedBy = {
  doer?: string;
  doerProfile?: ProfileView;
  reviewer?: Actor;
  // The agent that relayed the reviewer's decision as the person's word (otea relay): the person
  // did not make it themselves.
  reviewerRelayedBy?: string;
  doneByPerson?: true;
};

// Who did a closed item's work and who approved it: the last agent that handed the item off out of
// a step's doing, and the last one that moved it out of a review (or, for a step nobody reviews
// that the person closed, the person). An agent that only landed it (the land step) did not do it.
// When the last step's work was the person's own (a step they do), they did it, not an agent that
// handed it to them before (P4-R3-3).
function closedByOf(def: BoardDefinition, events: readonly EventRecord[]): ClosedBy {
  const out: ClosedBy = {};
  for (const event of events) {
    if (event.type !== 'transitioned') continue;
    const from = positionOf(String(event.data.from));
    if (isClosed(from)) continue;
    const landing = isLandStep(def, from.step);
    if (from.phase === 'doing' && event.actor.kind === 'agent' && !landing) {
      out.doer = event.actor.name;
      if (event.profile) out.doerProfile = event.profile;
      else delete out.doerProfile;
      delete out.doneByPerson;
    }
    const theirs = stepById(def, from.step)?.doer === 'you';
    if (from.phase === 'doing' && event.actor.kind === 'human' && theirs && !landing) {
      delete out.doer;
      delete out.doerProfile;
      out.doneByPerson = true;
    }
    if (from.phase === 'review') {
      out.reviewer = event.actor;
      if (typeof event.data.via === 'string') out.reviewerRelayedBy = event.data.via;
      else delete out.reviewerRelayedBy;
    }
  }
  const last = events.findLast(({ type }) => type === 'transitioned');
  if (!out.reviewer && last?.actor.kind === 'human') {
    out.reviewer = last.actor;
    if (typeof last.data.via === 'string') out.reviewerRelayedBy = last.data.via;
  }
  return out;
}

export type Worker = { name: string; lastSeen: string | null; holds: boolean };

// The agent doing the item's step now: the one holding its lease (even run out); none on a step the
// person does, nobody holds, or off a doing phase.
export function workerOf(
  ctx: Context,
  item: ItemRecord,
  def: BoardDefinition,
  at: string = systemClock(),
): Worker | undefined {
  const position = positionOf(item.state);
  if (isClosed(position) || position.phase !== 'doing') return undefined;
  const step = stepById(def, position.step);
  if (!step || step.doer === 'you') return undefined;
  const name = item.lease?.holder;
  if (name === undefined) return undefined;
  const holds = activeLease(item.lease, at)?.holder === name;
  return { name, lastSeen: findAgent(ctx.db, name)?.lastSeen ?? null, holds };
}

function filled(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

export function boardBlockOf(ctx: Context, item: ItemRecord): BoardBlock | undefined {
  const board = liveBoardOf(ctx, item.collection);
  if (!board) return undefined;
  const on = itemOnBoard(ctx, item, board.def);
  const guarded = guardedBranch(board.def);
  const value = guarded ? item.fields[guarded.id] : undefined;
  const repo = guarded?.guard.repo === undefined ? undefined : item.fields[guarded.guard.repo];
  const gate = (action: 'push' | 'merge') => gateAt(board.def, on.position, action);
  const request = draftRequestOf(ctx, item.id);
  const worker = workerOf(ctx, item, board.def);
  const events = selectEvents(ctx.db, item.id);
  const merged = mergedFrom(events);
  const checklists = provedChecklists(board.def, item.fields, on.proofs);
  return {
    parts: on.links.parts,
    partsBoard: partsBoardOf(ctx, board)?.def.name ?? null,
    blockers: on.links.blockers,
    blocking: on.links.blocking,
    notes: on.notes,
    gates: guarded ? { push: gate('push'), merge: gate('merge') } : null,
    branch: filled(value) ? { value, ...(filled(repo) ? { repo } : {}) } : null,
    missing:
      isClosed(on.position) || on.position.phase !== 'doing'
        ? []
        : handoffCheck(board.def, on.position.step, on.facts).missing,
    ...(on.sentBack === undefined ? {} : { sentBack: on.sentBack }),
    ...(request === undefined ? {} : { request }),
    ...(request === undefined && draftGoneOf(ctx, item) ? { draftGone: true as const } : {}),
    ...(on.thread.length === 0 ? {} : { thread: on.thread }),
    ...(on.questions.length === 0 ? {} : { questions: on.questions }),
    ...(on.asking === undefined ? {} : { asking: on.asking }),
    ...(on.chosen === undefined ? {} : { chosen: on.chosen }),
    ...(worker === undefined ? {} : { worker }),
    ...(isClosed(on.position) ? { closedBy: closedByOf(board.def, events) } : {}),
    ...(merged === undefined ? {} : { merged }),
    ...(on.proofs.length === 0 ? {} : { proofs: on.proofs }),
    ...(on.waivers.length === 0 ? {} : { waived: on.waivers }),
    ...(checklists.length === 0 ? {} : { checklists }),
  };
}

// The round of the step an item is on, as the engine counts it (what `otea next` says); undefined
// off a board, 0 once closed. `boards` lets a list read the live boards once.
export function boardRoundOf(
  ctx: Context,
  item: ItemRecord,
  boards: readonly LiveBoard[] = liveBoards(ctx),
): number | undefined {
  const board = boards.find(({ collection }) => collection === item.collection);
  if (!board) return undefined;
  // A closed item is in no round: 0, so no list falls back to counting rounds across its steps.
  if (isClosed(positionOf(item.state))) return 0;
  return itemOnBoard(ctx, item, board.def).round;
}

// What a list row says of a closed board item: the agent that did its work (never the one that only
// landed it), and, on a board whose protected branch is merged after Done, whether it was merged.
export type RowFacts = {
  doer?: string;
  doerProfile?: ProfileView;
  merge?: 'waiting' | 'merged';
};

export function rowFactsOf(
  ctx: Context,
  item: ItemRecord,
  boards: readonly LiveBoard[] = liveBoards(ctx),
): RowFacts {
  const board = boards.find(({ collection }) => collection === item.collection);
  if (!board || !isClosed(positionOf(item.state))) return {};
  const events = selectEvents(ctx.db, item.id);
  const { doer, doerProfile } = closedByOf(board.def, events);
  const out: RowFacts = doer ? { doer, ...(doerProfile ? { doerProfile } : {}) } : {};
  if (waitsToMerge(ctx, board, item)) out.merge = 'waiting';
  else if (mergedFrom(events)) out.merge = 'merged';
  return out;
}

// `next`'s text for one item, as the agent `me` reads it; undefined off a board.
export function itemNextText(
  ctx: Context,
  item: ItemRecord,
  me?: string,
  now = systemClock,
  look?: Look,
): string | undefined {
  const board = liveBoardOf(ctx, item.collection);
  if (!board) return undefined;
  return textFor(ctx, item, board.def, now(), me, look);
}

// How the text reads, when not whole with the fields one line each: brief (--brief), and how the
// item's fields come (see NextInput).
export type Look = Pick<NextInput, 'brief' | 'startsAs' | 'onFrom'> & {
  // A brief reading that keeps the rules: a second reading of a step that showed them.
  keepRules?: true;
};

// The agent the person left a stuck item for (Reasignar), while no agent has claimed or moved it
// since; undefined otherwise.
export function leftFor(ctx: Context, id: string): string | undefined {
  const last = selectEvents(ctx.db, id).findLast(({ type }) =>
    ['claimed', 'released', 'transitioned'].includes(type),
  );
  if (last?.type !== 'released' || last.actor.kind !== 'human') return undefined;
  const { cause, next } = last.data;
  return cause === 'reassign' && typeof next === 'string' ? next : undefined;
}

// The agent that last let go of the item (otea release), and why, while it has not moved, been
// claimed nor had its set-aside lifted since; undefined otherwise.
function agentRelease(ctx: Context, id: string): { agent: string; cause: unknown } | undefined {
  const last = selectEvents(ctx.db, id).findLast(({ type }) =>
    ['claimed', 'released', 'transitioned', SET_ASIDE_LIFTED].includes(type),
  );
  if (last?.type !== 'released' || last.actor.kind !== 'agent') return undefined;
  return { agent: last.actor.name, cause: last.data.cause };
}

// The agent that set the item aside for later (otea release --later), while nothing lifted it
// (app/set-aside.ts); undefined otherwise.
export function setAsideBy(ctx: Context, id: string): string | undefined {
  return setAsideOf(selectEvents(ctx.db, id))?.by;
}

// Why the item cannot be set aside for later now: it is not agent work right now (P7-R3-1). It
// waits for its parts or what blocks it, or for the person (their turn, or their answer to a
// question): next offers it again on its own then, and a set-aside would only hide it once it is
// back. Undefined when it is agent work.
export function setAsideRefusal(ctx: Context, item: ItemRecord): OteaError | undefined {
  const board = liveBoardOf(ctx, item.collection);
  const turn = turnOf(workflowOf(ctx, item), item.state);
  const position = positionOf(item.state);
  const where = board ? placeText(board.def, position) : item.state;
  const nothing = 'nothing to set aside.';
  if (turn === 'none')
    return new OteaError('item_closed', `${item.id} is closed (${where}): ${nothing}`);
  if (turn !== 'agent')
    return new OteaError(
      'not_claimable',
      `${item.id} is in ${where}, on the person’s turn: otea next offers it again once it is back on an agent’s; ${nothing}`,
    );
  if (!board || isClosed(position)) return undefined;
  const on = itemOnBoard(ctx, item, board.def);
  if (on.asking)
    return new OteaError(
      'not_claimable',
      `${item.id} waits for the person’s answer to ${on.asking.by}’s question: otea next offers it again once they answer; ${nothing}`,
    );
  const step = stepById(board.def, position.step);
  if (position.phase !== 'doing' || step === undefined) return undefined;
  for (const wait of openWaits(step, on.facts)) {
    const open = (wait.open ?? []).filter(({ unmerged }) => !unmerged).map(({ id }) => id);
    if (open.length === 0) continue;
    const what = wait.ref === WAIT_PARTS ? 'its parts' : 'what blocks it';
    return new OteaError(
      wait.ref === WAIT_PARTS ? 'children_open' : 'blockers_open',
      `${item.id} waits for ${what} (${open.join(', ')}): otea next offers it again once they close; ${nothing}`,
    );
  }
  return undefined;
}

// Why the item, agent work now, is not set aside for later: the person may want it now (P7-R3-8).
// A note of theirs waits for an answer; or they took it up again after an agent set it aside, and
// asked nothing since: only their newer words, relayed (`quote`), set it aside again. Undefined
// when it may be set aside.
export function wantedNowRefusal(
  ctx: Context,
  item: ItemRecord,
  quote?: string,
): OteaError | undefined {
  const board = liveBoardOf(ctx, item.collection);
  const position = positionOf(item.state);
  if (board && !isClosed(position) && position.phase === 'doing') {
    const open = itemOnBoard(ctx, item, board.def).roundNotes.filter(({ answer }) => !answer);
    if (open.length > 0)
      return new OteaError('invalid_transition', laterNotesRefusal(item.id, open));
  }
  const retake = retakeOf(selectEvents(ctx.db, item.id));
  // On a board that turned relay off a quote lifts nothing: Otea cannot check the person said it.
  const relays = relayAllowed(ctx, item.collection);
  if (!retake || (quote && relays)) return undefined;
  const taken = `Not set aside ${item.id}: the person took it up again (${retakeText(retake)}) after ${retake.by} set it aside: do it now.`;
  return new OteaError(
    'invalid_transition',
    relays
      ? `${taken} If they asked since to leave it for later, set it aside with their words: otea release ${item.id} --later --quote "<their words>" --from-message <id of their message in the Assistant view>`
      : `${taken} This board does not take their words through an agent: if they may want it left for later, ask them with otea ask ${item.id} "<your question>".`,
  );
}

// What next and show say while the person took the item up again (P5-R3-8): an agent that had
// heard «leave it for later» held off, unsure its set-aside had held.
export function retakeLine(ctx: Context, id: string): string | undefined {
  const retake = retakeOf(selectEvents(ctx.db, id));
  return retake ? `The person took it up again (${retakeText(retake)}): do it now.` : undefined;
}

// What otea wait adds to the item it wakes an agent for (P7-R3-8, P5-R3-8): that the person took
// it up again, and their notes still unanswered in the round, in their words, with the reply. Its
// row alone said neither, and the agent set the item aside again.
export function wokeLines(ctx: Context, id: string): string[] {
  const item = findItem(ctx.db, id);
  const board = item && liveBoardOf(ctx, item.collection);
  const position = item && positionOf(item.state);
  if (!item || !board || !position || isClosed(position)) return [];
  const on = itemOnBoard(ctx, item, board.def);
  const retake = retakeLine(ctx, id);
  const open = position.phase === 'doing' ? on.roundNotes.filter(({ answer }) => !answer) : [];
  return [...(retake ? [retake] : []), ...notesBlock(id, open)];
}

// Once an item closes, what waited for it as a part or a blocker and stood aside for later is
// agent work again: its set-aside lifts, saying so (P7-R3-1). It waited until now, so the agent
// that set it aside was waiting for exactly this.
export function liftWhenWaitsClose(ctx: Context, closed: string, actor: Actor, at: string): void {
  for (const relation of selectRelationsOf(ctx.db, closed)) {
    if (relation.from !== closed || (relation.kind !== 'parent' && relation.kind !== 'blocks'))
      continue;
    const waiting = findItem(ctx.db, relation.to);
    if (!waiting || setAsideBy(ctx, waiting.id) === undefined) continue;
    const board = liveBoardOf(ctx, waiting.collection);
    const position = positionOf(waiting.state);
    if (!board || isClosed(position) || position.phase !== 'doing') continue;
    const kind = relation.kind === 'parent' ? 'parts' : 'blockers';
    if (!stepById(board.def, position.step)?.waits.includes(kind)) continue;
    if (waitsOpen(board.def, itemOnBoard(ctx, waiting, board.def))) continue;
    liftSetAside(ctx.db, { id: waiting.id, actor, at, cause: kind }, { after: closed });
  }
}

// What next and wait add when they offer an agent the item it just let go of: a plain release
// leaves it free, so it comes straight back, and the agent stopped waiting, then polled on its
// own (P3C-R3-2). Undefined for any other item.
export function laterLine(ctx: Context, id: string, agent: string): string | undefined {
  const released = agentRelease(ctx, id);
  if (released?.agent !== agent || released.cause !== 'release') return undefined;
  return `You released ${id}: if the person asked to leave it for later, otea release ${id} --later --quote "<their words>" sets it aside, so next and wait skip it (their words, from the Assistant view or their note: otherwise ask them with otea ask); then keep waiting with otea wait, never a polling loop of your own.`;
}

// On a Pedido an agent drafts a board on, how to hand the draft in follows the instructions of the
// step it stands on: the agent reads it where it reads any step's, apart from the person's words.
function withHandIn(
  ctx: Context,
  item: ItemRecord,
  def: BoardDefinition,
  me?: string,
): BoardDefinition {
  const position = positionOf(item.state);
  if (isClosed(position)) return def;
  const request = draftRequestOf(ctx, item.id, me);
  if (!request || request.published) return def;
  const steps = def.steps.map((step) => {
    if (step.id !== position.step) return step;
    const take = [step.instructions.take.trim(), request.instructions].filter(Boolean).join('\n\n');
    // Handing the draft in is the handoff: the step asks for nothing otea handoff would carry.
    return { ...step, hand: [], instructions: { ...step.instructions, take } };
  });
  return { ...def, steps };
}

// The item `id` is part of, as next names it: its title, board and step (no step once closed).
function parentOf(ctx: Context, id: string): NextInput['parent'] {
  const relation = selectRelationsOf(ctx.db, id).find((r) => r.kind === 'parent' && r.from === id);
  const item = relation ? findItem(ctx.db, relation.to) : undefined;
  if (!relation || !item) return undefined;
  const linked = linkedOf(ctx, relation.to);
  return {
    id: item.id,
    title: item.title,
    board: linked.board,
    ...(linked.closed || linked.step === undefined ? {} : { step: linked.step }),
  };
}

// What the item `id` implements (`id implements X`), as next names a parent: title, board and step.
function implementedBy(ctx: Context, id: string): NonNullable<NextInput['parent']>[] {
  return selectRelationsOf(ctx.db, id)
    .filter((r) => r.kind === 'implements' && r.from === id)
    .flatMap(({ to }) => {
      const item = findItem(ctx.db, to);
      if (!item) return [];
      const linked = linkedOf(ctx, to);
      return [
        {
          id: item.id,
          title: item.title,
          board: linked.board,
          ...(linked.closed || linked.step === undefined ? {} : { step: linked.step }),
        },
      ];
    });
}

function textFor(
  ctx: Context,
  item: ItemRecord,
  live: BoardDefinition,
  at: string,
  me?: string,
  look?: Look,
  // next offers or claims it to `me`: what it says is what the agent is given.
  offered?: true,
): string {
  const def = withHandIn(ctx, item, live, me);
  const on = itemOnBoard(ctx, item, def);
  const lease = activeLease(item.lease, at);
  const left = leftFor(ctx, item.id);
  const counts: Record<string, number> = {};
  for (const { part } of on.facts.evidence) counts[part] = (counts[part] ?? 0) + 1;
  const missing = isClosed(on.position)
    ? []
    : handoffCheck(def, on.position.step, on.facts).missing;
  const board = liveBoardOf(ctx, item.collection);
  const child = board ? partsBoardOf(ctx, board) : undefined;
  const planned = isClosed(on.position) ? undefined : plannedBy(ctx, item);
  const merged = isClosed(on.position) ? mergedFrom(selectEvents(ctx.db, item.id)) : undefined;
  // Closed by a land step that had nothing to merge (the approved handoff had no code change).
  const nothingMerged =
    isClosed(on.position) &&
    selectEvents(ctx.db, item.id).findLast(
      ({ type, data }) => type === 'transitioned' && isClosed(positionOf(String(data.to))),
    )?.data.nothingLanded === true;
  const stepName = isClosed(on.position) ? undefined : stepById(def, on.position.step)?.name;
  const handed = on.notes.findLast(({ step, round }) => step === stepName && round === on.round);
  const parent = parentOf(ctx, item.id);
  const implemented = implementedBy(ctx, item.id);
  const order = priorityOf(ctx.db).get(item.id);
  // What the person approved of its branch, for the land step to name (P3C-R3-1).
  const guard = guardedBranch(def);
  const named = guard ? String(item.fields[guard.id] ?? '').trim() : '';
  const tip = named === '' ? undefined : approvedTipOf(ctx, item.id, named);
  // Where Otea tried to land it and could not, the agent is told why first (app/landing.ts).
  const lost = landingOf(ctx, item.id);
  const said = lost?.reason === undefined ? undefined : reasonText(lost.reason);
  const couldNot = lost?.by === 'agent' ? (said ?? 'it gave no reason.') : undefined;
  const lands =
    lost !== undefined && lost.by !== 'agent'
      ? { state: lost.state, ...(said === undefined ? {} : { why: said }) }
      : undefined;
  // A Pedido whose board draft is still to hand in (withHandIn gave its step the instructions).
  const handIn =
    def === live
      ? undefined
      : {
          after: 'Done, once the person tries the board and publishes it in Studio',
          command: handInCommand(item.id, me ?? item.lease?.holder ?? '<your name>'),
        };
  const retaken = isClosed(on.position) ? undefined : retakeLine(ctx, item.id);
  const accepted = isClosed(on.position) ? undefined : acceptedResponsive(ctx, item);
  const here = isClosed(on.position) ? undefined : stepById(def, on.position.step);
  const states = here ? groupStates(def, here, on.facts) : [];
  const groups =
    states.length === 0
      ? undefined
      : Object.fromEntries(states.map(({ group, state }) => [group.id, state]));
  const drawStyle = styleFor(
    def,
    process.env,
    itemAsksDiagram(def, {
      title: item.title,
      fields: item.fields,
      notes: [
        ...on.roundNotes.map(({ text }) => text),
        on.sentBack?.note ?? '',
        on.approved?.note ?? '',
      ],
    }),
  );
  // After a send-back, the captures to take again the same way (app/shots.ts).
  const earlier =
    on.sentBack === undefined || isClosed(on.position) ? undefined : earlierCaptures(ctx, item);
  // And the diagrams to start from (app/diagram-since.ts).
  const drawn =
    on.sentBack === undefined || isClosed(on.position) ? undefined : earlierDiagrams(ctx, item);
  // The person's rules that touch it, for the step and round it stands in; a brief read leaves out
  // what the agent was already given.
  const step = isClosed(on.position) ? undefined : on.position.step;
  const found = step === undefined ? undefined : rulesFor(ctx, item, def.name);
  const given =
    found && me !== undefined && step !== undefined
      ? { item: item.id, agent: me, step, round: on.round, rules: found }
      : undefined;
  const rules =
    look?.brief && !look.keepRules && given && alreadyGiven(ctx, given) ? undefined : found;
  const text = nextText(def, {
    ...(rules === undefined ? {} : { rules }),
    ...(selectEvidence(ctx.db, item.id).some(({ kind }) => kind === 'diagram')
      ? { hasDiagram: true as const }
      : {}),
    ...(drawStyle === undefined ? {} : { drawStyle }),
    ...(earlier === undefined ? {} : { earlier }),
    ...(drawn === undefined ? {} : { drawn }),
    id: item.id,
    title: item.title,
    position: on.position,
    round: on.round,
    fields: item.fields,
    evidence: counts,
    missing,
    ...(groups === undefined ? {} : { groups }),
    parts: on.links.parts,
    blockers: on.links.blockers,
    blockersAside: on.links.blockers
      .filter(({ closed }) => !closed)
      .map(({ id }) => id)
      .filter((id) => setAsideBy(ctx, id) !== undefined),
    ...(child === undefined ? {} : { child: child.def }),
    ...(me === undefined ? {} : { me }),
    // The one command that hands in and waits is for an agent that started the new way: a fact Otea
    // noted at its start (`started_one`), never a guess from what it runs now.
    ...(me !== undefined && selectStartedOne(ctx.db, me) ? { oneCommand: true as const } : {}),
    // The Responsive check the person accepted for this repository, which only the agent runs.
    ...(accepted === undefined ? {} : { responsive: accepted }),
    ...(on.sentBack === undefined ? {} : { sentBack: on.sentBack }),
    ...(on.approved === undefined ? {} : { approved: on.approved }),
    ...(tip && !tip.unchanged ? { approvedTip: tip.commit.slice(0, 7) } : {}),
    ...(couldNot === undefined ? {} : { oteaCouldNot: couldNot }),
    ...(lands === undefined ? {} : { oteaLands: lands }),
    ...(on.facts.did === undefined ? {} : { did: on.facts.did }),
    ...(lease
      ? {
          holder: {
            name: lease.holder,
            expiresAt: lease.expiresAt,
            ...(sessionOver(ctx.db, lease.holder, () => at) ? { ended: true as const } : {}),
          },
        }
      : {}),
    ...(left === undefined ? {} : { leftFor: left }),
    ...(planned === undefined ? {} : { plannedBy: planned }),
    ...(parent === undefined ? {} : { parent }),
    ...(implemented.length === 0 ? {} : { implements: implemented }),
    ...(handed === undefined ? {} : { handed: { note: handed.note, by: handed.by } }),
    ...(merged === undefined ? {} : { merged }),
    ...(nothingMerged ? { nothingMerged: true as const } : {}),
    ...(on.roundNotes.length === 0 ? {} : { notes: on.roundNotes }),
    ...(on.roundQuestions.length === 0 ? {} : { questions: on.roundQuestions }),
    ...(on.chosen === undefined ? {} : { chosen: on.chosen }),
    ...(on.waivers.length === 0 ? {} : { waived: on.waivers }),
    ...(order && (order.pin !== undefined || order.rank !== undefined) ? { order } : {}),
    ...(handIn ? { handIn } : {}),
    ...(retaken === undefined ? {} : { retaken }),
    ...look,
  });
  // Kept on the item when the text that says them goes to the agent that has it.
  if (
    given &&
    me !== PERSON_READER.name &&
    (offered || lease?.holder === me) &&
    text.includes(`\n${RULES_HEADING}\n`)
  )
    recordGiven(ctx, { ...given, at });
  return text;
}

// The agent whose question the person answered in this round, while it has done nothing on the
// item since: the item stays its own, though its lease ran out while the person thought, so the
// answer reaches the agent that asked it, never another one. Once its session is no longer alive,
// nobody would read it there: the item is any agent's again (P3C-R3-11, P7-R3-11).
export function answeredFor(
  ctx: Context,
  item: ItemRecord,
  on: ItemOnBoard,
  now: string = systemClock(),
): string | undefined {
  // The assistant never works an item: its question keeps the item for no one (D-ee190c, D-94439a).
  // It acted since, or the person freed the item for any agent (Retomar, Reasignar): answeredTo.
  const answered = answeredTo(ctx, item, on);
  if (!answered || !thereToRead(ctx, answered.asker, now)) return undefined;
  // Nobody read it in the minute it was given: the item is any agent's (answer-unread.ts).
  if (answerUnread(ctx, answered, now)) return undefined;
  return answered.asker;
}

// Whether the agent is there to be given an answer: its session is alive and it has not left. A
// call it made seconds before its harness ended says it is alive; the one judgement of who is
// there (`leftAt`, the one that lists it «away» and lets another claim its lease) says it is not,
// and nobody reads the answer there: the queue invites an agent the claim would refuse otherwise.
export function thereToRead(ctx: Context, agent: string, now: string): boolean {
  return sessionAlive(ctx.db, agent, () => now) && leftAt(ctx.db, agent, () => now) === null;
}

// Whether the item is the agent's to take now (mayTakeNow), and, on a land step, its turn to land
// in its base (app/land-order.ts, P1-R3-2).
function isTheirs(
  ctx: Context,
  def: BoardDefinition,
  item: ItemRecord,
  agent: string,
  at: string,
): boolean {
  return mayTakeNow(ctx, def, item, agent, at) && landTurnFor(ctx, item, agent, at) === undefined;
}

// What lands in the item's base before it, for the agent; undefined when its turn is now.
function landTurnFor(
  ctx: Context,
  item: ItemRecord,
  agent: string,
  at: string,
): LandsFirst | undefined {
  return landsFirst(ctx, item, agent, at, (board, other) =>
    mayTakeNow(ctx, board.def, other, agent, at),
  );
}

// What the item waits for before it is the agent's to take, when it waits for another item to land
// first: who lands before it. Undefined when it waits for nothing of the kind.
export function landQueueOf(
  ctx: Context,
  id: string,
  agent: string,
  at: string,
): { first: string; text: string } | undefined {
  const item = requireItem(ctx.db, id);
  const first = landTurnFor(ctx, item, agent, at);
  return first ? { first: first.first, text: landsFirstText(item.id, first) } : undefined;
}

// Whether the item is the agent's to take now, whatever else lands first: a doing phase it may
// take, or a review any agent does that it did not do itself; never one another agent holds, nor
// one the person left for another agent.
function mayTakeNow(
  ctx: Context,
  def: BoardDefinition,
  item: ItemRecord,
  agent: string,
  at: string,
): boolean {
  const lease = activeLease(item.lease, at);
  // Another agent's lease holds it only while that agent's session is not known to have ended: a
  // worker killed with its harness leaves a lease of minutes, which a claim already takes over
  // (takeItem), so next and wait offer the item at once, not when the lease runs out.
  // The item is offered to another on it: the start of a quiet session is asked for surely.
  if (
    lease &&
    lease.holder !== agent &&
    !sessionOver(ctx.db, lease.holder, () => at, undefined, true)
  )
    return false;
  // A lease that ran out while its holder's session runs is still its holder's (P1-R3-6).
  const ranOut = !lease && item.lease && item.lease.holder !== agent ? item.lease : null;
  if (ranOut && sessionRuns(ctx.db, ranOut.holder, () => at)) return false;
  const position = positionOf(item.state);
  if (isClosed(position)) return false;
  // Otea lands what the person approved: while it does, or waits for the remote, or for the person,
  // the land step is no agent's to take (it is theirs only when Otea gave up for a reason they can solve).
  if (agent !== OTEA_ACTOR.name && oteaLands(ctx, item, at)) return false;
  // A question waits for the person: the turn is theirs until they answer it.
  const on = itemOnBoard(ctx, item, def);
  if (on.asking) return false;
  // Their answer goes to the agent that asked it.
  const asker = answeredFor(ctx, item, on, at);
  if (asker !== undefined && asker !== agent) return false;
  // Planned work waits for the plan that made it to be approved.
  if (plannedBy(ctx, item)) return false;
  // What an agent set aside for later waits until it is taken up again: it is the person's wish,
  // so it holds for every agent (P7-R3-6).
  if (setAsideBy(ctx, item.id) !== undefined) return false;
  // A step that waits for parts or blockers still being worked on is not the agent's work yet: its
  // handoff cannot pass, and offering it would loop the agent on it (P7-R2-2).
  if (waitsOpen(def, on)) return false;
  // Nor is an item something open blocks, whatever its step declares (the desk says it waits).
  // The agent holding it keeps working: a block linked since applies to new claims only.
  if (position.phase === 'doing' && openBlockersOf(on, def).length > 0 && lease?.holder !== agent)
    return false;
  const mine =
    position.phase === 'doing'
      ? mayTake(def, position.step)
      : stepById(def, position.step)?.reviewer === 'any' &&
        mayReview(def, position, { kind: 'agent', name: agent }, roundWorkersOf(ctx, item, def));
  if (!mine || lease) return mine;
  const left = leftFor(ctx, item.id);
  return left === undefined || left === agent;
}

// The agents that did the step the item stands in, in its current round.
export function roundWorkersOf(
  ctx: Context,
  item: ItemRecord,
  def: BoardDefinition,
): readonly string[] {
  return itemOnBoard(ctx, item, def).facts.did ?? [];
}

// How many of the board's open items wait for the person.
export function waitingForYou(ctx: Context, board: LiveBoard): number {
  return selectItems(ctx.db, { collection: board.collection }).filter(
    ({ state }) => turnAt(board.def, positionOf(state)).who === 'you',
  ).length;
}

// `sentBack`: the note the item came back with, when a send-back started the round to do.
// `lease`: the lease the agent holds on it (taken by next --claim, or claimed before).
export type NextAnswer = {
  item: string | null;
  collection: string | null;
  text: string;
  sentBack?: SentBack;
  lease?: Lease;
  // The notes the person left in the round of the step to do, when there are any.
  notes?: ItemNote[];
  // Nothing on the boards is the agent's now: it waits for the next item.
  idle?: true;
  // The text is the brief one the agent asked for (see nextText's brief).
  brief?: true;
  // The item is offered, not claimed: no other agent is offered it for OFFER_MS (see offeredLine,
  // which the command adds to the text; show reads the same item without it).
  offered?: true;
};

// For this long after `next` offers an item to an agent, no other agent is offered it, so two
// agents asking at once never take the same item; claiming it holds it longer.
export const OFFER_MS = 2 * 60_000;

// Whether `next` offered the item to another agent a moment ago, in the state it is still in.
function offeredElsewhere(ctx: Context, agent: string, at: string) {
  const offers = selectOffers(ctx.db).filter(
    (offer) => offer.agent !== agent && Date.parse(at) - Date.parse(offer.at) < OFFER_MS,
  );
  // An item the person left for this agent (Reasignar) is its own, whoever was offered it before.
  return (item: ItemRecord) =>
    offers.some((offer) => offer.item === item.id && offer.state === item.state) &&
    leftFor(ctx, item.id) !== agent;
}

// Whether next could offer the item to the agent now: on a board, it is the agent's to do or
// review, and neither left for nor just offered to another agent. An item off the boards always is.
export function offerableTo(ctx: Context, agent: string, now = systemClock) {
  const at = now();
  const offered = offeredElsewhere(ctx, agent, at);
  const boards = liveBoards(ctx);
  // Who works each board is read once for the whole look, however many items it asks about.
  const crowded = crowdCheck(ctx.db, at);
  return (item: { id: string; collection: string }): boolean => {
    const board = boards.find(({ collection }) => collection === item.collection);
    if (!board) return true;
    const record = requireItem(ctx.db, item.id);
    if (offered(record) || !isTheirs(ctx, board.def, record, agent, at)) return false;
    // Not an item it could only be refused: a second worker beside a live one waits for nothing
    // here (crowdCheck), or its wait would wake it at once, again and again.
    const mine = activeLease(record.lease, at)?.holder === agent;
    return mine || crowded(record, agent, board.def) === undefined;
  };
}

// Whether a Done item of the board waits to be merged: its protected branch is set and not marked
// merged, on a board with no land step (one with a land step merges in it, before Done).
function waitsToMerge(ctx: Context, board: LiveBoard, item: ItemRecord): boolean {
  const branch = guardedBranch(board.def);
  if (!branch || item.state !== DONE) return false;
  if (board.def.steps.some((step) => isLandStep(board.def, step.id))) return false;
  if (String(item.fields[branch.id] ?? '').trim() === '') return false;
  return mergedFrom(selectEvents(ctx.db, item.id)) === undefined;
}

// The board's Done items whose protected branch is set and not marked merged yet, oldest first: on a
// board with no land step an agent merges them once the person approved them, and nothing else
// offers that work. A board with a land step merges in it, before Done.
function waitingToMerge(ctx: Context, board: LiveBoard): { id: string; branch: string }[] {
  const branch = guardedBranch(board.def);
  if (!branch || board.def.steps.some((step) => isLandStep(board.def, step.id))) return [];
  return selectItems(ctx.db, { collection: board.collection, state: DONE }).flatMap((item) => {
    const name = String(item.fields[branch.id] ?? '').trim();
    if (name === '' || mergedFrom(selectEvents(ctx.db, item.id))) return [];
    return [{ id: item.id, branch: name }];
  });
}

// Whether the step being done waits for its parts and one of them is Done but waits to be merged
// (`merging`): the merge comes first.
function waitsForMerges(
  def: BoardDefinition,
  on: ItemOnBoard,
  merging: ReadonlySet<string>,
): boolean {
  const position = on.position;
  if (isClosed(position) || position.phase !== 'doing') return false;
  const step = stepById(def, position.step);
  if (!step?.waits.includes('parts')) return false;
  return on.links.parts.some(({ id }) => merging.has(id));
}

// What next says of an item whose step waits for Done parts still to be merged: merge them first,
// naming each; undefined for any other item. otea wait says it with the item it woke for, so the
// agent reads the merge to make there, not only after otea next (P6-R2-9).
export function mergeFirstFor(ctx: Context, id: string): string | undefined {
  const item = requireItem(ctx.db, id);
  const board = liveBoardOf(ctx, item.collection);
  if (!board) return undefined;
  const toMerge = liveBoards(ctx).flatMap((each) => waitingToMerge(ctx, each));
  const on = itemOnBoard(ctx, item, board.def);
  if (!waitsForMerges(board.def, on, new Set(toMerge.map(({ id }) => id)))) return undefined;
  const theirs = toMerge.filter(({ id }) => on.links.parts.some((part) => part.id === id));
  return mergeFirstText(item.id, theirs);
}

// Whether the step being done waits for parts or blockers still being worked on: its handoff cannot
// pass yet. One Done and waiting only to be merged is merge work for an agent (waitsForMerges).
function waitsOpen(def: BoardDefinition, on: ItemOnBoard): boolean {
  const position = on.position;
  if (isClosed(position) || position.phase !== 'doing') return false;
  const step = stepById(def, position.step);
  if (step === undefined) return false;
  return openWaits(step, on.facts).some(({ open }) => open?.some(({ unmerged }) => !unmerged));
}

// The items that block it and are still open (one Done and waiting only to be merged is merge work).
// A step that declares `waits: blockers` has its own wait and message, so none are counted here.
function openBlockersOf(on: ItemOnBoard, def: BoardDefinition): string[] {
  const position = on.position;
  if (!isClosed(position) && stepById(def, position.step)?.waits.includes('blockers')) return [];
  return on.links.blockers
    .filter(({ closed, unmerged }) => !closed && !unmerged)
    .map(({ id }) => id);
}

// How far along its board an open item stands: whether it waits for a review, and its step's place.
function progressOf(def: BoardDefinition, item: ItemRecord): { review: boolean; along: number } {
  const position = positionOf(item.state);
  if (isClosed(position)) return { review: false, along: -1 };
  return {
    review: position.phase !== 'doing',
    along: def.steps.findIndex((step) => step.id === position.step),
  };
}

// Whether the step being done began with an approval: the last move of the item left the review of
// an earlier step (the person's or another agent's) for this one. Read from the item's moves, not
// from where its step stands on the board: on a board whose first step is the person's (Triar, then
// Arreglar), an item that reached the agent's step through the person's own step is new work.
function cameApproved(ctx: Context, def: BoardDefinition, item: ItemRecord): boolean {
  const position = positionOf(item.state);
  if (isClosed(position) || position.phase !== 'doing') return false;
  const { moves } = historyFor(item, def, selectEvents(ctx.db, item.id));
  const last = moves[moves.length - 1];
  if (!last) return false;
  const from = positionOf(last.from);
  const to = positionOf(last.to);
  return (
    !isClosed(from) &&
    from.phase === 'review' &&
    !isClosed(to) &&
    to.step === position.step &&
    from.step !== position.step
  );
}

// Lower first; two items with no place in an order tie.
function byOrder(a: number, b: number): number {
  return a === b ? 0 : a < b ? -1 : 1;
}

// With nothing to do: what was set aside for later, the agent's own first, then other agents' (a
// set-aside holds for every agent, P7-R3-6), and how to take it up again. The first of them in the
// person's order (on top, then the Matrix order) is named with its place, as the one to take up
// first (P7-R3-1).
function setAsideOn(
  ctx: Context,
  boards: readonly LiveBoard[],
): { id: string; by: string; claimable: boolean }[] {
  return boards.flatMap((board) =>
    selectItems(ctx.db, { collection: board.collection }).flatMap((item) => {
      const position = positionOf(item.state);
      const by = isClosed(position) ? undefined : setAsideBy(ctx, item.id);
      if (by === undefined || isClosed(position)) return [];
      // Claiming takes it up again only where an agent may: not at a person's step, not blocked.
      const claimable =
        position.phase === 'doing' &&
        mayTake(board.def, position.step) &&
        openBlockersOf(itemOnBoard(ctx, item, board.def), board.def).length === 0;
      return [{ id: item.id, by, claimable }];
    }),
  );
}

// With work to offer: that some items stay out of every agent's queue because one was set aside for
// later, and how to bring one back, so they do not drop out of sight (G2).
function setAsideCount(ctx: Context, boards: readonly LiveBoard[], scope?: string): string[] {
  const aside = setAsideOn(ctx, boards);
  if (aside.length === 0) return [];
  const shown = aside.slice(0, 5).map(({ id }) => id);
  const list =
    aside.length > 5 ? `${shown.join(', ')} and ${aside.length - 5} more` : shown.join(', ');
  const where = scope === undefined ? '' : ` on ${scope}`;
  const first = aside.find(({ claimable }) => claimable);
  const how = first
    ? `otea claim ${first.id} takes ${aside.length === 1 ? 'it' : 'one'} up again.`
    : 'none can be taken up yet (a person’s step, or something open blocks it).';
  return [
    `${aside.length} set aside for later${where} (${list}), out of every agent's queue: ${how}`,
  ];
}

function setAsideLines(ctx: Context, boards: readonly LiveBoard[], agent: string): string[] {
  const aside = setAsideOn(ctx, boards);
  if (aside.length === 0) return [];
  const setters = [...new Set(aside.map(({ by }) => by))].sort(
    (a, b) => Number(b === agent) - Number(a === agent),
  );
  const who = setters
    .map((by) => {
      const theirs = aside.filter((each) => each.by === by).map(({ id }) => id);
      return `${by === agent ? 'You' : by} set aside ${theirs.join(', ')} for later`;
    })
    .join('; ');
  const ids = aside.map(({ id }) => id);
  const priority = priorityOf(ctx.db);
  const placed = ids
    .flatMap((id) => {
      const { pin, rank } = priority.get(id) ?? {};
      return pin === undefined && rank === undefined ? [] : [{ id, pin, rank }];
    })
    .sort(
      (a, b) =>
        byOrder(a.pin ?? Number.POSITIVE_INFINITY, b.pin ?? Number.POSITIVE_INFINITY) ||
        byOrder(a.rank ?? Number.POSITIVE_INFINITY, b.rank ?? Number.POSITIVE_INFINITY),
    );
  const first = placed[0];
  if (first) {
    const said =
      first.pin !== undefined
        ? `The person put ${first.id} on top (number ${first.pin})`
        : `${first.id} is number ${first.rank} in the order the person fixed on the Matrix`;
    return [`${who}. ${said}: otea claim ${first.id} takes it up again.`];
  }
  const one = ids.length === 1;
  return [`${who}: otea claim ${one ? ids[0] : '<id>'} takes ${one ? 'it' : 'one'} up again.`];
}

// With nothing to do: the approved items the agent would land but for another landing first
// (P1-R3-2), so it knows what it waits for.
function landingLines(
  ctx: Context,
  boards: readonly LiveBoard[],
  agent: string,
  at: string,
): string[] {
  return boards.flatMap((board) =>
    selectItems(ctx.db, { collection: board.collection }).flatMap((item) => {
      if (!mayTakeNow(ctx, board.def, item, agent, at)) return [];
      const first = landTurnFor(ctx, item, agent, at);
      return first ? [landsFirstLine(item.id, first)] : [];
    }),
  );
}

// The lease the agent holds on the item now, if any: a lease of another agent whose session ended
// is no lease of the agent's (a claim takes it over; an offer holds nothing).
function ownLease(item: ItemRecord, agent: string, at: string): Lease | undefined {
  const lease = activeLease(item.lease, at);
  return lease?.holder === agent ? lease : undefined;
}

// With nothing to do while other agents hold the boards' work (P6-18): who holds what, and how two
// agents share a board, so the idle one neither waits blind nor takes over what another holds.
function heldElsewhere(
  ctx: Context,
  boards: readonly LiveBoard[],
  agent: string,
  at: string,
): string[] {
  const held = new Map<string, string[]>();
  for (const board of boards) {
    for (const item of selectItems(ctx.db, { collection: board.collection })) {
      const lease = activeLease(item.lease, at);
      if (!lease || lease.holder === agent) continue;
      held.set(lease.holder, [...(held.get(lease.holder) ?? []), item.id]);
    }
  }
  if (held.size === 0) return [];
  const who = [...held].map(([holder, ids]) => `${holder} holds ${ids.join(', ')}`).join('; ');
  return [
    `${who} now. Two agents share a board by taking different items: ask the person for more, or to split a big one into parts, which next then offers you; never work on an item another agent holds.`,
  ];
}

// What the item waits for before it lands, as the desk row says it: the item that lands first and
// the line that says why; undefined when it waits for none. Asked once per request, give it a
// context from `scanned`.
export function landWaitOf(
  ctx: Context,
  item: ItemRecord,
  at: string,
): { first: string; text: string; overlap?: true; parked?: true } | undefined {
  const first = landTurnFor(ctx, item, '', at);
  return first
    ? {
        first: first.first,
        text: landsFirstLine(item.id, first),
        // It waits for an item set aside whose change is committed on the base: nobody reviews it.
        ...('parked' in first && first.parked ? { parked: true as const } : {}),
        // They change the same files: the approval waits for it (app/approval-wait.ts).
        ...(first.overlap ? { overlap: true as const } : {}),
      }
    : undefined;
}

// What next says of an item it offers without claiming it: for OFFER_MS no other agent is offered it.
export function offeredLine(id: string): string {
  return `Offered to you for ${OFFER_MS / 60_000} min, not claimed: no other agent is offered ${id} meanwhile. Claim it to work it; otherwise leave it, and it is offered again after that.`;
}

// The item the agent should take, and its text: one it holds first, then what was sent back to it,
// then what the person pinned and the order they fixed, then reviews and work furthest along, then
// the oldest waiting; never one another agent holds or was just offered. With `claim`, the
// agent claims it in the same transaction, so no other agent can take it between the two. When
// there is none: that, once, each board's words for idle time and its cap, and how to wait.
export function nextFor(
  given: Context,
  agent: string,
  options: {
    collection?: string;
    claim?: boolean;
    brief?: boolean;
    startsAs?: 'json';
    baseTipsOf?: BaseTips;
    // The step's own text as it is offered, for a caller that writes that part again.
    onStep?: (text: string) => void;
  } = {},
  now = systemClock,
): NextAnswer {
  // Git is asked about each branch once in this call, however many landings it weighs.
  const ctx = scanned(given);
  const { collection } = options;
  const named = collection === undefined ? undefined : collectionNamed(ctx.db, collection);
  const boards = liveBoards(ctx).filter(
    (board) => named === undefined || board.collection === named,
  );
  if (options.collection !== undefined && boards.length === 0) {
    throw new OteaError(
      'not_found',
      `There is no published board on collection "${options.collection}"`,
    );
  }
  return transaction(ctx.db, () => {
    const at = now();
    const entered = selectStateEntries(ctx.db);
    const since = (item: ItemRecord) => entered.get(item.id) ?? item.createdAt;
    const offered = offeredElsewhere(ctx, agent, at);
    const priority = priorityOf(ctx.db);
    // The Done items whose branch waits to be merged: an agent merges them before the step of an
    // item that waits for them as its parts, and next keeps naming them under what it offers.
    const toMerge = liveBoards(ctx).flatMap((board) => waitingToMerge(ctx, board));
    const merging = new Set(toMerge.map(({ id }) => id));
    const pinOf = (item: ItemRecord) => priority.get(item.id)?.pin ?? Number.POSITIVE_INFINITY;
    const rankOf = (item: ItemRecord) => priority.get(item.id)?.rank ?? Number.POSITIVE_INFINITY;
    const candidates = boards.flatMap((board) =>
      selectItems(ctx.db, { collection: board.collection })
        .filter((item) => !offered(item) && isTheirs(ctx, board.def, item, agent, at))
        .map((item) => {
          const on = itemOnBoard(ctx, item, board.def);
          return {
            item,
            board,
            held: activeLease(item.lease, at)?.holder === agent,
            left: leftFor(ctx, item.id) === agent,
            returned: on.sentBack !== undefined,
            approved: cameApproved(ctx, board.def, item),
            merges: waitsForMerges(board.def, on, merging),
            ...progressOf(board.def, item),
          };
        }),
    );
    // What the agent holds, then what the person left for it (Reasignar), then what was sent back
    // to it; then anything that can move on before a step that waits for its parts to be merged;
    // then what the person put on top; then approved work (the step began with an approval,
    // cameApproved) before new work, and inside each of those the order the person fixed on the
    // Matrix (app/priority.ts): a ranked new item never goes before approved work. Then a review,
    // then the step furthest along, and only then the oldest. A step that waits for what is still
    // open is never offered (isTheirs).
    candidates.sort(
      (a, b) =>
        Number(b.held) - Number(a.held) ||
        Number(b.left) - Number(a.left) ||
        Number(b.returned) - Number(a.returned) ||
        Number(a.merges) - Number(b.merges) ||
        byOrder(pinOf(a.item), pinOf(b.item)) ||
        Number(b.approved) - Number(a.approved) ||
        byOrder(rankOf(a.item), rankOf(b.item)) ||
        Number(b.review) - Number(a.review) ||
        b.along - a.along ||
        since(a.item).localeCompare(since(b.item)) ||
        a.item.createdAt.localeCompare(b.item.createdAt),
    );
    // Claiming: a second worker beside a live one on a board is offered the next item of another
    // board, not an item it would only be refused; with nothing else it is told why.
    const crowdOf = options.claim ? crowdCheck(ctx.db, at) : undefined;
    const refused: OteaError[] = [];
    const takeable = crowdOf
      ? candidates.filter((each) => {
          if (each.held) return true;
          const refusal = crowdOf(each.item, agent, each.board.def);
          if (refusal) refused.push(refusal);
          return refusal === undefined;
        })
      : candidates;
    const first = takeable[0];
    const [crowded] = refused;
    if (!first && crowded) {
      return {
        item: null,
        collection: options.collection ?? null,
        text: crowded.message,
        idle: true,
      };
    }
    if (!first) {
      // Pedidos, there on every project, is named only once something was asked on it.
      const used = boards.filter(
        (board) =>
          !findBoardOfCollection(ctx.db, board.collection)?.builtin ||
          selectItems(ctx.db, { collection: board.collection }).length > 0,
      );
      const idle = (used.length > 0 ? used : boards).map((board) => {
        const toMerge = waitingToMerge(ctx, board);
        return {
          def: board.def,
          waitingForYou: waitingForYou(ctx, board),
          ...(options.collection === undefined ? {} : { scoped: true }),
          ...(toMerge.length === 0 ? {} : { toMerge }),
        };
      });
      return {
        item: null,
        collection: options.collection ?? null,
        text: [
          idleText(idle),
          ...setAsideLines(ctx, boards, agent),
          ...landingLines(ctx, boards, agent, at),
          ...heldElsewhere(ctx, boards, agent, at),
        ].join('\n\n'),
        idle: true,
      };
    }
    if (first.merges) {
      const { links } = itemOnBoard(ctx, first.item, first.board.def);
      const theirs = toMerge.filter(({ id }) => links.parts.some((part) => part.id === id));
      return {
        item: null,
        collection: options.collection ?? null,
        text: mergeFirstText(first.item.id, theirs),
      };
    }
    const { board } = first;
    const lease = options.claim
      ? takeItem(
          ctx.db,
          first.item,
          { kind: 'agent', name: agent },
          at,
          undefined,
          options.baseTipsOf,
        )
      : ownLease(first.item, agent, at);
    const item = lease ? { ...first.item, lease } : first.item;
    if (!lease) saveOffer(ctx.db, { agent, item: item.id, state: item.state, at });
    const { sentBack, roundNotes } = itemOnBoard(ctx, item, board.def);
    const later = laterLine(ctx, item.id, agent);
    // Whole unless the agent asks for the brief one: only it knows what it already read.
    const brief = options.brief === true;
    const look: Look = {
      ...(brief ? { brief: true as const } : {}),
      ...(options.startsAs ? { startsAs: options.startsAs } : {}),
    };
    const stepText = textFor(ctx, item, board.def, at, agent, look, true);
    options.onStep?.(stepText);
    return {
      item: item.id,
      collection: board.collection,
      text: [
        stepText,
        ...mergeFirstLines(ctx, item),
        ...mergeLines(toMerge),
        ...(later === undefined ? [] : [later]),
        ...setAsideCount(ctx, boards, options.collection === undefined ? undefined : named),
      ].join('\n'),
      ...(brief ? { brief: true as const } : {}),
      ...(sentBack === undefined ? {} : { sentBack }),
      ...(lease ? { lease } : { offered: true as const }),
      ...(roundNotes.length === 0 ? {} : { notes: roundNotes }),
    };
  });
}

export type BoardMoveInput = {
  id: string;
  actor: Actor;
  channel: Channel;
  // The way picked, by its name (`Animar`, `Done`, an earlier step to take it back to) or its id.
  way?: string;
  reason?: string;
  // The same reason as a key with its facts, when Otea gives it (a landing that sends the item back):
  // the desk words it in the person's language, and `reason` is its English for the agent.
  reasonOf?: Reason;
  // The note of the handoff ("Nota de la entrega"), kept with the round.
  note?: string;
  // A handoff of a step that hands a branch, with no code change and why (otea handoff
  // --no-changes): the step's diff is waived, and the reason is kept on the tip for the review.
  noChange?: string;
  // The land step of an item whose approved handoff was recorded as no code change, with its
  // branch still at that tip (the command line checked): there is nothing to merge, so the step's
  // commit is not asked, and the history says nothing was merged.
  landsNothing?: true;
  // Where the person made it (core/surface.ts), kept on the move's event.
  surface?: Surface;
  // On a handoff, the commit and tree of the protected branch as git has it where the agent hands
  // it off: kept with a handoff into a review, it is what the person approves (app/gates.ts).
  // `pushed: false`: never pushed though the repo has a remote, for the approval to warn (P7-8).
  // `unchanged`: the base itself, holding nothing the remote lacks: no code change (P2S-R3-3).
  // `local`: the repo has no remote at all, so approving pushes nothing (the review says so).
  tip?: {
    branch: string;
    commit: string;
    tree: string;
    pushed?: false;
    unchanged?: true;
    local?: true;
    // The handoff said the item changes no code, and why (BoardMoveInput.noChange). The tip is
    // still the branch's, so the approval holds it to exactly that commit.
    noChange?: string;
  };
  // Recorded with the tip of a handoff into a review (app/tips.ts Recorded): that the round only
  // merges main into what was approved, and the open items that change the files it does.
  merge?: NonNullable<Recorded['merge']>;
  overlaps?: NonNullable<Recorded['overlaps']>;
  // The commits of other branches the tip carries into the base (app/carried.ts), kept with it.
  carried?: Carried[];
};

export type BoardMoveResult = { item: Item; text: string };

function requireBoard(ctx: Context, item: ItemRecord): LiveBoard {
  const board = liveBoardOf(ctx, item.collection);
  if (!board)
    throw new OteaError(
      'invalid_transition',
      `${item.id} is on collection "${item.collection}", which is not a published board; use otea move`,
    );
  return board;
}

function wayOf(
  def: BoardDefinition,
  position: Position,
  id: string,
  way?: string,
): Target | undefined {
  if (way === undefined || isClosed(position)) return undefined;
  const target = wayByName(def, position.step, way);
  if (target === undefined) refuseWay(def, id, position, way);
  return target;
}

// A way the step does not have, refused with the ways it has (on, and back while it is done).
function refuseWay(
  def: BoardDefinition,
  id: string,
  position: Position,
  way: string,
  facts?: ItemFacts,
): never {
  if (isClosed(position))
    throw new OteaError('invalid_transition', `${id} is closed`, { kind: 'no_way', item: id });
  const reviewing = position.phase !== 'doing';
  const name = (target: Target) => targetName(def, target);
  const text = noWayText(def, id, position.step, way, reviewing, facts);
  throw new OteaError('invalid_transition', text, {
    kind: 'no_way',
    item: id,
    way,
    step: name(position.step),
    ways: waysOf(def, position.step, facts).map(name),
    back: reviewing ? [] : backWaysOf(def, position.step).map(name),
  });
}

const PHASE_WORDS: Readonly<Record<string, string>> = {
  not_doing: 'is not being worked on: it waits for a review or is closed',
  not_review: 'is not waiting for a review',
  unknown_step: 'stands in a step the board no longer has',
};

function refuse(
  def: BoardDefinition,
  item: ItemRecord,
  result: Exclude<MoveResult, { ok: true }>,
  // The way the mover asked for, as it named it.
  tried?: string,
  facts?: ItemFacts,
): never {
  if (result.code === 'missing') refuseHandoff(item.id, result.missing);
  if (result.code === 'reason_required')
    throw new OteaError('reason_required', NOT_TAKEN_BACK, {
      kind: 'way_back_reason',
      item: item.id,
    });
  if (result.code === 'bad_way')
    refuseWay(def, item.id, positionOf(item.state), tried ?? 'that way', facts);
  if (result.code === 'not_yours') {
    const position = positionOf(item.state);
    const step = isClosed(position) ? undefined : stepById(def, position.step);
    throw new OteaError(
      'forbidden',
      `Not your turn: the person does ${step?.name ?? 'this step'} on ${item.id}`,
      {
        kind: 'not_your_turn',
        item: item.id,
        review: false,
        ...(step ? { step: step.name } : {}),
      },
    );
  }
  // assertReviewer refuses an agent's review of its own round before the engine is asked.
  if (result.code === 'own_work') throw new Error('own work reached the engine unchecked');
  throw new OteaError(
    'invalid_transition',
    `${item.id} ${PHASE_WORDS[result.code] ?? result.code}`,
    { kind: 'not_here', item: item.id, why: result.code },
  );
}

// An agent's handoff while its question waits for the person: the turn is theirs.
function refuseAsking(id: string, asking: ItemQuestion): never {
  throw new OteaError(
    'invalid_transition',
    `Not handed off ${id}: the question to the person waits for their answer ("${asking.text}"), and otea wait --turn agent wakes you when they answer; if they answered in the chat, put their words on it: otea answer ${id} "<their words>"`,
    { kind: 'question', item: id, why: 'asking' },
  );
}

// A handoff that lacks what its step asks for, or whose waits do not hold.
function refuseHandoff(id: string, missing: Missing[]): never {
  throw new OteaError(refusalCode(missing), refusalText(id, missing), {
    kind: 'handoff',
    item: id,
    missing,
  });
}

// An approval whose waits no longer hold (a part reopened, a blocker added during the review).
function refuseApproval(item: ItemRecord, result: Exclude<MoveResult, { ok: true }>): never {
  if (result.code !== 'missing') throw new Error('not an approval refusal');
  throw new OteaError(refusalCode(result.missing), approvalRefusalText(item.id, result.missing), {
    kind: 'approval',
    item: item.id,
    missing: result.missing,
  });
}

// Whether the performer reviews the item now: any agent but the one that did the round, on a step
// any agent reviews; the person for their own reviews (an agent relays those with otea relay, never
// approves them).
function assertReviewer(ctx: Context, def: BoardDefinition, item: ItemRecord, actor: Actor): void {
  const position = positionOf(item.state);
  if (isClosed(position) || position.phase === 'doing') return;
  if (mayReview(def, position, actor, roundWorkersOf(ctx, item, def))) return;
  if (turnAt(def, position).who === 'agent') refuseOwnWork(def, item, actor.name);
  const step = stepById(def, position.step);
  throw new OteaError(
    'forbidden',
    `Not your turn: the person reviews ${step?.name ?? 'this step'} on ${item.id}`,
    {
      kind: 'not_your_turn',
      item: item.id,
      review: true,
      ...(step ? { step: step.name } : {}),
    },
  );
}

// An agent reviewing a step it did in that round: another agent reviews it.
function refuseOwnWork(def: BoardDefinition, item: ItemRecord, who: string): never {
  const position = positionOf(item.state);
  const step = isClosed(position) ? position.closed : stepById(def, position.step)?.name;
  const name = step ?? 'this step';
  throw new OteaError(
    'forbidden',
    `Not your review: ${who} did ${name} on ${item.id} in this round, so another agent reviews it; pick another item (otea next)`,
    { kind: 'own_review', item: item.id, step: name, who },
  );
}

function land(
  ctx: Context,
  item: ItemRecord,
  board: LiveBoard,
  to: Position,
  input: BoardMoveInput,
  at: string,
): Item {
  const lease = activeLease(item.lease, at);
  const reviewed = !isClosed(to) && to.phase !== 'doing';
  const data = {
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.reasonOf ? { reasonOf: input.reasonOf } : {}),
    ...(input.note?.trim() ? { note: input.note } : {}),
    ...(input.surface === undefined ? {} : { surface: input.surface }),
    ...(input.landsNothing ? { nothingLanded: true } : {}),
    ...(input.tip && reviewed ? { tip: input.tip } : {}),
    ...(input.tip && reviewed && input.merge ? { merge: input.merge } : {}),
    ...(input.tip && reviewed && input.overlaps ? { overlaps: input.overlaps } : {}),
    ...(input.tip && reviewed && input.carried?.length ? { carried: input.carried } : {}),
    channel: input.channel,
  };
  return landMove(
    ctx,
    workflowOf(ctx, item),
    item,
    { to: stateOf(to), actor: input.actor, at, lease, board: true },
    data,
  );
}

// The agent that just handed a step off changes its note while the review still waits (P3C-11):
// otea handoff again with --note. Only the round's own handoff, by the agent that made it.
function amendHandoff(
  ctx: Context,
  item: ItemRecord,
  board: LiveBoard,
  input: BoardMoveInput,
  at: string,
): BoardMoveResult | undefined {
  const position = positionOf(item.state);
  const note = input.note?.trim();
  if (!note || isClosed(position) || position.phase !== 'review' || input.actor.kind !== 'agent')
    return undefined;
  const last = selectEvents(ctx.db, item.id)
    .filter(({ type }) => type === 'transitioned')
    .at(-1);
  if (!last || String(last.data.to) !== item.state) return undefined;
  if (last.actor.kind !== 'agent' || last.actor.name !== input.actor.name) return undefined;
  appendEvent(ctx.db, {
    itemId: item.id,
    type: HANDOFF_AMENDED,
    actor: input.actor,
    at,
    data: { note, channel: input.channel },
  });
  const name = stepById(board.def, position.step)?.name ?? position.step;
  return {
    item: getItem(ctx, item.id),
    text: `Changed the note of the handoff of ${item.id} (${name}); it still waits for its review.`,
  };
}

// Whether this agent handed the item in and someone else has moved it since (the person sent it
// back or approved it, it was dropped, Otea moved it), with no claim of this agent after its handoff:
// its wait was killed before it heard, and what it holds in its copy is the round that was answered,
// never a new one. A claim of its own after the handoff is a round it took up: the handoff is then
// the one it always was.
function answeredSinceHandoff(events: readonly EventRecord[], agent: string): boolean {
  const mine = events.findLastIndex(
    ({ type, actor }) => type === 'transitioned' && actor.kind === 'agent' && actor.name === agent,
  );
  if (mine < 0) return false;
  const handoff = events[mine] as EventRecord;
  const into = positionOf(String(handoff.data.to ?? ''));
  if (isClosed(into) || into.phase === 'doing') return false;
  const after = events.slice(mine + 1);
  const answered = after.some(
    ({ type, actor }) =>
      type === 'transitioned' && !(actor.kind === 'agent' && actor.name === agent),
  );
  const claimed = after.some(
    ({ type, actor }) => type === 'claimed' && actor.kind === 'agent' && actor.name === agent,
  );
  return answered && !claimed;
}

// What a handoff refuses before anything else, asked before the one command (`handoff --commit`)
// writes a commit, a diff or a file: who holds the item, whether its step is the agent's to hand in
// and whether the note is there. A refusal here costs nothing: the copy is as it was. What only the
// paperwork can bring (the diff, the files, the fields) is left to the handoff itself.
// `handed`: this agent handed it in already and it waits for the person (its wait was killed and the
// command is run again): there is nothing to write, only the wait to go on with. `answered`: the same,
// and the person answered it meanwhile (sent it back, approved it, moved it): what the agent holds is
// the round they answered, so nothing is written and the wait gives it their answer.
export function preflightHandoff(
  ctx: Context,
  input: BoardMoveInput,
  now = systemClock,
): 'go' | 'handed' | 'answered' {
  if (input.actor.kind !== 'agent') return 'go';
  const item = requireWritableItem(ctx.db, input.id);
  const board = requireBoard(ctx, item);
  const at = now();
  const where = positionOf(item.state);
  const events = selectEvents(ctx.db, item.id);
  if (!isClosed(where) && where.phase === 'review') {
    const last = events.filter(({ type }) => type === 'transitioned').at(-1);
    if (
      last &&
      String(last.data.to) === item.state &&
      last.actor.kind === 'agent' &&
      last.actor.name === input.actor.name
    )
      return 'handed';
  }
  if (answeredSinceHandoff(events, input.actor.name)) return 'answered';
  const lease = activeLease(item.lease, at);
  assertMayWriteItem(ctx, item, input.actor, at);
  if (!lease) assertMayHandOff(ctx, item, input.actor.name, at);
  const on = itemOnBoard(ctx, item, board.def);
  if (on.asking) refuseAsking(item.id, on.asking);
  const step = isClosed(on.position) ? undefined : stepById(board.def, on.position.step);
  const wanted = step?.note.req === 'always' || on.facts.sentBack === true;
  const asked = input.way === undefined && wanted && !input.note?.trim();
  const note = asked && input.reason?.trim() ? input.reason : input.note;
  const facts = note === undefined ? on.facts : { ...on.facts, note };
  const result = handoff(board.def, on.position, facts, {
    by: { kind: input.actor.kind, name: input.actor.name },
    ...(input.way === undefined ? {} : { way: input.way }),
    ...(input.reason === undefined ? {} : { reason: input.reason }),
  });
  if (result.ok) return 'go';
  if (result.code !== 'missing') refuse(board.def, item, result, input.way, facts);
  // Missing parts are what the paperwork brings; the note, and what waits to be done, are not.
  const theirs = result.missing.filter(({ ref, reason }) => ref === NOTE_REF || reason === 'open');
  if (theirs.length > 0) refuseHandoff(item.id, theirs);
  return 'go';
}

// What the history says of a land step that had nothing to merge (the approved handoff had no code
// change and the branch has not moved): never that something landed.
const NOTHING_MERGED: Readonly<Record<Lang, string>> = {
  en: 'No code change: nothing was merged',
  es: 'Sin cambios en el código: no se integró nada',
};

// The land step closing an item that names no branch (no code was made for it, or the board's
// repository flag says it lives outside the repository): it is Done, and nothing reached the base.
// Hecho must not be read as «it is on main» (D-005dba), so the answer says it, for the agent to tell
// the person; a named branch is another matter, which the CLI checks against git.
function nothingLanded(
  def: BoardDefinition,
  item: ItemRecord,
  from: Position,
  to: Position,
): string[] {
  const guard = guardedBranch(def);
  if (!guard?.guard.base || isClosed(from) || !isClosed(to) || to.closed !== DONE) return [];
  if (!isLandStep(def, from.step)) return [];
  if (String(item.fields[guard.id] ?? '').trim() !== '') return [];
  return [
    `Nothing landed in ${guard.guard.base}: ${item.id} names no branch, so it is Done with no change in ${guard.guard.base}. If it was meant to be code, tell the person (otea escalate or otea ask) instead of letting Done stand for it.`,
  ];
}

// A handoff from the doing phase: refused, in the agent's words, while something required is
// missing (its parts, the note, what it waits for); otherwise to the review, or along the way
// picked. A way back to an earlier step takes only a reason, and starts that step's next round.
export function handoffItem(
  ctx: Context,
  input: BoardMoveInput,
  now = systemClock,
): BoardMoveResult {
  return joinTransaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, input.id);
    const board = requireBoard(ctx, item);
    const at = now();
    // Said while the step is handed off: in a review the handoff is read already, and what an
    // amendment changes is its note alone, so the option is refused, never ignored.
    const where = positionOf(item.state);
    if (input.noChange !== undefined && !isClosed(where) && where.phase !== 'doing')
      throw new OteaError(
        'invalid_transition',
        `${item.id} is in review: --no-changes is said when the step is handed off, and an amendment changes only its note. If it needs another round, hand it off again once it is sent back.`,
      );
    // (an amendment too: its note is what the person reads in the review)
    if (input.actor.kind === 'agent')
      assertAsksNothing(board.def, undefined, { id: item.id, fields: {}, note: input.note });
    const amended = amendHandoff(ctx, item, board, input, at);
    if (amended) return amended;
    const lease = activeLease(item.lease, at);
    assertMayWriteItem(ctx, item, input.actor, at);
    // An agent that holds no lease on it never hands off an item left for or just offered to
    // another agent; whether the step is an agent's at all, the handoff itself answers.
    if (input.actor.kind === 'agent' && !lease) assertMayHandOff(ctx, item, input.actor.name, at);
    const on = itemOnBoard(ctx, item, board.def);
    if (on.asking && input.actor.kind === 'agent') refuseAsking(item.id, on.asking);
    assertStoredWhole(ctx, item.id, input.actor);
    const way = wayOf(board.def, on.position, item.id, input.way);
    const by = { kind: input.actor.kind, name: input.actor.name };
    // A step that asks for a note (or a round sent back) reads the reason when no note is given,
    // as a move does.
    const step = isClosed(on.position) ? undefined : stepById(board.def, on.position.step);
    const wanted = step?.note.req === 'always' || on.facts.sentBack === true;
    const asked = way === undefined && wanted && !input.note?.trim();
    const note = asked && input.reason?.trim() ? input.reason : input.note;
    if (input.actor.kind === 'agent' && !isClosed(on.position) && on.position.phase === 'doing')
      assertAsksNothing(board.def, step, { id: item.id, fields: item.fields, note });
    // With no code change there is no diff to attach: the step's code parts are waived for this
    // handoff, as the person waives a file; the reason goes to the review on the tip.
    const codeParts =
      input.noChange === undefined || !step
        ? []
        : step.hand.flatMap(({ ref }) => (board.def.parts[ref]?.kind === 'code' ? [ref] : []));
    // The land step of an item that changes no code has no commit to write.
    const commitPart = input.landsNothing ? guardedBranch(board.def)?.guard.commit : undefined;
    const unneeded = commitPart === undefined ? codeParts : [...codeParts, commitPart];
    const base =
      unneeded.length === 0
        ? on.facts
        : { ...on.facts, waived: [...(on.facts.waived ?? []), ...unneeded] };
    const facts = note === undefined ? base : { ...base, note };
    const result = handoff(board.def, on.position, facts, {
      by,
      ...(way === undefined ? {} : { way }),
      ...(input.reason === undefined ? {} : { reason: input.reason }),
    });
    if (!result.ok) refuse(board.def, item, result, input.way, facts);
    // An approval that waited for overlapping items does not land as it is once they landed: the
    // person reviews the merge of main into it once (app/approval-wait.ts).
    if (input.actor.kind === 'agent' && isClosed(result.to)) {
      const ahead = landedAhead(ctx, item);
      if (ahead.length > 0)
        throw new OteaError('invalid_transition', mergeAfterText(ctx, item, ahead));
    }
    // A file new this round with the bytes of the round before is taken, and said (P5-F1).
    const repeated =
      step && input.actor.kind === 'agent'
        ? repeatedFresh(
            board.def,
            step,
            historyFor(item, board.def, selectEvents(ctx.db, item.id)),
            facts.evidence,
          )
        : [];
    const moved = land(
      ctx,
      item,
      board,
      result.to,
      {
        ...input,
        ...(note ? { note } : {}),
        ...(input.landsNothing && !input.reason
          ? { reason: NOTHING_MERGED[boardLang(board.def)] }
          : {}),
      },
      at,
    );
    if (result.back && !isClosed(result.to)) {
      const round = itemOnBoard(ctx, requireItem(ctx.db, item.id), board.def).round;
      return { item: moved, text: takenBackText(board.def, item.id, result.to.step, round) };
    }
    const handed = handedText(board.def, item.id, result.to);
    return {
      item: moved,
      text: [
        handed,
        ...nothingLanded(board.def, item, on.position, result.to),
        ...(input.landsNothing
          ? [
              `Nothing was merged: ${item.id} was approved with no code change and its branch has not moved since, so it is Done with nothing in ${guardedBranch(board.def)?.guard.base ?? 'the base'}.`,
            ]
          : []),
        ...repeatedLines(repeated),
      ].join('\n'),
    };
  });
}

// An approval from a review, along the way picked or the default; what the step waits for is
// checked again.
export function approveItem(
  ctx: Context,
  input: BoardMoveInput,
  now = systemClock,
): BoardMoveResult {
  return transaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, input.id);
    const board = requireBoard(ctx, item);
    const at = now();
    const position = positionOf(item.state);
    assertReviewer(ctx, board.def, item, input.actor);
    const way = wayOf(board.def, position, item.id, input.way);
    const facts = itemOnBoard(ctx, item, board.def).facts;
    const result = approve(board.def, position, way, facts, input.actor);
    if (!result.ok) {
      if (result.code === 'missing') refuseApproval(item, result);
      if (result.code === 'own_work') refuseOwnWork(board.def, item, input.actor.name);
      refuse(board.def, item, result, input.way);
    }
    const moved = land(ctx, item, board, result.to, input, at);
    return { item: moved, text: handedText(board.def, item.id, result.to, 'Approved') };
  });
}

// Whether the review open on an item holds comments of the person: a send-back goes with them as
// what to change, with no words of its own needed.
function reviewCommented(ctx: Context, item: ItemRecord): boolean {
  const board = liveBoardOf(ctx, item.collection);
  if (!board) return false;
  const on = itemOnBoard(ctx, item, board.def);
  if (isClosed(on.position) || on.position.phase !== 'review') return false;
  const { step } = on.position;
  return on.thread.some(
    (note) => note.review !== undefined && note.step === step && note.round === on.round,
  );
}

// A move from the review back to a doing step, while the review holds the person's comments: the
// page's Devolver, which then needs no words of its own.
export function backWithComments(ctx: Context, item: ItemRecord, to: string): boolean {
  const target = positionOf(to);
  return !isClosed(target) && target.phase === 'doing' && reviewCommented(ctx, item);
}

// A send-back from a review (the person's Devolver, an agent reviewer's Pedir otra ronda): the item
// goes back to the step's `back` for its next round, with why. Part of a larger atomic act when one
// is open (the person's tap on a card of the assistant's sends back and answers in one).
export function sendBackItem(
  ctx: Context,
  input: BoardMoveInput,
  now = systemClock,
): BoardMoveResult {
  return joinTransaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, input.id);
    // The review comments are what to change: with some, the send-back needs no words of its own.
    if (!input.reason?.trim() && !reviewCommented(ctx, item))
      throw new OteaError(
        'reason_required',
        `Sending ${input.id} back needs a reason: what to change`,
        { kind: 'send_back_reason', item: input.id },
      );
    const board = requireBoard(ctx, item);
    const at = now();
    const position = positionOf(item.state);
    assertReviewer(ctx, board.def, item, input.actor);
    const did = roundWorkersOf(ctx, item, board.def);
    const result = sendBack(board.def, position, { by: input.actor, did });
    if (!result.ok && result.code === 'own_work') refuseOwnWork(board.def, item, input.actor.name);
    if (!result.ok) refuse(board.def, item, result);
    const moved = land(ctx, item, board, result.to, input, at);
    if (isClosed(result.to))
      return { item: moved, text: handedText(board.def, item.id, result.to) };
    const round = itemOnBoard(ctx, requireItem(ctx.db, item.id), board.def).round;
    return { item: moved, text: sentBackText(board.def, item.id, result.to.step, round) };
  });
}

export type DropInput = {
  id: string;
  actor: Actor;
  channel: Channel;
  reason?: string;
  // One of the board's motives, by its name (any case) or its id.
  motive?: string;
  // Who asks: the person on the page, the person through an agent (a relay), or an agent on its
  // own. Read from the actor when left out.
  via?: DropVia;
};

const DROP_CODES = {
  not_open: 'item_closed',
  reason_required: 'reason_required',
  motive_required: 'reason_required',
  not_droppable: 'forbidden',
  not_relayable: 'not_relayable',
} as const;

// The motive a reader names (`--motive "Duplicado"`, or its id); undefined when it names none.
export function motiveByName(def: BoardDefinition, name?: string): string | undefined {
  if (name === undefined) return undefined;
  const wanted = name.trim().toLocaleLowerCase();
  return def.drop.motives.find(
    ({ id, name: said }) => id === name.trim() || said.trim().toLocaleLowerCase() === wanted,
  )?.id;
}

function dropTarget(board: LiveBoard, item: ItemRecord, input: Omit<DropInput, 'id'>): Position {
  const via: DropVia = input.via ?? (input.actor.kind === 'agent' ? 'agent' : 'page');
  const motive = motiveByName(board.def, input.motive);
  const result = drop(board.def, positionOf(item.state), {
    by: { kind: input.actor.kind, name: input.actor.name },
    via,
    ...(input.reason === undefined ? {} : { reason: input.reason }),
    ...(motive === undefined ? {} : { motive }),
  });
  if (!result.ok)
    throw new OteaError(DROP_CODES[result.code], dropRefusalText(board.def, item.id, result.code), {
      kind: 'drop',
      item: item.id,
      board: board.def.name,
      why: result.code,
      motives: board.def.drop.motives.map(({ name }) => name),
    });
  return result.to;
}

// A discard (otea drop): always with a reason, with one of the board's motives when it has any; an
// agent drops only while doing a step that lets it, a relay only where the person may discard
// through an agent.
export function dropItem(ctx: Context, input: DropInput, now = systemClock): BoardMoveResult {
  return joinTransaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, input.id);
    const board = requireBoard(ctx, item);
    const at = now();
    if (input.actor.kind === 'agent' && input.via !== 'relay')
      assertMayWriteItem(ctx, item, input.actor, at);
    const to = dropTarget(board, item, input);
    const moved = land(ctx, item, board, to, input, at);
    return { item: moved, text: droppedText(board.def, item.id, to) };
  });
}

// Whether a move into `target` from a review approves it: on to a later step or to Hecho.
export function approves(def: BoardDefinition, from: Position, target: Position): boolean {
  if (isClosed(from) || from.phase === 'doing') return false;
  if (isClosed(target)) return target.closed === DONE;
  return target.phase === 'doing' && stepIndex(def, target.step) > stepIndex(def, from.step);
}

// A move's reason and note, and, for the person's discard, whether it came from the page or
// through an agent (a relay).
type MoveWords = { reason?: string; note?: string; via?: 'page' | 'relay' };

// An agent's move along the compiled workflow is one of the engine's moves, checked as the engine
// checks it: from a doing phase, the handoff this agent would make (into its review, yours when
// the agent reviews the step itself, along a way, or back to an earlier step) or its own drop;
// from a review, an approval or a send-back by the step's reviewer. So otea move cannot walk
// around who may act.
function assertAgentMove(
  ctx: Context,
  board: LiveBoard,
  item: ItemRecord,
  to: string,
  actor: Actor,
  words: MoveWords,
) {
  const on = itemOnBoard(ctx, item, board.def);
  const target = positionOf(to);
  const position = on.position;
  if (isClosed(position)) return;
  if (isClosed(target) && target.closed === DROPPED) {
    const motive = (target as { motive?: string }).motive;
    dropTarget(board, item, {
      actor,
      channel: 'cli',
      ...(words.reason === undefined ? {} : { reason: words.reason }),
      ...(motive === undefined ? {} : { motive }),
    });
    return;
  }
  if (position.phase === 'doing') {
    const way = isClosed(target)
      ? target.closed === DONE
        ? DONE
        : undefined
      : target.step === position.step
        ? undefined
        : target.step;
    const note = words.note ?? words.reason;
    const result = handoff(
      board.def,
      position,
      note === undefined ? on.facts : { ...on.facts, note },
      {
        by: { kind: 'agent', name: actor.name },
        ...(way === undefined ? {} : { way }),
        ...(words.reason === undefined ? {} : { reason: words.reason }),
      },
    );
    if (!result.ok) refuse(board.def, item, result, stateName(board.def, to), on.facts);
    if (stateOf(result.to) === to) return;
    const step = stepById(board.def, position.step);
    const into = result.to;
    const name = step?.name ?? position.step;
    throw new OteaError(
      'invalid_transition',
      `${item.id} cannot go to ${stateName(board.def, to)}: a handoff from ${name} goes to ${stateName(board.def, stateOf(into))}; use otea handoff ${item.id}`,
    );
  }
  assertReviewer(ctx, board.def, item, actor);
  if (approves(board.def, position, target)) {
    const result = approve(board.def, position, undefined, on.facts);
    if (!result.ok && result.code === 'missing') refuseApproval(item, result);
  }
}

// A move along the compiled workflow is checked as the engine checks it, whoever makes it: a
// handoff (into the step's review, or out of a step nobody reviews) needs what the step asks, its
// note included (the move's note, or its reason), and what it waits for; an approval re-checks the
// waits; a discard goes through drop(). Returns the note the move carries, to keep with its round.
export function assertMoveHandsOff(
  ctx: Context,
  item: ItemRecord,
  to: string,
  actor?: Actor,
  words: MoveWords = {},
): string | undefined {
  const board = liveBoardOf(ctx, item.collection);
  if (!board) return undefined;
  const from = positionOf(item.state);
  const step = isClosed(from) ? undefined : stepById(board.def, from.step);
  const sentBack = itemOnBoard(ctx, item, board.def).sentBack !== undefined;
  const note = noteFor(board.def, step, from, positionOf(to), words, sentBack);
  if (actor?.kind === 'agent') {
    assertAgentMove(ctx, board, item, to, actor, words);
    return note;
  }
  const target = positionOf(to);
  if (isClosed(from) || !step) return note;
  if (isClosed(target) && target.closed === DROPPED) {
    const motive = (target as { motive?: string }).motive;
    dropTarget(board, item, {
      actor: actor ?? { kind: 'human', name: 'you' },
      channel: 'ui',
      via: words.via ?? 'page',
      ...(words.reason === undefined ? {} : { reason: words.reason }),
      ...(motive === undefined ? {} : { motive }),
    });
    return note;
  }
  const on = itemOnBoard(ctx, item, board.def);
  if (from.phase !== 'doing') {
    if (!approves(board.def, from, target)) return note;
    const result = approve(board.def, from, undefined, on.facts);
    if (!result.ok && result.code === 'missing') refuseApproval(item, result);
    return note;
  }
  const intoReview = !isClosed(target) && target.phase !== 'doing' && target.step === step.id;
  const along =
    step.reviewer === 'none' &&
    (isClosed(target)
      ? target.closed === DONE
      : stepIndex(board.def, target.step) > stepIndex(board.def, step.id));
  if (!intoReview && !along) return note;
  // A way the item may not take now: a lead that holds leaves the next step out (P4-R3-1).
  const way = isClosed(target) ? DONE : target.step;
  if (along && !waysOf(board.def, step.id, on.facts).includes(way))
    refuseWay(board.def, item.id, from, stateName(board.def, to), on.facts);
  // The person's own notes wait for the agent's answer, never for the person.
  const { unanswered: _notes, ...theirs } = on.facts;
  const facts = note === undefined ? theirs : { ...theirs, note };
  const check = handoffCheck(board.def, step.id, facts);
  if (!check.ok) refuseHandoff(item.id, check.missing);
  return note;
}

// The note a move hands off with: the one given, or, on a step that asks for a note (or a round
// sent back), its reason; none for a discard or a way back (their reason is theirs).
function noteFor(
  def: BoardDefinition,
  step: Step | undefined,
  from: Position,
  to: Position,
  words: MoveWords,
  sentBack: boolean,
): string | undefined {
  if (!step || isClosed(from) || from.phase !== 'doing') return undefined;
  if (isClosed(to) ? to.closed !== DONE : stepIndex(def, to.step) < stepIndex(def, step.id))
    return undefined;
  if (words.note?.trim()) return words.note;
  if (step.note.req !== 'always' && !sentBack) return undefined;
  return words.reason?.trim() ? words.reason : undefined;
}

// An item of a board that is always part of another's is refused without a parent.
export function assertMayStandAlone(ctx: Context, collection: string, parent?: string): void {
  const board = liveBoardOf(ctx, collection);
  if (!board || parent !== undefined) return;
  const owner = requiredParent(liveBoards(ctx), board.id);
  if (owner)
    throw new OteaError('parent_required', parentRequiredText(board.def, owner.def), {
      kind: 'parent_required',
      item: board.def.item,
      parent: owner.def.item,
    });
}

// Where a new item starts on the board a collection is on (undefined off a board): the first
// step, or the next one when the first is skipped for an item created with everything it asks.
export function boardStart(
  ctx: Context,
  collection: string,
  fields: Readonly<Record<string, unknown>>,
): string | undefined {
  const board = liveBoardOf(ctx, collection);
  if (!board) return undefined;
  return stateOf(initialPosition(board.def, { fields, evidence: [] }).position);
}

// What otea create says of a new item on a board: where it starts, and why when its first step was
// skipped or still lacks what it asks for.
export function createdTextOf(ctx: Context, item: ItemRecord): string | undefined {
  const board = liveBoardOf(ctx, item.collection);
  if (!board) return undefined;
  const on = itemOnBoard(ctx, item, board.def);
  const missing = isClosed(on.position)
    ? []
    : handoffCheck(board.def, on.position.step, on.facts).missing;
  return createdText(board.def, item.id, on.position, missing);
}

// Fields a reader typed by name on a board (`--field Tamaño=Una`) as the item stores them; on a
// collection still on a preset, as given.
export function boardFieldInput<T extends Record<string, unknown>>(
  ctx: Context,
  collection: string,
  fields: T,
): T {
  const board = liveBoardOf(ctx, collection);
  if (!board || Object.keys(fields).length === 0) return fields;
  return readFieldInput(board.def, fields) as T;
}

// An agent cannot move the protected branch (or the repository it is read from) away from the
// gate: once the branch is set, it changes only while a step that pushes it is being done, never in
// its review or at a step that does not push it, where pushes and merges stay refused.
export function assertBranchMayChange(
  ctx: Context,
  item: { id: string; collection: string; state: string; fields: Record<string, unknown> },
  changes: Readonly<Record<string, unknown>>,
  actor: Actor,
): void {
  if (actor.kind !== 'agent') return;
  const board = liveBoardOf(ctx, item.collection);
  const branch = board ? guardedBranch(board.def) : undefined;
  if (!board || !branch) return;
  const position = positionOf(item.state);
  // On the land step the push is allowed too, but what the person approved is the branch it names:
  // another one would be landed with nothing to hold it to.
  const landing = gateAt(board.def, position, 'merge').why === 'landing';
  if (!landing && gateAt(board.def, position, 'push').allowed) return;
  const keys = [branch.id, ...(branch.guard.repo === undefined ? [] : [branch.guard.repo])];
  const moved = keys.filter((key) => {
    const was = item.fields[key];
    return key in changes && was !== undefined && was !== '' && changes[key] !== was;
  });
  const first = moved[0];
  if (first === undefined) return;
  const name = board.def.parts[first]?.name ?? first;
  const pushers = branch.guard.push.map((id) => stepById(board.def, id)?.name ?? id).join(', ');
  throw new OteaError(
    'forbidden',
    landing
      ? `Not updated ${item.id}: its ${name} is frozen while it is landed: the person approved the one it names. To land another, ${reviewAgainText(board.def, item.id, position)}, change it there and hand it off again.`
      : `Not updated ${item.id}: its ${name} is frozen here; it can change only while ${pushers} is being done.`,
    {
      kind: 'frozen',
      item: item.id,
      part: name,
      steps: branch.guard.push.map((id) => stepById(board.def, id)?.name ?? id),
    },
  );
}

// While a step is in review, what only a later step hands off stays as it is, for the person and
// for an agent alike: a value there now would show as true before the item is anywhere near it
// (P1-F3). It can be filled once the item reaches that step.
export function assertLaterFieldsStay(
  ctx: Context,
  item: {
    id: string;
    collection: string;
    state: string;
    fields: Readonly<Record<string, unknown>>;
  },
  changes: Readonly<Record<string, unknown>>,
): void {
  const board = liveBoardOf(ctx, item.collection);
  const position = positionOf(item.state);
  if (!board || isClosed(position) || position.phase !== 'review') return;
  const later = laterFields(board.def, position.step);
  for (const ref of Object.keys(changes)) {
    const step = later.get(ref);
    // A value it already has is no change: a form that sends every field back is not refused.
    if (!step || changes[ref] === item.fields[ref]) continue;
    const name = board.def.parts[ref]?.name ?? ref;
    const review = stepById(board.def, position.step)?.name ?? position.step;
    throw new OteaError(
      'forbidden',
      `Not updated ${item.id}: ${name} is filled in ${step.name}, a later step, so it stays as it is while ${review} is in review; fill it once the item gets there.`,
      { kind: 'later_field', item: item.id, part: name, step: step.name, review },
    );
  }
}

// The state a reader names on a board (a step's name, `Done`), as the workflow's state.
export function boardState(ctx: Context, collection: string, to: string): string {
  const board = liveBoardOf(ctx, collection);
  return board ? stateByName(board.def, to) : to;
}

// The evidence part a reader names on a board (`--module Bocetos`), as its module id.
export function boardModule(ctx: Context, collection: string, module: string): string {
  const board = liveBoardOf(ctx, collection);
  return board ? evidenceByName(board.def, module) : module;
}

// An agent claims only what is its own on a board: a step it may take, or a review it does.
// The item a planned item waits for, if any: what it implements (or, for a sub-item, what its
// parent waits for), while that item is open and still in the step it stood in when the plan was
// linked. A step that waits for its parts never holds them, which would hold both forever.
export function plannedBy(
  ctx: Context,
  item: ItemRecord,
  seen = new Set<string>(),
): { id: string; step: string } | undefined {
  if (seen.has(item.id)) return undefined;
  seen.add(item.id);
  for (const relation of selectRelationsOf(ctx.db, item.id)) {
    if (relation.from !== item.id) continue;
    if (relation.kind === 'parent') {
      const held = plannedBy(ctx, requireItem(ctx.db, relation.to), seen);
      if (held) return held;
      continue;
    }
    if (relation.kind !== 'implements') continue;
    const plan = requireItem(ctx.db, relation.to);
    const board = liveBoardOf(ctx, plan.collection);
    const position = positionOf(plan.state);
    if (!board || isClosed(position)) continue;
    const step = stepById(board.def, position.step);
    if (!step || step.waits.includes('parts')) continue;
    const then = selectEvents(ctx.db, plan.id)
      .filter(
        ({ type, at }) =>
          (type === 'created' || type === 'transitioned') && at <= relation.createdAt,
      )
      .at(-1);
    const state = then?.type === 'created' ? then.data.state : then?.data.to;
    if (typeof state !== 'string') continue;
    const was = positionOf(state);
    if (!isClosed(was) && was.step === position.step) return { id: plan.id, step: step.name };
  }
  return undefined;
}

// The agent that claimed the item last while it stands where it is: none once it moved or was
// released since.
function lastClaimer(ctx: Context, id: string): string | undefined {
  const last = selectEvents(ctx.db, id).findLast(({ type }) =>
    ['claimed', 'released', 'transitioned'].includes(type),
  );
  return last?.type === 'claimed' && last.actor.kind === 'agent' ? last.actor.name : undefined;
}

function assertMayHandOff(ctx: Context, item: ItemRecord, agent: string, at: string): void {
  const left = leftFor(ctx, item.id);
  if (left !== undefined && left !== agent) {
    throw new OteaError(
      'not_claimable',
      `${item.id} was left for ${left}; hand off only what is yours (otea next)`,
    );
  }
  // Another agent claimed it in this step: its lease may have run out, the work is still its own.
  const claimer = lastClaimer(ctx, item.id);
  if (left === undefined && claimer !== undefined && claimer !== agent) {
    throw new OteaError(
      'not_claimable',
      `${item.id} was claimed by ${claimer}; hand off only what is yours (otea next)`,
    );
  }
  const offer = offeredElsewhere(ctx, agent, at);
  if (left === undefined && offer(item)) {
    throw new OteaError(
      'not_claimable',
      `${item.id} was just offered to another agent; hand off only what is yours (otea next)`,
    );
  }
}

// The part of the claim's refusal a write must keep (P1-F1): an agent that never claimed an item
// that waits its turn to land (or, on a board that works straight on its base, its turn to work
// on it) did not get round that wait by writing and handing off without the claim.
export function assertNotBehindInQueue(
  ctx: Context,
  item: ItemRecord,
  agent: string,
  at: string,
): void {
  const position = positionOf(item.state);
  if (isClosed(position) || position.phase !== 'doing') return;
  const first = landTurnFor(ctx, item, agent, at);
  if (first) throw new OteaError('not_claimable', landsFirstText(item.id, first));
}

export function assertMayClaim(
  ctx: Context,
  item: ItemRecord,
  agent: string,
  at: string = systemClock(),
): void {
  const board = liveBoardOf(ctx, item.collection);
  if (!board) return;
  const position = positionOf(item.state);
  if (isClosed(position)) return;
  const step = stepById(board.def, position.step);
  if (!step) return;
  if (agent !== OTEA_ACTOR.name && oteaLands(ctx, item, at)) {
    const view = landingOf(ctx, item.id, at);
    throw new OteaError(
      'not_claimable',
      `${item.id} was approved and Otea lands it${view?.state === 'waiting-person' ? ': it waits for the person' : view?.state === 'waiting-remote' ? ': it waits for the remote and Otea tries again' : ''}; it is not yours to take (otea next)`,
    );
  }
  const left = leftFor(ctx, item.id);
  if (left !== undefined && left !== agent) {
    throw new OteaError(
      'not_claimable',
      `${item.id} was left for ${left}; claim only what is yours (otea next)`,
    );
  }
  const planned = plannedBy(ctx, item);
  if (planned) {
    throw new OteaError(
      'not_claimable',
      `${item.id} waits for ${planned.id}, which planned it, to leave ${planned.step}; claim only what is yours (otea next)`,
    );
  }
  // While a question waits, and once answered until the agent that asked it reads the answer, the
  // item stays with that agent.
  const on = itemOnBoard(ctx, item, board.def);
  const asking = on.asking;
  if (asking && asking.by !== agent) {
    throw new OteaError(
      'not_claimable',
      `${item.id} waits for the person to answer ${asking.by}'s question; claim only what is yours (otea next)`,
    );
  }
  const asker = answeredFor(ctx, item, on, at);
  if (asker !== undefined && asker !== agent) {
    throw new OteaError(
      'not_claimable',
      `${item.id} waits for ${asker} to read the person's answer to its question; claim only what is yours (otea next)`,
    );
  }
  if (position.phase === 'doing') {
    if (!mayTake(board.def, step.id))
      throw new OteaError(
        'not_claimable',
        `${item.id} is at ${step.name}, which the person does; claim only what is yours (otea next)`,
      );
    const blockers = openBlockersOf(on, board.def);
    if (blockers.length > 0 && activeLease(item.lease, at)?.holder !== agent)
      throw new OteaError(
        'not_claimable',
        `${item.id} waits for ${blockers.join(', ')}, which ${blockers.length === 1 ? 'blocks' : 'block'} it and ${blockers.length === 1 ? 'is' : 'are'} not done; claim only what is yours (otea next), or otea unlink ${blockers[0]} blocks ${item.id} drops the block`,
      );
    const first = landTurnFor(ctx, item, agent, at);
    if (first) throw new OteaError('not_claimable', landsFirstText(item.id, first));
    return;
  }
  const did = roundWorkersOf(ctx, item, board.def);
  if (mayReview(board.def, position, { kind: 'agent', name: agent }, did)) return;
  const who = step.reviewer === 'any' ? 'another agent' : 'the person';
  const own = did.includes(agent) ? ' (you did it in this round)' : '';
  throw new OteaError(
    'not_claimable',
    `${item.id} waits for ${who} to review ${step.name}${own}; claim only what is yours (otea next)`,
  );
}
