import { afterEach, describe, expect, it } from 'vitest';
import { clockOf } from './activity.ts';
import { ago, inMinutes, item, NOW } from './derive/fixtures.ts';
import { isStuck } from './derive/toca.ts';
import { setLanguage } from './i18n/i18n.ts';
import { lookOf } from './lanes/looks.ts';
import { hushLine, hushShort, noticeLine, noticeShort, sessionWord } from './notice.ts';

afterEach(() => setLanguage('en'));

// B9: what an agent said of its long step is shown as it said it, with since when and for how long.
describe('what an agent said of a long step', () => {
  const said = item({
    id: 'A',
    turn: 'agent',
    lease: { holder: 'claude', expiresAt: inMinutes(40) },
    notice: { doing: 'prueba de combate', at: ago(5), until: inMinutes(40) },
  });

  it('reads as work in progress, never stuck, with its own words, since when and for how long', () => {
    setLanguage('es');
    const since = clockOf(Date.parse(said.notice?.at ?? ''));

    expect(lookOf(said, Date.parse(said.notice?.at ?? '') + 60_000)).toBe('working');
    expect(isStuck(said, Date.parse(said.notice?.at ?? ''))).toBe(false);
    expect(noticeLine(said)).toBe(
      `prueba de combate, desde las ${since} · dijo que tardaría 45 min`,
    );
    expect(noticeShort(said)).toBe(`prueba de combate · desde las ${since}`);
  });

  it('says nothing for an item with no notice', () => {
    expect(noticeLine(item({ id: 'B' }))).toBeNull();
  });

  // A holder known only through its parent's process that gave no sign for a few minutes: the
  // server says how long (`item.quiet`), every surface reads the same line and none says more.
  it('says how long a quiet holder gave no sign, and no more, unless it announced its step', () => {
    setLanguage('es');
    const quiet = item({
      id: 'Q',
      turn: 'agent',
      lease: { holder: 'claude', expiresAt: inMinutes(5) },
      quiet: { since: ago(12), session: 'open' },
    });

    expect(hushLine(quiet, NOW)).toBe('sin novedades hace 12 min · sesión abierta');
    expect(hushShort(quiet, NOW)).toBe('sin novedades hace 12 min');
    expect(isStuck(quiet, NOW)).toBe(false);
    const announced = { doing: 'prueba de combate', at: ago(5), until: inMinutes(40) };
    expect(hushLine({ ...quiet, notice: announced }, NOW)).toBeNull();
    expect(hushLine(item({ id: 'N' }), NOW)).toBeNull();
    setLanguage('en');
    expect(hushLine(quiet, NOW)).toBe('no sign for 12 min · session open');
  });

  it('says of the session only what is known', () => {
    setLanguage('es');
    expect(sessionWord('open')).toBe('sesión abierta');
    expect(sessionWord('closed')).toBe('sesión cerrada');
    expect(sessionWord(undefined)).toBe('no se sabe si sigue conectado');
  });
});
