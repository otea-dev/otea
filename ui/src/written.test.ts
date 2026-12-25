import { describe, expect, it } from 'vitest';
import { closedOf, shownOf, writtenAfter } from './written.ts';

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

  // Frames of 16 ms over words that come a piece every 40 ms.
  it.each([400, 600, 1500])(
    'stays at most 300 ms behind words that come at %i a second',
    (pace) => {
      const whole = 'palabra '.repeat(2_000);
      const got: number[] = [];
      let seen = 0;
      for (let ms = 16; ms <= 5_000; ms += 16) {
        const come = Math.min(whole.length, Math.floor(ms / 40) * ((pace * 40) / 1000));
        got.push(come);
        seen = writtenAfter(whole.slice(0, come), seen, 16);
        const before = got[got.length - 1 - Math.floor(300 / 16)];
        if (before !== undefined) expect(seen).toBeGreaterThanOrEqual(before);
      }
    },
  );

  it('writes a burst of 6,000 characters in about a second and a half, a line or two a frame', () => {
    const text = 'palabra '.repeat(750);
    let seen = 0;
    let ms = 0;
    while (seen < text.length && ms < 60_000) {
      const next = writtenAfter(text, seen, 16);
      expect(next - seen).toBeLessThan(120);
      seen = next;
      ms += 16;
    }
    // Frames of 16 ms counted here, no clock read: a loaded runner changes nothing.
    expect(ms).toBeLessThanOrEqual(1_700);
  });

  it('finishes what is left within 250 ms once the turn is over', () => {
    const text = 'palabra '.repeat(60);
    let seen = 0;
    for (let ms = 16; ms <= 250; ms += 16) seen = writtenAfter(text, seen, 16, true);
    expect(seen).toBe(text.length);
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

describe('what is drawn of a text cut short', () => {
  it.each([
    ['1. **Guardar los', '1. **Guardar los**'],
    ['Corre `npm run', 'Corre `npm run`'],
    ['Mira [la fich', 'Mira '],
    ['| a |\n|---|\n| **b', '| a |\n|---|\n| **b**'],
  ])('closes what was left open: %j', (text, drawn) => expect(closedOf(text)).toBe(drawn));

  // Nothing more comes, so what is whole stays, also where more words could have changed it.
  it.each(['Ver la nota [1]', '| a |\n|---|\n| 1 |', '```\nx = [\n```', '```\nx = **y'])(
    'keeps what was whole: %j',
    (text) => expect(closedOf(text)).toBe(text),
  );
});
