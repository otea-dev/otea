import { isClosed, positionOf } from '../core/board/engine.ts';
import { SAME, stepById } from '../core/board/model.ts';
import type { Message, MessageAction } from '../core/conversation.ts';
import { OteaError } from '../core/errors.ts';
import type { Surface } from '../core/surface.ts';
import { isAnswered, selectMessage } from '../store/conversation.ts';
import { joinTransaction } from '../store/database.ts';
import {
  answerAssistantQuestion,
  type GivenAnswer,
  refuseUnverifiedCard,
  type Said,
  type SayInput,
  sayAsAssistant,
} from './conversation.ts';
import { type Clock, getItem, requireItem, systemClock } from './items.ts';
import { dropItem, itemOnBoard, liveBoardOf, motiveByName, sendBackItem } from './next.ts';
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

export type SayWithSendBack = Omit<SayInput, 'action'> & {
  action?: Omit<MessageAction, 'round' | 'to'>;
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
  const { round, to } = assertCardItem(project, action.kind, action.item);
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
      const { round } = assertCardItem(project, action.kind, action.item);
      if (round !== action.round) {
        throw new OteaError(
          'invalid_transition',
          `${action.item} was sent back and handed in again since this was asked (round ${action.round}, now ${round}): the note was about the earlier delivery. Nothing was ${action.kind === 'drop' ? 'dropped' : 'sent back'}; ask the assistant again or do it from the item`,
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
