import { describe, expect, it } from 'vitest';
import { shownOf, writtenAfter } from './written.ts';

describe('the pace of the assistant’s words', () => {
  it('writes a long answer handed over at once in a few seconds, never all of a sudden', () => {
    const text = 'palabra '.repeat(400);
    let seen = 0;
    let ms = 0;
    while (seen < text.length && ms < 60_000) {
      const next = writtenAfter(text, seen, 16);
      expect(next - seen).toBeLessThan(120);
      seen = next;
      ms += 16;
    }
    expect(ms).toBeGreaterThan(1_000);
    expect(ms).toBeLessThan(4_000);
  });

  it('passes over the code of a diagram once it is whole', () => {
    const text = 'Así:\n\n```mermaid\nflowchart LR\n  a --> b\n```\n\nListo.';
    expect(writtenAfter(text, 6, 40)).toBeGreaterThanOrEqual(text.indexOf('\n```\n') + 4);
  });
});

describe('what is drawn of a text half written', () => {
  const upTo = (text: string, mark: string) => shownOf(text, text.indexOf(mark) + mark.length);

  it('cuts at whole words', () => expect(shownOf('uno dos tres', 9)).toBe('uno dos'));
  it('closes a bold that is still open', () =>
    expect(upTo('Es **muy importante** ya', '**muy im')).toBe('Es **muy**'));
  it('leaves out a link until it is whole', () =>
    expect(upTo('Mira [la ficha del pedido](https://x.dev/a) hoy', '[la ficha')).toBe('Mira '));
  it('leaves out a table until its first row is whole', () =>
    expect(upTo('Va:\n\n| a | b |\n|---|---|\n| 1 | 2 |', '|---|')).not.toContain('|'));
  it('gives the whole text at the end', () => expect(shownOf('**a', 3)).toBe('**a'));
});
