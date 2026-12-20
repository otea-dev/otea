import { execFileSync } from 'node:child_process';
import { checksFor } from '../app/checks.ts';
import { runChecks } from '../app/checks-run.ts';
import { getItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { paperworkOf } from '../app/paperwork.ts';
import type { Project } from '../app/project.ts';
import { repoNameAt } from '../app/repos.ts';
import { guardedBranch } from '../core/board/model.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { checkoutRoot, commitsOver, currentBranch } from './gitrepo.ts';
import { doPaperwork, type OneCommand, type Paperwork } from './handoff-one.ts';

// Otea's checks at a handoff, where the project has Otea do the paperwork (app/paperwork.ts): the
// agent's own `otea handoff --commit` commits its copy, Otea runs what the person accepted on that
// commit, and only when all of it passed does the handoff go on (the diff, the outputs, the fields,
// the move: handoff-one.ts). Anything else stops it, hands nothing in, and says what, with the same
// command to run again. Where the project has not accepted checks the handoff goes on as it always
// did, and says that Otea ran nothing.

export type Staged = {
  id: string;
  tip: string;
  root: string;
  repo: string;
  // The commit's base, and the files the change touches against it.
  base: string;
  files: string[];
  scriptsChanged: string[];
  lines: string[];
};

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

// The scripts of the manifest that the change touches (names), between the base and the tip.
function scriptsTouched(root: string, base: string, tip: string): string[] {
  const read = (ref: string): Record<string, unknown> => {
    try {
      const parsed = JSON.parse(git(root, 'show', `${ref}:package.json`)) as {
        scripts?: Record<string, unknown>;
      };
      return parsed.scripts ?? {};
    } catch {
      return {};
    }
  };
  const before = read(base);
  const after = read(tip);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((name) => before[name] !== after[name])
    .sort();
}

// The first half: verify, commit, and say the tip. Undefined where Otea does not do the checks (the
// agent's paperwork, a board that takes no branch, nothing committed over the base).
export function stageFor(
  project: Project,
  one: OneCommand,
  who: { id: string; actor: Actor; channel: 'cli' | 'mcp'; cwd: string },
): Staged | undefined {
  if (one.commit === undefined || paperworkOf(project) !== 'otea') return undefined;
  const item = getItem(project, who.id);
  const board = liveBoardOf(project, item.collection);
  const guard = board && guardedBranch(board.def);
  if (!guard) return undefined;
  const staged: Paperwork = doPaperwork(project, { ...one, stage: 'commit' }, who);
  // The item's own copy, where the commit was made (the command may be run from anywhere).
  const root = staged.copy ?? checkoutRoot(who.cwd) ?? who.cwd;
  const tip = staged.tip;
  if (tip === undefined) return undefined;
  const base = guard.guard.base;
  const bases = [...(base ? [base, `origin/${base}`] : []), 'origin/HEAD', 'main', 'master'];
  const here = currentBranch(root);
  const over = here === '' ? undefined : commitsOver(root, here, bases);
  // Nothing over the base: the handoff's own refusal says so (or --no-changes), and no check runs.
  if (!over || over.count === 0) return undefined;
  let files: string[] = [];
  try {
    files = git(root, 'diff', '--name-only', '-z', `${over.base}...${tip}`)
      .split('\0')
      .filter((name) => name !== '');
  } catch {
    // The files the change touches only feed a notice; the checks run without them.
  }
  let repo = '*';
  try {
    repo = repoNameAt(project, root);
  } catch {
    // A repo the project cannot name has the checks of every repo.
  }
  return {
    id: who.id,
    tip,
    root,
    repo,
    base: over.base,
    files,
    scriptsChanged: files.includes('package.json') ? scriptsTouched(root, over.base, tip) : [],
    lines: staged.lines,
  };
}

const seconds = (n: number) => `${n} s`;

// The second half: run the accepted checks on the tip. Throws the refusal when they do not pass.
export async function checksStep(
  project: Project,
  staged: Staged,
): Promise<{ lines: string[]; checked?: NonNullable<OneCommand['checked']> }> {
  if (checksFor(project, staged.repo) === undefined)
    return { lines: ['No checks are set for this project: Otea ran nothing.'] };
  const outcome = await runChecks(project, {
    id: staged.id,
    tree: staged.root,
    tip: staged.tip,
    repo: staged.repo,
    changedFiles: staged.files,
    scriptsChanged: staged.scriptsChanged,
  });
  if (outcome.kind === 'none')
    return { lines: ['No checks are set for this project: Otea ran nothing.'] };
  if (outcome.kind === 'failed') throw new OteaError('missing_fields', outcome.text);
  const said = outcome.results
    .map(
      ({ name, seconds: took, cached }) =>
        `${name} passed (${cached ? 'as on this commit before' : seconds(took)})`,
    )
    .join(', ');
  return {
    lines: [
      `Otea ran the project's checks on ${staged.tip.slice(0, 7)}: ${said}.`,
      ...(outcome.manual.length > 0
        ? [`Not run by Otea (they need a screen or a service): ${outcome.manual.join(', ')}.`]
        : []),
    ],
    checked: {
      tip: staged.tip,
      results: outcome.results.map(({ name, run, seconds: took, cached, output }) => ({
        name,
        run,
        seconds: took,
        cached,
        output,
      })),
      manual: outcome.manual,
    },
  };
}
