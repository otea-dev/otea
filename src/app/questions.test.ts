import { describe, expect, it } from 'vitest';
import { sequenceIds } from '../core/board/ids.ts';
import { creatures, errores } from '../core/board/testing.ts';
import { OteaError } from '../core/errors.ts';
import { selectMessages, selectPending } from '../store/conversation.ts';
import {
  insertEvidence,
  insertProjectIdentity,
  selectEvents,
  updateProjectLang,
} from '../store/queries.ts';
import { askingItem } from './asking.ts';
import { declareAssistant } from './assistant.ts';
import { createBoard, publishBoard, saveDraft } from './boards.ts';
import type { Context } from './context.ts';
import { postPersonMessage } from './conversation.ts';
import { createItem, getItem, listItems, moveItem, showItem } from './items.ts';
import { claimItem, releaseItem } from './leases.ts';
import {
  approveItem,
  handoffItem,
  itemNextText,
  itemOnBoard,
  liveBoardOf,
  nextFor,
  offerableTo,
} from './next.ts';
import { endProcess, endWaiter, listAgents, noteHarness, seeAgent, waitBeat } from './presence.ts';
import { answerQuestion, answerWaiting, askQuestion, noteChatAnswer } from './questions.ts';
import { restartItem } from './restart.ts';
import { setAsideOf } from './set-aside.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';
import { undoMove } from './undo.ts';

const you = { kind: 'human' as const, name: 'fede' };
const kiln = { kind: 'agent' as const, name: 'kiln' };
const scout = { kind: 'agent' as const, name: 'scout' };

let tick = 0;
const now = () => new Date(Date.UTC(2026, 10, 13, 13, 0, tick++)).toISOString();

function refusal(run: () => unknown): OteaError {
  try {
    run();
  } catch (error) {
    if (error instanceof OteaError) return error;
    throw error;
  }
  throw new Error('not refused');
}

// A creature kiln claimed in Concepto, on a published board.
function working(ctx: Context) {
  const def = creatures();
  const record = createBoard(ctx, { name: def.name, lang: 'es' }, now, sequenceIds());
  saveDraft(ctx, record.id, { definition: def, baseVersion: null }, now);
  publishBoard(ctx, record.id, { moves: {}, by: you }, now);
  const item = createItem(
    ctx,
    { collection: 'Criaturas', title: 'Tortuga', fields: { fdesc: 'Lenta' }, actor: you },
    now,
  );
  claimItem(ctx, { id: item.id, actor: kiln }, now);
  return item;
}

// The Arte conceptual Concepto asks for, so kiln may hand it off.
function attach(ctx: Context, id: string) {
  insertEvidence(ctx.db, {
    itemId: id,
    role: 'after',
    module: 'eart',
    kind: 'image',
    filename: 'a.png',
    contentType: 'image/png',
    size: 1,
    sha256: 'a'.repeat(64),
    caption: null,
    createdAt: now(),
    actor: kiln,
    channel: 'cli',
  });
}

const ask = (ctx: Context, id: string, text = '¿Caparazón liso o con musgo?') =>
  askQuestion(ctx, { id, text, actor: kiln, channel: 'cli' }, now);

// kiln waits in otea wait (this test's process stands for it): its session is alive.
const waits = (ctx: Context) =>
  waitBeat(ctx.db, { agent: 'kiln', channel: 'cli', waiter: process.pid }, now).run();

describe('an agent asks the person', () => {
  it('hands the turn to the person and moves nothing: step, round and lease stay', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    const before = getItem(ctx, item.id, now);

    const asked = ask(ctx, item.id);

    expect(asked.question).toMatchObject({
      question: 1,
      text: '¿Caparazón liso o con musgo?',
      by: 'kiln',
      step: 'sconcept',
      stepName: 'Concepto',
      round: 1,
    });
    expect(asked.text).toContain('the turn is theirs until they answer');
    const after = getItem(ctx, item.id, now);
    expect(after.state).toBe(before.state);
    expect(after.lease?.holder).toBe('kiln');
    expect(after.turn).toBe('human');
    expect(after.asks).toEqual({
      question: 1,
      by: 'kiln',
      text: '¿Caparazón liso o con musgo?',
      at: asked.question.at,
    });
    expect(listItems(ctx, { turn: 'human' }).map(({ id }) => id)).toEqual([item.id]);
    expect(listItems(ctx, { turn: 'agent' })).toEqual([]);
    expect(selectEvents(ctx.db, item.id).at(-1)).toMatchObject({
      type: 'question_asked',
      actor: kiln,
      data: { question: 1, step: 'sconcept', round: 1, channel: 'cli' },
    });
  });

  // D-4b945f (target study rc16): an agent asked on one item and worked on another. Its question made
  // it «connected, between two items» for the whole desk: the row of the item it worked on said
  // «queued: it is connected» beside «it is doing it, 16 min left».
  it('leaves the agent working while it holds an item it works on besides the one it asked on', () => {
    const ctx = memoryContext();
    const asked = working(ctx);
    const other = createItem(
      ctx,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Verde' }, actor: you },
      now,
    );
    claimItem(ctx, { id: other.id, actor: kiln }, now);
    ask(ctx, asked.id);
    seeAgent(ctx.db, { agent: 'kiln', channel: 'cli', call: true }, now);
    const status = () => listAgents(ctx.db, now).find(({ name }) => name === 'kiln')?.status;
    expect(status()).toBe('working');

    // With only the item it asked on, it waits for the answer: it works nothing.
    releaseItem(ctx, { id: other.id, actor: kiln }, now);
    expect(status()).toBe('connected');
  });

  it('is the agent’s alone, with words, on a step an agent is doing, one question at a time', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    const by =
      (actor: typeof you | typeof kiln, text = '¿A?') =>
      () =>
        askQuestion(ctx, { id: item.id, text, actor, channel: 'ui' }, now);
    expect(refusal(by(you)).code).toBe('forbidden');
    expect(refusal(by(kiln, '  ')).code).toBe('reason_required');
    expect(refusal(by(scout)).code).toBe('lease_held');
    ask(ctx, item.id);
    expect(refusal(by(kiln)).message).toContain('already waits for the person');
  });

  it('is refused off a step an agent is doing', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    attach(ctx, item.id);
    handoffItem(ctx, { id: item.id, actor: kiln, channel: 'cli' }, now);
    const error = refusal(() => ask(ctx, item.id));
    expect(error.code).toBe('invalid_transition');
    expect(error.message).toContain('ask only while you do a step');
  });

  it('keeps the agent from handing off and other agents off the item until answered', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    attach(ctx, item.id);
    ask(ctx, item.id);
    const error = refusal(() =>
      handoffItem(ctx, { id: item.id, actor: kiln, channel: 'cli' }, now),
    );
    expect(error.code).toBe('invalid_transition');
    expect(error.message).toContain('waits for their answer');
    // P4-R2-2: an answer given in the chat goes on the question, in their words.
    expect(error.message).toContain(
      `if they answered in the chat, put their words on it: otea answer ${item.id} "<their words>"`,
    );
    expect(nextFor(ctx, 'scout', {}, now).item).toBeNull();
    expect(itemNextText(ctx, getItem(ctx, item.id, now), 'kiln', now)).toContain(
      'Waiting for the person to answer your question: "¿Caparazón liso o con musgo?"',
    );
  });
});

