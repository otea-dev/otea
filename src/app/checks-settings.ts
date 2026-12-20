import { type Accepted, allChecks, openProposals, type Proposal, suggestChecks } from './checks.ts';
import { paperworkOf } from './paperwork.ts';
import type { Env, Project } from './project.ts';
import { checkoutsOf, listRepos } from './repos.ts';

// What Settings › Checks shows (the desk's signed-in route): the repos the project knows, the checks in
// force for each (and for every repo, `*`), and the proposals that wait for the person. Reading it
// is when Otea suggests, once for each repo with none in force, what the repository's own files hint
// at (app/checks.ts `suggestChecks`): a proposal like any other, never in force.

export type ChecksSettings = {
  // Whether Otea runs the checks at all: only where it does the project's paperwork.
  runs: boolean;
  repos: string[];
  inForce: Accepted[];
  proposals: Proposal[];
};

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
  return {
    runs: paperworkOf(project) === 'otea',
    repos,
    inForce: allChecks(project),
    proposals: openProposals(project),
  };
}
