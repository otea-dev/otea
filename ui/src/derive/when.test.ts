import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../i18n/i18n.ts';
import { lookOf } from '../lanes/looks.ts';
import { ago, inMinutes, item, NOW } from './fixtures.ts';
import { isStuck } from './toca.ts';
import { agoText, turnSince, whenText } from './when.ts';

afterEach(() => setLanguage('en'));

const held = (minutes: number) =>
  item({ id: 'A', turn: 'agent', lease: { holder: 'mender', expiresAt: inMinutes(minutes) } });

describe('when, as a row says it', () => {
  it('says the time left on the lease of an agent at work', () => {
    setLanguage('es');
    expect(whenText(held(102), NOW)).toEqual({ text: 'reserva: quedan 1 h 42 min', warn: false });
    expect(whenText(held(125), NOW)).toEqual({ text: 'reserva: quedan 2 h', warn: false });
    expect(whenText(held(9), NOW)).toEqual({ text: 'reserva: quedan 9 min', warn: false });
    setLanguage('en');
    expect(whenText(held(102), NOW)).toEqual({ text: 'lease: 1 h 42 min left', warn: false });
  });

  it('says a lease ran out, in warn', () => {
    setLanguage('es');
    const lapsed = item({
      id: 'A',
      turn: 'agent',
      expiredLease: { holder: 'kiln', expiresAt: ago(12) },
    });
    expect(whenText(lapsed, NOW)).toEqual({ text: 'sin noticias', warn: true });
  });

  // Field study 5, V2: a short lease ran out under an agent that was still connected, and the desk
  // said «Atasco · reserva vencida» in red.
  it('says a lease that ran out under a connected agent is back in the queue, never in warn', () => {
    const lapsed = item({
      id: 'A',
      turn: 'agent',
      expiredLease: { holder: 'kiln', expiresAt: ago(2), connected: true },
    });
    setLanguage('es');
    expect(whenText(lapsed, NOW)).toEqual({
      text: 'se le acabó el tiempo · vuelve a la cola',
      warn: false,
    });
    expect(isStuck(lapsed, NOW)).toBe(false);
    expect(lookOf(lapsed, NOW)).toBe('queued');
    expect(isStuck({ ...lapsed, expiredLease: { holder: 'kiln', expiresAt: ago(2) } }, NOW)).toBe(
      true,
    );
  });

  it('counts your turn from when it began, not from the item’s last change (P1-6)', () => {
    setLanguage('es');
    const yours = item({ id: 'B', turn: 'human', enteredAt: ago(90), updatedAt: ago(5) });
    expect(whenText(yours, NOW).text).toBe('2 h');
    const asks = { question: 1, by: 'mender', text: '¿A o B?', at: ago(20) };
    expect(whenText({ ...yours, asks }, NOW).text).toBe('20 min');
    expect(turnSince(item({ id: 'C', updatedAt: ago(3) }))).toBe(Date.parse(ago(3)));
  });

  it('else says how long it has been where it is', () => {
    setLanguage('es');
    expect(whenText(item({ id: 'A', updatedAt: ago(0.4) }), NOW).text).toBe('ahora');
    expect(whenText(item({ id: 'A', updatedAt: ago(12) }), NOW).text).toBe('12 min');
    expect(whenText(item({ id: 'A', updatedAt: ago(170) }), NOW).text).toBe('3 h');
    expect(whenText(item({ id: 'A', updatedAt: ago(1500) }), NOW).text).toBe('ayer');
    expect(whenText(item({ id: 'A', updatedAt: ago(4320) }), NOW).text).toBe('3 días');
    setLanguage('en');
    expect(whenText(item({ id: 'A', updatedAt: ago(1500) }), NOW).text).toBe('yesterday');
    expect(whenText(item({ id: 'A', updatedAt: ago(4320) }), NOW).text).toBe('3 days');
  });
});

describe('agoText', () => {
  it('says how long ago, and «ahora» or «ayer» alone, never «hace ahora»', () => {
    setLanguage('es');
    expect(agoText(ago(0), NOW)).toBe('ahora');
    expect(agoText(ago(12), NOW)).toBe('hace 12 min');
    expect(agoText(ago(60 * 30), NOW)).toBe('ayer');
    setLanguage('en');
    expect(agoText(ago(0), NOW)).toBe('now');
    expect(agoText(ago(12), NOW)).toBe('12 min ago');
  });
});