describe('the person answers', () => {
  it('leaves what they chose in the conversation, read at once, waking nobody', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    askQuestion(
      ctx,
      {
        id: item.id,
        text: '¿Caparazón liso o con musgo?',
        options: ['Liso', 'Con musgo'],
        recommended: 2,
        actor: kiln,
        channel: 'cli',
      },
      now,
    );

    answerQuestion(ctx, { id: item.id, option: 2, actor: you, channel: 'ui' }, now);

    expect(selectMessages(ctx.db, { limit: 10 }).messages).toEqual([
      expect.objectContaining({
        author: 'person',
        text: 'Con musgo',
        delivery: 'read',
        choice: {
          mode: 'option',
          option: 2,
          about: item.id,
          asked: '¿Caparazón liso o con musgo?',
        },
      }),
    ]);
    expect(selectPending(ctx.db)).toEqual([]);
  });

  it('gives the answer back to the agent that asked, waiting, though its lease ran out meanwhile', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    ask(ctx, item.id);
    tick += 20 * 60;
    expect(refusal(() => claimItem(ctx, { id: item.id, actor: scout }, now)).message).toBe(
      `${item.id} waits for the person to answer kiln's question; claim only what is yours (otea next)`,
    );
    waits(ctx);

    answerQuestion(ctx, { id: item.id, text: 'Con musgo', actor: you, channel: 'ui' }, now);

    expect(getItem(ctx, item.id, now).lease?.holder).toBe('kiln');
    expect(nextFor(ctx, 'scout', {}, now).item).toBeNull();
    expect(nextFor(ctx, 'kiln', {}, now).item).toBe(item.id);
  });

  it('keeps the item for the agent that asked, waiting, while it has not read the answer, though its lease ran out', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    ask(ctx, item.id);
    answerQuestion(ctx, { id: item.id, text: 'Con musgo', actor: you, channel: 'ui' }, now);
    tick += 20 * 60;
    waits(ctx);

    expect(nextFor(ctx, 'scout', {}, now).item).toBeNull();
    expect(refusal(() => claimItem(ctx, { id: item.id, actor: scout }, now)).message).toBe(
      `${item.id} waits for kiln to read the person's answer to its question; claim only what is yours (otea next)`,
    );
    expect(nextFor(ctx, 'kiln', {}, now).item).toBe(item.id);
    claimItem(ctx, { id: item.id, actor: kiln }, now);
  });

  it('frees an answered item for any agent once the person puts it back in the queue', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    ask(ctx, item.id);
    answerQuestion(ctx, { id: item.id, text: 'Con musgo', actor: you, channel: 'ui' }, now);
    tick += 20 * 60;

    restartItem(ctx, { id: item.id, actor: you, channel: 'ui' }, now);

    expect(nextFor(ctx, 'scout', {}, now).item).toBe(item.id);
  });

  it('gives the turn back to the agent in the same round, which reads the answer', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    attach(ctx, item.id);
    ask(ctx, item.id);
    expect(answerWaiting(ctx, 'kiln')).toBeUndefined();

    const answered = answerQuestion(
      ctx,
      { id: item.id, text: 'Con musgo', actor: you, channel: 'ui' },
      now,
    );

    expect(answered.answer).toMatchObject({ text: 'Con musgo', by: 'fede' });
    const after = getItem(ctx, item.id, now);
    expect(after.turn).toBe('agent');
    expect(after.asks).toBeUndefined();
    expect(after.lease?.holder).toBe('kiln');
    const text = itemNextText(ctx, after, 'kiln', now) ?? '';
    expect(text).toContain('Concepto, round 1');
    expect(text).toContain('You asked the person: "¿Caparazón liso o con musgo?"');
    expect(text).toContain('The person answered: "Con musgo"');
    expect(showItem(ctx, item.id, { actor: kiln, channel: 'cli' }, now).board?.questions).toEqual([
      expect.objectContaining({
        question: 1,
        answer: expect.objectContaining({ text: 'Con musgo' }),
      }),
    ]);
    expect(answerWaiting(ctx, 'kiln', now)).toEqual({
      item: item.id,
      question: 1,
      text: `${item.id}: the person answered your question. Read it: otea show ${item.id}`,
    });
    expect(answerWaiting(ctx, 'scout')).toBeUndefined();
    handoffItem(ctx, { id: item.id, actor: kiln, channel: 'cli' }, now);
    expect(answerWaiting(ctx, 'kiln')).toBeUndefined();
  });

  // P4-R2-2: the person answered in the chat; otea reply failed twice and the agent asked them to
  // paste the answer into Otea.
  it('in the chat, noted on the question by an agent as theirs', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    attach(ctx, item.id);
    ask(ctx, item.id);
    tick += 20 * 60;

    const noted = noteChatAnswer(
      ctx,
      { id: item.id, text: 'Con musgo', actor: kiln, channel: 'cli' },
      now,
    );

    expect(noted.question.answer).toMatchObject({ text: 'Con musgo', by: 'human', via: 'kiln' });
    expect(noted.text).toContain(`Noted the person's answer on ${item.id}`);
    const after = getItem(ctx, item.id, now);
    expect([after.turn, after.asks, after.lease?.holder]).toEqual(['agent', undefined, 'kiln']);
    const event = selectEvents(ctx.db, item.id).findLast(
      ({ type }) => type === 'question_answered',
    );
    expect(event?.actor).toEqual({ kind: 'human', name: 'human' });
    expect(event?.data).toMatchObject({ via: 'kiln', source: 'conversation', channel: 'cli' });
    expect(itemNextText(ctx, after, 'kiln', now)).toContain('The person answered: "Con musgo"');
    // The agent that noted it knows it already: its wait does not wake on it.
    expect(answerWaiting(ctx, 'kiln')).toBeUndefined();
  });

  // P3C-R3-11: kiln asked, set the item aside for later, and its session ended. scout noted the
  // person's chat answer, and Otea claimed the item for kiln again for 15 minutes: the desk said
  // kiln was doing it, and scout's claim was refused until the person freed it (Liberar). An item
  // whose question waits for the person can no longer be set aside (P7-R3-1): kiln lets go of it.
  describe('once the session of the agent that asked ended', () => {
    const ends = (ctx: Context) => endProcess(ctx.db, process.pid);

    // P7-R3-11: kiln worked at the command line, and its last wait ended on its own (it found
    // work), so nothing of it was left running; 16 minutes after its session ended, the person's
    // answer claimed the item for it: the desk said kiln was doing it, and the next day's session
    // was handed another name.
    it('claims nothing for an agent quiet past the listening window, with nothing of it running', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      waits(ctx);
      ask(ctx, item.id);
      endWaiter(ctx.db, 'kiln', process.pid);
      tick += 16 * 60;

      answerQuestion(ctx, { id: item.id, text: 'Con musgo', actor: you, channel: 'ui' }, now);

      expect(getItem(ctx, item.id, now).lease).toBeNull();
      expect(nextFor(ctx, 'scout', {}, now).item).toBe(item.id);
    });

    // D-ee190c, D-94439a (rc15): the assistant asked on a queued item (what to do with it) and the
    // answer gave the item a lease for the assistant, which never works an item: the page said
    // «the assistant is doing it» while the list said it was queued, and no worker was offered it.
    it('answering a question of the assistant’s gives the item a lease for nobody: a worker takes it', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      releaseItem(ctx, { id: item.id, actor: kiln }, now);
      declareAssistant(ctx.db, 'scout', now);
      waits(ctx);
      seeAgent(ctx.db, { agent: 'scout', channel: 'cli', call: true }, now);
      askQuestion(
        ctx,
        { id: item.id, text: '¿La dejo en cola?', actor: scout, channel: 'cli' },
        now,
      );

      answerQuestion(ctx, { id: item.id, text: 'En cola', actor: you, channel: 'ui' }, now);

      expect(getItem(ctx, item.id, now).lease).toBeNull();
      expect(claimItem(ctx, { id: item.id, actor: kiln }, now).lease?.holder).toBe('kiln');
    });

    it('noted by the assistant from Talk, claims the item for nobody: that agent takes it', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      waits(ctx);
      ask(ctx, item.id);
      releaseItem(ctx, { id: item.id, actor: kiln }, now);
      ends(ctx);
      declareAssistant(ctx.db, 'scout', now);
      const said = postPersonMessage(projectOf('/nowhere', ctx), { text: 'Con musgo' }, now);

      const noted = noteChatAnswer(
        ctx,
        {
          id: item.id,
          text: 'Con musgo',
          actor: scout,
          channel: 'cli',
          fromMessage: said.message.id,
        },
        now,
      );

      expect(getItem(ctx, item.id, now).lease).toBeNull();
      expect(noted.text).toContain(
        `kiln, which asked, is gone (its session ended): claim it to carry on: otea claim ${item.id}`,
      );
      expect(nextFor(ctx, 'scout', {}, now).item).toBe(item.id);
      expect(claimItem(ctx, { id: item.id, actor: scout }, now).lease?.holder).toBe('scout');
    });

    // F2 (field study 3): the person answered a few minutes after the question, with the asker's
    // lease about to run out, and the card turned «atascado» in red right after the tap, while the
    // asker was about to pick the answer up.
    it('answered while its lease is about to run out, gives it a lease to pick the answer up with', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      waits(ctx);
      ask(ctx, item.id);
      tick += 14 * 60;
      // It called Otea a moment ago (a step with no lease renewal of its own): its session is there.
      seeAgent(ctx.db, { agent: 'kiln', channel: 'cli', call: true }, now);

      answerQuestion(ctx, { id: item.id, text: 'Con musgo', actor: you, channel: 'ui' }, now);
      tick += 10;

      const after = getItem(ctx, item.id, now);
      expect(after.lease?.holder).toBe('kiln');
      expect(after.expiredLease).toBeUndefined();

      // A minute on, watched look after look, with nothing read it (answer-unread.test.ts): back
      // in the queue, never stuck.
      for (let seconds = 0; seconds < 3 * 60; seconds += 5) {
        tick += 5;
        getItem(ctx, item.id, now);
      }
      const later = getItem(ctx, item.id, now);
      expect(later.lease).toBeNull();
      expect(later.expiredLease).toBeUndefined();
    });

    it('answered with plenty of its lease left, writes no new lease', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      ask(ctx, item.id);
      const before = getItem(ctx, item.id, now).lease;
      tick += 2 * 60;
      seeAgent(ctx.db, { agent: 'kiln', channel: 'cli', call: true }, now);

      answerQuestion(ctx, { id: item.id, text: 'Con musgo', actor: you, channel: 'ui' }, now);

      expect(getItem(ctx, item.id, now).lease?.expiresAt).toBe(before?.expiresAt);
    });

    it('answered in Otea, leaves it to whichever agent claims it', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      waits(ctx);
      ask(ctx, item.id);
      tick += 20 * 60;
      ends(ctx);

      answerQuestion(ctx, { id: item.id, text: 'Con musgo', actor: you, channel: 'ui' }, now);

      expect(getItem(ctx, item.id, now).lease).toBeNull();
      expect(nextFor(ctx, 'scout', {}, now).item).toBe(item.id);
    });

    // D-ff99da (target study rc16): a subagent asked, stopped waiting after half an hour and let the
    // item go, then ended. Its wait is over, but the harness it ran under (the lead's session, shared
    // with every subagent) still runs: three minutes later the person's answer claimed the item for
    // it, and the desk said «it is doing it» for 15 minutes with nobody there.
    it('claims nothing for an agent whose wait ended and let the item go, though its harness still runs', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      waits(ctx);
      noteHarness(ctx.db, 'kiln', process.pid, now, true);
      ask(ctx, item.id);
      releaseItem(ctx, { id: item.id, actor: kiln }, now);
      endWaiter(ctx.db, 'kiln', process.pid);
      tick += 3 * 60 + 20;

      answerQuestion(ctx, { id: item.id, text: 'Con musgo', actor: you, channel: 'ui' }, now);

      expect(getItem(ctx, item.id, now).lease).toBeNull();
      expect(nextFor(ctx, 'scout', {}, now).item).toBe(item.id);
    });

    // D-2db455, D-7a01de (target study rc16): the asker's lease was still stored when it left, so the
    // answered item read «left at 03:06; nobody is on it» with Resume, a stuck item, over an answer
    // that only waits for an agent to take it. It waits in the queue, with no lease of a gone agent.
    it('lets go of the lease of an asker that is gone: the item is queued, not stuck', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      waits(ctx);
      ask(ctx, item.id);
      tick += 5 * 60;
      ends(ctx);

      answerQuestion(ctx, { id: item.id, text: 'Con musgo', actor: you, channel: 'ui' }, now);

      const after = getItem(ctx, item.id, now);
      expect([after.lease, after.expiredLease]).toEqual([null, undefined]);
      expect(nextFor(ctx, 'scout', {}, now).item).toBe(item.id);
    });

    it('while its session runs, still gives it back to it', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      waits(ctx);
      ask(ctx, item.id);
      releaseItem(ctx, { id: item.id, actor: kiln }, now);
      declareAssistant(ctx.db, 'scout', now);
      const said = postPersonMessage(projectOf('/nowhere', ctx), { text: 'Con musgo' }, now);

      noteChatAnswer(
        ctx,
        {
          id: item.id,
          text: 'Con musgo',
          actor: scout,
          channel: 'cli',
          fromMessage: said.message.id,
        },
        now,
      );

      expect(getItem(ctx, item.id, now).lease?.holder).toBe('kiln');
    });
  });

  // D-816632: an unrelated agent answered in the person's name. Only the agent that asked, or the
  // assistant with words the person wrote in Talk, notes an answer from the chat.
  describe('who may note an answer from the chat', () => {
    const asked = () => {
      const ctx = memoryContext();
      const item = working(ctx);
      ask(ctx, item.id);
      const note = (actor: typeof scout, fromMessage?: number) => () => {
        const from = fromMessage === undefined ? {} : { fromMessage };
        const input = { id: item.id, text: 'Con musgo', actor, channel: 'cli' as const, ...from };
        return noteChatAnswer(ctx, input, now);
      };
      return { ctx, item, note };
    };

    it('refuses an agent that did not ask, and leaves the question open', () => {
      const { ctx, item, note } = asked();
      const refused = refusal(note(scout));
      expect([refused.code, refused.message]).toEqual([
        'forbidden',
        expect.stringContaining('who asked it'),
      ]);
      expect(getItem(ctx, item.id, now).asks?.by).toBe('kiln');
    });

    it('refuses the assistant without a message of the person, and with words they did not write', () => {
      const { ctx, note } = asked();
      declareAssistant(ctx.db, 'scout', now);
      expect(refusal(note(scout)).code).toBe('quote_required');
      const said = postPersonMessage(projectOf('/nowhere', ctx), { text: 'Liso' }, now);
      expect(refusal(note(scout, said.message.id)).code).toBe('quote_required');
    });

    // D-d70f91 (batch rc10, u8): the assistant noted «No me preguntes más», words the person wrote
    // about approvals, as their answer to a question about a README. Words said before the question
    // existed cannot answer it.
    it('refuses words the person wrote before the question was asked', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      declareAssistant(ctx.db, 'scout', now);
      const earlier = postPersonMessage(projectOf('/nowhere', ctx), { text: 'Con musgo' }, now);
      ask(ctx, item.id);
      const note = () =>
        noteChatAnswer(
          ctx,
          {
            id: item.id,
            text: 'Con musgo',
            actor: scout,
            channel: 'cli',
            fromMessage: earlier.message.id,
          },
          now,
        );

      const refused = refusal(note);

      expect([refused.code, refused.message]).toEqual([
        'quote_required',
        expect.stringContaining('before the question'),
      ]);
      expect(getItem(ctx, item.id, now).asks?.by).toBe('kiln');
    });

    // D-cb6619 (u8): «Sobre CAM-1: quiero una captura de cómo queda.» was noted as the answer to the
    // question of CAM-2. A message that names other items and not this one is about those.
    it('refuses words the person wrote about another item, and takes ones that name this item', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      const other = createItem(
        ctx,
        { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Verde' }, actor: you },
        now,
      );
      declareAssistant(ctx.db, 'scout', now);
      ask(ctx, item.id);
      const about = postPersonMessage(
        projectOf('/nowhere', ctx),
        { text: `Sobre ${other.id}: Con musgo` },
        now,
      );
      const note = (message: number) => () =>
        noteChatAnswer(
          ctx,
          { id: item.id, text: 'Con musgo', actor: scout, channel: 'cli', fromMessage: message },
          now,
        );

      const refused = refusal(note(about.message.id));

      expect([refused.code, refused.message]).toEqual([
        'quote_required',
        expect.stringContaining(`about ${other.id}`),
      ]);
      expect(getItem(ctx, item.id, now).asks?.by).toBe('kiln');
      const both = postPersonMessage(
        projectOf('/nowhere', ctx),
        { text: `Sobre ${other.id} no, y ${item.id}: Con musgo` },
        now,
      );
      expect(note(both.message.id)().question).toBeDefined();
    });

    it('does not let the message that answered a question answer the next one', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      declareAssistant(ctx.db, 'scout', now);
      ask(ctx, item.id);
      const said = postPersonMessage(projectOf('/nowhere', ctx), { text: 'Con musgo' }, now);
      const note = () =>
        noteChatAnswer(
          ctx,
          {
            id: item.id,
            text: 'Con musgo',
            actor: scout,
            channel: 'cli',
            fromMessage: said.message.id,
          },
          now,
        );
      note();
      ask(ctx, item.id, '¿Y el color?');

      expect(refusal(note).code).toBe('quote_required');
      expect(getItem(ctx, item.id, now).asks?.text).toBe('¿Y el color?');
    });

    it('refuses another agent even when the project has an assistant', () => {
      const { ctx, note } = asked();
      declareAssistant(ctx.db, 'sol', now);
      const said = postPersonMessage(projectOf('/nowhere', ctx), { text: 'Con musgo' }, now);
      expect(refusal(note(scout, said.message.id)).code).toBe('forbidden');
    });

    // D-cb2c81 (rc11, u8): an agent asked its own question and answered it with words the person
    // never wrote («Sí, forzalo nomás»), no message of theirs named: the answer stood as the
    // person's. With an assistant the person talks in Talk, so the asker's own chat is no proof.
    it('refuses the agent that asked, once the project has an assistant, even with a message', () => {
      const { ctx, item, note } = asked();
      declareAssistant(ctx.db, 'scout', now);
      const said = postPersonMessage(projectOf('/nowhere', ctx), { text: 'Con musgo' }, now);
      expect(refusal(note(kiln)).code).toBe('forbidden');
      expect(refusal(note(kiln, said.message.id)).code).toBe('forbidden');
      expect(getItem(ctx, item.id, now).asks?.by).toBe('kiln');
    });

    it('refuses the assistant answering its own question without a message of the person', () => {
      const ctx = memoryContext();
      const item = working(ctx);
      releaseItem(ctx, { id: item.id, actor: kiln }, now);
      // The assistant takes the role before it holds anything: a name that took items is a worker's
      // (declareAssistant refuses it, D-17baf2).
      declareAssistant(ctx.db, 'scout', now);
      claimItem(ctx, { id: item.id, actor: scout }, now);
      askQuestion(
        ctx,
        { id: item.id, text: '¿Liso o con musgo?', actor: scout, channel: 'cli' },
        now,
      );
      const note = (fromMessage?: number) => () =>
        noteChatAnswer(
          ctx,
          {
            id: item.id,
            text: 'Con musgo',
            actor: scout,
            channel: 'cli',
            ...(fromMessage === undefined ? {} : { fromMessage }),
          },
          now,
        );

      expect(refusal(note()).code).toBe('quote_required');
      expect(getItem(ctx, item.id, now).asks?.by).toBe('scout');
      const said = postPersonMessage(projectOf('/nowhere', ctx), { text: 'Con musgo' }, now);
      expect(note(said.message.id)()).toMatchObject({ question: { answer: { by: 'human' } } });
    });
  });

  it('noted from the chat only by an agent, with the person’s words, while a question waits', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    const note =
      (actor: typeof you | typeof kiln, text = 'Sí') =>
      () =>
        noteChatAnswer(ctx, { id: item.id, text, actor, channel: 'cli' }, now);
    expect(refusal(note(kiln)).message).toContain('no question waits');
    ask(ctx, item.id);
    expect(refusal(note(you)).code).toBe('forbidden');
    expect(refusal(note(kiln, ' ')).code).toBe('reason_required');
  });

  it('is the person’s alone, with words, and only while a question waits', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    const answer =
      (actor: typeof you | typeof kiln, text = 'Sí') =>
      () =>
        answerQuestion(ctx, { id: item.id, text, actor, channel: 'ui' }, now);
    expect(refusal(answer(you)).message).toContain('no question waits');
    ask(ctx, item.id);
    expect(refusal(answer(kiln)).code).toBe('forbidden');
    expect(refusal(answer(you, ' ')).code).toBe('reason_required');
    answer(you)();
    expect(refusal(answer(you)).message).toContain('no question waits');
  });
});

