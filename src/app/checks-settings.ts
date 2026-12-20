import { type Accepted, allChecks, openProposals, type Proposal, suggestChecks } from './checks.ts';
import { failingLines } from './checks-run.ts';
import { paperworkOf } from './paperwork.ts';
import type { Env, Project } from './project.ts';
import { checkoutsOf, listRepos } from './repos.ts';

// What Settings › Checks shows (the desk's signed-in route): the repos the project knows, the checks in
// force for each (and for every repo, `*`), and the proposals that wait for the person. Reading it
// is when Otea suggests, once for each repo with none in force, what the repository's own files hint
// at (app/checks.ts `suggestChecks`): a proposal like any other, never in force.

// The first time Otea ran what the person accepted (by its hash), so that a command that fails as it
// is, the first time it ever ran, is told to them and not only to the agent that met it. A proposal is
// never run before it is accepted.
export type FirstRun = {
  item: string;
  at: string;
  ok: boolean;
  // The check that did not pass, and what it printed (the lines that say what failed).
  failed?: { name: string; printed: string };
};

export type ChecksSettings = {
  // Whether Otea runs the checks at all: only where it does the project's paperwork.
  runs: boolean;
  repos: string[];
  inForce: Accepted[];
  proposals: Proposal[];
  // By the hash of each version in force.
  firstRuns: Record<string, FirstRun>;
};

function firstRunsOf(project: Project, forced: readonly Accepted[]): Record<string, FirstRun> {
  const out: Record<string, FirstRun> = {};
  for (const { hash } of forced) {
    const row = project.db
      .prepare(
        'SELECT item_id, at, ok, results FROM checks_run WHERE config_hash = ? ORDER BY id LIMIT 1',
      )
      .get(hash) as { item_id: string; at: string; ok: number; results: string } | undefined;
    if (!row) continue;
    const results = JSON.parse(row.results) as {
      name: string;
      code: number | null;
      output: string;
      timedOut: boolean;
      error?: string;
    }[];
    const bad = results.find(
      (each) => each.code !== 0 || each.timedOut || each.error !== undefined,
    );
    out[hash] = {
      item: row.item_id,
      at: row.at,
      ok: row.ok === 1,
      ...(bad ? { failed: { name: bad.name, printed: failingLines(bad.output, 8) } } : {}),
    };
  }
  return out;
}

export function checksSettings(project: Project, env: Env = process.env): ChecksSettings {
  const repos = listRepos(project, env).map(({ name }) => name);
  for (const repo of repos) {
    const [root] = checkoutsOf(project, repo, env);
    if (root === undefined) continue;
    try {
      suggestChecks(project, repo, root);
    } catch {
      // A repository that cannot be read suggests nothing; the person can still write the checks.
    }
  }
  const inForce = allChecks(project);
  return {
    runs: paperworkOf(project) === 'otea',
    repos,
    inForce,
    proposals: openProposals(project),
    firstRuns: firstRunsOf(project, inForce),
  };
}
