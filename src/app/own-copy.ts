import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { guardedBranch } from '../core/board/model.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { listBoards } from '../store/boards.ts';
import { checksFor } from './checks.ts';
import { checkEnv, redact } from './checks-run.ts';
import { DEPS_BUDGET_MS, lookIn, makeCopy, prefixOf, readCopyMark } from './copy.ts';
import { repoOfItem } from './gates.ts';
import { oteaHome } from './home.ts';
import { otherBranches } from './item-copy.ts';
import { getItem, updateItem } from './items.ts';
import { judgeNamed, type Named } from './named-branch.ts';
import { liveBoardOf } from './next.ts';
import { paperworkOf } from './paperwork.ts';
import { processAlive } from './presence.ts';
import type { Env, Project } from './project.ts';
import { checkoutsOf, listRepos, projectCheckouts, repoNameAt } from './repos.ts';
import { runTree } from './run-tree.ts';
import { recordedTips, writtenByOtea } from './tips.ts';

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

// What the records of the item say of its branch, for the one rule of app/named-branch.ts.
function namedOf(
  project: Project,
  id: string,
  guard: { id: string; name: string },
  branch: string,
): Named {
  return {
    branch,
    written: writtenByOtea(project, id, [guard.id, guard.name], branch),
    recorded: recordedTips(project, id),
    guarded: listBoards(project.db, { archived: true }).flatMap((row) => {
      const each = row.collection === null ? undefined : liveBoardOf(project, row.collection);
      const protects = each && guardedBranch(each.def)?.guard.base;
      return protects ? [protects] : [];
    }),
    others: otherBranches(project, id),
  };
}

// Why Otea commits and pushes nothing on `branch` in `copy`, or undefined: what is known to be wrong
// with it (app/named-branch.ts, the handoff), asked before a handoff writes anything.
export async function branchNotItsOwn(
  project: Project,
  id: string,
  {
    copy,
    branch,
    guard,
  }: {
    copy: string;
    branch: string;
    guard: { id: string; name: string; base?: string | undefined };
  },
): Promise<string | undefined> {
  const look = lookIn(copy);
  const base = baseOf(copy, guard.base) ?? 'main';
  // Only a copy standing on another branch than it was made on needs it.
  let at = '';
  for (const ref of [`refs/remotes/origin/${base}`, `refs/heads/${base}`]) {
    const found = await look(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (found.started && found.code === 0) {
      at = found.output.trim();
      break;
    }
  }
  const field = String(getItem(project, id).fields[guard.id] ?? '').trim();
  const judged = await judgeNamed(look, {
    checkout: copy,
    id,
    base,
    baseCommit: at,
    named: namedOf(project, id, guard, field),
    folder: { path: copy, branch, mark: readCopyMark(copy) },
    handoff: true,
  });
  return 'why' in judged ? judged.why : undefined;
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
  let repoName = '*';
  try {
    repoName = repoNameAt(project, checkout, env);
  } catch {
    // A repo the project cannot name has the checks of every repo.
  }
  // The set-up the person accepted runs in the copy at the claim, when it could not be given its
  // dependencies by copying (the same words, the same limits as at the handoff; checks-run.ts).
  const accepted = checksFor(project, repoName);
  const command = accepted?.config.setup;
  const runSetup: Parameters<typeof makeCopy>[0]['setup'] | undefined =
    setup ??
    (command === undefined || accepted === undefined
      ? undefined
      : async (tree) => {
          const { env: scrubbed, secrets } = checkEnv(
            env as NodeJS.ProcessEnv,
            accepted.config.env,
          );
          const ran = await runTree(command, [], {
            cwd: tree,
            env: scrubbed,
            shell: true,
            timeoutMs: DEPS_BUDGET_MS,
          });
          return {
            ok: ran.started && !ran.timedOut && ran.code === 0,
            output: ran.timedOut
              ? `it took over ${Math.round(DEPS_BUDGET_MS / 1000)} s; Otea runs it when you hand in`
              : redact(ran.output, secrets),
          };
        });
  const written = String(item.fields[guard.id] ?? '').trim();
  const out = await makeCopy({
    checkout,
    id,
    named: namedOf(project, id, guard, written),
    title: item.title,
    base,
    prefix: prefixOf(board.def.parts[guard.id]?.hint),
    slots: join(oteaHome(env), 'locks', 'copies'),
    alive: (pid) => processAlive(pid),
    ...(runSetup === undefined ? {} : { setup: runSetup }),
    ...(command === undefined ? {} : { setupCommand: command }),
  });
  if (!out.made) return nothing(out.why, ...out.lines.filter((line) => line !== out.why));
  // The Branch is Otea's to write here: the copy has it, and it is the one the agent hands in.
  if (written !== out.branch) {
    updateItem(project, { id, fields: { [guard.name]: out.branch }, actor: OTEA_ACTOR });
  }
  const since = out.baseCommit === '' ? base : `${base} at ${out.baseCommit.slice(0, 7)}`;
  const at = out.named ? `the branch ${id} names` : `from ${since}`;
  const ran = checksLine(project, repoName);
  const deps = out.deps === 'none' ? '' : ' Its dependencies are in it.';
  return {
    made: true,
    path: out.path,
    branch: out.branch,
    base: out.base,
    lines: [
      `Your copy: ${out.path} (branch ${out.branch}, ${at}).${deps} Work only there. Commit and push through the handoff command only: Otea does both.`,
      ...out.lines,
      ...(ran === undefined ? [] : [ran]),
    ],
  };
}

// What the agent is told of the checks: that Otea runs them when it hands in, which, what the person
// accepted and when, and about how long they take (from the runs that passed), so it runs only what
// it needs while it works. Nothing when the project has accepted none.
export function checksLine(project: Project, repo: string): string | undefined {
  const accepted = checksFor(project, repo);
  if (!accepted) return undefined;
  const checks = accepted.config.checks.filter(({ when }) => when !== 'manual');
  if (checks.length === 0) return undefined;
  const took = (
    project.db
      .prepare(
        'SELECT results FROM checks_run WHERE ok = 1 AND config_hash = ? ORDER BY id DESC LIMIT 5',
      )
      .all(accepted.hash) as { results: string }[]
  ).map((row) =>
    (JSON.parse(row.results) as { seconds: number; cached?: boolean }[])
      .filter(({ cached }) => cached !== true)
      .reduce((sum, each) => sum + each.seconds, 0),
  );
  const about =
    took.length === 0
      ? ''
      : ` and take about ${Math.max(1, Math.round(took.reduce((a, b) => a + b, 0) / took.length / 60))} min`;
  return `Otea runs the project's checks when you hand in (${checks.map(({ name, run }) => `${name}: ${run}`).join('; ')}${about}; accepted by the person on ${accepted.at.slice(0, 10)}): run only what you need while you work, never to repeat them. Otea attaches the diff and their output.`;
}