describe('a question after a move the person took back', () => {
  it('still waits, and the person answers it', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    ask(ctx, item.id);
    const before = getItem(ctx, item.id, now).state;
    moveItem(ctx, { id: item.id, to: 'dropped', actor: you, channel: 'ui', reason: 'no' }, now);
    undoMove(ctx, { id: item.id, from: before, actor: you, channel: 'ui' }, now);

    answerQuestion(ctx, { id: item.id, text: 'Con musgo', actor: you, channel: 'ui' }, now);

    expect(askingItem(ctx.db, item.id)).toBeUndefined();
    expect(getItem(ctx, item.id, now).state).toBe(before);
  });

  it('forgets a question asked inside the round the person took back', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    attach(ctx, item.id);
    handoffItem(ctx, { id: item.id, actor: kiln, channel: 'cli' }, now);
    const review = getItem(ctx, item.id, now).state;
    approveItem(ctx, { id: item.id, actor: you, channel: 'ui' }, now);
    claimItem(ctx, { id: item.id, actor: kiln }, now);
    ask(ctx, item.id, '¿Bucle corto o largo?');
    expect(askingItem(ctx.db, item.id)?.text).toBe('¿Bucle corto o largo?');

    undoMove(ctx, { id: item.id, from: review, actor: you, channel: 'ui' }, now);

    expect(askingItem(ctx.db, item.id)).toBeUndefined();
    approveItem(ctx, { id: item.id, actor: you, channel: 'ui' }, now);
    expect(askingItem(ctx.db, item.id)).toBeUndefined();
    const board = liveBoardOf(ctx, item.collection);
    const on = board && itemOnBoard(ctx, getItem(ctx, item.id), board.def);
    expect(on?.questions).toEqual([]);
  });
});

