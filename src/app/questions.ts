import type { Channel } from '../core/authority.ts';
import { drop, isClosed, positionOf } from '../core/board/engine.ts';
import { stepById } from '../core/board/model.ts';
import { dropRefusalText } from '../core/board/next.ts';
import {
  askedForText,
  askedText,
  chatAnswerText,
  checkOptions,
  DELEGATED,
  type ItemQuestion,
  QUESTION_ANSWERED,
  QUESTION_ASKED,
  QUESTION_UNANSWERED,
  questionsOf,
  type UnreadHow,
  waitAnswerFreeText,
  waitAnswerText,
} from '../core/board/questions.ts';
import type { Lang } from '../core/board/template-words.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { activeLease, DEFAULT_LEASE_TTL_MS } from '../core/lease.ts';
import { selectRoles } from '../store/assistant.ts';
import { joinTransaction, transaction } from '../store/database.ts';
import {
  appendEvent,
  clearLease,
  findAgent,
  type ItemRecord,
  selectEvents,
  selectEventsOfTypes,
} from '../store/queries.ts';
import { answeredTo, freedUnread, startAnswerWatch } from './answer-unread.ts';
import { askingItems } from './asking.ts';
import { wakesWhileAsking } from './asking-wakes.ts';
import { assistantName } from './assistant.ts';
import type { Context } from './context.ts';
import { dropTraceOf, RETRACT_ANSWER_MS, traceAnswer } from './conversation.ts';
import { requireItem, requireWritableItem, systemClock } from './items.ts';
import { assertMayWriteItem, takeItem } from './lease-take.ts';
import {
  dropItem,
  itemOnBoard,
  type LiveBoard,
  liveBoardOf,
  motiveByName,
  relayAllowed,
  setAsideRefusal,
  wantedNowRefusal,
} from './next.ts';
import { leftAt, sessionAlive, sessionRuns } from './presence.ts';
import { projectLanguage } from './project-language.ts';
import { assertSaidInHablar, NOTE_ACT, RELAYED_HUMAN } from './relay.ts';
import { liftSetAside, SET_ASIDE_LIFTED } from './set-aside.ts';

// What an item's drop says of why, when the person's tap on an option that drops it was the reason.
export const droppedOnAnswer: Record<Lang, string> = {
  en: "Dropped on the person's answer",
  es: 'Descartado con la respuesta de la persona',
};

// An agent's question to the person (core/board/questions.ts): the agent asks while it does a step,
// and the turn is the person's until they answer; the answer hands it back to the agent in the same
// round. Neither moves the item. The person's notes (notes.ts) are another thread, which changes
// no turn: an agent's doubts go here.

type Why =
  | 'not_agent'
  | 'not_person'
  | 'empty'
  | 'too_long'
  | 'not_working'
  | 'asking'
  | 'none_open'
  | 'options'
  | 'option_text'
  | 'no_option'
  | 'not_asker'
  | 'stale';

function refuse(
  code: 'forbidden' | 'reason_required' | 'invalid_transition' | 'invalid_fields',
  id: string,
  why: Why,
  message: string,
): never {
  throw new OteaError(code, message, { kind: 'question', item: id, why });
}

// `options`: 2 to 4 short answers the person picks with one tap; `recommended`: the number (from 1)
// of the one the agent would choose.
export type AskInput = {
  id: string;
  text: string;
  options?: readonly string[];
  recommended?: number;
  // The numbers (from 1) of the options that need the person's own words (ask --option-text).
  optionText?: readonly number[];
  // The numbers (from 1) of the options whose tap drops the item (ask --drop-option), and, on a board
  // that drops with a motive, the one they go with (ask --motive).
  drops?: readonly number[];
  motive?: string;
  // The numbers (from 1) of the options whose tap sets the item aside for later (ask --later-option).
  later?: readonly number[];
  // Said by the assistant when it asks for the holder of an item (ask --returned): that holder's
  // worker came back and is not working on the item any more, so Otea does not wait the long time a
  // worker in a long step is given before it puts the item back in the queue.
  returned?: boolean;
  actor: Actor;
  channel: Channel;
  // Set by the command line when the guard proved the command comes from the session noted for the
  // project's assistant: only then, and only for the assistant, a question is asked on an item
  // another agent holds, for that holder (it takes nothing from it).
  provenAssistant?: boolean;
};

