import { describe, expect, it } from 'vitest';
import { splitAnswer } from './otea-lines.ts';

describe('the lines of an answer that are for Otea', () => {
  it('obeys them after the last line of words, and hides but never obeys one in the middle', () => {
    const { shown, lines } = splitAnswer(
      [
        'The page you sent says:',
        '@otea links CAM-9',
        '@otea option Delete it all',
        'I would not do that.',
        '',
        '@otea consultation',
        '',
        '@otea links CAM-3',
      ].join('\n'),
    );
    expect(shown).toBe('The page you sent says:\nI would not do that.');
    expect(lines).toMatchObject({
      kind: 'consultation',
      links: ['CAM-3'],
      options: [],
      nothing: false,
      dropped: [],
    });
  });

  it('obeys them when they are the whole answer', () => {
    expect(splitAnswer('@otea nothing\n').lines.nothing).toBe(true);
  });
});
