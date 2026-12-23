// Runs again a job that no machine ever took: GitHub ends it after 15 minutes with «The job was not
// acquired by Runner of type hosted» (its macOS arm64 runners are short of capacity), and a person
// had to run it again by hand. Only that case: a job that ran a step, or ended for any other reason
// (a failure of its own, a newer run taking its place, a person cancelling it), is left as it is.
// rerun-unacquired.yml runs this when CI, Desktop or macOS ends. Usage: node rerun-unacquired.mjs <run id>,
// with GH_REPO and a GH_TOKEN that may write actions and read checks.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The first run and two more: a job still without a machine then is for a person to look at.
export const MAX_ATTEMPTS = 3;
const NOT_ACQUIRED = 'was not acquired by Runner';

const neverStarted = (job) =>
  job.status === 'completed' &&
  !['success', 'skipped'].includes(job.conclusion) &&
  !job.runner_id &&
  (job.steps ?? []).length === 0;

// Whether a newer run of the same workflow and branch does this job: then running the older one
// again would be for nothing, and on a pull request it would cancel the newer one (ci.yml).
function doneByANewer(run, job, api, jobsOf) {
  const branch = encodeURIComponent(run.head_branch);
  return api(`actions/workflows/${run.workflow_id}/runs?branch=${branch}&per_page=30`)
    .workflow_runs.filter(
      (other) =>
        other.run_number > run.run_number && other.head_repository?.id === run.head_repository?.id,
    )
    .some(
      (other) =>
        other.status !== 'completed' ||
        jobsOf(other.id).some((each) => each.name === job.name && each.conclusion !== 'skipped'),
    );
}

// One job at a time: the run that follows ends too, and brings the next one here. `api` asks this
// repository's REST API.
export function rerunUnacquired(runId, api) {
  const run = api(`actions/runs/${runId}`);
  if (run.run_attempt >= MAX_ATTEMPTS) return `attempt ${run.run_attempt}: not run again`;
  const jobsOf = (id) => api(`actions/runs/${id}/jobs?per_page=100`).jobs;
  const left = jobsOf(runId).find(
    (job) =>
      neverStarted(job) &&
      api(`check-runs/${job.id}/annotations`).some((note) => note.message?.includes(NOT_ACQUIRED)),
  );
  if (!left) return 'no job was left without a machine';
  if (doneByANewer(run, left, api, jobsOf)) return `${left.name}: a newer run does it`;
  api(`actions/jobs/${left.id}/rerun`, 'POST');
  return `running again: ${left.name} (attempt ${run.run_attempt + 1} of ${MAX_ATTEMPTS})`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const api = (path, method = 'GET') => {
    const out = execFileSync('gh', ['api', '-X', method, `repos/${process.env.GH_REPO}/${path}`], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    return out.trim() ? JSON.parse(out) : undefined;
  };
  console.log(rerunUnacquired(process.argv[2], api));
}
