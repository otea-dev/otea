import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { standfirst } from './Triage.tsx';

afterEach(() => setLanguage('en'));

// D-9b5288 (s-real2): the card of a round that only merges main into approved work said «after your
// notes» and «te lo entrega en la ronda 2, después de tus notas», though nothing was sent back.
describe('the line under a Triage card', () => {
  const words = { agent: 'mender', say: '', round: 2 };
  const html = (o: Parameters<typeof standfirst>[0]) => renderToStaticMarkup(<>{standfirst(o)}</>);

  it('says a later round comes after your notes when you sent it back', () => {
    expect(html({ ...words, notes: true })).toContain('after your notes');
  });

  // D-730bcb: an agent took an approved change back after a clash; nobody sent notes.
  it('names a later round no notes of yours began without saying they did, in both languages', () => {
    for (const language of ['en', 'es'] as const) {
      setLanguage(language);
      expect(html(words)).not.toMatch(/notes|notas/);
      expect(html(words)).toContain('2');
      expect(html(words)).toContain('mender');
    }
  });

  it('says a merge round only merges main into what you approved, in both languages', () => {
    const merge = { ...words, merge: true as const };
    expect(html(merge)).not.toContain('your notes');
    expect(html(merge)).toContain('only merges main into what you approved');
    setLanguage('es');
    expect(html(merge)).not.toContain('tus notas');
    expect(html(merge)).toContain('solo fusiona main con lo que aprobaste');
  });

  // Truth audit (fc-landing l11): the card said «only merges main into what you approved» of a round
  // that came back to merge but that Otea did not check (it held a commit of its own).
  it('never says «only» nor that you approved the rest of a merge round nothing checked', () => {
    const said = { ...words, merge: true as const, unchecked: true as const };
    for (const language of ['en', 'es'] as const) {
      setLanguage(language);
      expect(html(said)).not.toMatch(/only|solo|approved|aprobaste|notes|notas/);
      expect(html(said)).toContain('mender');
    }
  });
});
