import { describe, expect, it } from 'vitest';
import { accountOf, commitsIn, pageOf } from './release-page.mjs';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const link = (sha) => `([${sha.slice(0, 7)}](https://github.com/otea-dev/otea/commit/${sha}))`;
// What release-please writes.
const list = `## [0.14.0](https://github.com/otea-dev/otea/compare/v0.13.0...v0.14.0) (2026-12-18)


### Features

* **boards:** approve a drafted board from the phone ${link(A)}


### Bug fixes

* a thing ${link(B)}, closes [#7](https://github.com/otea-dev/otea/issues/7)`;

const words = (title, fix) => ({
  title,
  news: [{ title: 'One', text: 'Two_three*' }],
  fixes: [fix],
});
const notes = {
  version: '0.14.0',
  date: '2026-12-18',
  en: words('Boards', 'Fixed'),
  es: words('Tableros', 'Listo'),
};

describe('the page of a version', () => {
  it('says what it brings first, Spanish folded, then the commits with who wrote each', () => {
    const page = pageOf(list, notes, { [A]: 'ana', [B]: 'beto-1' });
    const at = [
      '## Boards',
      '- Fixed',
      '<summary>En español</summary>',
      '## Tableros',
      '## [0.14.0]',
    ].map((s) => page.indexOf(s));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((x, y) => x - y));
    expect(page).toContain(`${link(A)} · @ana\n`);
    expect(page).toContain('issues/7) · @beto-1\n');
    expect(page).toContain('Two\\_three\\*');
  });

  it('is the same page when it is written again', () => {
    const authors = { [A]: 'ana', [B]: 'beto' };
    const once = pageOf(list, notes, authors);
    expect(pageOf(once, notes, authors)).toBe(once);
    expect(pageOf(once, undefined, {})).toBe(once);
  });

  it('keeps the list whole with no text and no author', () => {
    expect(pageOf(list, undefined, {})).toBe(`${list}\n`);
    expect(commitsIn(list)).toEqual([A, B]);
  });

  it('names only the account of a person', () => {
    expect(accountOf({ author: { login: 'ana', type: 'User' } })).toBe('ana');
    expect(accountOf({ author: { login: 'dependabot[bot]', type: 'Bot' } })).toBeUndefined();
    expect(accountOf({ author: null })).toBeUndefined();
  });
});
