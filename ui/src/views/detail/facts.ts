import type { BounceCause } from '../../../../src/core/board/bounce-cause.ts';
import { amendedNoteOf } from '../../../../src/core/board/history.ts';
import { landingStateOf } from '../../../../src/core/board/landing-state.ts';
import {
  legacyAsks,
  QUESTION_ANSWERED,
  QUESTION_ASKED,
} from '../../../../src/core/board/questions.ts';
import { isOteaActor } from '../../../../src/core/item.ts';
import type { Reason } from '../../../../src/core/landing-reason.ts';
import { turnAgent } from '../../actions.ts';
import { mainPath } from '../../derive/path.ts';
import { leftFor } from '../../derive/toca.ts';
import { relayOf } from '../../format.ts';
import type { MessageKey } from '../../i18n/i18n.ts';
import { reasonWords } from '../../landing-reason.ts';
import type { Look } from '../../lanes/looks.ts';
import { roundsOf } from '../../rounds.ts';
import type { ItemEvent, ItemView, TypeView } from '../../types.ts';

// What the sheet reads from the open item's own history (SPEC §10.3): who handed it over and what
// they said, the round, your last notes, a question, your own step, the rounds you sent back.

// `note`: a board's handoff keeps its words as its note, apart from the reason (D-f4a538).
// `amendedAt`: the agent corrected the note after it handed in; `note` is the corrected one.
export type Handed = {
  agent: string;
  reason: string;
  note?: string;
  at: string;
  amendedAt?: string;
};

export type Facts = {
  // The agent that has it, or had it last.
  agent: string | null;
  // You took the stuck item in hand (Retomar or Reasignar) and no agent has claimed it since: agent
  // is whom you left it for, or none.
  left: boolean;
  handed: Handed | null;
  round: number;
  question: boolean;
  own: boolean;
  mine: { reason: string; at: string; round: number } | null;
  // What you answered last, and, for an agent's question (otea ask), what it asked and who, and
  // the agent that noted it when you gave it in the chat (`via`).
  answered: {
    reason: string;
    at: string;
    // The question it answers, with its number.
    asked?: { agent: string; text: string; question: number };
    via?: string;
    // You left the decision to the agent: no words of yours to show.
    delegated?: true;
  } | null;
  visited: string[];
  // The rounds you sent back, oldest first, with the state the agent had handed it to.
  sentBack: { n: number; at: string; state: string }[];
  // The agent's questions you answered while it did the round it handed you, oldest first: what
  // shaped the work you review (IDEA3-10).
  answers?: { agent: string; question: string; answer: string; delegated?: true }[];
};

const reasonOf = (e: ItemEvent) => (typeof e.data.reason === 'string' ? e.data.reason : '');

const isAgentMove = (e: ItemEvent) =>
  e.type === 'transitioned' && e.actor.kind === 'agent' && !relayOf(e);

const isYourMove = (e: ItemEvent) =>
  e.type === 'transitioned' && (e.actor.kind === 'human' || !!relayOf(e));

// A handoff written before otea ask, whose words asked you something.
const asks = (reason: string) => legacyAsks(reason);

// Your answer to an agent's question (otea ask) in the round the item is in: since its last move.
function answeredQuestion(events: readonly ItemEvent[]): Facts['answered'] {
  const since = events.findLastIndex((e) => e.type === 'transitioned');
  const answer = events.slice(since + 1).findLast((e) => e.type === QUESTION_ANSWERED);
  if (!answer) return null;
  const asked = events.find(
    (e) => e.type === QUESTION_ASKED && e.data.question === answer.data.question,
  );
  return {
    reason: String(answer.data.text ?? ''),
    at: answer.at,
    ...(asked
      ? {
          asked: {
            agent: asked.actor.name,
            text: String(asked.data.text ?? ''),
            question: Number(asked.data.question),
          },
        }
      : {}),
    ...(typeof answer.data.via === 'string' ? { via: answer.data.via } : {}),
    ...(answer.data.mode === 'delegated' ? { delegated: true as const } : {}),
  };
}

