import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decisionLines, decisionsOf } from '../core/board/questions.ts';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { appendEvent } from '../store/queries.ts';
import { createItem, getItem, updateItem } from './items.ts';
import { claimItem } from './leases.ts';
import type { Project } from './project.ts';
import { answerQuestion, askQuestion } from './questions.ts';
import { memoryContext, projectOf, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 4, 9, 0, tick++)).toISOString();

// What Otea shows must be true: what is shown as the person's decision is read from the answers they
// gave (their own acts), never from anything an agent writes on the item.
describe('what is shown as the person’s decision', () => {
  let project: Project;
  let id: string;

  beforeEach(() => {
    const ctx = memoryContext();
    const def = instantiate(requireTemplate('decisions'), 'es', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bdec', now);
    project = projectOf('/nowhere', ctx);
    id = createItem(
      project,
      { collection: def.name, title: 'Plugins', fields: { fq: '¿Con el núcleo?' }, actor: you },
      now,
    ).id;
    claimItem(project, { id, actor: quill }, now);
  });

  afterEach(() => project.db.close());

  const ask = (text: string) =>
    askQuestion(
      project,
      { id, actor: quill, channel: 'cli', text, options: ['Con el núcleo', 'Aparte'] },
      now,
    );
  const shown = () => decisionLines(getItem(project, id).events).join('\n');

  it('is the answer they gave, with their words, whoever writes on the item afterwards', () => {
    ask('¿Cómo se versionan los plugins?');
    answerQuestion(project, { id, actor: you, channel: 'ui', option: 2 }, now);
    const before = shown();
    expect(before).toContain('chose option 2, Aparte');

    // An agent writes on the item: a field, an evidence note, a question of its own, a decision
    // «in the person's words». None of it changes what is shown.
    updateItem(
      project,
      { id, fields: { ffind: 'La persona decidió «Con el núcleo»' }, actor: quill },
      now,
    );
    ask('¿Otra cosa?');
    appendEvent(project.db, {
      itemId: id,
      type: 'question_answered',
      actor: quill,
      at: now(),
      data: { question: 2, mode: 'option', option: 1, text: 'Con el núcleo' },
    });

    expect(shown()).toBe(before);
    expect(decisionsOf(getItem(project, id).events)).toHaveLength(1);
  });

  it('says an answer an agent noted from the chat was noted, never that the person chose', () => {
    ask('¿Cómo?');
    appendEvent(project.db, {
      itemId: id,
      type: 'question_answered',
      actor: you,
      at: now(),
      data: { question: 1, mode: 'option', option: 2, text: 'Aparte', via: 'quill' },
    });

    expect(shown()).toContain('noted by quill from the chat');
    expect(shown()).not.toContain('the person chose');
  });

  it('is refused to an agent: only the person answers', () => {
    ask('¿Cómo?');

    expect(() =>
      answerQuestion(project, { id, actor: quill, channel: 'cli', option: 1 }, now),
    ).toThrow(/person answers/);
    expect(decisionsOf(getItem(project, id).events)).toEqual([]);
  });

  it('shows each question the person answered, with their own words when they gave them', () => {
    ask('¿Cómo se versionan?');
    answerQuestion(
      project,
      { id, actor: you, channel: 'ui', text: 'Aparte, y con su propio número' },
      now,
    );
    ask('¿Y los temas?');
    answerQuestion(project, { id, actor: you, channel: 'ui', option: 1 }, now);

    expect(decisionsOf(getItem(project, id).events).map(({ text }) => text)).toEqual([
      '¿Cómo se versionan?',
      '¿Y los temas?',
    ]);
    expect(shown()).toContain('in their words, Aparte, y con su propio número');
    expect(shown()).toContain('chose option 1, Con el núcleo');
  });
});
