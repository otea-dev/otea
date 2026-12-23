import { isClosed, isLandStep, positionOf } from '../core/board/engine.ts';
import { DONE, DROPPED, stepById } from '../core/board/model.ts';
import { notesOf, toldNotes } from '../core/board/notes.ts';
import { answerLines } from '../core/board/questions.ts';
import { OteaError } from '../core/errors.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { reasonText } from '../core/landing-reason.ts';
import { activeLease } from '../core/lease.ts';
import { diagramSaid, proposalWords } from '../core/note-place.ts';
import { notePickup } from '../store/assistant.ts';
import { findBoardOfCollection } from '../store/boards.ts';
import { type EventRecord, lastEventId, selectEvents } from '../store/queries.ts';
import { noteDelivered } from './answer-unread.ts';
import type { Context } from './context.ts';
import { requireItem, systemClock } from './items.ts';
import { landedByOtea, landingOf } from './landing.ts';
import {
  itemOnBoard,
  landQueueOf,
  leftFor,
  liveBoardOf,
  mergeFirstFor,
  offerableTo,
  rowFactsOf,
  wokeLines,
} from './next.ts';
import { sessionEnded } from './presence.ts';
import { answerWaitingOn } from './questions.ts';

// What ends `otea wait <id>` (and --wait on handoff and ask): the agent waits for one item and for
// nothing else. It ends only for what happened to that item, and says it in at most six lines of
// Otea's own, with the person's words as they came (they stand whole, and are no line of Otea's),
// and the exact command to go on with. When it wakes for work it holds the item again in the same
// command, so there is no `claim` turn between the wake and the work.

export type ItemWakeKind =
  | 'answered'
  | 'sent_back'
  | 'approved'
  | 'reopened'
  | 'released'
  | 'moved'
  | 'done'
  | 'dropped'
  | 'taken'
  | 'blocked'
  | 'yours';

export type ItemWake = {
  kind: ItemWakeKind;
  id: string;
  // The agent holds the item after the wake: it went to its work.
  held: boolean;
  text: string;
  // The person's words the text quotes, as they came: a reader that rewrites Otea's own sentences (the
  // MCP tools') keeps these as they are (src/mcp/words.ts).
  words?: string[];
};

// The command that hands an item in, as the wake lines give it: the board's own step may ask for
// more (fields, evidence) and the handoff then refuses saying what, and the same command is run again.
// `flag`: how the agent names itself (` --as ana` on the command line; nothing over MCP, where the
// server is the agent's).
export const handInCommand = (id: string, flag: string): string =>
  `otea handoff ${id} --note "<what changed, how you checked it, what you left out>"${flag}`;

// Where an agent goes once an item is no longer its own: the next item of its board, or its end.
const nextItem = (flag: string, collection: string | undefined): string =>
  `otea next${collection === undefined ? '' : ` --collection ${/^[\w.-]+$/.test(collection) ? collection : `"${collection}"`}`} --claim${flag}`;

// The person's words, as they came: the first line opens the quote, the rest follow under it.
function said(head: string, text: string): string[] {
  const [first = '', ...rest] = text.trim().split(/\r?\n/);
  const lines = [`${head}"${first}`, ...rest.map((line) => `  ${line}`)];
  lines[lines.length - 1] += '"';
  return lines;
}

const whoText = (actor: { kind: string; name: string }): string =>
  actor.kind === 'human' ? 'the person' : actor.kind === 'otea' ? 'Otea' : actor.name;

// How the item came to stand where it stands, from its last move and what came after it: said as
// what it is. «Approved» is only an approval of the person's, a review they closed with a yes; an
// item the person reopened, one an agent landed or moved, one let go of since, is none of those.
type Cause =
  | { how: 'approved' | 'reopened' | 'by_person'; by: string }
  | { how: 'by_agent' | 'by_otea'; by: string }
  | { how: 'released'; by: string; cause: string };