// The questions answered between the move before the last one and the last one: in the round the
// agent just handed you.
function roundAnswers(events: readonly ItemEvent[]): NonNullable<Facts['answers']> {
  const moves = events.flatMap((e, i) => (e.type === 'transitioned' ? [i] : []));
  const last = moves.at(-1);
  if (last === undefined) return [];
  const from = moves.at(-2) ?? -1;
  return events.slice(from + 1, last).flatMap((e) => {
    if (e.type !== QUESTION_ANSWERED) return [];
    const asked = events.find(
      (q) => q.type === QUESTION_ASKED && q.data.question === e.data.question,
    );
    if (!asked) return [];
    return [
      {
        agent: asked.actor.name,
        question: String(asked.data.text ?? ''),
        answer: String(e.data.text ?? ''),
        ...(e.data.mode === 'delegated' ? { delegated: true as const } : {}),
      },
    ];
  });
}

// Your send-backs: a move of yours from a step on your turn back to an agent's (not forward along
// the main path), other than an answer to the question the agent just asked; each at the step it
// left, in the round it ended.
function sentBackOf(events: readonly ItemEvent[], type: TypeView | undefined): Facts['sentBack'] {
  const turn = new Map((type?.states ?? []).map((s) => [s.name, s.turn]));
  const path = type ? mainPath(type) : [];
  const forward = (from: string, to: string) =>
    path.includes(from) && path.indexOf(to) > path.indexOf(from);
  const out: Facts['sentBack'] = [];
  let handed = 0;
  let before: ItemEvent | undefined;
  for (const e of events) {
    if (e.type !== 'transitioned') continue;
    const from = String(e.data.from);
    const to = String(e.data.to);
    if (isAgentMove(e)) {
      if (turn.get(to) === 'human') handed++;
    } else if (turn.get(from) === 'human' && turn.get(to) === 'agent' && !forward(from, to)) {
      const answers = !!before && isAgentMove(before) && asks(reasonOf(before));
      if (!answers) out.push({ n: Math.max(1, handed), at: e.at, state: from });
    }
    before = e;
  }
  return out;
}

export function factsOf(item: ItemView, type: TypeView | undefined, _now: number): Facts {
  const events = [...item.events].sort((a, b) => a.id - b.id);
  const last = events.findLast((e) => e.type === 'transitioned' && e.data.to === item.state);
  // An agent's question that waits for you (otea ask) is what it handed you, in its words.
  const amended = last ? amendedNoteOf(events, last) : undefined;
  const handed: Handed | null = item.asks
    ? { agent: item.asks.by, reason: item.asks.text, at: item.asks.at }
    : last && isAgentMove(last)
      ? {
          agent: last.actor.name,
          reason: reasonOf(last),
          ...(amended
            ? { note: amended.note, amendedAt: amended.at }
            : typeof last.data.note === 'string' && last.data.note.trim() !== ''
              ? { note: last.data.note.trim() }
              : {}),
          at: last.at,
        }
      : null;
  const rounds = roundsOf(events, item.evidence, type?.states ?? []);
  const sentBack = sentBackOf(events, type);
  const yours = events.filter((e) => isYourMove(e) && reasonOf(e) !== '');
  const lastBack = [...sentBack].reverse()[0];
  // Your notes of a send-back belong to the step you sent back: once the item stands elsewhere (a
  // later step's review), they stay in the history, not at the top of the page (IDEA3-9).
  const mineEvent =
    lastBack && lastBack.state === item.state
      ? yours.findLast((e) => e.at === lastBack.at && !asks(reasonOf(e)))
      : undefined;
  // What you answered: your move with words right after an agent's question.
  let answered: Facts['answered'] = null;
  for (let i = 1; i < events.length; i++) {
    const before = events.slice(0, i).findLast((e) => e.type === 'transitioned') as
      | ItemEvent
      | undefined;
    const e = events[i] as ItemEvent;
    if (isYourMove(e) && reasonOf(e) && before && isAgentMove(before) && asks(reasonOf(before)))
      answered = { reason: reasonOf(e), at: e.at };
  }
  if (answered && last && last.at !== answered.at) answered = null;
  answered = answeredQuestion(events) ?? answered;
  const visited: string[] = [];
  for (const e of events) {
    const s = e.type === 'created' ? e.data.state : e.type === 'transitioned' ? e.data.to : null;
    if (typeof s === 'string' && !visited.includes(s)) visited.push(s);
  }
  const question = !!item.asks || (item.turn === 'human' && !!handed && asks(handed.reason));
  const moved = events.some((e) => e.type === 'transitioned');
  const own =
    item.turn === 'human' &&
    item.createdBy.kind === 'human' &&
    !!type &&
    item.state === type.initial &&
    !handed &&
    !(moved && events.findLast((e) => e.type === 'transitioned')?.actor.kind === 'agent');
  const left = leftFor(events);
  const agent =
    item.lease?.holder ??
    item.expiredLease?.holder ??
    (left === undefined ? (handed?.agent ?? turnAgent(events) ?? null) : left);
  const answers = item.turn === 'human' && handed && !item.asks ? roundAnswers(events) : [];
  return {
    agent,
    left: left !== undefined,
    handed,
    round: Math.max(1, rounds.length),
    question,
    own,
    mine:
      mineEvent && lastBack
        ? { reason: reasonOf(mineEvent), at: mineEvent.at, round: lastBack.n }
        : null,
    answered,
    visited,
    sentBack,
    ...(answers.length > 0 ? { answers } : {}),
  };
}

