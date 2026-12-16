import { afterEach, describe, expect, it } from 'vitest';
import { clockOf } from './activity.ts';
import { ago, inMinutes, item } from './derive/fixtures.ts';
import { isStuck } from './derive/toca.ts';
import { setLanguage } from './i18n/i18n.ts';
import { lookOf } from './lanes/looks.ts';
import { noticeLine, noticeShort, sessionWord } from './notice.ts';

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

  it('says of the session only what is known', () => {
    setLanguage('es');
    expect(sessionWord('open')).toBe('sesión abierta');
    expect(sessionWord('closed')).toBe('sesión cerrada');
    expect(sessionWord(undefined)).toBe('sesión: no se sabe');
  });
});
