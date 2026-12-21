import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { creatures, step } from '../core/board/testing.ts';
import { noteDelivered } from './answer-unread.ts';
import {
  type AssistantWake,
  assistantWake,
  declareAssistant,
  startAssistantWait,
} from './assistant.ts';
import { createItem, getItem, updateItem } from './items.ts';
import { claimItem } from './leases.ts';
import { renewLeases, seeAgent } from './presence.ts';
import type { Project } from './project.ts';
import { answerQuestion, answerWaiting, askQuestion } from './questions.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'human' };
const ana = { kind: 'agent' as const, name: 'ana' };
const MIN = 60_000;
const at = (mm: number, ss = 0) => Date.parse('2026-12-01T10:00:00.000Z') + (mm * 60 + ss) * 1000;

const board = () => {
  const def = creatures();
  def.name = 'Motor';
  def.steps = [step('sdo', 'Hacer'), step('sland', 'Integrar', { reviewer: 'none' })];
  def.form = [{ ref: 'fdesc', required: true }];
  return def;
};

// What Otea says when it gave an item back for an answer nobody read is what it knows: never that
// the agent did not read it, which is false when the answer was delivered and unknown when it was
// given before Otea watched.
describe('what is said of an answer nobody read', () => {
  let project: Project;
  let clock = at(0);
  const now = () => new Date(clock).toISOString();
  let id: string;

  beforeEach(() => {
    clock = at(0);
    const ctx = memoryContext();
    publishAs(ctx, board(), 'bmot', now);
    project = projectOf('/nowhere', ctx);
    declareAssistant(project.db, 'sol', now);
    id = createItem(
      project,
      { collection: 'Motor', title: 'Camera', fields: { fdesc: 'x' }, actor: you },
      now,
    ).id;
    claimItem(project, { id, actor: ana }, now);
    seeAgent(project.db, { agent: 'ana', channel: 'cli', call: true }, now);
    clock = at(1);
    askQuestion(
      project,
      { id, text: 'Scan?', options: ['Yes', 'No'], actor: ana, channel: 'cli' },
      now,
    );
    clock = at(1, 20);
    answerQuestion(project, { id, option: 1, actor: you, channel: 'ui' }, now);
  });

  afterEach(() => project.db.close());

  // The assistant's wait, looked at for `ms`; its first wake of unread answers. A look of its wake
  // costs about a millisecond (several times that on a CI runner), so a stretch of tens of minutes is
  // looked at every 20 s, still inside `LOOK_GAP_MS` (30 s) of the last: the observed time is the same.
  const LONG_LOOK = 20_000;
  const wakeAfter = (ms: number): AssistantWake | undefined => {
    const wait = startAssistantWait(() => new Date(clock - 1000).toISOString());
    const every = ms >= 10 * MIN ? LONG_LOOK : 5000;
    for (const end = clock + ms; clock <= end; clock += every) {
      if (getItem(project, id, now).lease?.holder === 'ana') renewLeases(project.db, 'ana', now);
      const wake = assistantWake(project, wait, now, () => true);
      if (wake?.kind === 'unheard') return wake;
    }
    return undefined;
  };

  const refusal = () => {
    try {
      updateItem(project, { id, actor: ana, fields: { fdesc: 'y' } }, now);
    } catch (error) {
      return (error as Error).message;
    }
    return '';
  };

  const said = (wake: AssistantWake | undefined) => ({
    wake: wake?.text ?? '',
    refused: refusal(),
    waiting: answerWaiting(project, 'ana', now)?.text ?? '',
  });

  it('in the minute after the answer: it ran no command', () => {
    const { wake, refused, waiting } = said(wakeAfter(3 * MIN));

    expect(wake).toContain('ana ran no command in the minute after the answer');
    expect(refused).toContain('you ran no command in the minute after the answer');
    expect(waiting).toContain('you ran no command in the minute after the answer');
    expect(wake + refused + waiting).not.toMatch(/did not read|saw no command/);
  });

  it('after a wait delivered the answer: it gave no sign for 35 minutes after it reached it', () => {
    noteDelivered(project, 'ana', id, now);

    const { wake, refused, waiting } = said(wakeAfter(40 * MIN));

    expect(wake).toContain('ana gave no sign for 35 minutes after the answer reached it');
    expect(refused).toContain('you gave no sign for 35 minutes after the answer reached you');
    expect(waiting).toContain('you gave no sign for 35 minutes after the answer reached you');
    expect(wake + refused + waiting).not.toMatch(/did not read|saw no command/);
  });

  it('for an answer given before Otea watched it: only that there was no sign for 35 minutes', () => {
    project.db.exec('DELETE FROM answer_watch');
    for (const end = clock + 5 * MIN; clock < end; clock += LONG_LOOK)
      renewLeases(project.db, 'ana', now);

    const { wake, refused, waiting } = said(wakeAfter(40 * MIN));

    expect(wake).toContain('there was no sign of ana for 35 minutes');
    expect(refused).toContain('there was no sign of you for 35 minutes');
    expect(waiting).toContain('there was no sign of you for 35 minutes');
    expect(wake + refused + waiting).not.toMatch(/did not read|saw no command/);
  });
});
