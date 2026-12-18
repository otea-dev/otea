import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decisionLines, decisionsOf } from '../core/board/questions.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { attachEvidence } from './evidence.ts';
import { createItem, getItem, requireItem, updateItem } from './items.ts';
import { claimItem, releaseItem } from './leases.ts';
import { approveItem, handoffItem, itemNextText, nextFor } from './next.ts';
import type { Project } from './project.ts';
import { answerQuestion, askQuestion } from './questions.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
const other = { kind: 'agent' as const, name: 'otro' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 2, 9, 0, tick++)).toISOString();

// Field report 2, point 4: on Decisiones the person had to type the choice in a free field («Lo que
// decidí»). The agent now asks them to decide with the options it wrote (the question cards that
// `otea ask --option` already renders on the desk and the phone): they tap one or write their own
// answer, and the decision is the answer recorded on the item, as they gave it.
describe('the Decisiones board asks the person to decide', () => {
  let root: string;
  let project: Project;
  let id: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'otea-decisions-'));
    const ctx = memoryContext();
    const def = instantiate(requireTemplate('decisions'), 'es', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bdec', now);
    project = projectOf(root, ctx);
    id = createItem(
      project,
      { collection: def.name, title: 'Plugins', fields: { fq: '¿Con el núcleo?' }, actor: you },
      now,
    ).id;
    claimItem(project, { id, actor: quill }, now);
  });

  afterEach(() => {
    project.db.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  });

  const board = () => {
    const def = instantiate(requireTemplate('decisions'), 'es', {}, undefined, { keep: true });
    return def;
  };
  const ask = () =>
    askQuestion(
      project,
      {
        id,
        actor: quill,
        channel: 'cli',
        text: '¿Cómo se versionan los plugins?',
        options: ['Con el núcleo', 'Aparte'],
        recommended: 1,
      },
      now,
    );
  const researched = () =>
    updateItem(
      project,
      { id, fields: { ffind: 'x', fsrc: 'https://a.b', fopts: 'A, B' }, actor: quill },
      now,
    );
  const file = (name: string, content: string) => {
    const path = join(root, name);
    writeFileSync(path, content);
    return path;
  };

  it('has no step for the person to type the choice in, nor a free field of theirs', () => {
    const def = board();

    expect(def.steps.map(({ name }) => name)).toEqual(['Investigar', 'Registrar']);
    expect(Object.values(def.parts).map(({ name }) => name)).not.toContain('Lo que decidí');
    // Nor a field an agent could type a «decision» into: what is shown as decided is the answer.
    expect(Object.keys(def.parts)).not.toContain('fdecided');
    expect(Object.values(def.parts).map(({ name }) => name)).not.toContain('Decisión');
  });

  it('tells the agent how to ask, with its options, before it hands off', () => {
    const before = board().steps[0]?.instructions.before ?? '';

    expect(before).toContain('otea ask <id>');
    expect(before).toContain('--option');
    expect(before).toContain('--recommend');
  });

  it('records their tap as the decision, readable by the next agent, and the item goes on to Registrar and Hecho', () => {
    ask();

    const answered = answerQuestion(project, { id, actor: you, channel: 'ui', option: 2 }, now);

    expect(answered.answer).toMatchObject({ mode: 'option', option: 2, text: 'Aparte' });
    const events = getItem(project, id).events.filter(({ type }) => type === 'question_answered');
    expect(events.map(({ actor }) => actor)).toEqual([you]);
    expect(events[0]?.data).toMatchObject({ mode: 'option', option: 2, text: 'Aparte' });

    researched();
    handoffItem(project, { id, actor: quill, channel: 'cli' }, now);
    expect(getItem(project, id).state).not.toBe('sdig');

    // Registrar: no ADRs in the repository, the text is attached as the file of ADR. The decision is
    // not typed by anyone: the page reads it from the person's answer.
    claimItem(project, { id, actor: quill }, now);
    attachEvidence(
      project,
      {
        id,
        path: file('adr.md', '# ADR\nLos plugins van aparte.'),
        module: 'eadr',
        actor: quill,
        channel: 'cli',
      },
      now,
    );
    handoffItem(project, { id, actor: quill, channel: 'cli' }, now);
    approveItem(project, { id, actor: you, channel: 'ui' }, now);

    const done = getItem(project, id);
    expect(done.state).toBe('done');
    // The finished item shows the decision as the person gave it, attributed to them.
    expect(decisionsOf(done.events)).toEqual([
      expect.objectContaining({
        text: '¿Cómo se versionan los plugins?',
        answer: expect.objectContaining({ text: 'Aparte', by: you.name, byKind: 'human' }),
      }),
    ]);
    expect(decisionLines(done.events).join('\n')).toContain('chose option 2, Aparte');
  });

  it('gives a new agent the answer that already exists, so it never asks again', () => {
    ask();
    answerQuestion(project, { id, actor: you, channel: 'ui', option: 1 }, now);

    // quill left; another agent takes the step over.
    releaseItem(project, { id, actor: quill }, now);
    const text = nextFor(project, other.name, {}, now).text;
    expect(itemNextText(project, requireItem(project.db, id), other.name, now) ?? text).toContain(
      'Con el núcleo',
    );

    expect(text).toContain('Con el núcleo');
    const take = board().steps[0]?.instructions.take ?? '';
    expect(take).toContain('no vuelvas a preguntar');
  });

  it('records their own words when they pick none of the options', () => {
    ask();

    const answered = answerQuestion(
      project,
      { id, actor: you, channel: 'ui', text: 'Ninguna: usa una tercera' },
      now,
    );

    expect(answered.answer).toMatchObject({ mode: 'text', text: 'Ninguna: usa una tercera' });
  });

  it('leaves a board made before it as it was: the template is copied when a board is made', () => {
    // A board of the earlier shape, with its Decidir step, stays as published.
    const old = board();
    old.name = 'Decisiones viejas';
    const decide = {
      ...old.steps[0],
      id: 'sold',
      name: 'Decidir',
      doer: 'you' as const,
      ways: ['sdig'],
    };
    old.steps = [old.steps[0], decide, old.steps[1]] as typeof old.steps;
    publishAs(project, old, 'bold', now);

    expect(board().steps.map(({ name }) => name)).toEqual(['Investigar', 'Registrar']);
    const kept = createItem(
      project,
      { collection: 'Decisiones viejas', title: 'Vieja', fields: { fq: 'q' }, actor: you },
      now,
    );
    expect(getItem(project, kept.id).collection).toBe('Decisiones viejas');
  });
});
