import { afterEach, describe, expect, it } from 'vitest';
import { GUIDE_IDS } from '../../../src/core/guide.ts';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { MOMENTS } from './moments.ts';
import { whenOf, wordsOf } from './words.ts';

afterEach(() => setLanguage('en'));

// A new moment is an entry in the list, one in the desk's moments and its words: this holds the three
// to each other, so none can be left out.
describe('the moments and their words', () => {
  it('has a desk entry for each moment of the list, and none for a moment that is not in it', () => {
    expect(MOMENTS.map((m) => m.id)).toEqual([...GUIDE_IDS]);
  });

  it('says each moment in both languages: title, text, tip, what it points at and when it appears', () => {
    for (const id of GUIDE_IDS) {
      for (const part of ['title', 'body', 'tip', 'points', 'when']) {
        const key = `guide.${id}.${part}`;
        expect(en, `en ${key}`).toHaveProperty([key]);
        expect(es, `es ${key}`).toHaveProperty([key]);
      }
    }
    for (const m of MOMENTS.filter((each) => each.asks)) {
      expect(en).toHaveProperty([`guide.${m.id}.ask`]);
      expect(es).toHaveProperty([`guide.${m.id}.ask`]);
    }
  });

  it('reads the words in the language on screen', () => {
    setLanguage('es');
    expect(wordsOf('review', { phone: false }).title).toBe('Tu primera revisión');
    expect(whenOf('board')).toBe('Aparece cuando publiques tu primer tablero.');
    setLanguage('en');
    expect(wordsOf('review', { phone: false }).title).toBe('Your first review');
  });

  // The owner's rule: on the phone the first task never says that Otea opens on the phone.
  it('does not tell the phone that Otea opens on the phone, nor a paired desk that it can pair', () => {
    for (const lang of ['es', 'en'] as const) {
      setLanguage(lang);
      const desk = wordsOf('task', { phone: false, phonePaired: false }).body;
      const paired = wordsOf('task', { phone: false, phonePaired: true }).body;
      const phone = wordsOf('task', { phone: true }).body;
      expect(desk).toMatch(lang === 'es' ? /teléfono/ : /phone/);
      expect(phone).not.toMatch(lang === 'es' ? /teléfono/ : /phone/);
      expect(paired).not.toBe(desk);
    }
  });

  it('points at the buttons at the foot on a phone, for the first review only', () => {
    expect(wordsOf('review', { phone: true }).points).toContain('at the foot');
    expect(wordsOf('review', { phone: false }).points).not.toContain('at the foot');
    expect(wordsOf('board', { phone: true }).points).toBe(
      wordsOf('board', { phone: false }).points,
    );
  });

  // The guide is Otea speaking, for any agent: no harness is named as the way, and nothing is promised
  // that the product does not do (the notices of a phone are the server's to promise, in PhoneNote's words).
  it('names no one harness and promises no notices', () => {
    for (const catalog of [en, es]) {
      for (const [key, value] of Object.entries(catalog)) {
        if (!key.startsWith('guide.') || typeof value !== 'string') continue;
        expect(value, key).not.toMatch(/claude|codex|opencode|cursor|gemini/i);
        expect(value, key).not.toMatch(/te avisa|will notify you|notifies you/i);
      }
    }
  });
});
