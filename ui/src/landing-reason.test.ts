import { afterEach, describe, expect, it } from 'vitest';
import {
  fromStored,
  holesOf,
  REASONS,
  type ReasonKey,
  reason,
  reasonText,
  sampleOf,
  toStored,
} from '../../src/core/landing-reason.ts';
import { en } from './i18n/en.ts';
import { es } from './i18n/es.ts';
import { setLanguage, t } from './i18n/i18n.ts';
import { isReason, reasonDetails, reasonWords } from './landing-reason.ts';
import { standOf } from './views/detail/facts.ts';

afterEach(() => setLanguage('en'));

const KEYS = Object.keys(REASONS) as ReasonKey[];
const catalog = (language: Record<string, unknown>, key: ReasonKey): string =>
  String(language[`landing.reason.${key}`]);
const holes = (words: string): string[] => [...new Set(holesOf(words))].sort();

// A reason is a key with facts, and each surface says it in its own language: nothing the server sends
// is a sentence. The words of every key exist in both languages with the same holes, so no fact is
// lost in one of them, and every hole is filled by the reason's own facts.
describe('every reason Otea stops for has words in both languages', () => {
  it.each(KEYS)('%s', (key) => {
    const english = catalog(en, key);
    const spanish = catalog(es, key);
    expect(english, `${key} has no English`).not.toBe('undefined');
    expect(spanish, `${key} has no Spanish`).not.toBe('undefined');
    // The same facts in both, and never one the reason does not have: the page says what a person needs
    // and leaves the rest (git's words, the commit, the seconds) to the technical details.
    expect(holes(spanish)).toEqual(holes(english));
    for (const hole of holes(english)) expect(holes(REASONS[key])).toContain(hole);
    // For a person: no commit, no seconds, no chained colons.
    if (key !== 'plain' && !key.startsWith('bounce_')) {
      expect(english, key).not.toMatch(/\{(tip|at|seconds|said|last|pid)\}/);
      expect(english, key).not.toMatch(/:[^:]*:/);
    }
    // Said with the facts it has, in each language, no hole is left.
    const sample = sampleOf(key);
    setLanguage('en');
    expect(reasonWords(sample)).not.toMatch(/\{\w+\}/);
    setLanguage('es');
    const said = reasonWords(sample);
    expect(said).not.toMatch(/\{\w+\}/);
    // The Spanish is not the English with nothing done to it.
    if (key !== 'plain') expect(said).not.toBe(reasonText(sample));
  });

  it('words a reason inside a reason (what Otea last waited for)', () => {
    const gaveUp = reason('remote_gave_up', {
      tries: 8,
      hours: 3,
      remote: 'origin',
      id: 'CAM-1',
      last: reason('push_silent', { remote: 'origin', base: 'main', tip: 'abc1234', seconds: 60 }),
    });
    // What an agent reads keeps every fact; what a person reads is plain, and the facts are in the details.
    expect(reasonText(gaveUp)).toContain('no answer from origin in 60 s');
    expect(reasonDetails(gaveUp)).toBe(reasonText(gaveUp));
    setLanguage('es');
    expect(reasonWords(gaveUp)).toBe(
      'Otea lo intentó 8 veces durante 3 h y se rindió. Tu repositorio en línea no respondió: todavía no ha recibido el cambio.',
    );
    expect(reasonWords(gaveUp)).not.toMatch(/\d+ s\b|[0-9a-f]{7}/);
  });

  // What Otea gave up on is what it last waited for: a remote that answered «no» is never said not to
  // have answered, and a connection is never blamed for a rule.
  it('says what the last wait was, never that the remote did not answer when it did', () => {
    const gaveUp = (last: ReturnType<typeof reason>) =>
      reason('remote_gave_up', { tries: 8, hours: 3, remote: 'origin', id: 'CAM-1', last });
    const protectedBase = gaveUp(
      reason('remote_protected', { remote: 'origin', base: 'main', said: 'GH006' }),
    );
    const moved = gaveUp(
      reason('remote_moved_often', { base: 'main', remote: 'origin', id: 'CAM-1', n: 3 }),
    );
    for (const language of ['en', 'es'] as const) {
      setLanguage(language);
      for (const of of [protectedBase, moved]) {
        const words = reasonWords(of);
        expect(words).not.toMatch(/did not answer|no respondió|connection|conexión/i);
      }
    }
    setLanguage('en');
    expect(reasonWords(protectedBase)).toContain('does not take a direct push to main');
    expect(reasonWords(moved)).toContain('changed 3 times');
  });

  // Nothing sends it back to review: the land step is the agent's, with the reason. The words say that.
  it('does not promise a review nothing triggers when the branch is not what was approved', () => {
    const stops = [
      reason('branch_moved', { branch: 'feat/x', tip: 'abc1234', at: 'def5678' }),
      reason('branch_gone', { branch: 'feat/x', tip: 'abc1234' }),
      reason('nochange_moved', { id: 'CAM-1', branch: 'feat/x', at: 'def5678' }),
      reason('no_tip', { id: 'CAM-1' }),
      reason('branch_changed_after', { id: 'CAM-1', field: 'Rama' }),
    ];
    for (const language of ['en', 'es'] as const) {
      setLanguage(language);
      for (const stop of stops) {
        expect(reasonWords(stop)).not.toMatch(/review again|revisión otra vez/i);
        expect(reasonText(stop)).not.toMatch(/review again/i);
      }
    }
    setLanguage('en');
    expect(reasonWords(stops[0] as never)).toContain('agent');
  });

  it('what is stored comes back as it went in, and an old sentence reads as the words it held', () => {
    const stored = reason('fetch_failed', { remote: 'origin', id: 'CAM-1', said: 'no route' });
    expect(fromStored(toStored(stored))).toEqual(stored);
    expect(fromStored('main moved and the copy is gone.')).toEqual(
      reason('plain', { text: 'main moved and the copy is gone.' }),
    );
    expect(fromStored('{"key":"not_a_key"}')).toEqual(
      reason('plain', { text: '{"key":"not_a_key"}' }),
    );
    expect(fromStored(null)).toBeUndefined();
    expect(isReason(stored)).toBe(true);
    expect(isReason({ key: 'not_a_key' })).toBe(false);
  });
});

// The one that read in English on a Spanish desk: a push the remote never answered.
describe('a push with no answer, on a Spanish desk', () => {
  const view = {
    by: 'otea' as const,
    state: 'waiting-remote',
    reason: reason('push_silent_unknown', {
      remote: 'origin',
      base: 'main',
      tip: 'abc1234',
      seconds: 60,
    }),
  };
  const base = {
    look: 'queued' as const,
    agent: null,
    round: 1,
    question: false,
    own: false,
    quiet: null,
    byYou: false,
    landing: true,
    landingBy: view,
  };
  const said = (): string => {
    const stand = standOf(base);
    return (t as (key: string, values?: Record<string, string>) => string)(stand.key, {
      why: stand.why ?? '',
    });
  };

  it('says it in the person’s language, with the facts', () => {
    setLanguage('es');
    const words = said();
    expect(words).toContain('Aprobado, pero todavía no está en tu proyecto.');
    expect(words).toContain('Tu repositorio en línea no respondió');
    expect(words).not.toMatch(/no answer|may or may not|looks again|abc1234|60 s|origin/);
    setLanguage('en');
    expect(said()).toContain('Your online repository did not answer');
    expect(said()).not.toMatch(/abc1234|60 s|origin/);
  });
});
