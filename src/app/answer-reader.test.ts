import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { answersFor, freeUnreadAnswers } from './answer-unread.ts';
import { declareAssistant } from './assistant.ts';
import { createItem, requireItem } from './items.ts';
import { takeItem } from './lease-take.ts';
import { claimItem, heartbeatItem, releaseItem } from './leases.ts';
import { liveBoards } from './next.ts';
import { seeAgent, waitBeat } from './presence.ts';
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
  const reader = (on = id) =>
    answersFor(project, [requireItem(project.db, on)], liveBoards(project), now).get(on);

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
    expect(reader()).toEqual({ for: 'bea', held: true });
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

  // A claim is refused while a question waits, so the other lease is written as it is stored.
  it('another agent holds it while the question waits: that one, not the asker', () => {
    ask();
    releaseItem(project, { id, actor: ana }, now);
    takeItem(project.db, requireItem(project.db, id), bea, now());
    call('bea');
    expect(reader()).toEqual({ for: 'bea', held: true });
  });

  // A long command makes no otea call: past the listening window the holder is quiet, its lease
  // is live, and nobody else may take the item.
  it('the asker holds it and is quiet: still the asker, waiting and answered', () => {
    ask();
    clock = at(3);
    expect(reader()).toEqual({ for: 'ana' });
    answer();
    expect(reader()).toEqual({ for: 'ana' });
  });

  it('the assistant asked for a holder at a long step it announced: the holder', () => {
    heartbeatItem(project, { id, actor: ana, ttlMs: 3_600_000, doing: 'build' }, now);
    askQuestion(
      project,
      { id, text: 'Scan all?', actor: sol, channel: 'cli', provenAssistant: true },
      now,
    );
    clock = at(20);
    // Otea does not take it for the answer while the step it announced stands.
    expect(reader()).toEqual({ for: 'ana', held: true });
    answer();
    expect(reader()).toEqual({ for: 'ana', held: true });
  });

  it('a holder whose session ended is promised nothing, live lease or not', () => {
    ask();
    waitBeat(project.db, { agent: 'ana', channel: 'cli', waiter: 999_999_999 }, now).run();
    clock = at(3);
    expect(reader()).toEqual({ open: true, asked: 'ana' });
    answer();
    expect(reader()).toEqual({ open: true, asked: 'ana' });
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