// A question the agent asks with options to pick with one tap (2 to 4, one maybe recommended).
describe('a question with options', () => {
  const OPTIONS = ['Liso', 'Con musgo', 'Con hongos'];
  const askWith = (ctx: Context, id: string, options?: string[], recommended?: number) =>
    askQuestion(
      ctx,
      {
        id,
        text: '¿Caparazón?',
        ...(options === undefined ? {} : { options }),
        ...(recommended === undefined ? {} : { recommended }),
        actor: kiln,
        channel: 'cli',
      },
      now,
    );
  const refusedWith = (options?: string[], recommended?: number) => {
    const ctx = memoryContext();
    const item = working(ctx);
    const error = refusal(() => askWith(ctx, item.id, options, recommended));
    expect(askingItem(ctx.db, item.id)).toBeUndefined();
    return error;
  };

  it('keeps the options and the recommendation with the question, for the desk to read', () => {
    const ctx = memoryContext();
    const item = working(ctx);

    const asked = askWith(ctx, item.id, ['  Liso ', 'Con musgo'], 2);

    expect(asked.question).toMatchObject({ options: ['Liso', 'Con musgo'], recommended: 2 });
    expect(getItem(ctx, item.id, now).asks).toMatchObject({
      options: ['Liso', 'Con musgo'],
      recommended: 2,
    });
    expect(askingItem(ctx.db, item.id)?.options).toEqual(['Liso', 'Con musgo']);
  });

  it('keeps a question with no options in words only', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    const asked = askWith(ctx, item.id);
    expect(asked.question.options).toBeUndefined();
    expect(getItem(ctx, item.id, now).asks).not.toHaveProperty('options');
  });

  it('refuses a count outside 2 to 4, an empty or long option, a repeat, and a recommendation out of range', () => {
    expect(refusedWith(['Solo uno']).message).toContain('2 to 4 options');
    expect(refusedWith(['a', 'b', 'c', 'd', 'e']).message).toContain('2 to 4 options');
    expect(refusedWith(['a', '  ']).message).toContain('empty');
    expect(refusedWith(['a', 'x'.repeat(121)]).message).toContain('120 characters');
    expect(refusedWith(['Liso', ' liso ']).message).toContain('same');
    expect(refusedWith(['a', 'b'], 3).message).toContain('from 1 to 2');
    expect(refusedWith(['a', 'b'], 0).message).toContain('from 1 to 2');
    expect(refusedWith(undefined, 1).message).toContain('needs options');
    expect(refusedWith(['a', 'b'], 1.5).code).toBe('invalid_fields');
  });

  it('is answered by one tap on an option: its words are the answer, and the agent reads which', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    askWith(ctx, item.id, OPTIONS, 2);

    const answered = answerQuestion(
      ctx,
      { id: item.id, option: 3, actor: you, channel: 'ui' },
      now,
    );

    expect(answered.answer).toMatchObject({ mode: 'option', option: 3, text: 'Con hongos' });
    const text = itemNextText(ctx, getItem(ctx, item.id, now), 'kiln', now) ?? '';
    expect(text).toContain('The person chose option 3: "Con hongos"');
    expect(text).not.toContain('left the decision');
  });

  it('is answered in the person’s own words, which the agent reads as none of its options', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    askWith(ctx, item.id, OPTIONS, 2);

    const answered = answerQuestion(
      ctx,
      { id: item.id, text: 'Pintado a mano', actor: you, channel: 'ui' },
      now,
    );

    expect(answered.answer).toMatchObject({ mode: 'text', text: 'Pintado a mano' });
    expect(itemNextText(ctx, getItem(ctx, item.id, now), 'kiln', now)).toContain(
      'The person answered in their own words: "Pintado a mano"',
    );
  });

  it('is left to the agent, which reads its own recommendation back', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    askWith(ctx, item.id, OPTIONS, 2);

    const answered = answerQuestion(
      ctx,
      { id: item.id, delegate: true, actor: you, channel: 'ui' },
      now,
    );

    expect(answered.answer).toMatchObject({ mode: 'delegated', text: 'delegated' });
    const after = getItem(ctx, item.id, now);
    expect(after.turn).toBe('agent');
    expect(itemNextText(ctx, after, 'kiln', now)).toContain(
      'left the decision to you: go with your recommendation, option 2 "Con musgo"',
    );
  });

  it('is left to an agent that recommended nothing, which reads that it decides', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    askWith(ctx, item.id, OPTIONS);

    answerQuestion(ctx, { id: item.id, delegate: true, actor: you, channel: 'ui' }, now);

    expect(itemNextText(ctx, getItem(ctx, item.id, now), 'kiln', now)).toContain(
      'left the decision to you (you recommended nothing): decide it yourself',
    );
  });

  it('keeps an option to one line: control characters and line breaks become a space', () => {
    const ctx = memoryContext();
    const item = working(ctx);

    const asked = askWith(ctx, item.id, ['Liso\n  - Con musgo', 'Con\u0007 hongos‮'], 1);

    expect(asked.question.options).toEqual(['Liso - Con musgo', 'Con hongos']);
    const text = itemNextText(ctx, getItem(ctx, item.id, now), 'kiln', now) ?? '';
    expect(text).toContain('Options: 1. Liso - Con musgo (recommended) · 2. Con hongos');
    expect(text).not.toContain('\u0007');
    expect(text).not.toContain('‮');
  });

  it('refuses an option that is only control characters', () => {
    expect(refusedWith(['a', '\u0007\n\t']).message).toContain('empty');
    expect(refusedWith(['Liso', 'Liso\n']).message).toContain('same');
  });

  it('records a chat answer that says an option, by its words or its number, as that option', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    const note = (text: string) =>
      noteChatAnswer(ctx, { id: item.id, text, actor: kiln, channel: 'cli' }, now).question.answer;

    askWith(ctx, item.id, OPTIONS);
    expect(note('Con musgo')).toMatchObject({
      mode: 'option',
      option: 2,
      text: 'Con musgo',
      via: 'kiln',
    });

    askWith(ctx, item.id, OPTIONS);
    expect(note('3')).toMatchObject({ mode: 'option', option: 3, text: 'Con hongos' });

    askWith(ctx, item.id, OPTIONS);
    expect(note('con musgo, pero más claro')).toMatchObject({ mode: 'text' });

    askWith(ctx, item.id, OPTIONS);
    expect(note('4')).toMatchObject({ mode: 'text', text: '4' });
  });

  it('refuses an option the question does not have, and keeps the question open', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    askWith(ctx, item.id, OPTIONS);

    const error = refusal(() =>
      answerQuestion(ctx, { id: item.id, option: 4, actor: you, channel: 'ui' }, now),
    );

    expect(error.message).toContain('no option 4');
    expect(askingItem(ctx.db, item.id)).toBeDefined();
    const none = refusal(() => {
      const plain = memoryContext();
      const other = working(plain);
      askWith(plain, other.id);
      answerQuestion(plain, { id: other.id, option: 1, actor: you, channel: 'ui' }, now);
    });
    expect(none.message).toContain('no option 1');
  });
});