// On a published board the step engine says the round, and whose turn it is: your own step, or,
// on the agent's turn, the holder (live or run out), else the agent you left a stuck item for,
// else the step's own agent (none when any agent may take it).
export function boardFactsOf(
  read: Facts,
  item: Pick<ItemView, 'turn' | 'lease' | 'expiredLease'>,
  board: { agent: string | null; round: number },
  own: boolean,
): Facts {
  const round = board.round > 0 ? board.round : read.round;
  if (own) return { ...read, round, own: true, question: false };
  if (item.turn !== 'agent') return { ...read, round };
  const holder = item.lease?.holder ?? item.expiredLease?.holder;
  if (holder) return { ...read, round, agent: holder, left: false };
  return read.left ? { ...read, round } : { ...read, round, agent: board.agent, left: false };
}

// Whom the standfirst names: the agent that handed it to you, else the agent that has it. On a
// board's agent turn (`boardAgentTurn`) the agent that handed it on is done with it; the step waits
// for its holder, its own agent, or the one you left it for (boardFactsOf).
// Once closed (`closed`), the agent that did its work (closedBy), not the last one to hand it on.
export function standAgentOf(facts: Facts, boardAgentTurn: boolean, closed = false): string | null {
  if (facts.left || boardAgentTurn || (closed && facts.agent)) return facts.agent;
  return facts.handed?.agent ?? facts.agent;
}

// Who closed it: Otea when it landed what you approved, the agent whose move closed it (its last
// step, Integrar), or null when you did, yourself or through an agent that passed on your decision.
export function closerOf(events: readonly ItemEvent[]): string | null {
  const last = events.findLast(({ type }) => type === 'transitioned');
  if (last && isOteaActor(last.actor)) return 'Otea';
  if (!last || last.actor.kind !== 'agent' || relayOf(last)) return null;
  return last.actor.name;
}

// Why Otea did not land it, in the language on screen and for a person: whole sentences, each with its full stop.
const whyWords = (reason: Reason | undefined): string =>
  reason === undefined ? '' : reasonWords(reason).trim();

export type Stand = {
  key: MessageKey;
  agent?: string;
  round?: number;
  time?: string;
  why?: string;
  board?: string;
  // The base and the commit that main holds although the person sent the item back.
  base?: string;
  tip?: string;
  // The item the holder's question waits on.
  item?: string;
  // What the holder said of its long step (otea heartbeat --doing), with since when and for how long.
  notice?: string;
};

