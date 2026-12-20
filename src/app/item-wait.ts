import { isClosed, isLandStep, positionOf } from '../core/board/engine.ts';
import { DONE, DROPPED, stepById } from '../core/board/model.ts';
import { answerLines } from '../core/board/questions.ts';
import { activeLease } from '../core/lease.ts';
import { selectEvents } from '../store/queries.ts';
import { noteDelivered } from './answer-unread.ts';
import type { Context } from './context.ts';
import { requireItem, systemClock } from './items.ts';
import {
  itemOnBoard,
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
  | 'done'
  | 'dropped'
  | 'taken'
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
  `otea handoff ${id} --note "<what changed, how you checked it, what you left out>" --wait${flag}`;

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
  actor.kind === 'human' ? 'the person' : actor.name;

// The person's words the wake quotes, as they came: why it was sent back or dropped, what they said
// approving, their answer, their open notes.
function spokenOf(ctx: Context, id: string): string[] {
  const item = requireItem(ctx.db, id);
  const board = liveBoardOf(ctx, item.collection);
  const closing = selectEvents(ctx.db, id).findLast(({ type }) => type === 'transitioned');
  const reason = typeof closing?.data.reason === 'string' ? [closing.data.reason] : [];
  if (!board || isClosed(positionOf(item.state))) return reason;
  const on = itemOnBoard(ctx, item, board.def);
  const answers = on.roundQuestions.flatMap(({ answer }) => (answer?.text ? [answer.text] : []));
  const notes = on.roundNotes.filter(({ answer }) => !answer).map(({ text }) => text);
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
  const words = spokenOf(ctx, id);
  return words.length === 0 ? wake : { ...wake, words };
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
    return {
      kind: 'done',
      id,
      held: false,
      text: [
        `${id} was approved by ${by}: it is Done.`,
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
    } catch {
      // Another claim came first: say who has it, or go on waiting when nobody does.
      const winner = activeLease(requireItem(ctx.db, id).lease, now())?.holder;
      return winner === undefined || winner === me ? undefined : takenFrom(id, winner, flag, scope);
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
    return {
      kind: 'yours',
      id,
      held: true,
      text: [`You hold ${id} already (${step}): it is yours to do, not to wait for.`, finish].join(
        '\n',
      ),
    };
  }
  return {
    kind: 'approved',
    id,
    held: true,
    text: [
      landing
        ? `${id} was approved by ${closing ? whoText(closing.actor) : 'the person'}. Landing it is yours: you hold it.`
        : `${id} was approved by ${closing ? whoText(closing.actor) : 'the person'} and moves on to ${step}. You hold it.`,
      ...(on.approved && on.approved.note.trim() !== ''
        ? said('They said: ', on.approved.note)
        : []),
      ...woke,
      ...(merges ? [merges] : []),
      `Then: otea next --brief${flag} prints the step and the exact command to hand it in.`,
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
