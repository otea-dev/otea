import { describe, expect, it } from 'vitest';
import { pairWords, wordPieces } from './word-pieces.ts';

describe('the words that changed in a run of lines', () => {
  const marked = (lines: { kind: string; text: string }[]) => {
    const words = pairWords(lines);
    return lines.map((line) =>
      (words.get(line) ?? []).filter(({ op }) => op !== 'same').map(({ text }) => text),
    );
  };

  it('never cuts an emoji in two', () => {
    expect(wordPieces('say hello 😀', 'say hello 😁')?.map(({ text }) => text)).toEqual([
      'say hello ',
      '😀',
      '😁',
    ]);
  });

  it('pairs each removed line with the added one that took its place', () => {
    expect(
      marked([
        { kind: 'ctx', text: 'same' },
        { kind: 'del', text: 'Frená y apagá el ruido' },
        { kind: 'del', text: 'Un paso a la vez' },
        { kind: 'add', text: 'Frena y apaga el ruido' },
        { kind: 'add', text: 'Un paso cada vez' },
      ]).map((each) => each.join('')),
    ).toEqual(['', 'Frenáapagá', 'a la', 'Frenaapaga', 'cada']);
  });

  it('marks nothing in a line that was only added, nor in two with nothing in common', () => {
    expect(marked([{ kind: 'add', text: 'new' }])).toEqual([[]]);
    expect(
      marked([
        { kind: 'del', text: 'alpha beta gamma' },
        { kind: 'add', text: 'ZZZ 999 !!!' },
      ]),
    ).toEqual([[], []]);
  });
});
