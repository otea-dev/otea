import { describe, expect, it } from 'vitest';
import { unproven } from './check-macos-run.mjs';

const merged = { number: 7, pull_request: { merged_at: '2026-01-01T00:00:00Z' } };

// The REST API of one repository: the closed issues labelled pending, their pull requests and the
// green runs of the macOS workflow; `changed` answers from a table of what differs from the release.
function repository({ pending = [merged], head = 'release-please--x', runs = {} } = {}) {
  const api = (path) => {
    if (path.startsWith('issues?')) return pending;
    if (path === 'pulls/7') return { head: { ref: head }, merge_commit_sha: 'released' };
    if (path.startsWith('actions/workflows/macos.yml/runs')) {
      return { workflow_runs: Object.keys(runs).map((head_sha) => ({ head_sha })) };
    }
    throw new Error(`asked for ${path}`);
  };
  const changed = (from, to) => (to === 'released' ? runs[from] : undefined);
  return [api, changed];
}

const waits = { number: 7, release: 'released' };

describe('a merged release pull request with no release yet', () => {
  it.each([
    ['there is no green macOS run', {}],
    ['the run is of other code', { runs: { old: ['docs/desk.md', 'src/app/items.ts'] } }],
    ['the run is older than a version bump', { runs: { old: ['CHANGELOG.md', 'package.json'] } }],
    ['the run is older than a workflow change', { runs: { old: ['.github/workflows/macos.yml'] } }],
    ['what the run saw cannot be had', { runs: { gone: undefined } }],
  ])('waits when %s', (_, state) => {
    expect(unproven(...repository(state))).toEqual(waits);
  });

  it.each([
    ['ran on the very content', { runs: { same: [] } }],
    [
      'ran before only texts changed',
      { runs: { before: ['whats-new/1.0.0.json', 'docs/a.md', 'site/a.mjs', 'README.md'] } },
    ],
    ['is one of several', { runs: { old: ['src/a.ts'], good: [] } }],
  ])('goes on when a green run %s', (_, state) => {
    expect(unproven(...repository(state))).toBeUndefined();
  });
});

describe('nothing to release', () => {
  it.each([
    ['no pull request is pending', { pending: [] }],
    [
      'the pending one was closed unmerged',
      { pending: [{ ...merged, pull_request: { merged_at: null } }] },
    ],
    ['the labelled one is not release-please’s', { head: 'feat/x' }],
  ])('asks for no run when %s', (_, state) => {
    expect(unproven(...repository(state))).toBeUndefined();
  });
});
