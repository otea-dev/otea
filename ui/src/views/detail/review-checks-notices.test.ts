import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../i18n/i18n.ts';
import { reviewNotices } from './review-notices.ts';

// What Otea says beside Aprobar of its own run of the project's checks (src/app/checks-run.ts): that a
// check failed on this very commit before and passed now, and, the one thing it cannot prevent, that
// the change also edits what the checks run. Notices, never blocks, and never a word about intent.

afterEach(() => setLanguage('en'));

const base = { off: null, files: null, now: 0 };

describe('the notices of Otea’s checks', () => {
  it('says a check that failed on this commit passed now, and what the change edits of what is run', () => {
    const notices = reviewNotices({
      ...base,
      checks: { flaky: ['tests'], edits: ['package.json (scripts.test)', 'vitest.config.ts'] },
    });
    expect(notices.map(({ key, text }) => [key, text])).toEqual([
      ['flaky', 'tests failed on this same commit before and passed now: it may not be reliable.'],
      [
        'edits',
        'This change also edits what the checks run: package.json (scripts.test), vitest.config.ts.',
      ],
    ]);
    expect(notices[1]?.detail.join(' ')).toContain(
      'cannot stop a change from editing what they run',
    );
    // Never a claim about why, and never a block: no word of an attempt.
    expect(notices.map(({ text }) => text).join(' ')).not.toMatch(
      /tamper|cheat|trick|malicious|attempt/i,
    );
  });

  it('says nothing when the run found nothing worth saying', () => {
    expect(reviewNotices({ ...base, checks: { flaky: [], edits: [] } })).toEqual([]);
    expect(reviewNotices(base)).toEqual([]);
  });

  it('says the same in Spanish', () => {
    setLanguage('es');
    const notices = reviewNotices({ ...base, checks: { flaky: ['tests'], edits: ['Makefile'] } });
    expect(notices.map(({ text }) => text)).toEqual([
      'tests falló en este mismo commit antes y pasó ahora: puede que no sea confiable.',
      'Este cambio también edita lo que corren las pruebas: Makefile.',
    ]);
  });
});