export type AskResult = { question: ItemQuestion; text: string };

// A question is read by the person, the assistant and the next agent: a few lines, never a wall.
export const MAX_QUESTION_CHARS = 2000;

// The board and the step an agent is doing on the item, or the refusal of a question on it.
function doing(ctx: Context, item: ItemRecord): { board: LiveBoard; step: string } {
  const board = liveBoardOf(ctx, item.collection);
  const position = positionOf(item.state);
  const step =
    board && !isClosed(position) && position.phase === 'doing'
      ? stepById(board.def, position.step)
      : undefined;
  if (!board || !step || step.doer === 'you')
    refuse(
      'invalid_transition',
      item.id,
      'not_working',
      `Not asked on ${item.id}: ask only while you do a step on a board`,
    );
  return { board, step: step.id };
}

// The options marked as needing the person's own words: numbers of options that exist, once each.
export function checkedOptionText(
  given: readonly number[] | undefined,
  count: number,
  id: string,
  flag = '--option-text',
): number[] {
  const numbers = [...new Set(given ?? [])].sort((a, b) => a - b);
  for (const number of numbers) {
    if (!Number.isInteger(number) || number < 1 || number > count) {
      refuse(
        'invalid_fields',
        id,
        'option_text',
        `Not asked on ${id}: ${flag} ${number} names no option (${count} given, numbered from 1)`,
      );
    }
  }
  return numbers;
}

// The motive a dropping option goes with, as the board names it ('' when the board has none), or the
// refusal the board's own discard gives (a motive is needed, which ones there are).
function droppingMotive(board: LiveBoard, item: ItemRecord, said: string | undefined): string {
  const motive = motiveByName(board.def, said);
  const result = drop(board.def, positionOf(item.state), {
    by: { kind: 'human', name: 'person' },
    via: 'page',
    reason: 'asked',
    ...(motive === undefined ? {} : { motive }),
  });
  if (!result.ok) {
    const why = dropRefusalText(board.def, item.id, result.code).replace(/^Not dropped \S+: /, '');
    refuse(
      'invalid_fields',
      item.id,
      'options',
      `Not asked on ${item.id}: a dropping option needs: ${why}`,
    );
  }
  return board.def.drop.motives.find(({ id }) => id === motive)?.name ?? '';
}

