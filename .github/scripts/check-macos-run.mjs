// Nothing is released that the macOS workflow has not passed. No pull request runs on macOS (its
// runners are scarce; .github/workflows/macos.yml is run by hand), so release-please.yml runs this
// before it makes a tag and a Release: for a release pull request that was merged and is not
// released yet (`autorelease: pending`, release-please's own label), a green run of macos.yml must
// hold what was merged. Usage: node check-macos-run.mjs, in a checkout of the repository, with
// GH_REPO and a GH_TOKEN that may read actions and pull requests.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// What a run need not have seen: the texts that change no code (ci.yml's `full` says the same).
const TEXTS = /^(site\/|docs\/|whats-new\/|[^/]+\.md$)/;

// The first pending release with no green run for its content, or undefined. `api` asks this
// repository's REST API; `changed` lists the files that differ between two commits, or undefined
// when one of them cannot be had.
export function unproven(api, changed) {
  // The issues list filters by label as it is now; the search behind `gh pr list` lags a merge.
  const pending = api('issues?state=closed&labels=autorelease%3A%20pending&per_page=20').filter(
    (issue) => issue.pull_request?.merged_at,
  );
  if (pending.length === 0) return undefined;
  const runs = api(
    'actions/workflows/macos.yml/runs?event=workflow_dispatch&status=success&per_page=50',
  ).workflow_runs;
  for (const { number } of pending) {
    const pull = api(`pulls/${number}`);
    if (!pull.head.ref.startsWith('release-please--')) continue;
    const release = pull.merge_commit_sha;
    const holds = (run) => changed(run.head_sha, release)?.every((file) => TEXTS.test(file));
    if (!runs.some(holds)) return { number, release };
  }
  return undefined;
}

export function refusal({ number, release }) {
  return `The release of pull request #${number} waits for macOS: no green run of the macOS workflow holds ${release}. Run it (Actions > macOS > Run workflow, on main, or \`gh workflow run macos.yml --ref main\`) and, once it is green, run this job again. If main has other code by now, run it on a branch made at that commit: \`git push origin ${release}:refs/heads/macos-release\`, then \`gh workflow run macos.yml --ref macos-release\`.`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const run = (command, args) =>
    execFileSync(command, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const api = (path) => JSON.parse(run('gh', ['api', `repos/${process.env.GH_REPO}/${path}`]));
  const changed = (from, to) => {
    try {
      run('git', ['fetch', '--depth=1', 'origin', from, to]);
      const files = run('git', ['diff', '--name-only', '--no-renames', from, to]);
      return files.split('\n').filter(Boolean);
    } catch {
      return undefined;
    }
  };
  const missing = unproven(api, changed);
  if (missing) {
    console.log(`::error title=The release waits for macOS::${refusal(missing)}`);
    process.exit(1);
  }
  console.log('no release waits for a macOS run');
}
