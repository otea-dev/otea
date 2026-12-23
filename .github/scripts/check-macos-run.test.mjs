import { describe, expect, it } from 'vitest';
import { pendingReleases } from './check-macos-run.mjs';

const merged = {
  number: 7,
  state: 'closed',
  labels: ['autorelease: pending'],
  pull_request: { merged_at: '2026-01-01T00:00:00Z' },
};

// A green run started by hand whose commit differs from the release in `files`; `over` says what
// else it was.
const run = (files, over) => ({
  event: 'workflow_dispatch',
  conclusion: 'success',
  files,
  ...over,
});

// The REST API of one repository, which filters as the query asks: its issues, their pull request
// and the runs of the macOS workflow. `changed` answers what differs between a run and the release.
function repository({ issues = [merged], head = 'release-please--x', runs = {} } = {}) {
  const api = (path) => {
    const { pathname, searchParams } = new URL(path, 'https://repository.test/');
    const asked = (name, value) => !searchParams.has(name) || searchParams.get(name) === value;
    if (pathname === '/issues') {
      return issues.filter(
        (issue) =>
          asked('state', issue.state) &&
          (!searchParams.has('labels') || issue.labels.includes(searchParams.get('labels'))),
      );
    }
    if (pathname === '/pulls/7') return { head: { ref: head }, merge_commit_sha: 'released' };
    if (pathname === '/actions/workflows/macos.yml/runs') {
      return {
        workflow_runs: Object.entries(runs)
          .filter(([, each]) => asked('event', each.event) && asked('status', each.conclusion))
          .map(([head_sha]) => ({ head_sha })),
      };
    }
    throw new Error(`asked for ${path}`);
  };
  const changed = (from, to) => (to === 'released' ? runs[from]?.files : undefined);
  return [api, changed];
}

const waits = { proven: false, missing: { number: 7, release: 'released' } };

describe('a merged release pull request with no release yet', () => {
  it.each([
    ['there is no macOS run', {}],
    ['the run failed', { old: run([], { conclusion: 'failure' }) }],
    ['the run was not started by hand', { old: run([], { event: 'push' }) }],
    ['the run is of other code', { old: run(['docs/desk.md', 'src/app/items.ts']) }],
    ['the run is older than a version bump', { old: run(['CHANGELOG.md', 'package.json']) }],
    ['the run is older than a workflow change', { old: run(['.github/workflows/macos.yml']) }],
    ['what the run saw cannot be had', { gone: run(undefined) }],
  ])('waits when %s', (_, runs) => {
    expect(pendingReleases(...repository({ runs }))).toEqual(waits);
  });

  it.each([
    ['ran on the very content', { same: run([]) }],
    [
      'ran before only texts changed',
      { before: run(['whats-new/1.0.0.json', 'docs/a.md', 'site/a.mjs', 'README.md']) },
    ],
    ['is one of several', { old: run(['src/a.ts']), good: run([]) }],
  ])('is proven when a green run %s', (_, runs) => {
    expect(pendingReleases(...repository({ runs }))).toEqual({ proven: true });
  });
});

// Proven is what lets release-please make a Release: nothing pending proves nothing.
describe('nothing to release', () => {
  it.each([
    ['no pull request is labelled pending', { issues: [{ ...merged, labels: [] }] }],
    [
      'the pending one was closed unmerged',
      { issues: [{ ...merged, pull_request: { merged_at: null } }] },
    ],
    ['the labelled one is not release-please’s', { head: 'feat/x' }],
  ])('proves nothing and asks for no run when %s', (_, state) => {
    expect(pendingReleases(...repository(state))).toEqual({ proven: false });
  });
});