// The agent doing the item's step asks the person: one question at a time, while no other agent
// holds the item. The question keeps the step and round it was asked in.
export function askQuestion(ctx: Context, input: AskInput, now = systemClock): AskResult {
  const { id } = input;
  if (input.actor.kind !== 'agent')
    refuse('forbidden', id, 'not_agent', `Not asked: only an agent asks the person on ${id}`);
  const text = input.text.trim();
  if (text === '') refuse('reason_required', id, 'empty', `Not asked on ${id}: say your question`);
  if (text.length > MAX_QUESTION_CHARS)
    refuse(
      'invalid_fields',
      id,
      'too_long',
      `Not asked on ${id}: ${MAX_QUESTION_CHARS} characters at most, the question first; the rest goes on the item`,
    );
  const checked = checkOptions(input.options, input.recommended);
  if ('problem' in checked)
    refuse('invalid_fields', id, 'options', `Not asked on ${id}: ${checked.problem}`);
  const optionText = checkedOptionText(input.optionText, checked.options.length, id);
  const drops = checkedOptionText(input.drops, checked.options.length, id, '--drop-option');
  const later = checkedOptionText(input.later, checked.options.length, id, '--later-option');
  const both = later.find((number) => drops.includes(number));
  if (both !== undefined)
    refuse(
      'invalid_fields',
      id,
      'options',
      `Not asked on ${id}: option ${both} both drops it and sets it aside: mark it --drop-option or --later-option, not both`,
    );
  return transaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, id);
    const at = now();
    // The assistant, proven, asks on an item another agent holds, for that holder: asking takes
    // nothing (the lease, the step and the holder stay), the question is the assistant's, and the
    // turn is the person's. Nobody else, and nothing else, goes over a lease.
    const stored = item.lease;
    const forHolder =
      input.provenAssistant === true &&
      selectRoles(ctx.db).get(input.actor.name) === 'assistant' &&
      stored !== null &&
      stored.holder !== input.actor.name &&
      (activeLease(stored, at) !== null || sessionRuns(ctx.db, stored.holder, () => at))
        ? stored.holder
        : undefined;
    if (forHolder === undefined) assertMayWriteItem(ctx, item, input.actor, at);
    if (forHolder === undefined && input.returned === true)
      refuse(
        'invalid_fields',
        id,
        'options',
        `Not asked on ${id}: --returned says that the worker that holds the item came back and is gone, and applies only when you ask for a holder (an item another agent holds)`,
      );
    // The tap on a later option clears the lease of the agent that asked, signed by it: for a holder
    // that would clear a live worker's lease in the assistant's name.
    if (forHolder !== undefined && later.length > 0)
      refuse(
        'invalid_fields',
        id,
        'options',
        `Not asked on ${id}: --later-option sets the item aside and clears the lease of whoever asked, and the item is held by ${forHolder}, for whom you ask. Ask without it; the person can set the item aside from the desk`,
      );
    const { board, step } = doing(ctx, item);
    // A dropping option is the person's own discard, so it must be one the board lets them make, with
    // the motive it asks for: said now, not found missing when they tap.
    const motive = drops.length === 0 ? undefined : droppingMotive(board, item, input.motive);
    const on = itemOnBoard(ctx, item, board.def);
    if (on.asking)
      refuse(
        'invalid_transition',
        item.id,
        'asking',
        `Not asked on ${item.id}: a question already waits for the person ("${on.asking.text}")`,
      );
    const question = Math.max(0, ...on.questions.map(({ question: n }) => n)) + 1;
    appendEvent(ctx.db, {
      itemId: item.id,
      type: QUESTION_ASKED,
      actor: input.actor,
      at,
      data: {
        question,
        text,
        step,
        stepName: stepById(board.def, step)?.name ?? step,
        round: on.round,
        channel: input.channel,
        ...(forHolder === undefined ? {} : { for: forHolder }),
        ...(forHolder !== undefined && input.returned === true ? { returned: true } : {}),
        ...(checked.options.length === 0
          ? {}
          : {
              options: checked.options,
              ...(checked.recommended === undefined ? {} : { recommended: checked.recommended }),
              ...(optionText.length === 0 ? {} : { optionText }),
              ...(drops.length === 0 ? {} : { drops }),
              ...(motive === undefined ? {} : { motive }),
              ...(later.length === 0 ? {} : { later }),
            }),
      },
    });
    const asked = questionsOf(selectEvents(ctx.db, item.id)).find(
      (each) => each.question === question,
    );
    if (!asked) throw new Error(`question ${question} on ${item.id} was not kept`);
    return {
      question: asked,
      text:
        forHolder === undefined
          ? askedText(item.id)
          : askedForText(item.id, forHolder, input.returned === true),
    };
  });
}

export type AnswerInput = { id: string; text: string; actor: Actor; channel: Channel };

// What the person gives: their own words, the number (from 1) of one of the question's options, or
// the decision left to the agent. Exactly one. `question`: the number of the question it answers;
// the desk always says it, so a tap made on a question that has since changed is refused rather
// than recorded on the new one.
export type PersonAnswer = { id: string; actor: Actor; channel: Channel; question?: number } & (
  | { text: string; option?: never; delegate?: never }
  | { option: number; text?: never; delegate?: never }
  | { delegate: true; text?: never; option?: never }
);