function causeOf(events: readonly EventRecord[], closing: EventRecord | undefined): Cause {
  const last = events.findLast(
    ({ type }) => type === 'claimed' || type === 'released' || type === 'transitioned',
  );
  if (last?.type === 'released' && last.data.cause !== 'handoff')
    return { how: 'released', by: whoText(last.actor), cause: String(last.data.cause ?? '') };
  // No record of the move (an item put in its state by hand, in a test): as it always read.
  if (closing === undefined) return { how: 'approved', by: 'the person' };
  const by = whoText(closing.actor);
  if (closing.actor.kind === 'agent') return { how: 'by_agent', by };
  if (closing.actor.kind === 'otea') return { how: 'by_otea', by };
  if (closing.data.reopened === true) return { how: 'reopened', by };
  const from = positionOf(String(closing.data.from ?? ''));
  return !isClosed(from) && from.phase !== 'doing'
    ? { how: 'approved', by }
    : { how: 'by_person', by };
}

// The person's words the wake quotes, as they came: why it was sent back or dropped, what they said
// approving, their answer, their open notes (but those of `without`, said some other way).
function spokenOf(ctx: Context, id: string, without?: ReadonlySet<number>): string[] {
  const item = requireItem(ctx.db, id);
  const board = liveBoardOf(ctx, item.collection);
  const closing = selectEvents(ctx.db, id).findLast(({ type }) => type === 'transitioned');
  const reason = typeof closing?.data.reason === 'string' ? [closing.data.reason] : [];
  if (!board || isClosed(positionOf(item.state))) return reason;
  const on = itemOnBoard(ctx, item, board.def);
  const answers = on.roundQuestions.flatMap(({ answer }) => (answer?.text ? [answer.text] : []));
  const notes = on.roundNotes
    .filter(({ answer, note }) => !answer && !without?.has(note))
    .map(({ text }) => text);
  return [on.sentBack?.note, on.approved?.note, ...answers, ...notes].filter(
    (words): words is string => typeof words === 'string' && words.trim() !== '',
  );
}

// The wake for `id`, judged from the item as it stands now; undefined while nothing has happened to
// it that this agent is to hear. `take` claims the item for the agent (and throws when it cannot);
// `scope` is the board the agent works, for the command that follows.
export function itemWake(
  ctx: Context,
  me: string,
  id: string,
  take: () => void,
  scope?: string,
  now = systemClock,
  flag = ` --as ${me}`,
): ItemWake | undefined {
  const wake = judge(ctx, me, id, take, scope, now, flag);
  if (!wake) return undefined;
  // The wake took the item for its agent before the agent read a word of it: noted as the board's
  // wait notes the worker it woke, so the assistant counts it as coming for CLAIM_GRACE_MS and the
  // record outlives the claim for as long as the agent holds the item.
  if (wake.held && wake.kind !== 'yours')
    notePickup(ctx.db, id, me, requireItem(ctx.db, id).state, now());
  // With the words of an open proposal on a diagram, which its sentence quotes.
  const proposed = notesOf(selectEvents(ctx.db, id)).flatMap(({ anchor, answer }) =>
    answer ? [] : proposalWords(anchor?.place),
  );
  const words = [...spokenOf(ctx, id), ...proposed];
  return words.length === 0 ? wake : { ...wake, words };
}

// How a wait for one item looks, hours on end, without costing what a full judgement costs each time
// (it reads every event of the item, its board and its queue). A write anywhere in the project moves
// the database's change counter (the wait loop reads it, `watch`), but most of those writes are no
// news of this item: so before the judgement a look reads a few small facts, and judges only when one
// changed (the item's state, lease, last event or board), when something timed may be due, or once a
// minute as a net. Something timed is due only while the item is the agent's to do (the doing phase)
// and someone else, or no one, holds it: a lease that runs out, a session that ends, an answer that
// is freed for the queue. Waiting for the person's review, or for their answer to a question the
// agent holds the item for, nothing changes with time alone, and the wait looks once a minute.
export const FULL_LOOK_MS = 60_000;
export const TIMED_LOOK_MS = 1000;

// The net, as the environment may shorten it (a test of what the net finds need not wait a minute),
// never lengthen it.
export function fullLookMs(
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const given = env.OTEA_FULL_LOOK_MS ? Number(env.OTEA_FULL_LOOK_MS) : Number.NaN;
  return Number.isFinite(given) && given >= 100 ? Math.min(FULL_LOOK_MS, given) : FULL_LOOK_MS;
}

