import { describe, expect, it } from 'vitest';
import { instantiate, requireTemplate } from '../core/board/templates.ts';
import { createItem, getItem, updateItem } from './items.ts';
import { claimItem } from './leases.ts';
import { handoffItem, liveBoardOf } from './next.ts';
import { answerQuestion, askQuestion } from './questions.ts';
import { memoryContext, publishAs } from './testing.ts';

const you = { kind: 'human' as const, name: 'fede' };
const quill = { kind: 'agent' as const, name: 'quill' };
let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 2, 9, 0, tick++)).toISOString();

// Field report 2, point 4: on Decisiones the person had to type the choice in a free field («Lo que
// decidí»). The agent now asks them to decide with the options it wrote (the question cards that
// `otea ask --option` already renders on the desk and the phone): they tap one or write their own
// answer, and the decision is the answer recorded on the item, as they gave it.
describe('the Decisiones board asks the person to decide', () => {
  const setup = () => {
    const ctx = memoryContext();
    const def = instantiate(requireTemplate('decisions'), 'es', {}, undefined, { keep: true });
    publishAs(ctx, def, 'bdec', now);
    const { id } = createItem(
      ctx,
      { collection: def.name, title: 'Plugins', fields: { fq: '¿Con el núcleo?' }, actor: you },
      now,
    );
    claimItem(ctx, { id, actor: quill }, now);
    return { ctx, def, id };
  };

  it('has no free field for the choice, nor a step for the person to type it in', () => {
    const { def } = setup();

    expect(def.steps.map(({ name }) => name)).toEqual(['Investigar', 'Registrar']);
    expect(Object.values(def.parts).map(({ name }) => name)).not.toContain('Lo que decidí');
  });

  it('tells the agent how to ask, with its options, before it hands off', () => {
    const { def } = setup();
    const investigate = def.steps[0];

    expect(investigate?.instructions.before).toContain('otea ask <id>');
    expect(investigate?.instructions.before).toContain('--option');
    expect(investigate?.instructions.before).toContain('--recommend');
  });

  it('records their tap as the decision on the item, and the next step reads it', () => {
    const { ctx, id } = setup();
    askQuestion(
      ctx,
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

    const answered = answerQuestion(ctx, { id, actor: you, channel: 'ui', option: 2 }, now);

    expect(answered.answer).toMatchObject({ mode: 'option', option: 2, text: 'Aparte' });
    // The decision stays on the item as the person's own answer, in its events.
    const events = getItem(ctx, id).events.filter(({ type }) => type === 'question_answered');
    expect(events.map(({ actor }) => actor)).toEqual([you]);
    expect(events[0]?.data).toMatchObject({ mode: 'option', option: 2, text: 'Aparte' });
    // And the agent hands off to the record, the person's answer being what it records.
    expect(liveBoardOf(ctx, getItem(ctx, id).collection)).toBeDefined();
    updateItem(
      ctx,
      { id, fields: { ffind: 'x', fsrc: 'https://a.b', fopts: 'A, B' }, actor: quill },
      now,
    );
    const back = handoffItem(ctx, { id, actor: quill, channel: 'cli' }, now);
    expect(getItem(ctx, id).state).toBe(back.item.state);
    expect(back.item.state).not.toBe('sdig__do');
  });

  it('records their own words when they pick none of the options', () => {
    const { ctx, id } = setup();
    askQuestion(
      ctx,
      { id, actor: quill, channel: 'cli', text: '¿Qué hacemos?', options: ['Uno', 'Dos'] },
      now,
    );

    const answered = answerQuestion(
      ctx,
      { id, actor: you, channel: 'ui', text: 'Ninguna: usa una tercera' },
      now,
    );

    expect(answered.answer).toMatchObject({ mode: 'text', text: 'Ninguna: usa una tercera' });
  });
});