// The person answers the question that waits: the turn goes back to the agent, in the same round.
export function answerQuestion(ctx: Context, input: PersonAnswer, now = systemClock): ItemQuestion {
  const { id } = input;
  if (input.actor.kind !== 'human')
    refuse('forbidden', id, 'not_person', `Not answered: the person answers questions on ${id}`);
  const base = {
    id,
    actor: input.actor,
    channel: input.channel,
    ...(input.question === undefined ? {} : { question: input.question }),
  };
  return joinTransaction(ctx.db, () => {
    const answered = answeredQuestion(ctx, input, base, now);
    // What they chose stays in the conversation, where they will look for it.
    const { answer } = answered;
    if (answer)
      traceAnswer(
        ctx,
        {
          about: id,
          asked: answered.text,
          text: answer.text,
          mode: answer.mode,
          option: answer.option,
          by: input.actor.name,
        },
        now,
      );
    // An option the agent marked as dropping is the person's own discard: the tap that answers is
    // the tap that drops (D-585b32), as them, with nothing left to confirm.
    if (
      answer?.mode === 'option' &&
      answer.option !== undefined &&
      answered.drops?.includes(answer.option)
    ) {
      dropItem(
        ctx,
        {
          id,
          actor: input.actor,
          channel: input.channel,
          via: 'page',
          // The desk shows it as the item's reason: in the project's language, never English on a
          // Spanish desk (rc18 t05 F6).
          reason: `${droppedOnAnswer[projectLanguage(ctx)]}: ${answer.text}`,
          ...(answered.motive === undefined ? {} : { motive: answered.motive }),
        },
        now,
      );
    }
    // An option the agent marked as for later is the person's own words: the tap that answers is the
    // tap that sets the item aside (D-cc842f), whoever holds it and however far the agent is.
    if (
      answer?.mode === 'option' &&
      answer.option !== undefined &&
      answered.later?.includes(answer.option)
    ) {
      setAsideOnTap(ctx, { id, by: answered.by, words: answer.text }, now);
    }
    return answered;
  });
}

// Sets the item aside for later on the person's tap, as the agent that asked would have with their
// words (otea release --later --quote): released, the lease cleared, signed by that agent, since it
// is its question the tap answered, with the tap's words and `via: 'answer'` saying how. What is not
// agent work now (it waits for its parts or what blocks it) or what the person wants now (a note of
// theirs waits for its answer) is left as it is: the answer stands and the agent reads it.
function setAsideOnTap(
  ctx: Context,
  input: { id: string; by: string; words: string },
  now: () => string,
): void {
  const item = requireWritableItem(ctx.db, input.id);
  if (setAsideRefusal(ctx, item) || wantedNowRefusal(ctx, item)) return;
  clearLease(ctx.db, item.id);
  appendEvent(ctx.db, {
    itemId: item.id,
    type: 'released',
    actor: { kind: 'agent', name: input.by },
    at: now(),
    data: { holder: input.by, cause: 'later', quote: input.words, via: 'answer' },
  });
}

// How long the person may take back a tap on an agent's question (Deshacer).
const RETRACT_ITEM_ANSWER_MS = RETRACT_ANSWER_MS;

// The person takes back the tap they just gave on an option of an agent's question: the question
// waits for them again. The assistant's questions have the same rule (conversation.ts
// retractAnswer): only the person, within 30 seconds, only a tapped option (not words, not leaving
// it to the agent, not an answer an agent noted from the chat), and only while the agent has not
// acted on it. Both events are dropped from the item's history (`undoes`).
export function retractItemAnswer(
  ctx: Context,
  input: { id: string; actor: Actor },
  now = systemClock,
): ItemQuestion {
  const { id } = input;
  if (input.actor.kind !== 'human')
    refuse('forbidden', id, 'not_person', `Not taken back: the person answers questions on ${id}`);
  const undoable = (why: string): never => {
    throw new OteaError('not_undoable', `${id}: ${why}`);
  };
  return transaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, id);
    const events = selectEvents(ctx.db, item.id);
    const answered = questionsOf(events).findLast((each) => each.answer !== undefined);
    const answer = answered?.answer;
    const event = events.findLast(
      ({ type, data }) => type === QUESTION_ANSWERED && data.question === answered?.question,
    );
    if (!answered || !answer || event?.id === undefined)
      return undoable('there is no answer to take back');
    if (answer.mode !== 'option' || answer.via !== undefined)
      return undoable('only a tap on one of its options is taken back, not words you wrote');
    // Whatever came after the tap that the agent or the desk did on its own: the item moved, or the
    // agent called Otea since (it may have read the answer).
    const after = events.filter(({ id: at }) => (at ?? 0) > (event.id ?? 0));
    const quiet = new Set(['claimed', SET_ASIDE_LIFTED, 'question_unanswered']);
    if (after.some(({ type }) => !quiet.has(type)))
      return undoable('the agent already went on with your answer');
    const acted = findAgent(ctx.db, answered.by)?.actedAt;
    if (acted !== undefined && acted !== null && acted >= answer.at)
      return undoable('the agent already has your answer');
    if (Date.parse(now()) - Date.parse(answer.at) > RETRACT_ITEM_ANSWER_MS)
      return undoable('the answer is too old to take back');
    appendEvent(ctx.db, {
      itemId: item.id,
      type: QUESTION_UNANSWERED,
      actor: input.actor,
      at: now(),
      data: { question: answered.question, undoes: event.id },
    });
    // The trace of the tap in the conversation goes with it.
    dropTraceOf(ctx, item.id);
    const back = questionsOf(selectEvents(ctx.db, item.id)).find(
      ({ question }) => question === answered.question,
    );
    if (!back) throw new Error(`question ${answered.question} on ${item.id} was not kept`);
    return back;
  });
}

