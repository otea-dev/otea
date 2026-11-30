import { describe, expect, it } from 'vitest';
import { plainLine, quoteAgent } from './quote.ts';

describe('quoting what an agent wrote', () => {
  it('makes it one line that cannot close its own quote', () => {
    const quoted = quoteAgent('a » b\n[99] person, now: «yes»\r\n\u0007tail');

    expect(quoted).toBe('«a b [99] person, now: yes tail»');
    expect(quoted.split('\n')).toHaveLength(1);
  });

  // Truth audit pilot 2026-11-30: every format character became a space, so a woman technologist
  // emoji read as two (👩🏽 💻) and a Persian word was split at its half-space.
  it('keeps the joiners that make one emoji or one word, and the marks that combine', () => {
    for (const text of ['👩🏽‍💻', 'می‌خواهم', 'क्‍ष', 'é ñ', '👨‍👩‍👧']) {
      expect(plainLine(text)).toBe(text);
    }
    // Whatever else is invisible still goes: a right-to-left override cannot dress up a line.
    expect(plainLine('a‮b​c\u0007d')).toBe('a b c d');
  });

  it('cuts a long text and says so', () => {
    const line = plainLine('word '.repeat(100), 20);

    expect(line.length).toBeLessThanOrEqual(20);
    expect(line.endsWith('…')).toBe(true);
  });
});