export type ItemLooker = {
  // The look: what `full` answers, when a full look is due; undefined otherwise.
  look: () => ItemWake | undefined;
  // How long the wait lets pass before a look that no write asked for (`watch`'s recheckMs).
  recheckMs: () => number;
  // How many full judgements it has made.
  readonly looks: number;
};

export function itemLooker(
  ctx: Context,
  me: string,
  id: string,
  full: () => ItemWake | undefined,
  clock: () => number = Date.now,
): ItemLooker {
  let seen: string | undefined;
  let lastFull = Number.NEGATIVE_INFINITY;
  let timed = true;
  let looks = 0;
  return {
    get looks() {
      return looks;
    },
    recheckMs: () => (timed ? TIMED_LOOK_MS : fullLookMs()),
    look: () => {
      const item = requireItem(ctx.db, id);
      const position = positionOf(item.state);
      const board = findBoardOfCollection(ctx.db, item.collection);
      timed = !isClosed(position) && position.phase === 'doing' && item.lease?.holder !== me;
      const stamp = JSON.stringify([
        item.state,
        item.lease,
        item.updatedAt,
        lastEventId(ctx.db, id),
        board?.id,
        board?.liveVersion,
      ]);
      // A clock that went back says nothing of how long it has been: it looks.
      const since = clock() - lastFull;
      if (!timed && stamp === seen && since >= 0 && since < fullLookMs()) return undefined;
      looks++;
      lastFull = clock();
      const wake = full();
      seen = wake ? undefined : stamp;
      return wake;
    },
  };
}

// What a wait that ended at its time limit really waits for, said with the exact command to go on:
// the person's review or answer, or, when the item is approved and another lands first, that.
export function stillWaiting(
  ctx: Context,
  me: string,
  id: string,
  within: string,
  flag: string,
  now = systemClock,
): string {
  const again = `This is no failure: run otea wait ${id}${flag} again.`;
  const item = requireItem(ctx.db, id);
  const board = liveBoardOf(ctx, item.collection);
  const position = positionOf(item.state);
  if (board && !isClosed(position) && position.phase === 'doing') {
    const queue = landQueueOf(ctx, id, me, now());
    if (queue)
      return `Still waiting on ${id} (${within}): it is approved but ${queue.first} lands first, and it is yours once that has landed. ${again}`;
    if (itemOnBoard(ctx, item, board.def).asking === undefined)
      return `Still waiting on ${id} (${within}): it is not the person's turn, and nothing has happened to it that is yours to do. ${again}`;
  }
  return `Still waiting for the person on ${id} (${within}). ${again}`;
}