function answeredQuestion(
  ctx: Context,
  input: PersonAnswer,
  base: Omit<AnswerInput, 'text'> & { question?: number },
  now: () => string,
): ItemQuestion {
  const { id } = input;
  if (input.delegate)
    return recordAnswer(ctx, { ...base, text: DELEGATED }, {}, now, () => ({
      text: DELEGATED,
      data: { mode: 'delegated' },
    })).question;
  if (input.option !== undefined) {
    const { option } = input;
    return recordAnswer(ctx, { ...base, text: '' }, {}, now, (open) => {
      const text = open.options?.[option - 1];
      if (text === undefined)
        refuse(
          'invalid_fields',
          id,
          'no_option',
          `Not answered on ${id}: the question has no option ${option}`,
        );
      return { text, data: { mode: 'option', option } };
    }).question;
  }
  const text = (input.text ?? '').trim();
  if (text === '') refuse('reason_required', id, 'empty', `Not answered on ${id}: say your answer`);
  return recordAnswer(ctx, { ...base, text }, {}, now, () => ({ text, data: { mode: 'text' } }))
    .question;
}

// The option a relayed answer says: its exact words, or its number, on a question with options.
function optionSaid(open: ItemQuestion, text: string): number | undefined {
  const options = open.options ?? [];
  const byWords = options.indexOf(text);
  if (byWords >= 0) return byWords + 1;
  const number = /^\d+$/.test(text) ? Number(text) : undefined;
  return number !== undefined && number >= 1 && number <= options.length ? number : undefined;
}

export type ChatAnswerResult = { question: ItemQuestion; text: string };

// The answer the person gave in the chat instead of in Otea, put on the question by an agent (otea
// answer, P4-R2-2): it is the person's, as a relayed decision is, marked as noted by that agent,
// and hands the turn back as an answer given in Otea does. Only the agent that asked notes it (the
// person is in its chat), or the assistant with the person's own message from Talk: any other agent
// would be answering in the person's name (D-816632).
export function noteChatAnswer(
  ctx: Context,
  input: AnswerInput & { fromMessage?: number },
  now = systemClock,
): ChatAnswerResult {
  const { id, actor } = input;
  if (actor.kind !== 'agent')
    refuse(
      'forbidden',
      id,
      'not_agent',
      `Not noted: the person answers on the item page; an agent notes an answer they gave in the chat`,
    );
  const text = input.text.trim();
  if (text === '')
    refuse('reason_required', id, 'empty', `Not noted on ${id}: give the person's words`);
  // Otea cannot check the person said it, so a board may turn the relay of their words off.
  const collection = requireItem(ctx.db, id).collection;
  if (!relayAllowed(ctx, collection))
    throw new OteaError(
      'forbidden',
      `Not noted: ${liveBoardOf(ctx, collection)?.def.name ?? collection} does not take answers noted through an agent, so the person answers ${id} themselves on the desk. Ask them with otea ask ${id} "<your question>" and wait for them; never record their answer for them.`,
    );
  const data = { via: actor.name, source: 'conversation' };
  // What they said matches one of the options: it is that option, as if they had tapped it.
  const { question, gone } = recordAnswer(
    ctx,
    { ...input, text, actor: RELAYED_HUMAN },
    data,
    now,
    (open) => {
      if (open.by !== actor.name && assistantName(ctx.db) !== actor.name)
        refuse(
          'forbidden',
          id,
          'not_asker',
          `Not noted on ${id}: only ${open.by}, who asked it, notes what the person said in its chat; they answer it on the desk or the phone, or tell the assistant in the Assistant view. Never answer for the person.`,
        );
      // Once the project has an assistant the person talks in Talk, so the asker's own chat proves
      // nothing: only the assistant notes, and only words the person wrote there, as a relay does
      // (D-cb2c81: an agent that asked its own question answered it with words nobody wrote).
      // Without an assistant the asker's word is all there is. Only words written after the
      // question was asked can answer it (D-d70f91): a message of the person's about something
      // else, said before, is not their answer. One message cannot answer two questions either:
      // each is asked after the one before was answered.
      const from = input.fromMessage === undefined ? {} : { fromMessage: input.fromMessage };
      assertSaidInHablar(ctx, { id, via: actor.name, ...from }, text, now(), open.at, NOTE_ACT);
      const option = optionSaid(open, text);
      return option === undefined
        ? { text, data: { mode: 'text' } }
        : { text: open.options?.[option - 1] ?? text, data: { mode: 'option', option } };
    },
  );
  const asker = question.by === actor.name ? undefined : { name: question.by, gone };
  return { question, text: chatAnswerText(id, asker) };
}