// D-585b32 (real-n4-r1): the person tapped «drop CAM-2» on the agent's question, and it took a second
// «Drop it» (a card the assistant offered after the agent escalated) and two more rows in Your turn.
// An option the agent marks as dropping is the person's own act: their one tap drops the item.
describe('an option that drops the item', () => {
  const ask = (ctx: Context, id: string, extra: object = {}) =>
    askQuestion(
      ctx,
      {
        id,
        text: '¿Sigo con la tortuga?',
        options: ['Descártala', 'Sigue'],
        drops: [1],
        actor: kiln,
        channel: 'cli',
        ...extra,
      },
      now,
    );

  it('drops the item as the person with the tap, and leaves nothing more for them to answer', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    ask(ctx, item.id);

    answerQuestion(ctx, { id: item.id, option: 1, question: 1, actor: you, channel: 'ui' }, now);

    expect(getItem(ctx, item.id).state).toBe('dropped');
    const closed = selectEvents(ctx.db, item.id).findLast(({ type }) => type === 'transitioned');
    expect(closed).toMatchObject({ actor: you, data: { to: 'dropped', channel: 'ui' } });
    expect(askingItem(ctx.db, item.id)).toBeUndefined();
    // Nothing else of the person's turn is left for the desk: no card, no notice to dismiss.
    expect(selectPending(ctx.db).length).toBe(0);
  });

  // rc18 t05 F6: a Spanish desk read «Descartado: Dropped on the person's answer: …».
  it('says why it dropped in the project’s language', () => {
    const reasonIn = (lang: string) => {
      const ctx = memoryContext();
      insertProjectIdentity(ctx.db, { id: 'p-1', name: 'p' });
      updateProjectLang(ctx.db, lang);
      const item = working(ctx);
      ask(ctx, item.id);
      answerQuestion(ctx, { id: item.id, option: 1, question: 1, actor: you, channel: 'ui' }, now);
      const closed = selectEvents(ctx.db, item.id).findLast(({ type }) => type === 'transitioned');
      return closed?.data.reason;
    };

    expect(reasonIn('es')).toMatch(/^Descartado con la respuesta de la persona: /);
    expect(reasonIn('en')).toMatch(/^Dropped on the person's answer: /);
  });

  it('drops nothing when the person taps another option or leaves the decision to the agent', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    ask(ctx, item.id);
    answerQuestion(ctx, { id: item.id, option: 2, question: 1, actor: you, channel: 'ui' }, now);
    expect(getItem(ctx, item.id).state).not.toBe('dropped');

    ask(ctx, item.id);
    answerQuestion(
      ctx,
      { id: item.id, delegate: true, question: 2, actor: you, channel: 'ui' },
      now,
    );
    expect(getItem(ctx, item.id).state).not.toBe('dropped');
  });

  it('refuses a dropping option the question does not have', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    expect(refusal(() => ask(ctx, item.id, { drops: [3] })).message).toContain('--drop-option 3');
    expect(askingItem(ctx.db, item.id)).toBeUndefined();
  });

  it('asks a motive up front on a board that drops with one, and closes in it', () => {
    const ctx = memoryContext();
    publishAs(ctx, errores(), 'berr', now);
    const bug = createItem(
      ctx,
      { collection: 'Errores', title: 'Faro', fields: {}, actor: you, channel: 'ui' },
      now,
    );
    claimItem(ctx, { id: bug.id, actor: kiln }, now);
    const error = refusal(() => ask(ctx, bug.id));
    expect(error.message).toContain('--motive');
    expect(error.message).toContain('Duplicado');

    ask(ctx, bug.id, { motive: 'duplicado' });
    answerQuestion(ctx, { id: bug.id, option: 1, question: 1, actor: you, channel: 'ui' }, now);
    expect(getItem(ctx, bug.id).state).toBe('dropped__duplicate');
  });
});

