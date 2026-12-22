import { describe, expect, it } from 'vitest';
import { MAX_ATTEMPTS, rerunUnacquired } from './rerun-unacquired.mjs';

const NOT_ACQUIRED =
  'The job was not acquired by Runner of type hosted even after multiple attempts';

const run = (over = {}) => ({
  run_attempt: 1,
  run_number: 5,
  workflow_id: 1,
  head_branch: 'feat/x',
  head_repository: { id: 9 },
  ...over,
});
const lost = {
  id: 11,
  name: 'check (macos)',
  status: 'completed',
  conclusion: 'cancelled',
  runner_id: 0,
  steps: [],
};

// The REST API of one repository: the run, its jobs and their annotations, and the newer runs.
function repository({ this: self = run(), jobs = [lost], note = NOT_ACQUIRED, newer = [] } = {}) {
  const posted = [];
  const api = (path, method = 'GET') => {
    if (method === 'POST') return posted.push(path);
    if (path === 'actions/runs/100') return self;
    if (path.startsWith('actions/runs/100/jobs')) return { jobs };
    if (path.startsWith('check-runs/')) return note ? [{ message: note }] : [];
    if (path.startsWith('actions/workflows/1/runs')) {
      return { workflow_runs: [self, ...newer.map(({ jobs: _, ...other }) => other)] };
    }
    const other = newer.find((each) => path.startsWith(`actions/runs/${each.id}/jobs`));
    if (other) return { jobs: other.jobs };
    throw new Error(`asked for ${path}`);
  };
  return { api, posted };
}

describe('a job that no machine took', () => {
  it('is run again', () => {
    const { api, posted } = repository();

    expect(rerunUnacquired('100', api)).toBe('running again: check (macos) (attempt 2 of 3)');
    expect(posted).toEqual(['actions/jobs/11/rerun']);
  });

  it.each([
    ['failed of its own', { jobs: [{ ...lost, conclusion: 'failure', runner_id: 3 }] }],
    ['ran some steps before it was cancelled', { jobs: [{ ...lost, steps: [{ number: 1 }] }] }],
    ['was cancelled by a newer run', { note: 'Canceling since a higher priority request exists' }],
    ['was cancelled with nothing said', { note: '' }],
    ['was skipped', { jobs: [{ ...lost, conclusion: 'skipped' }] }],
    ['has been tried enough', { this: run({ run_attempt: MAX_ATTEMPTS }) }],
  ])('is not the one that %s', (_, state) => {
    const { api, posted } = repository(state);

    rerunUnacquired('100', api);

    expect(posted).toEqual([]);
  });

  const newer = (over) => ({
    id: 101,
    run_number: 6,
    status: 'completed',
    head_repository: { id: 9 },
    jobs: [{ name: 'check (macos)', conclusion: 'success' }],
    ...over,
  });

  it.each([
    ['is still going', newer({ status: 'in_progress', jobs: [] })],
    ['did that job', newer()],
  ])('is left to a newer run of the branch that %s', (_, other) => {
    const { api, posted } = repository({ newer: [other] });

    rerunUnacquired('100', api);

    expect(posted).toEqual([]);
  });

  it.each([
    ['skipped that job', newer({ jobs: [{ name: 'check (macos)', conclusion: 'skipped' }] })],
    ['is of a fork’s branch of the same name', newer({ head_repository: { id: 2 } })],
  ])('is run again when the newer run %s', (_, other) => {
    const { api, posted } = repository({ newer: [other] });

    rerunUnacquired('100', api);

    expect(posted).toEqual(['actions/jobs/11/rerun']);
  });
});
