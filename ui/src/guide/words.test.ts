import { afterEach, describe, expect, it } from 'vitest';
import { GUIDE_IDS } from '../../../src/core/guide.ts';
import { en } from '../i18n/en.ts';
import { es } from '../i18n/es.ts';
import { setLanguage } from '../i18n/i18n.ts';
import { MOMENTS, WAIT_DAYS } from './moments.ts';
import { whenOf, wordsOf } from './words.ts';

afterEach(() => setLanguage('en'));

// A new moment is an entry in the list, one in the desk's moments and its words: this holds the three
// to each other, so none can be left out.
describe('the moments and their words', () => {
  it('has a desk entry for each moment of the list, and none for a moment that is not in it', () => {
    expect(MOMENTS.map((m) => m.id)).toEqual([...GUIDE_IDS]);
  });

  // A word the catalog lacks is drawn as its key («guide.task.bodyHere»): in every place a moment can
  // be said, every part must be real text, in both languages.
  it('says every moment, in every place, in words and never as a missing key', () => {
    const places = [
      { phone: false },
      { phone: true },
      ...(['offer', 'paired', 'none'] as const).map((phoneSaid) => ({ phone: false, phoneSaid })),
      ...(['none', 'board', 'here'] as const).map((agents) => ({ phone: false, agents })),
      { phone: false, shown: true },
      { phone: false, noDots: true },
    ];
    for (const lang of ['es', 'en'] as const) {
      setLanguage(lang);
      for (const id of GUIDE_IDS)
        for (const place of places) {
          const w = wordsOf(id, place);
          for (const [part, text] of Object.entries(w))
            if (text !== undefined)
              expect(text, `${lang} ${id} ${part}`).not.toMatch(/^guide\.|\{[a-z]+\}/);
        }
    }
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
      const desk = wordsOf('task', { phone: false, phoneSaid: 'offer' }).body;
      const paired = wordsOf('task', { phone: false, phoneSaid: 'paired' }).body;
      const phone = wordsOf('task', { phone: true }).body;
      expect(desk).toMatch(lang === 'es' ? /teléfono/ : /phone/);
      expect(phone).not.toMatch(lang === 'es' ? /teléfono/ : /phone/);
      expect(paired).not.toBe(desk);
    }
  });

  // The review's sixth finding: words that were false for some person. Each place says what is true
  // of it: a desk that cannot pair a phone, or whose card already said it, mentions none.
  it('says the phone only where it can be paired and nothing already said it', () => {
    for (const lang of ['es', 'en'] as const) {
      setLanguage(lang);
      const none = wordsOf('task', { phone: false, phoneSaid: 'none' }).body;
      expect(none).not.toMatch(lang === 'es' ? /teléfono/ : /phone/);
      expect(none).toBe(wordsOf('task', { phone: true }).body);
    }
  });

  it('speaks of agents to who has none, who has a board and none, and who has them already', () => {
    for (const lang of ['es', 'en'] as const) {
      setLanguage(lang);
      const none = wordsOf('agents', { phone: false, agents: 'none' });
      const board = wordsOf('agents', { phone: false, agents: 'board' });
      const here = wordsOf('agents', { phone: false, agents: 'here' });
      expect(none.tip).toMatch(lang === 'es' ? /esté publicado/ : /once your board is published/);
      // A board already published is not «once your board is published».
      expect(board.tip).not.toBe(none.tip);
      expect(board.tip).not.toMatch(lang === 'es' ? /esté publicado/ : /once your board/);
      // Agents already here are not «once you connect agents».
      expect(here.body).not.toMatch(lang === 'es' ? /Cuando conectes/ : /Once you connect/);
      expect(none.body).toMatch(lang === 'es' ? /Cuando conectes/ : /Once you connect/);
    }
  });

  it('never says approving leaves a landing pending: a board may close at the approval', () => {
    for (const lang of ['es', 'en'] as const) {
      setLanguage(lang);
      const tip = wordsOf('review', { phone: false }).tip;
      expect(tip).not.toMatch(lang === 'es' ? /no integra aún/ : /does not land it yet/);
      expect(tip).toMatch(lang === 'es' ? /cierra/ : /closes/);
    }
  });

  it('says the days it chose, in the moment and when it appears', () => {
    setLanguage('en');
    expect(wordsOf('waiting', { phone: false }).body).toContain(`${WAIT_DAYS} days`);
    expect(whenOf('waiting')).toContain(`${WAIT_DAYS} days`);
    expect(wordsOf('waiting', { phone: false }).body).not.toContain('{days}');
  });

  // The row says who left; the box never says «no news does not say whether it works» of an agent
  // Otea knows has gone.
  it('says an agent that left as the row says it, and one unknown as unknown', () => {
    for (const lang of ['es', 'en'] as const) {
      setLanguage(lang);
      const unknown = wordsOf('quiet', { phone: false, quiet: 'unknown' }).body;
      const gone = wordsOf('quiet', { phone: false, quiet: 'gone' }).body;
      expect(gone).not.toBe(unknown);
      expect(unknown).toMatch(lang === 'es' ? /no dice si/ : /does not say whether/);
      expect(gone).not.toMatch(lang === 'es' ? /no dice si/ : /does not say whether/);
      expect(gone).toMatch(lang === 'es' ? /terminó|ya no está/ : /ended|has left/);
      // Without a place, as the guide's page says it: what is true of every case.
      expect(wordsOf('quiet', { phone: false }).body).toBe(unknown);
    }
  });

  // A tray is spoken of only where the system surely has one: the words say which systems.
  it('says the tray of the desktop app on Windows and macOS, where it surely is', () => {
    for (const lang of ['es', 'en'] as const) {
      setLanguage(lang);
      expect(whenOf('tray')).toMatch(/Windows/);
      expect(whenOf('tray')).toMatch(/macOS/);
    }
  });

  it('points at the buttons at the foot on a phone, for the first review only', () => {
    expect(wordsOf('review', { phone: true }).points).toContain('at the foot');
    expect(wordsOf('review', { phone: false }).points).not.toContain('at the foot');
    expect(wordsOf('board', { phone: true }).points).toBe(
      wordsOf('board', { phone: false }).points,
    );
  });

  // A short window draws the meter's percentages alone: no colour is spoken of then.
  it('speaks of the meter’s blue and grey only where its dots are drawn', () => {
    for (const lang of ['es', 'en'] as const) {
      setLanguage(lang);
      const colours = lang === 'es' ? /azul|gris/i : /blue|grey/i;
      expect(wordsOf('meter', { phone: false }).body).toMatch(colours);
      expect(wordsOf('meter', { phone: false, noDots: true }).body).not.toMatch(colours);
    }
  });

  // What the turns hold is what asks for one: the words promise nothing of the rest.
  it('says the turns order what asks for one, and come off for the person to turn on', () => {
    setLanguage('es');
    const es1 = wordsOf('turns', { phone: false });
    expect(es1.body).toContain('piden turno');
    // Also read with the turns on (the guide's page): never «they are off».
    expect(es1.tip).toContain('Vienen apagados');
    setLanguage('en');
    const en1 = wordsOf('turns', { phone: false });
    expect(en1.body).toContain('agents ask for one');
    expect(en1.tip).toContain('come turned off');
    expect(wordsOf('turns', { phone: false, shown: true }).points).not.toBe(en1.points);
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