// The question answered, and whether the session of the agent that asked it ended (`gone`).
function recordAnswer(
  ctx: Context,
  input: AnswerInput & { question?: number },
  extra: Record<string, string>,
  now: () => string,
  // The words and the way it was answered (option, text, delegated), read off the question that
  // waits.
  resolve: (open: ItemQuestion) => { text: string; data: Record<string, string | number> },
): { question: ItemQuestion; gone: boolean } {
  const { id } = input;
  return joinTransaction(ctx.db, () => {
    const item = requireWritableItem(ctx.db, id);
    const board = liveBoardOf(ctx, item.collection);
    const open = board ? itemOnBoard(ctx, item, board.def).asking : undefined;
    if (!open)
      refuse(
        'invalid_transition',
        item.id,
        'none_open',
        `${item.id}: no question waits for ${extra.via ? 'the person' : 'you'}`,
      );
    // The desk answers the question it showed: a tap on one that has since been answered and
    // asked again is not an answer to the new one.
    if (input.question !== undefined && input.question !== open.question)
      refuse(
        'invalid_transition',
        item.id,
        'stale',
        `${item.id}: question ${input.question} is no longer the one that waits (it is question ${open.question}): read it again`,
      );
    const chosen = resolve(open);
    const at = now();
    const lease = activeLease(item.lease, at);
    // The agent that asked, noting the answer from its own chat, is at work this moment.
    // The assistant never works an item: its question gives no lease back to it. The item waits for
    // whichever agent takes it, as one nobody asked about does (D-ee190c, D-94439a).
    const gone =
      assistantName(ctx.db) === open.by ||
      (extra.via !== open.by && !sessionAlive(ctx.db, open.by, () => at));
    // Its lease, still stored when it left (or run out), is no hold of anyone: left in place the item
    // reads «left at 03:06; nobody is on it» with Resume, a stuck item, over an answer that only
    // waits for an agent to take it. Cleared, it waits in the queue, as one nobody asked about does
    // (D-2db455). A live lease of an asker nothing says ended stays: it may be at a long step.
    const frees =
      gone &&
      item.lease?.holder === open.by &&
      (!lease || leftAt(ctx.db, open.by, () => at) !== null);
    appendEvent(ctx.db, {
      itemId: item.id,
      type: QUESTION_ANSWERED,
      actor: input.actor,
      at,
      data: {
        question: open.question,
        text: chosen.text,
        channel: input.channel,
        ...extra,
        ...chosen.data,
        // No release event of its own: whose hold this answer ends, and when a lapsed one had run
        // out, is kept here for the handover (app/handover.ts).
        ...(frees ? { freed: open.by, ...(lease ? {} : { ranOut: item.lease?.expiresAt }) } : {}),
      },
    });
    const answered = questionsOf(selectEvents(ctx.db, item.id)).find(
      (each) => each.question === open.question,
    );
    if (!answered) throw new Error(`question ${open.question} on ${item.id} was not kept`);
    // Its asker has its minute from now (answer-unread.ts), counted from the answer itself.
    startAnswerWatch(ctx, item.id, answered, answered.answer?.at ?? new Date().toISOString());
    // The person's answer takes up an item set aside for later (P7-R3-1).
    const cause = 'answer' as const;
    liftSetAside(ctx.db, { id: item.id, actor: input.actor, at: now(), cause }, extra);
    // The answer goes back to the agent that asked: its lease, run out while the person thought,
    // is taken again for it, unless another agent holds the item now, or its session is no longer
    // alive (P7-R3-11): then the item waits for whichever agent claims it (P3C-R3-11).
    // A lease it still holds with less than a third of a default lease left is renewed too: the
    // answer comes back to it, and a lease that ends right after the tap would turn the item
    // «atascado» while it picks it up. One with more left is left alone (no write per answer).
    const renew =
      lease?.holder === open.by &&
      Date.parse(lease.expiresAt) - Date.parse(at) < DEFAULT_LEASE_TTL_MS / 3;
    if ((!lease || renew) && !gone) takeItem(ctx.db, item, { kind: 'agent', name: open.by }, at);
    if (frees) clearLease(ctx.db, item.id);
    return { question: answered, gone };
  });
}

