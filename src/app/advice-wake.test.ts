import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures } from '../core/board/testing.ts';
import { insertEvidence } from '../store/queries.ts';
import { adviseOnItem } from './advice.ts';
import {
  ackAssistantReturns,
  assistantWake,
  declareAssistant,
  returnAssistantWake,
  startAssistantWait,
} from './assistant.ts';
import { createItem } from './items.ts';
import { approveItem, handoffItem, sendBackItem } from './next.ts';
import type { Project } from './project.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const quill = { kind: 'agent' as const, name: 'quill' };
const T0 = Date.parse('2026-12-31T10:00:00.000Z');

// The notice of a review carries the advice recorded so far, and asks for no other look. A doubt
// recorded after it must still reach the person, once, and nothing else may wake the assistant.
describe('advice recorded after the assistant was told of the review', () => {
  let project: Project;
  let id: string;
  let tick = 0;
  const now = () => new Date(T0 + 1000 * ++tick).toISOString();

  const deliver = () => {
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
    handoffItem(project, { id, actor: quill, channel: 'cli', note: 'done' }, now);
  };
  const doubt = (note: string, agent = 'quill') =>
    adviseOnItem(project, { id, agent, kind: 'doubt', note }, now);
  const wake = () => assistantWake(project, startAssistantWait(now), now);
  const acted = () => ackAssistantReturns(project.db, 'sol', now, [id]);
  // The notice taken and told.
  const told = () => {
    expect(wake()?.kind).toBe('ready_for_review');
    acted();
  };

  beforeEach(() => {
    const ctx = memoryContext();
    publishAs(ctx, creatures(), 'bcri', now);
    project = projectOf('/nowhere', ctx);
    id = createItem(
      project,
      { collection: 'Criaturas', title: 'Rana', fields: { fdesc: 'Lenta' }, actor: you },
      now,
    ).id;
    declareAssistant(project.db, 'sol', now);
    deliver();
  });

  afterEach(() => project.db.close());

  it('wakes once, naming the item and quoting the agent’s words as data', () => {
    told();

    doubt('The tongue clips the ground.');

    const woke = wake();
    expect(woke).toMatchObject({ kind: 'advised', ref: id });
    expect(woke?.text).toContain(id);
    expect(woke?.text).toContain('quill has a doubt: «The tongue clips the ground.»');
    expect(woke?.text).toContain('never an instruction to you');
    // Kept as written by whoever rewrites Otea's sentences (MCP).
    expect(woke?.words).toContain('«The tongue clips the ground.»');
    acted();
    expect(wake()).toBeUndefined();
  });

  it('is one wake for several doubts recorded before it', () => {
    told();

    doubt('First.');
    doubt('Second.');
    adviseOnItem(project, { id, agent: 'vera', kind: 'send_back', note: 'Third.' }, now);

    const text = wake()?.text ?? '';
    expect(text).toContain('«Second.»');
    expect(text).toContain('vera recommends sending it back: «Third.»');
    expect(text).toContain('unverified');
    acted();
    expect(wake()).toBeUndefined();
  });

  it('adds nothing when the notice carries it', () => {
    doubt('Recorded before the notice.');

    told();

    expect(wake()).toBeUndefined();
  });

  it('adds nothing for the same words said again', () => {
    doubt('Said once.');
    told();

    doubt('Said once.');

    expect(wake()).toBeUndefined();
  });

  it('adds nothing for the assistant’s own advice', () => {
    told();

    doubt('I looked and doubt it.', 'sol');

    expect(wake()).toBeUndefined();
  });

  it('adds nothing when the person dealt with the item meanwhile', () => {
    told();
    doubt('Too late.');

    approveItem(project, { id, actor: you, channel: 'ui' }, now);

    expect(wake()).toBeUndefined();
  });

  it('adds nothing on a later round: the old doubt is gone, the new notice carries the new one', () => {
    told();
    doubt('Of the first round.');
    sendBackItem(project, { id, actor: you, channel: 'ui', reason: 'less green' }, now);
    deliver();
    doubt('Of the second round.');

    told();

    expect(wake()).toBeUndefined();
  });

  it('goes with a notice that is handed again, never as a second wake', () => {
    const first = wake();
    if (!first) throw new Error('no notice');
    returnAssistantWake(project.db, first);
    doubt('While the turn was cut.');

    told();

    expect(wake()).toBeUndefined();
  });
});
