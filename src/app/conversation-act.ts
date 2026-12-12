import { backWaysOf, isClosed, positionOf } from '../core/board/engine.ts';
import { SAME, stepById } from '../core/board/model.ts';
import { targetName, wayByName } from '../core/board/next.ts';
import type { Message, MessageAction } from '../core/conversation.ts';
import { OteaError } from '../core/errors.ts';
import type { Surface } from '../core/surface.ts';
import { isAnswered, selectMessage } from '../store/conversation.ts';
import { joinTransaction } from '../store/database.ts';
import { selectStateEntries } from '../store/queries.ts';
import {
  answerAssistantQuestion,
  type GivenAnswer,
  refuseUnverifiedCard,
  type Said,
  type SayInput,
  sayAsAssistant,
} from './conversation.ts';
import { type Clock, getItem, requireItem, systemClock } from './items.ts';
import {
  dropItem,
  handoffItem,
  itemOnBoard,
  liveBoardOf,
  motiveByName,
  sendBackItem,
} from './next.ts';
import type { Project } from './project.ts';
import { setAsideOf } from './set-aside.ts';

// The cards of the assistant's that carry an action (field study 4, a change of mind on an item
// already in the person's review): the assistant drafts the note and asks, the person's tap
// performs the send-back as the person, exactly as the desk's Devolver does. Kept apart from
// app/conversation.ts, which the items' own modules read: this one moves items.

// Whether the item waits for the person's review right now: the only place a send-back is theirs.
// Returns the round of the review, which the card is bound to, and the step a send-back goes to.
export function assertInReview(
  project: Project,
  id: string,
  doing: 'send_back' | 'drop' = 'send_back',
): { round: number; to: string } {
  const item = getItem(project, id);
  const board = liveBoardOf(project, item.collection);
  const at = positionOf(item.state);
  if (board === undefined || isClosed(at) || at.phase !== 'review' || item.turn !== 'human') {
    // The step as the desk names it, never the board's internal id of it (D-cfe8e1, D-49e03a).
    const where =
      board === undefined || isClosed(at)
        ? item.state
        : (stepById(board.def, at.step)?.name ?? item.state);
    throw new OteaError(
      'invalid_transition',
      doing === 'drop'
        ? `${id} is not waiting for your review (it is at ${where}), nor set aside for later, so there is nothing to drop here`
        : `${id} is not waiting for your review (it is at ${where}), so there is nothing to send back. If it is not handed in yet, change it with otea update ${id}`,
    );
  }
  const step = stepById(board.def, at.step);
  const back =
    step === undefined ? undefined : stepById(board.def, step.back === SAME ? step.id : step.back);
  return {
    round: itemOnBoard(project, requireItem(project.db, id), board.def).round,
    to: back?.name ?? step?.name ?? at.step,
  };
}

// Whether the item waits at a step of the person's own (they do it, it is theirs to hand on), and
// the earlier step of an agent `to` names, one the step lets them take it back to: the only place a
// `return` card acts. Returns the round of that step, which the card is bound to, and the step's
// name as the board says it.
export function assertAtPersonStep(
  project: Project,
  id: string,
  to: string | undefined,
): { round: number; to: string } {
  const item = getItem(project, id);
  const board = liveBoardOf(project, item.collection);
  const at = positionOf(item.state);
  const step = board === undefined || isClosed(at) ? undefined : stepById(board.def, at.step);
  if (
    board === undefined ||
    isClosed(at) ||
    step === undefined ||
    at.phase !== 'doing' ||
    step.doer !== 'you'
  ) {
    throw new OteaError(
      'invalid_transition',
      `${id} is not at a step of the person's own (it is at ${board === undefined || isClosed(at) ? 'no step of a board' : (stepById(board.def, at.step)?.name ?? 'a step the board no longer has')}), so there is nothing to return to an earlier step. In their review use --send-back; for an item an agent works, the agent holds it`,
    );
  }
  const back = backWaysOf(board.def, step.id)
    .map((target) => ({ target, step: stepById(board.def, target) }))
    .filter((way) => way.step?.doer === 'any')
    .map((way) => targetName(board.def, way.target));
  const named = to === undefined ? undefined : wayByName(board.def, step.id, to);
  const target = named === undefined ? undefined : targetName(board.def, named);
  if (target === undefined || !back.includes(target)) {
    throw new OteaError(
      'invalid_fields',
      `Not said: ${step.name} takes ${id} back to an agent step only to ${back.length === 0 ? 'none (it has no earlier step of an agent to go back to)' : back.map((name) => `"${name}"`).join(', ')}: --to "<one of them>"`,
    );
  }
  return { round: itemOnBoard(project, requireItem(project.db, id), board.def).round, to: target };
}

// Where a card of the assistant's may act: a send-back only on what waits for the person's review; a
// drop also on an item an agent set aside for later, which is with nobody and which no agent will
// close (D-1af9f1). The round is the item's on a board, the card's binding.
function assertCardItem(
  project: Project,
  kind: MessageAction['kind'],
  id: string,
): { round: number; to: string } {
  if (kind === 'drop') {
    const item = getItem(project, id);
    const board = liveBoardOf(project, item.collection);
    if (board !== undefined && item.turn === 'agent' && setAsideOf(item.events) !== undefined)
      return { round: itemOnBoard(project, requireItem(project.db, id), board.def).round, to: '' };
  }
  return assertInReview(project, id, kind === 'drop' ? 'drop' : 'send_back');
}

