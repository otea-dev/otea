import { describe, expect, it } from 'vitest';
import { LiveSession, type Part, RATE } from './live.ts';
import { insertAt } from './words.ts';

describe('dictated words go in at the caret', () => {
  it('with one space on each side, and the caret after them', () => {
    expect(insertAt('Hola mundo', 4, 4, 'a todo el')).toEqual({
      value: 'Hola a todo el mundo',
      caret: 14,
    });
  });
  it('into an empty box, at the end of a line, before punctuation', () => {
    expect(insertAt('', 0, 0, 'Buen día.').value).toBe('Buen día.');
    expect(insertAt('Nota:\n', 6, 6, 'Revisar.').value).toBe('Nota:\nRevisar.');
    expect(insertAt('Esto , luego', 5, 5, 'primero').value).toBe('Esto primero, luego');
  });
  it('over what was selected', () => {
    expect(insertAt('uno DOS tres', 4, 7, 'dos').value).toBe('uno dos tres');
  });
  it('leaves the text as it was when nothing was said', () => {
    expect(insertAt('uno', 1, 1, '  ')).toEqual({ value: 'uno', caret: 1 });
  });
});

// A pause closes a phrase: `voice` is loud samples, `hush` silence.
const voice = (seconds: number) => new Float32Array(seconds * RATE).fill(0.2);
const hush = (seconds: number) => new Float32Array(seconds * RATE);

describe('the live text', () => {
  it('is provisional while the person speaks and firm once they pause', async () => {
    const seen: Part[][] = [];
    let calls = 0;
    const session = new LiveSession({
      transcribe: async () => (++calls === 1 ? 'hola que' : 'Hola, qué tal.'),
      onText: (parts) => seen.push(parts),
    });
    for (let i = 0; i < 16; i++) session.feed(voice(0.1));
    await Promise.resolve();
    await new Promise((r) => setTimeout(r));
    expect(seen.at(-1)).toEqual([{ text: 'hola que', firm: false }]);
    for (let i = 0; i < 8; i++) session.feed(hush(0.1));
    expect(await session.stop()).toBe('Hola, qué tal.');
    expect(seen.at(-1)).toEqual([{ text: 'Hola, qué tal.', firm: true }]);
  });

  it('holds only the audio it still needs, however long the person speaks', async () => {
    const lengths: number[] = [];
    const session = new LiveSession({
      transcribe: async (audio) => {
        lengths.push(audio.length);
        return 'frase.';
      },
      onText: () => undefined,
    });
    // Ten minutes: phrases, pauses, and two minutes with no pause at all.
    for (let i = 0; i < 160; i++) {
      for (let t = 0; t < 20; t++) session.feed(voice(0.1));
      session.feed(hush(1));
      await Promise.resolve();
      await Promise.resolve();
    }
    for (let i = 0; i < 1200; i++) {
      session.feed(voice(0.1));
      await Promise.resolve();
    }
    expect(session.heldSamples()).toBeLessThanOrEqual(60 * RATE);
    await session.stop();
    // And the phrases heard late were heard whole: two seconds and a little.
    expect(lengths.filter((n) => n > 2 * RATE && n < 3 * RATE).length).toBeGreaterThan(100);
  });

  it('ends with the error of a model that failed, and keeps what was firm', async () => {
    let calls = 0;
    const session = new LiveSession({
      transcribe: async () => {
        if (++calls === 1) return 'Primera frase.';
        throw new Error('gone');
      },
      onText: () => undefined,
    });
    session.feed(voice(0.5));
    session.feed(hush(1));
    await new Promise((r) => setTimeout(r));
    session.feed(voice(0.5));
    await expect(session.stop()).rejects.toThrow('gone');
    expect(session.firm()).toBe('Primera frase.');
  });
});
