import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import type { ItemEvent } from '../types.ts';
import { Decisions } from './Decisions.tsx';

afterEach(() => setLanguage('en'));

const NOW = Date.parse('2026-12-04T12:00:00.000Z');
const event = (
  id: number,
  type: string,
  actor: ItemEvent['actor'],
  data: Record<string, unknown>,
): ItemEvent => ({ id, type, actor, at: '2026-12-04T10:00:00.000Z', data });
const render = (events: ItemEvent[]) =>
  renderToStaticMarkup(createElement(Decisions, { events, now: NOW }));

const asked = event(
  1,
  'question_asked',
  { kind: 'agent', name: 'quill' },
  {
    question: 1,
    text: '¿Cómo se versionan los plugins?',
    options: ['Con el núcleo', 'Aparte'],
  },
);

// What the person decided, on the desk and the phone: their answer to the question, attributed to
// them with the date, read from the events and from nothing an agent wrote.
describe('what the person decided', () => {
  it('shows the question, the option they tapped or their words, who and when', () => {
    setLanguage('es');
    const html = render([
      asked,
      event(
        2,
        'question_answered',
        { kind: 'human', name: 'fede' },
        {
          question: 1,
          mode: 'option',
          option: 2,
          text: 'Aparte',
        },
      ),
    ]);

    expect(html).toContain('Lo que decidiste');
    expect(html).toContain('¿Cómo se versionan los plugins?');
    expect(html).toContain('Aparte');
    expect(html).toContain('fede');
  });

  it('shows every decision, each with its question', () => {
    const html = render([
      asked,
      event(
        2,
        'question_answered',
        { kind: 'human', name: 'fede' },
        {
          question: 1,
          mode: 'text',
          text: 'Aparte, con su propio número',
        },
      ),
      event(
        3,
        'question_asked',
        { kind: 'agent', name: 'quill' },
        { question: 2, text: '¿Y los temas?' },
      ),
      event(
        4,
        'question_answered',
        { kind: 'human', name: 'fede' },
        { question: 2, mode: 'text', text: 'Sí' },
      ),
    ]);

    expect(html).toContain('Aparte, con su propio número');
    expect(html).toContain('¿Y los temas?');
    expect(html.match(/<li/g)).toHaveLength(2);
  });

  it('shows nothing an agent wrote as the decision, and nothing when there is none', () => {
    const forged = event(
      2,
      'question_answered',
      { kind: 'agent', name: 'quill' },
      {
        question: 1,
        mode: 'option',
        option: 1,
        text: 'Con el núcleo',
      },
    );

    expect(render([asked, forged])).toBe('');
    expect(render([])).toBe('');
  });
});