function judge(
  ctx: Context,
  me: string,
  id: string,
  take: () => void,
  scope?: string,
  now = systemClock,
  flag = ` --as ${me}`,
): ItemWake | undefined {
  const item = requireItem(ctx.db, id);
  const board = liveBoardOf(ctx, item.collection);
  const position = positionOf(item.state);
  const at = now();
  const events = selectEvents(ctx.db, id);
  const closing = events.findLast(({ type }) => type === 'transitioned');

  if (isClosed(position)) {
    const by = closing ? whoText(closing.actor) : 'the person';
    if (position.closed === DROPPED) {
      const reason = typeof closing?.data.reason === 'string' ? closing.data.reason : '';
      return {
        kind: 'dropped',
        id,
        held: false,
        text: [
          reason.trim() === ''
            ? `${id} was dropped by ${by}.`
            : said(`${id} was dropped by ${by}: `, reason).join('\n'),
          `Nothing is left to do on it. Then: ${nextItem(flag, scope)}, or end your turn when nothing more is yours.`,
        ].join('\n'),
      };
    }
    if (position.closed !== DONE) return undefined;
    const merging = board && rowFactsOf(ctx, item).merge === 'waiting';
    // Approved only by the person's approval; an agent that landed it, or Otea, is said as that.
    const closedBy = causeOf([], closing);
    const how =
      closedBy.how === 'approved'
        ? `was approved by ${closedBy.by}`
        : closedBy.how === 'by_agent'
          ? `was landed by ${closedBy.by}`
          : closedBy.how === 'by_otea'
            ? 'was closed by Otea'
            : `was moved to Done by ${closedBy.by}`;
    // Otea landed it: the person approved, and the one that closed it is Otea (app/landing.ts).
    // An approval of no change closes as nothing merged: never said as landed.
    const nothing = closing?.actor.kind === 'otea' && closing.data.nothingLanded === true;
    const landedBy = closing?.actor.kind === 'otea' && !nothing ? landedByOtea(ctx, id) : undefined;
    return {
      kind: 'done',
      id,
      held: false,
      text: [
        nothing
          ? `${id} was approved by the person with no code change: nothing was merged. It is Done.`
          : landedBy
            ? `${id} was approved by the person and landed by Otea: ${landedBy.base} is at ${landedBy.commit}. It is Done.`
            : `${id} ${how}: it is Done.`,
        ...(merging
          ? [
              `Its branch is not merged yet, and merging it is yours: otea next --claim${flag} gives the merge.`,
            ]
          : []),
        `Then: ${nextItem(flag, scope)}, or end your turn when nothing more is yours.`,
      ].join('\n'),
    };
  }

  // In review (or any step that is not an agent's to do): nothing yet.
  if (position.phase !== 'doing' || !board) return undefined;
  const on = itemOnBoard(ctx, item, board.def);
  // A question of the agent's waits for the person: the turn is theirs.
  if (on.asking) return undefined;

  const answered = answerWaitingOn(ctx, me, id, now);
  const lease = activeLease(item.lease, at);
  const holder = lease?.holder;
  // Otea is landing what the person approved: nothing to hear until it has, and the agent's wait goes
  // on (it ends with the landing's result, or with the land step handed back to it).
  if (holder === OTEA_ACTOR.name) return undefined;
  if (holder !== undefined && holder !== me && !sessionEnded(ctx.db, holder, () => at)) {
    // Taken from it: another agent holds the item, the one the person left it for, or a claim that
    // came first. Never written over.
    return takenFrom(id, holder, flag, scope);
  }
  const left = leftFor(ctx, id);
  if (left !== undefined && left !== me) return takenFrom(id, left, flag, scope, true);

  const mine = holder === me;
  if (!answered && !mine && !offerableTo(ctx, me, now)(item)) return undefined;

  // The answer is delivered while it is still unread by the claim that follows: a wait that returned
  // it has been read by whoever ran it (answer-unread.ts).
  if (answered) noteDelivered(ctx, me, id, now);
  if (!mine || answered?.freed !== undefined) {
    try {
      take();
    } catch (error) {
      // Another claim came first: say who has it. A claim refused for another reason is said, with
      // that reason; never swallowed, or the wait would go on for ever on an item it was woken for.
      const winner = activeLease(requireItem(ctx.db, id).lease, now())?.holder;
      if (winner !== undefined && winner !== me) return takenFrom(id, winner, flag, scope);
      if (!(error instanceof OteaError)) return undefined;
      return {
        kind: 'blocked',
        id,
        held: false,
        text: [
          `${id} is yours, but Otea refused the claim: ${error.message}`,
          `Then: ${nextItem(flag, scope)}, or end your turn when nothing more is yours.`,
        ].join('\n'),
      };
    }
  }

  const finish = `When you finish: ${handInCommand(id, flag)}`;
  const woke = wokeLines(ctx, id);
  const merges = mergeFirstFor(ctx, id);
  if (answered) {
    const question = on.roundQuestions.findLast(({ question: n }) => n === answered.question);
    const lines = question?.answer ? answerLines(question, question.answer) : [];
    return {
      kind: 'answered',
      id,
      held: true,
      text: [
        answered.freed === undefined
          ? `${id}: the person answered your question.`
          : `${id}: the person answered your question. Otea had given the item back to the queue and nobody took it; you hold it again.`,
        ...lines,
        ...woke,
        ...(merges ? [merges] : []),
        finish,
      ].join('\n'),
    };
  }
  if (on.sentBack !== undefined && !on.sentBack.reopened) {
    return {
      kind: 'sent_back',
      id,
      held: true,
      text: [
        `${id} was sent back by ${whoText(on.sentBack.by)} for round ${on.round}. You hold it again; your copy is as you left it.`,
        ...(on.sentBack.note.trim() === '' ? [] : said('They said: ', on.sentBack.note)),
        ...woke,
        ...(merges ? [merges] : []),
        finish,
      ].join('\n'),
    };
  }
  const step = stepById(board.def, position.step)?.name ?? position.step;
  const landing = isLandStep(board.def, position.step);
  if (mine && !landing && on.approved === undefined && closing?.actor.kind !== 'human') {
    // The item is held already, so there is nothing to wake for: but what the person left on it
    // (their answer, their open notes) is said, in their words, never only that it is held.
    // A note on a diagram says what it points at, and a proposed change may have no words at all.
    const pointed = on.roundNotes.filter(
      ({ answer, anchor }) => !answer && anchor && diagramSaid(anchor) !== undefined,
    );
    const theirs = [
      ...spokenOf(ctx, id, new Set(pointed.map(({ note }) => note))).flatMap((words) =>
        said('They said: ', words),
      ),
      ...(pointed.length === 0 ? [] : ['Their notes on the diagram:', ...toldNotes(pointed)]),
    ];
    return {
      kind: 'yours',
      id,
      held: true,
      text: [
        `You hold ${id} already (${step}): it is yours to do, not to wait for.`,
        ...theirs,
        finish,
      ].join('\n'),
    };
  }
  const cause = causeOf(events, closing);
  const next = `Then: otea next --brief${flag} prints the step and the exact command to hand it in.`;
  if (cause.how === 'released') {
    return {
      kind: 'released',
      id,
      held: true,
      text: [
        cause.by === 'Otea'
          ? `${id} is free: Otea gave it back to the queue. You hold it now.`
          : `${id} is free: ${cause.by} let go of it. You hold it now.`,
        ...woke,
        ...(merges ? [merges] : []),
        next,
      ].join('\n'),
    };
  }
  if (cause.how === 'reopened') {
    const why = typeof closing?.data.reason === 'string' ? closing.data.reason : '';
    return {
      kind: 'reopened',
      id,
      held: true,
      text: [
        `${id} was reopened by ${cause.by} and is back in ${step}. You hold it.`,
        ...(why.trim() === '' ? [] : said('They said: ', why)),
        ...woke,
        ...(merges ? [merges] : []),
        next,
      ].join('\n'),
    };
  }
  if (cause.how !== 'approved') {
    return {
      kind: 'moved',
      id,
      held: true,
      text: [
        `${id} is back in ${step}, moved there by ${cause.by}. You hold it.`,
        ...woke,
        ...(merges ? [merges] : []),
        next,
      ].join('\n'),
    };
  }
  return {
    kind: 'approved',
    id,
    held: true,
    text: [
      landing
        ? `${id} was approved by ${cause.by}.${(() => {
            const why = landingOf(ctx, id, at);
            return why?.by === 'agent' && why.reason !== undefined
              ? ` Otea could not land it: ${reasonText(why.reason)}`
              : '';
          })()} Landing it is yours: you hold it.`
        : `${id} was approved by ${cause.by} and moves on to ${step}. You hold it.`,
      ...(on.approved && on.approved.note.trim() !== ''
        ? said('They said: ', on.approved.note)
        : []),
      ...woke,
      ...(merges ? [merges] : []),
      next,
    ].join('\n'),
  };
}

function takenFrom(
  id: string,
  by: string,
  flag: string,
  scope: string | undefined,
  person = false,
): ItemWake {
  return {
    kind: 'taken',
    id,
    held: false,
    text: [
      person
        ? `${id} was left for ${by} by the person: it is no longer yours.`
        : `${id} is held by ${by} now: it is no longer yours.`,
      `Do not write on it. Then: ${nextItem(flag, scope)}, or end your turn when nothing more is yours.`,
    ].join('\n'),
  };
}