// A return card is about the visit of the item to the step it was asked at: one the item left (and
// perhaps came back to) is stale, and the person is told so in their words, with nothing done.
function assertReturnFresh(project: Project, action: MessageAction, askedAt: string): void {
  const moved = () =>
    new OteaError(
      'invalid_transition',
      `${action.item} already moved since this was asked: nothing was done. Ask again or do it from the item`,
      { kind: 'card_moved', item: action.item },
    );
  const entered = selectStateEntries(project.db).get(action.item);
  if (entered !== undefined && entered > askedAt) throw moved();
  try {
    assertAtPersonStep(project, action.item, action.to);
  } catch (error) {
    if (error instanceof OteaError) throw moved();
    throw error;
  }
}

// Where the card acts, as the tap checks it again: a return only at the step of the person's own it
// was asked at, going to the step it named.
function assertCard(project: Project, action: MessageAction): { round: number; to: string } {
  return action.kind === 'return'
    ? assertAtPersonStep(project, action.item, action.to)
    : assertCardItem(project, action.kind, action.item);
}

export type SayWithSendBack = Omit<SayInput, 'action'> & {
  // `to`: for a return, the earlier step of an agent it is to go back to.
  action?: Omit<MessageAction, 'round' | 'to'> & { to?: string };
};

// Where a discard goes: the board's motive the card names (its name as the board says it), which a
// board with motives asks for.
function motiveOf(project: Project, id: string, motive: string | undefined): string {
  const board = liveBoardOf(project, getItem(project, id).collection);
  if (board === undefined || board.def.drop.motives.length === 0) return '';
  const found = motiveByName(board.def, motive);
  const names = board.def.drop.motives.map(({ name }) => name).join('|');
  if (found === undefined) {
    throw new OteaError(
      'invalid_fields',
      `Not said: ${board.def.name} drops with a motive: --motive "${names}"`,
    );
  }
  return board.def.drop.motives.find(({ id: each }) => each === found)?.name ?? '';
}

// The assistant asks the person to send an item back, or drop it, with a note: the card says what
// is proposed, and nothing moves until the person taps. Refused for an item that is not in their
// review now. The card keeps the round it was asked in: it is about that delivery only.
export function sayWithSendBack(
  project: Project,
  input: SayWithSendBack,
  now: Clock = systemClock,
): Said {
  const { action, ...rest } = input;
  if (action === undefined) return sayAsAssistant(project, rest, now);
  refuseUnverifiedCard(rest.unverified, action.kind);
  const { round, to } =
    action.kind === 'return'
      ? assertAtPersonStep(project, action.item, action.to)
      : assertCardItem(project, action.kind, action.item);
  const target = action.kind === 'drop' ? motiveOf(project, action.item, action.motive) : to;
  return sayAsAssistant(project, { ...rest, action: { ...action, round, to: target } }, now);
}

// What a tap on the first option of a card does, as the person, from the surface they tapped on.
function perform(
  project: Project,
  action: MessageAction,
  note: string,
  by: string,
  now: Clock,
  surface?: Surface,
): void {
  const actor = { kind: 'human' as const, name: by };
  if (action.kind === 'return') {
    // The person's own handoff to the earlier step, as the desk's way back does, with the reason.
    handoffItem(
      project,
      {
        id: action.item,
        actor,
        channel: 'ui',
        way: action.to,
        reason: note,
        ...(surface === undefined ? {} : { surface }),
      },
      now,
    );
    return;
  }
  if (action.kind === 'drop') {
    dropItem(
      project,
      {
        id: action.item,
        actor,
        channel: 'ui',
        via: 'page',
        reason: note,
        ...(action.motive === undefined ? {} : { motive: action.motive }),
      },
      now,
    );
    return;
  }
  sendBackItem(
    project,
    {
      id: action.item,
      actor,
      channel: 'ui',
      reason: note,
      ...(surface === undefined ? {} : { surface }),
    },
    now,
  );
}

// The person's answer to a question of the assistant's. When the question carries an action and the
// person taps its first option, Otea sends the item back for them (the note the assistant drafted,
// or the one they edited) in the same step that records their answer, so an item that moved on
// since is refused and nothing is recorded. The person is the actor of the send-back, from the
// surface they tapped on.
export function answerAssistantTap(
  project: Project,
  id: number,
  given: GivenAnswer,
  now: Clock = systemClock,
  by = 'human',
  surface?: Surface,
): Message {
  return joinTransaction(project.db, () => {
    const question = selectMessage(project.db, id);
    const action = question?.author === 'assistant' ? question.action : null;
    if (action !== null && given.option === 1 && !isAnswered(project.db, id)) {
      if (action.kind === 'return') assertReturnFresh(project, action, question?.at ?? '');
      const { round } = assertCard(project, action);
      if (round !== action.round) {
        throw new OteaError(
          'invalid_transition',
          `${action.item} was sent back and handed in again since this was asked (round ${action.round}, now ${round}): the note was about the earlier delivery. Nothing was ${action.kind === 'drop' ? 'dropped' : action.kind === 'return' ? 'returned' : 'sent back'}; ask the assistant again or do it from the item`,
        );
      }
      const note = (given.note ?? action.note).trim();
      if (note === '') {
        throw new OteaError(
          'reason_required',
          action.kind === 'drop'
            ? 'Say why before you drop it'
            : 'Say what to change before you send it back',
        );
      }
      perform(project, action, note, by, now, surface);
    }
    return answerAssistantQuestion(project, id, given, now, by);
  });
}