// The standfirst under the headline: who hands it to you, asks, has gone quiet; your step; done.
export function standOf(o: {
  look: Look;
  agent: string | null;
  round: number;
  question: boolean;
  own: boolean;
  quiet: string | null;
  // You left the stuck item for `agent` (Reasignar) and no agent has taken it since.
  left?: boolean;
  // Its holder's session ended while its lease still ran: the time of day it was last there.
  goneAt?: string | undefined;
  // Why it was dropped, when the drop said why.
  why?: string | undefined;
  // The archived board it is on: nobody works it until the board is restored.
  archived?: string | undefined;
  // Why it was reopened, while an agent redoes the step it was reopened to.
  reopened?: string | undefined;
  // Done by you: its last step was yours and you closed it (P4-R3-3).
  byYou?: boolean;
  // The agent that set it aside for later: it says so, never that it waits for one (P7-R3-1).
  aside?: string | undefined;
  // Approved by you and waiting for an agent to land it.
  landing?: boolean | undefined;
  // Who lands it and how far it is, when Otea lands what is approved (the server's `landingOf`).
  landingBy?:
    | { by: 'otea' | 'person' | 'agent'; state: string; reason?: Reason | undefined }
    | undefined;
  // Approved while an overlapping item was still to land: the item it waits for to land first.
  waits?: string | undefined;
  // Overlapping items landed ahead of it: its agent merges main into it and you review the merge
  // once, no bounce (src/app/approval-wait.ts).
  merging?: readonly string[] | undefined;
  // An agent took it back to its doing step after you approved it, because it conflicted with
  // another change that landed first: the reason it gave (null when it gave none).
  bounced?: string | null | undefined;
  // What Otea knows happened after the approval (the request rewritten, a note left, or both); it
  // never says that a conflict did not also happen.
  bouncedCause?: BounceCause | undefined;
  // Approved, and its request was rewritten after: their approval is of the earlier request.
  changedAfterApproval?: boolean | undefined;
  // Its holder's question waits for your answer on another item (P7-R3-9): it says so, never that
  // the holder is on this one.
  asksOn?: { by: string; item: string } | undefined;
  // The holder of its live lease is no longer connected (P7-R3-10): Otea knows its session ended
  // (`ended`), or it has been quiet for `quiet`. The lease keeps the item until it runs out.
  gone?: { agent: string; ended: boolean; quiet: string | null } | undefined;
  // The agent that holds it, when the assistant asked its question for it (otea ask on an item
  // another agent holds): said beside who asks, never as if the holder asked.
  askedFor?: string | undefined;
  // What its holder said of the long step it is at, in its own words (B9), while it holds.
  notice?: string | null | undefined;
  // How long its holder gave no sign, with what is known of its session (the server's `quiet`):
  // said instead of «is on it», which is more than Otea knows.
  hush?: string | null | undefined;
  // Main holds a change of it although you sent it back while Otea pushed it (the server's
  // `heldInMain`): said before anything else about who has it, until it closes.
  heldInMain?: { commit: string; base: string } | undefined;
}): Stand {
  const a = o.agent ? { agent: o.agent } : {};
  const r = o.round > 1;
  if (o.archived !== undefined) return { key: 'sheet.stand.archived', board: o.archived };
  if (o.heldInMain !== undefined)
    return {
      key: 'sheet.stand.heldInMain',
      base: o.heldInMain.base,
      tip: o.heldInMain.commit.slice(0, 7),
    };
  if (o.gone !== undefined && o.look === 'working') {
    const { agent, ended, quiet } = o.gone;
    if (ended) return { key: 'sheet.stand.ended', agent };
    if (quiet !== null) return { key: 'sheet.stand.silent', agent, time: quiet };
  }
  // The holder left: it says when, and that nobody is on it (D-448242), before anything about who
  // it was handed to.
  if (o.goneAt !== undefined && o.agent && (o.look === 'stuck' || o.look === 'queued'))
    return {
      key: o.look === 'stuck' ? 'sheet.stand.gone' : 'sheet.stand.goneQueued',
      ...a,
      time: o.goneAt,
    };
  const waitsAgent = o.look === 'queued' || o.look === 'waiting' || o.look === 'stuck';
  if (o.aside !== undefined && waitsAgent) return { key: 'sheet.stand.setAside', agent: o.aside };
  // (an approved item Otea could not land for a reason only the person can settle reads as theirs, and
  // still says what happened to it and why: it is Otea's landing that waits, not a step to do)
  const agentTurn =
    o.look === 'working' ||
    o.look === 'queued' ||
    o.look === 'stuck' ||
    (o.landing === true && o.landingBy?.by === 'person');
  // Approved is not landed: it says so until an agent has merged it (U1, field study 4).
  // One order for every surface (core/board/landing-state.ts): its request changed after the
  // approval (their approval is of the earlier one, rc18 t05 F5) comes before the wait for an
  // overlapping item, which comes before the merge it will make once that landed.
  const landing = agentTurn
    ? landingStateOf({
        landing: o.landing === true,
        changed: o.changedAfterApproval === true,
        waits: o.waits !== undefined,
        merging: (o.merging?.length ?? 0) > 0,
      })
    : undefined;
  if (landing === 'changed') return { key: 'sheet.stand.landingChanged', ...a };
  if (landing === 'waits' && o.waits !== undefined)
    return { key: 'sheet.stand.approvedWaits', item: o.waits };
  if (landing === 'merging' && o.merging)
    return { key: 'sheet.stand.approvedMerging', item: o.merging.join(', ') };
  // Said of who lands it, from the one reading (`landingOf`): Otea while it has not given up, and why
  // it could not (with who it falls to) once it has.
  // What waits for the remote is Otea's still (it looks again); what waits for the person is theirs; an
  // agent lands it only when Otea gave up for a reason an agent can solve.
  if (landing === 'landing' && o.landingBy?.by === 'otea' && o.landingBy.state !== 'waiting-remote')
    return { key: 'sheet.stand.landingOtea', ...a };
  if (landing === 'landing' && o.landingBy !== undefined && o.landingBy.by !== 'otea') {
    const who = o.landingBy.by === 'person' ? 'you' : 'agent';
    return {
      key: `sheet.stand.landingFailed.${who}` as MessageKey,
      why: whyWords(o.landingBy.reason),
    };
  }
  if (landing === 'landing' && o.landingBy?.by === 'otea') {
    const who = 'remote';
    return {
      key: `sheet.stand.landingFailed.${who}` as MessageKey,
      why: whyWords(o.landingBy.reason),
    };
  }
  if (landing === 'landing') return { key: 'sheet.stand.landing', ...a };
  if (o.bounced !== undefined && agentTurn && o.reopened === undefined) {
    // The request changed or a note was left after the approval (rc18, t05 F2): said as it
    // happened, never as the reason it came back, nor as proof that nothing conflicted.
    if (o.bouncedCause === 'request') return { key: 'sheet.stand.bouncedRequest' };
    if (o.bouncedCause === 'note') return { key: 'sheet.stand.bouncedNote' };
    if (o.bouncedCause === 'requestNote') return { key: 'sheet.stand.bouncedRequestNote' };
    const why = o.bounced?.trim().replace(/[.。]+$/, '') ?? '';
    return why === '' ? { key: 'sheet.stand.bouncedPlain' } : { key: 'sheet.stand.bounced', why };
  }
  if (o.reopened !== undefined && agentTurn) {
    // Quoted inside a sentence of its own: its closing stop would double the sentence's.
    const why = o.reopened.trim().replace(/[.。]+$/, '');
    return o.agent
      ? { key: 'sheet.stand.reopened', ...a, why }
      : { key: 'sheet.stand.reopenedWaits', why };
  }
  switch (o.look) {
    case 'yours':
      if (o.own) return { key: 'sheet.stand.own' };
      if (!o.agent) return { key: 'sheet.stand.yours' };
      if (o.question && o.askedFor !== undefined)
        return { key: 'sheet.stand.asksFor', ...a, item: o.askedFor };
      if (o.question) return { key: 'sheet.stand.asks', ...a };
      return r
        ? { key: 'sheet.stand.handedRound', ...a, round: o.round }
        : { key: 'sheet.stand.handed', ...a };
    case 'stuck':
      if (!o.agent) return { key: 'sheet.stand.waitsAgent' };
      return o.quiet
        ? { key: 'sheet.stand.stuck', ...a, time: o.quiet }
        : { key: 'sheet.stand.stuckNow', ...a };
    case 'queued':
      if (!o.agent) return { key: 'sheet.stand.waitsAgent' };
      if (o.left) return { key: 'sheet.stand.left', ...a };
      return r
        ? { key: 'sheet.stand.waitsRound', ...a, round: o.round }
        : { key: 'sheet.stand.waits', ...a };
    case 'waiting':
      return { key: 'sheet.stand.kids' };
    case 'working':
      if (o.asksOn)
        return { key: 'sheet.stand.workingAsks', agent: o.asksOn.by, item: o.asksOn.item };
      if (!o.agent) return { key: 'sheet.stand.waitsAgent' };
      if (o.notice) return { key: 'sheet.stand.workingNotice', ...a, notice: o.notice };
      if (o.hush) return { key: 'sheet.stand.workingHush', ...a, notice: o.hush };
      return r
        ? { key: 'sheet.stand.workingRound', ...a, round: o.round }
        : { key: 'sheet.stand.working', ...a };
    case 'done':
      if (o.byYou) return { key: 'sheet.stand.doneByYou' };
      return o.agent ? { key: 'sheet.stand.doneBy', ...a } : { key: 'sheet.stand.done' };
    case 'dropped':
      return o.why ? { key: 'sheet.stand.droppedWhy', why: o.why } : { key: 'sheet.stand.dropped' };
  }
}

// Who does it, as the details say it (UI3-8): the agent the facts name, once it took the item (a
// claim) or moved it itself. An agent that only created it, or relayed the person's drop, did not
// do it: nobody did.
export function doerOf(agent: string | null, events: readonly ItemEvent[]): string | null {
  if (agent === null) return null;
  const worked = events.some(
    (e) =>
      (e.type === 'claimed' && e.data.holder === agent) ||
      (isAgentMove(e) && e.actor.name === agent),
  );
  return worked ? agent : null;
}
