import { describe, expect, it } from 'vitest';
import { needlessRelease, problemWith, TYPES } from './check-commits.mjs';

describe('the commit subjects a pull request may carry', () => {
  it('accepts every type release-please knows, with a scope, a bang or neither', () => {
    for (const type of TYPES) {
      expect(problemWith(`${type}: say the thing`)).toBeUndefined();
      expect(problemWith(`${type}(board): say the thing`)).toBeUndefined();
      expect(problemWith(`${type}(board)!: say the thing`)).toBeUndefined();
      expect(problemWith(`${type}!: say the thing`)).toBeUndefined();
    }
  });

  it('accepts what Dependabot, release-please and GitHub write', () => {
    for (const subject of [
      'chore(deps): bump the npm-minor-patch group across 1 directory with 8 updates',
      'chore(deps-dev): bump vitest from 5.1.0 to 5.1.1',
      'chore: release 0.2.0',
      'Revert "feat(board): a thing"',
      'Merge pull request #12 from otea-dev/branch',
      "Merge branch 'main' into fix/thing",
      "Merge remote-tracking branch 'origin/main' into fix/thing",
    ]) {
      expect(problemWith(subject), subject).toBeUndefined();
    }
  });

  it('refuses what release-please would skip or misread', () => {
    for (const subject of [
      'Update the board',
      'fix the board',
      'Fix: the board',
      'fix:the board',
      'fix: ',
      'fix(): the board',
      'wip: the board',
      'feature: the board',
      'fixup! fix: the board',
      'revert the board',
      '',
    ]) {
      expect(problemWith(subject), subject).toBeDefined();
    }
  });
});

describe('a commit that would open a release', () => {
  // what opened the 0.10.0 proposal with nothing new in Otea (2026-12-14)
  const outside = ['.github/workflows/ci.yml', 'AGENTS.md', 'docs/development.md', 'site/a.mjs'];

  it('is refused when nothing it touches is in the product', () => {
    for (const subject of [
      'feat(docs): keep the Spanish twins honest',
      'fix(docs): a twin that is behind warns',
      'fix: the workflow',
      'ci!: a thing',
    ])
      expect(needlessRelease(subject, outside), subject).toBeDefined();
  });

  it('is accepted when it touches the product, or only the site, or has a type that releases nothing', () => {
    expect(needlessRelease('fix(cli): the path', [...outside, 'src/cli/main.ts'])).toBeUndefined();
    expect(needlessRelease('feat(desktop): a window', ['desktop/src/main.ts'])).toBeUndefined();
    expect(needlessRelease('fix(site): the line', ['site/a.mjs'])).toBeUndefined();
    expect(needlessRelease('docs: the Spanish pages', outside)).toBeUndefined();
    expect(needlessRelease('ci: the docs job', outside)).toBeUndefined();
  });
});
