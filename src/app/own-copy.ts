import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { guardedBranch } from '../core/board/model.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { makeCopy, prefixOf } from './copy.ts';
import { repoOfItem } from './gates.ts';
import { oteaHome } from './home.ts';
import { getItem, updateItem } from './items.ts';
import { liveBoardOf } from './next.ts';
import { paperworkOf } from './paperwork.ts';
import { processAlive } from './presence.ts';
import type { Env, Project } from './project.ts';
import { checkoutsOf, listRepos, projectCheckouts } from './repos.ts';

// What `otea next --claim --copy` does for the item it just claimed: Otea makes the agent's copy of
// the project (app/copy.ts), where the board names a branch and the project has Otea do the
// paperwork, writes the item's Branch itself (signed `otea`), and says to the agent in its own words
// where it is. Anything else it says why and changes nothing: the agent then makes its own, as the
// text of `next` says.

export type OwnCopy = {
  made: boolean;
  // What the agent is told, one line each.
  lines: string[];
  path?: string;
  branch?: string;
  base?: string;
};

const nothing = (...lines: string[]): OwnCopy => ({ made: false, lines });

// The base the board protects, else the repository's usual one.
function baseOf(checkout: string, named: string | undefined): string | undefined {
  if (named !== undefined && named !== '') return named;
  for (const usual of ['main', 'master']) {
    try {
      execFileSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${usual}`], {
        cwd: checkout,
        stdio: 'ignore',
        windowsHide: true,
      });
      return usual;
    } catch {
      // not this one
    }
  }
  return undefined;
}

export async function copyForItem(
  project: Project,
  id: string,
  { env = process.env, setup }: { env?: Env; setup?: Parameters<typeof makeCopy>[0]['setup'] } = {},
): Promise<OwnCopy> {
  if (paperworkOf(project) !== 'otea')
    return nothing(
      'Otea makes no copy in this project: make your own worktree, as the text above says.',
    );
  const item = getItem(project, id);
  const board = liveBoardOf(project, item.collection);
  const guard = board && guardedBranch(board.def);
  if (!board || !guard)
    return nothing(
      `${item.collection} takes no branch, so Otea made no copy: work where the step says.`,
    );
  // The repository the item is worked in: its repo field when the board has one, else the one repo
  // the project has. Two repos with none said is a question Otea does not guess.
  const named = repoOfItem(project, item);
  let checkouts: string[];
  if (typeof named === 'string' && named.trim() !== '')
    checkouts = checkoutsOf(project, named.trim(), env);
  else {
    const repos = listRepos(project, env);
    if (repos.length > 1)
      return nothing(
        `This project has ${repos.length} repositories and ${id} names none, so Otea made no copy: set its ${board.def.parts[guard.guard.repo ?? '']?.name ?? 'Repo'} and claim again, or make your own worktree.`,
      );
    checkouts = projectCheckouts(project, env);
  }
  const [checkout] = checkouts;
  if (checkout === undefined)
    return nothing(`Otea found no checkout of the repository of ${id}, so it made no copy.`);
  const base = baseOf(checkout, guard.guard.base);
  if (base === undefined)
    return nothing(`${id}'s board protects no base branch, so Otea made no copy.`);
  const out = await makeCopy({
    checkout,
    id,
    title: item.title,
    base,
    prefix: prefixOf(board.def.parts[guard.id]?.hint),
    slots: join(oteaHome(env), 'locks', 'copies'),
    alive: (pid) => processAlive(pid),
    ...(setup === undefined ? {} : { setup }),
  });
  if (!out.made) return nothing(out.why, ...out.lines.filter((line) => line !== out.why));
  const written = String(item.fields[guard.id] ?? '').trim();
  // The Branch is Otea's to write here: the copy has it, and it is the one the agent hands in.
  if (written !== out.branch) {
    updateItem(project, { id, fields: { [guard.name]: out.branch }, actor: OTEA_ACTOR });
  }
  const at = out.baseCommit === '' ? base : `${base} at ${out.baseCommit.slice(0, 7)}`;
  const deps = out.deps === 'none' ? '' : ' Its dependencies are in it.';
  return {
    made: true,
    path: out.path,
    branch: out.branch,
    base: out.base,
    lines: [
      `Your copy: ${out.path} (branch ${out.branch}, from ${at}).${deps} Work only there. Commit and push through the handoff command only: Otea does both.`,
      ...out.lines,
    ],
  };
}
