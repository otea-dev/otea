import { expect, it } from 'vitest';
import { DETAIL_FACE, fitLines, textWidth } from './measure.ts';

it('breaks a word of a thousand letters where the box ends, measuring little', () => {
  const word = 'abcdefghij'.repeat(100);
  const from = performance.now();
  let lines: string[] = [];
  for (let i = 0; i < 20; i += 1) lines = fitLines(word, 180, DETAIL_FACE);
  // About 45 ms, and ten seconds when each letter was tried in turn: room for a loaded runner.
  expect(performance.now() - from).toBeLessThan(3_000);
  expect(lines.join('')).toBe(word);
  for (const [at, line] of lines.entries()) {
    expect(textWidth(line, DETAIL_FACE)).toBeLessThanOrEqual(180);
    // As much as fits: one letter more would not.
    const next = lines[at + 1]?.[0];
    if (next) expect(textWidth(line + next, DETAIL_FACE)).toBeGreaterThan(180);
  }
});
