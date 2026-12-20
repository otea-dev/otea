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

  // Otea ran no check on the commit under review: said, and why, never left as a silence that reads as
  // «nothing to say» (the review page, `otea show` and `otea pending` say the same from one source).
  it('says that Otea ran no check on this commit, and why', () => {
    expect(reviewNotices({ ...base, noChecks: { why: 'none' } }).map(({ text }) => text)).toEqual([
      'Otea ran no check on this commit: no checks are set for this project.',
    ]);
    expect(
      reviewNotices({ ...base, noChecks: { why: 'manual', manual: ['screens', 'sound'] } }).map(
        ({ text }) => text,
      ),
    ).toEqual([
      'Otea ran no check on this commit: every check of this project (screens, sound) needs a screen or a service Otea cannot start.',
    ]);
    expect(
      reviewNotices({ ...base, noChecks: { why: 'unchecked' } }).map(({ text }) => text)[0],
    ).toContain('though the project has checks');
    setLanguage('es');
    expect(reviewNotices({ ...base, noChecks: { why: 'none' } }).map(({ text }) => text)).toEqual([
      'Otea no corrió ninguna prueba sobre este commit: este proyecto no tiene pruebas definidas.',
    ]);
  });

  it('says what the change alters of the dependencies, and that Otea does not see what a script calls', () => {
    const notices = reviewNotices({
      ...base,
      checks: {
        flaky: [],
        edits: ['scripts/run-tests.mjs'],
        deps: ['package.json (dependencies)', 'package-lock.json'],
      },
    });
    expect(notices.map(({ key }) => key)).toEqual(['edits', 'deps']);
    expect(notices[0]?.detail.join(' ')).toContain('does not see what a script calls');
    expect(notices[1]?.text).toBe(
      'This change also alters the dependencies an install brings: package.json (dependencies), package-lock.json.',
    );
    expect(notices[1]?.detail.join(' ')).toContain('runs the scripts of the packages it installs');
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
