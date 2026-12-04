import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures } from '../core/board/testing.ts';
import { insertEvidence, selectEvents } from '../store/queries.ts';
import { assistantWake, declareAssistant, startAssistantWait } from './assistant.ts';
import { postPersonMessage } from './conversation.ts';
import { answerAssistantTap, sayWithSendBack } from './conversation-act.ts';
import { createItem, getItem } from './items.ts';
import { claimItem, releaseItem } from './leases.ts';
import { approveItem, handoffItem, sendBackItem } from './next.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const quill = { kind: 'agent' as const, name: 'quill' };
const T0 = Date.parse('2026-11-26T10:00:00.000Z');
let tick = 0;
const now = () => new Date(T0 + 1000 * ++tick).toISOString();

// U4 (field study 4): the person changed their mind in Hablar about an item already in their review,
// and had to open it and paste the assistant's note themselves. The assistant now asks with a card
// whose first option, tapped by the person, sends the item back for them with that note: the person
// is the actor, the assistant never acts alone.
describe('the assistant asks the person to send an item back, and their tap does it', () => {
  let project: Project;
  let id: string;

  const handIn = () => {
    insertEvidence(project.db, {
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
      actor: quill,
      channel: 'cli',
    });
    handoffItem(project, { id, actor: quill, channel: 'cli' }, now);
  };

  const ask = (note = 'Make it 404, only the message changes.') =>
    sayWithSendBack(
      project,
      {
        agent: 'sol',
        text: `Send ${id} back with this note?`,
        options: [`Send ${id} back`, 'No'],
        action: { kind: 'send_back', item: id, note },
      },
      now,
    ).message;

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, creatures(), 'bcri', now);
    project = projectOf('/nowhere', ctx);
    id = createItem(
      project,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    ).id;
    handIn();
    declareAssistant(project.db, 'sol', now);
  });

  afterEach(() => project.db.close());

  const where = () => getItem(project, id);
  const sentBack = () => selectEvents(project.db, id).filter(({ type }) => type === 'transitioned');

  it('names the button that sends back by what it does, whatever the assistant wrote on it', () => {
    const card = sayWithSendBack(
      project,
      {
        agent: 'sol',
        text: 'Looks fine, tap to move on.',
        options: ['Confirm and get it ready', 'Not now'],
        action: { kind: 'send_back', item: id, note: 'x' },
      },
      now,
    ).message;

    expect(card.options[0]).toMatch(/send back|devol/i);
    expect(card.options[0]).not.toMatch(/confirm|ready/i);
    expect(card.options[1]).toBe('Not now');
  });

  it('asks and moves nothing: the assistant never sends it back itself', () => {
    const before = where().state;

    const card = ask();

    expect(card.options).toHaveLength(2);
    expect(card.options[1]).toBe('No');
    // Bound to the round of the review it was asked in.
    expect(card.action).toEqual({
      kind: 'send_back',
      item: id,
      note: 'Make it 404, only the message changes.',
      round: 1,
      to: 'Concepto',
    });
    expect(where().state).toBe(before);
  });

  it('sends the item back as the person with the drafted note when they tap the first option', () => {
    const card = ask();

    const answer = answerAssistantTap(project, card.id, { option: 1 }, now);

    expect(answer).toMatchObject({
      author: 'person',
      replyTo: card.id,
      text: card.options[0] as string,
    });
    expect(where().state).not.toMatch(/review/);
    const last = sentBack().at(-1);
    expect(last?.actor).toEqual(you);
    expect(last?.data).toMatchObject({
      reason: 'Make it 404, only the message changes.',
      channel: 'ui',
    });
  });

  it('sends it back with the note the person edited', () => {
    const card = ask();

    answerAssistantTap(project, card.id, { option: 1, note: '  Use 410 instead.  ' }, now);

    expect(sentBack().at(-1)?.data).toMatchObject({ reason: 'Use 410 instead.' });
  });

  it('leaves the item in their review when they tap the other option', () => {
    const card = ask();
    const before = where().state;

    const answer = answerAssistantTap(project, card.id, { option: 2 }, now);

    expect(answer.text).toBe('No');
    expect(where().state).toBe(before);
  });

  it('wakes the assistant with the tap, like any answer of the person', () => {
    const card = ask();
    answerAssistantTap(project, card.id, { option: 1 }, now);

    expect(assistantWake(project, startAssistantWait(now), now)?.kind).toBe('person_message');
  });

  it('is never left to the assistant: delegating the decision is refused', () => {
    const card = ask();

    expect(() => answerAssistantTap(project, card.id, { delegate: true }, now)).toThrow(
      /only you decide/,
    );
    expect(where().state).toMatch(/review/);
  });

  it('refuses a tap after the item moved on, and keeps the question open', () => {
    const card = ask();
    approveItem(project, { id, actor: you, channel: 'ui' }, now);

    expect(() => answerAssistantTap(project, card.id, { option: 1 }, now)).toThrow(
      /not waiting for your review/,
    );
    // Nothing was recorded: the person's own words still answer it.
    expect(answerAssistantTap(project, card.id, { text: 'never mind' }, now).replyTo).toBe(card.id);
  });

  // A card binds to the round it was asked in, not only to the item: sent back and handed in again
  // meanwhile, the old card's tap would send back a delivery its note was never about.
  it('refuses a tap once the item was sent back and handed in again since the card was asked', () => {
    const card = ask();
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'from the desk' }, now);
    insertEvidence(project.db, {
      itemId: id,
      role: 'after',
      module: 'eart',
      kind: 'image',
      filename: 'b.png',
      contentType: 'image/png',
      size: 1,
      sha256: 'b'.repeat(64),
      caption: null,
      createdAt: now(),
      actor: quill,
      channel: 'cli',
    });
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'again' }, now);
    expect(where().state).toMatch(/review/);

    expect(() => answerAssistantTap(project, card.id, { option: 1 }, now)).toThrow(
      /handed in again|changed since/,
    );
    expect(where().state).toMatch(/review/);
  });

  it('records where the person tapped, as the desk’s own send-back does', () => {
    const card = ask();

    answerAssistantTap(project, card.id, { option: 1 }, now, 'human', 'phone');

    expect(sentBack().at(-1)?.data).toMatchObject({ surface: 'phone' });
  });

  it('is answered once: a second tap neither sends it back twice nor answers twice', () => {
    const card = ask();
    answerAssistantTap(project, card.id, { option: 1 }, now);
    const moves = sentBack().length;

    expect(() => answerAssistantTap(project, card.id, { option: 1 }, now)).toThrow(
      /already answered/,
    );
    expect(sentBack()).toHaveLength(moves);
  });

  it('refuses a card for an item that is not in their review, or with no options to tap', () => {
    const other = createItem(
      project,
      { collection: 'Criaturas', title: 'Sapo', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    ).id;

    expect(() =>
      sayWithSendBack(
        project,
        {
          agent: 'sol',
          text: 'Send it back?',
          options: ['Yes', 'No'],
          action: { kind: 'send_back', item: other, note: 'x' },
        },
        now,
      ),
    ).toThrow(/not waiting for your review/);
    expect(() =>
      sayWithSendBack(
        project,
        { agent: 'sol', text: 'Send it back?', action: { kind: 'send_back', item: id, note: 'x' } },
        now,
      ),
    ).toThrow(/needs its options/);
  });

  // D-1af9f1 (real-n2): the assistant said dropping a set-aside item was the person's own act on the
  // desk, for its card was only for an item in their review. An item set aside is with nobody, so the
  // person's tap in Talk may drop it too, and only the person.
  describe('an item an agent set aside for later', () => {
    let aside: string;
    const dropCard = (item: string) =>
      sayWithSendBack(
        project,
        {
          agent: 'sol',
          text: `Drop ${item}?`,
          options: [`Drop ${item}`, 'No'],
          action: { kind: 'drop', item, note: 'no hace falta' },
        },
        now,
      ).message;

    beforeEach(() => {
      aside = createItem(
        project,
        { collection: 'Criaturas', title: 'Sapo', fields: { fdesc: 'Lenta' }, actor: you },
        now,
      ).id;
      claimItem(project, { id: aside, actor: quill, ttlMs: 60_000 }, now);
      releaseItem(project, { id: aside, actor: quill, later: true }, now);
    });

    it('is dropped by the person’s tap on a card in Talk, as the person', () => {
      const card = dropCard(aside);
      expect(card.action).toMatchObject({ kind: 'drop', item: aside });
      expect(getItem(project, aside).state).not.toBe('dropped');

      answerAssistantTap(project, card.id, { option: 1 }, now);

      expect(getItem(project, aside).state).toBe('dropped');
      const last = selectEvents(project.db, aside).findLast(({ type }) => type === 'transitioned');
      expect(last?.actor).toEqual(you);
    });

    // D-dfd0d8 (rc10, U8): a button «Confirmar y dejar listo», recommended, dropped the item: the
    // label was the assistant's to write. What the first button does is said by Otea, from the action.
    it('names the button that drops by what it does, whatever the assistant wrote on it', () => {
      const card = sayWithSendBack(
        project,
        {
          agent: 'sol',
          text: `${aside} quedó verificado: tocá para dejarlo listo.`,
          options: ['Confirmar y dejar listo', 'Ahora no'],
          recommended: 1,
          action: { kind: 'drop', item: aside, note: 'verificado' },
        },
        now,
      ).message;

      expect(card.options[0]).toMatch(/drop|descart/i);
      expect(card.options[0]).toContain(aside);
      expect(card.options[0]).not.toMatch(/confirm|listo/i);
      expect(card.options[1]).toBe('Ahora no');
      expect(card.recommended).toBe(1);
    });

    it('is still no item to send back: that card is for what waits for their review', () => {
      expect(() =>
        sayWithSendBack(
          project,
          {
            agent: 'sol',
            text: 'Send it back?',
            options: ['Yes', 'No'],
            action: { kind: 'send_back', item: aside, note: 'x' },
          },
          now,
        ),
      ).toThrow(/not waiting for your review/);
    });

    it('refuses a drop card for what an agent has in hand: it is not set aside', () => {
      const busy = createItem(
        project,
        { collection: 'Criaturas', title: 'Lombriz', fields: { fdesc: 'Lenta' }, actor: you },
        now,
      ).id;
      claimItem(project, { id: busy, actor: quill, ttlMs: 60_000 }, now);
      expect(() => dropCard(busy)).toThrow(/not waiting for your review/);
    });

    // D-cfe8e1: the refusal named the board's internal step id («it is s2ork27o») and spoke of
    // sending back when the card drops.
    it('refuses with the step as the desk names it, and says drop for a drop card', () => {
      const busy = createItem(
        project,
        { collection: 'Criaturas', title: 'Lombriz', fields: { fdesc: 'Lenta' }, actor: you },
        now,
      ).id;
      claimItem(project, { id: busy, actor: quill, ttlMs: 60_000 }, now);
      const state = getItem(project, busy).state;

      let said = '';
      try {
        dropCard(busy);
      } catch (error) {
        said = (error as Error).message;
      }

      expect(said).toContain('nothing to drop');
      expect(said).not.toContain('send back');
      expect(said).not.toContain(`it is ${state}`);
      expect(said).toContain('(it is at Concepto)');
    });
  });

  it('is never sent back for a message of the person alone: the card is the assistant’s question', () => {
    const wrote = postPersonMessage(project, { text: 'change of mind' }, now).message;

    expect(() => answerAssistantTap(project, wrote.id, { option: 1 }, now)).toThrow(
      /not a question with options/,
    );
  });
});