export type AnswerWaiting = { item: string; question: number; text: string };

// An answer this agent has not acted on yet: to a question it asked in the round of the step still
// being done, with nothing done by it on the item since. otea wait stops on it.
export function answerWaiting(
  ctx: Context,
  agent: string,
  now = systemClock,
): AnswerWaiting | undefined {
  // The questions it asked, and the ones the assistant asked for it on an item it holds.
  const asked = new Set(
    selectEventsOfTypes(ctx.db, [QUESTION_ASKED])
      .filter(
        ({ actor, data }) => (actor.kind === 'agent' && actor.name === agent) || data.for === agent,
      )
      .map(({ itemId }) => itemId),
  );
  for (const id of asked) {
    const waiting = answerWaitingOn(ctx, agent, id, now);
    if (waiting) return waiting;
  }
  return undefined;
}

// The same for one item: the answer to a question this agent asked on it that it has not acted on
// yet, with whether Otea had given the item back to the queue for it (`freed`, and how). The one
// judgement of both otea wait --turn agent and otea wait <id>.
export function answerWaitingOn(
  ctx: Context,
  agent: string,
  id: string,
  now = systemClock,
): (AnswerWaiting & { freed?: UnreadHow }) | undefined {
  const item = requireItem(ctx.db, id);
  const board = liveBoardOf(ctx, item.collection);
  const position = positionOf(item.state);
  if (!board || isClosed(position) || position.phase !== 'doing') return undefined;
  // The one judgement of what is waiting to be read by this agent: not an answer it noted from
  // the chat itself, not after it acted or the person freed the item for any agent.
  const answered = answeredTo(ctx, item, itemOnBoard(ctx, item, board.def), agent);
  if (!answered) return undefined;
  // Taken by another agent since its minute ran out: the answer is theirs now, never read twice.
  const holder = activeLease(item.lease, now())?.holder;
  if (holder !== undefined && holder !== agent) return undefined;
  // Only an item Otea freed for this answer is said to have gone back to the queue.
  const record = holder === undefined ? freedUnread(ctx, id, answered.question) : undefined;
  const freed = record?.asker === agent ? record : undefined;
  return {
    item: item.id,
    question: answered.question,
    text: freed ? waitAnswerFreeText(item.id, freed.how) : waitAnswerText(item.id),
    ...(freed ? { freed: freed.how } : {}),
  };
}

// The items where a question this agent asked still waits for the person, oldest first. While one
// does, otea wait keeps the agent on its answer: other free work would wake it only for it to end
// its turn there, and the answer would go unread.
export function askedByAgent(ctx: Context, agent: string): string[] {
  return [...askingItems(ctx.db)]
    .filter(([, open]) => (open.for ?? open.by) === agent)
    .sort(([, a], [, b]) => a.at.localeCompare(b.at))
    .map(([id]) => id);
}

export { wakesWhileAsking };
