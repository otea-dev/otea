import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { answersFor, freeUnreadAnswers } from './answer-unread.ts';
import { declareAssistant } from './assistant.ts';
import { createItem } from './items.ts';
import { claimItem, releaseItem } from './leases.ts';
import { seeAgent } from './presence.ts';
import type { Project } from './project.ts';
import { answerQuestion, askQuestion } from './questions.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const ana = { kind: 'agent' as const, name: 'ana' };
const bea = { kind: 'agent' as const, name: 'bea' };
const sol = { kind: 'agent' as const, name: 'sol' };
const at = (mm: number) => Date.parse('2026-12-01T10:00:00.000Z') + mm * 60_000;

const board = () => {
  const def = creatures();
  def.name = 'Motor';
  def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};

// B19: what the desk says of who will read an answer is the judgement that decides who gets it,
// never whoever holds the item, and no name when none is known.
describe('whom the person’s answer is for, as the desk is told', () => {
  let project: Project;
  let clock = at(0);
  const now = () => new Date(clock).toISOString();
  let id: string;

  const call = (agent: string) => seeAgent(project.db, { agent, channel: 'cli', call: true }, now);
  const make = (title: string) =>
    createItem(project, { collection: 'Motor', title, fields: { fdesc: 'x' }, actor: you }, now).id;
  const ask = (actor = ana, on = id) => {
    askQuestion(project, { id: on, text: 'Scan all?', actor, channel: 'cli' }, now);
    call(actor.name);
  };
  const answer = (on = id) =>
    answerQuestion(project, { id: on, text: 'No', actor: you, channel: 'ui' }, now);
  const reader = (on = id) => answersFor(project, [on], now).get(on);

  beforeEach(() => {
    clock = at(0);
    const ctx = memoryContext();
    publishAs(ctx, board(), 'bmot', now);
    project = projectOf('/nowhere', ctx);
    declareAssistant(project.db, 'sol', now);
    id = make('Camera');
    claimItem(project, { id, actor: ana }, now);
    call('ana');
  });

  afterEach(() => project.db.close());

  it('the asker holds the item: the asker, while the question waits and once answered', () => {
    ask();
    expect(reader()).toEqual({ for: 'ana' });
    answer();
    expect(reader()).toEqual({ for: 'ana' });
  });

  it('nobody holds it and Otea keeps it for the asker: the asker', () => {
    ask();
    releaseItem(project, { id, actor: ana }, now);
    answer();
    expect(reader()).toEqual({ for: 'ana' });
  });

  it('the asker ran nothing and Otea freed the item: nobody known, then who takes it', () => {
    ask();
    clock = at(1);
    answer();
    for (let seconds = 0; seconds <= 90; seconds += 5) {
      clock = at(1) + seconds * 1000;
      freeUnreadAnswers(project, now);
    }
    expect(reader()).toEqual({ open: true, asked: 'ana' });

    claimItem(project, { id, actor: bea }, now);
    expect(reader()).toEqual({ for: 'bea' });
  });

  it('the asker’s session is gone: nobody is promised, before the answer or after', () => {
    ask();
    clock = at(60);
    expect(reader()).toEqual({ open: true, asked: 'ana' });
    answer();
    expect(reader()).toEqual({ open: true, asked: 'ana' });
  });

  it('the assistant asked on an item nobody holds: nobody in particular', () => {
    const free = make('Lights');
    ask(sol, free);
    expect(reader(free)).toEqual({ open: true });
    answer(free);
    expect(reader(free)).toEqual({ open: true });
  });

  it('the assistant asked for a holder: the holder, and nobody once it let the item go', () => {
    askQuestion(
      project,
      { id, text: 'Scan all?', actor: sol, channel: 'cli', provenAssistant: true },
      now,
    );
    expect(reader()).toEqual({ for: 'ana' });
    releaseItem(project, { id, actor: ana }, now);
    expect(reader()).toEqual({ open: true });
    answer();
    expect(reader()).toEqual({ open: true });
  });

  it('says nothing once the asker read it and handed the item on', () => {
    ask();
    answer();
    clock = at(1);
    releaseItem(project, { id, actor: ana }, now);
    claimItem(project, { id, actor: ana }, now);
    expect(reader()).toBeUndefined();
  });
});