// rc15 (u8, D-cc842f; rc14 D-7199ae): the person tapped «Dejarlo para después» on an agent's question
// and the item stayed held, «en camino», for as long as they looked: an agent sets an item aside
// only with the person's words, and a tap on its option was none it could use. An option the agent
// marks as for later is the person's own words: their tap sets the item aside, with nobody on it.
describe('an option that sets the item aside for later', () => {
  const ask = (ctx: Context, id: string, extra: object = {}) =>
    askQuestion(
      ctx,
      {
        id,
        text: '¿Sigo con la tortuga ahora?',
        options: ['Sigue', 'Dejarla para después'],
        later: [2],
        actor: kiln,
        channel: 'cli',
        ...extra,
      },
      now,
    );

  it('sets the item aside with the tap: released, nobody holds it, no agent is offered it', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    ask(ctx, item.id);

    answerQuestion(ctx, { id: item.id, option: 2, question: 1, actor: you, channel: 'ui' }, now);

    const shown = getItem(ctx, item.id);
    expect(shown.setAside).toMatchObject({ by: 'kiln' });
    expect(shown.lease).toBeNull();
    expect(shown.turn).toBe('agent');
    expect(setAsideOf(selectEvents(ctx.db, item.id))?.by).toBe('kiln');
    expect(offerableTo(ctx, 'scout', now)(shown)).toBe(false);
    // The tap is the person's answer and nothing is left for them to decide.
    expect(askingItem(ctx.db, item.id)).toBeUndefined();
    expect(selectPending(ctx.db).length).toBe(0);
  });

  it('sets nothing aside when the person taps another option or leaves the decision to the agent', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    ask(ctx, item.id);
    answerQuestion(ctx, { id: item.id, option: 1, question: 1, actor: you, channel: 'ui' }, now);
    expect(getItem(ctx, item.id).setAside).toBeUndefined();

    ask(ctx, item.id);
    answerQuestion(
      ctx,
      { id: item.id, delegate: true, question: 2, actor: you, channel: 'ui' },
      now,
    );
    expect(getItem(ctx, item.id).setAside).toBeUndefined();
  });

  it('refuses an option the question does not have, and one that also drops the item', () => {
    const ctx = memoryContext();
    const item = working(ctx);
    expect(refusal(() => ask(ctx, item.id, { later: [3] })).message).toContain('--later-option 3');
    expect(refusal(() => ask(ctx, item.id, { later: [2], drops: [2] })).message).toContain(
      'both drops it and sets it aside',
    );
    expect(askingItem(ctx.db, item.id)).toBeUndefined();
  });
});
