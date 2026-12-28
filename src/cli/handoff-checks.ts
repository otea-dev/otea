import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { makeCheckCopy } from '../app/check-copy.ts';
import { allChecks, checksFor } from '../app/checks.ts';
import { DEFAULT_BUDGET_MS, runChecks } from '../app/checks-run.ts';
import { readCopyMark } from '../app/copy.ts';
import { oteaHome } from '../app/home.ts';
import { getItem } from '../app/items.ts';
import { liveBoardOf } from '../app/next.ts';
import { paperworkOf } from '../app/paperwork.ts';
import { processAlive } from '../app/presence.ts';
import type { Project } from '../app/project.ts';
import { repoNameAt, UnknownRepo } from '../app/repos.ts';
import type { TurnsSystem } from '../app/turns.ts';
import { isClosed, isLandStep, positionOf } from '../core/board/engine.ts';
import { type BoardDefinition, DONE, guardedBranch, stepIndex } from '../core/board/model.ts';
import { stateByName } from '../core/board/reading.ts';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { checkoutRoot, commitsOver, copiesOf, currentBranch } from './gitrepo.ts';
import { doPaperwork, type OneCommand, type Paperwork } from './handoff-one.ts';

// Otea's checks at a handoff, where the project has Otea do the paperwork (app/paperwork.ts): the
// agent's own `otea handoff` commits its copy when it asks (`--commit`), Otea runs what the person
// accepted on the commit the branch holds, and only when all of it passed does the handoff go on (the
// diff, the outputs, the fields, the move: handoff-one.ts). Anything else stops it, hands nothing in,
// and says what, with the same command to run again.
//
// Every handoff that asks for the review of a branch goes through the checks, however it is written:
// with `--commit` or without it, from the command line or over MCP. An agent that hands in the old
// way (its own commit, then the plain handoff) is checked too, on the commit it made; work nobody
// committed is refused, because only a commit is checked. There is no way round: the only handoffs
// that are not checked are those that ask for no review of a branch (a step that hands no branch, a
// way back, a handoff with no code, the land step) and those of a project with no checks accepted
// (which the review says, from the same source: `noChecksOf`).

export type Staged = {
  id: string;
  tip: string;
  root: string;
  repo: string;
  // The commit's base, and the files the change touches against it.
  base: string;
  files: string[];
  scriptsChanged: string[];
  depsChanged: string[];
  scripts: Record<string, string>;
  lines: string[];
  // The folder that has the branch when it is not Otea's copy of the item (an agent in a worktree of
  // its harness): the checks run in a copy of Otea's made at the commit, never there.
  via?: string;
  // The person's checkout, where that copy is made and its dependencies come from.
  checkout?: string;
};

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

// The manifest at a commit, or nothing.
function manifestAt(
  root: string,
  ref: string,
): { scripts: Record<string, unknown>; fields: Record<string, unknown> } {
  try {
    const parsed = JSON.parse(git(root, 'show', `${ref}:package.json`)) as Record<string, unknown>;
    return {
      scripts: (parsed.scripts ?? {}) as Record<string, unknown>,
      fields: parsed,
    };
  } catch {
    return { scripts: {}, fields: {} };
  }
}

// The fields of the manifest that say which dependencies an install brings.
const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
  'overrides',
  'resolutions',
  'pnpm',
  'packageManager',
  'workspaces',
  'bundledDependencies',
  'trustedDependencies',
] as const;

// What the change touches in the manifest, between the base and the tip: the scripts (names), the
// dependency fields (names), and the scripts of the tip as they stand.
function manifestTouched(
  root: string,
  base: string,
  tip: string,
): { scripts: string[]; deps: string[]; at: Record<string, string> } {
  const before = manifestAt(root, base);
  const after = manifestAt(root, tip);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const names = [...new Set([...Object.keys(before.scripts), ...Object.keys(after.scripts)])];
  const at: Record<string, string> = {};
  for (const [name, body] of Object.entries(after.scripts))
    if (typeof body === 'string') at[name] = body;
  return {
    scripts: names.filter((name) => !same(before.scripts[name], after.scripts[name])).sort(),
    deps: DEPENDENCY_FIELDS.filter((field) => !same(before.fields[field], after.fields[field])),
    at,
  };
}

const DEFAULT_BASES = ['origin/HEAD', 'main', 'master'];

// Whether the handoff of `id` asks for the review of a branch, and Otea therefore runs the checks the
// person accepted: the project has Otea do the paperwork and has accepted checks, the item is at a step
// an agent does (never the land step), its board guards a branch and the item names one that is not
// the base, and the move goes forward (not back for another round, not a handoff with no code).
// `forward`: whether the move the agent asked for goes on to a later step.
export function asksChecks(
  project: Project,
  id: string,
  actor: Actor,
  forward: (def: BoardDefinition, step: string) => boolean,
  noChange: boolean,
  // The fields the handoff itself sets (`--field "Rama=feat/x"`): the branch it names counts, as the one
  // the item has when it has none yet.
  given: Readonly<Record<string, string>> = {},
): boolean {
  if (actor.kind !== 'agent' || noChange) return false;
  if (paperworkOf(project) !== 'otea' || allChecks(project).length === 0) return false;
  const item = getItem(project, id);
  const board = liveBoardOf(project, item.collection);
  const guard = board && guardedBranch(board.def);
  const position = positionOf(item.state);
  if (!board || !guard || isClosed(position) || position.phase !== 'doing') return false;
  if (isLandStep(board.def, position.step) || !forward(board.def, position.step)) return false;
  const named = Object.entries(given).find(
    ([key]) => key.trim().toLowerCase() === guard.name.trim().toLowerCase() || key === guard.id,
  )?.[1];
  const branch = String(named ?? item.fields[guard.id] ?? '').trim();
  return branch !== '' && branch !== guard.guard.base;
}

// The same question for a move: an agent that moves its item out of its step into the review (or
// along, or to Done) hands it in, and it is no way round the checks. `to` is what the agent typed.
// A move back to an earlier step or a discard is no handoff.
export function movesForward(to: string) {
  return (def: BoardDefinition, step: string): boolean => {
    const target = positionOf(stateByName(def, to));
    if (isClosed(target)) return target.closed === DONE;
    return stepIndex(def, target.step) >= stepIndex(def, step);
  };
}

// What judging whether a handoff asks for the checks may never do is let it through when the judging
// itself failed (a locked database, a record that cannot be read): that is a refusal, with its reason.
export function judgeChecks(run: () => boolean, said: string): boolean {
  try {
    return run();
  } catch (error) {
    // Otea's own refusals (an unknown item, a step that is not the agent's) say themselves.
    if (error instanceof OteaError) throw error;
    const why = error instanceof Error ? error.message : String(error);
    throw new OteaError(
      'invalid_transition',
      `${said}: Otea could not tell whether this project's accepted checks apply to it (${why}). Nothing was handed in: run the same command again.`,
    );
  }
}

// A move that is a handoff in a project where Otea runs the checks is refused: the checks run in the
// handoff, and the handoff is `otea handoff <id> --commit "<message>"`.
export function refuseMoveWithoutChecks(
  project: Project,
  id: string,
  actor: Actor,
  to: string,
): void {
  const asks = judgeChecks(
    () => asksChecks(project, id, actor, movesForward(to), false),
    `Not moved ${id}`,
  );
  if (asks)
    throw new OteaError(
      'invalid_transition',
      `Not moved ${id}: in this project Otea runs the checks the person accepted when a branch is handed in, and a move is no way round them. Hand it in with otea handoff ${id} --commit "<message>" (or, if you committed it yourself, otea handoff ${id} with its note and fields).`,
    );
}

// Why a handoff stops where the checks cannot be matched to the repository, in plain words.
export const unmatchedText = (error: UnknownRepo): string =>
  `Not handed in: the checks of this project could not be matched to this repository (${error.message}). The person says it is the same project in Configuración (Settings), and then the same command is run again. Nothing was handed in.`;

// The first half: verify, commit when asked, and say the tip. Undefined where Otea does not do the
// checks (the agent's paperwork, a board that takes no branch, nothing committed over the base).
export async function stageFor(
  project: Project,
  one: OneCommand,
  who: { id: string; actor: Actor; channel: 'cli' | 'mcp'; cwd: string },
  forced = false,
): Promise<Staged | undefined> {
  if (paperworkOf(project) !== 'otea') return undefined;
  if (one.commit === undefined && !forced) return undefined;
  const item = getItem(project, who.id);
  const board = liveBoardOf(project, item.collection);
  const guard = board && guardedBranch(board.def);
  if (!guard) return undefined;
  const staged: Paperwork = await doPaperwork(project, { ...one, stage: 'commit' }, who);
  // The item's own copy, where the commit was made (the command may be run from anywhere).
  const root = staged.copy ?? staged.via ?? checkoutRoot(who.cwd) ?? who.cwd;
  const tip = staged.tip;
  if (tip === undefined) return undefined;
  const base = guard.guard.base;
  // Measured from the base the copy was made from, never the person's local base, which may be behind.
  const began = readCopyMark(root)?.baseCommit;
  const bases = [
    ...(began ? [began] : []),
    ...(base ? [base, `origin/${base}`] : []),
    ...DEFAULT_BASES,
  ];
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
  } catch (error) {
    // A repository Otea cannot name (a remote added after it first saw it, until the person says it is
    // the same project) has no checks it can match: where some are accepted for one repo, it hands
    // nothing in as if none were set, and says why. The project's own `*` checks apply to every repo.
    if (
      error instanceof UnknownRepo &&
      allChecks(project).some((accepted) => accepted.repo !== '*')
    )
      throw new OteaError('missing_fields', unmatchedText(error));
  }
  const manifest = files.includes('package.json')
    ? manifestTouched(root, over.base, tip)
    : { scripts: [], deps: [], at: manifestTouched(root, tip, tip).at };
  return {
    id: who.id,
    tip,
    root,
    repo,
    base: over.base,
    files,
    scriptsChanged: manifest.scripts,
    depsChanged: manifest.deps,
    scripts: manifest.at,
    lines: staged.lines,
    ...(staged.via === undefined
      ? {}
      : { via: staged.via, checkout: copiesOf(root, here)?.main ?? staged.via }),
  };
}

const seconds = (n: number) => `${n} s`;

// The sentence for a project where Otea ran no check, from one place (the review says it too).
export const NO_CHECKS_LINE = 'No checks are set for this project: Otea ran nothing.';
export const MANUAL_ONLY_LINE = (names: readonly string[]): string =>
  `Every check of this project needs a screen or a service Otea cannot start (${names.join(', ')}): Otea ran nothing.`;

export { DEFAULT_BUDGET_MS };

// The second half: run the accepted checks on the tip. Throws the refusal when they do not pass, and
// the «not a failure, run it again» when the budget ran out. `budgetMs: undefined`: no limit.
export async function checksStep(
  project: Project,
  staged: Staged,
  budgetMs: number | undefined,
  // What the checks ask of the computer while the person's turns are on.
  turns: { system: TurnsSystem; signal: AbortSignal },
): Promise<{ lines: string[]; checked?: NonNullable<OneCommand['checked']> }> {
  if (checksFor(project, staged.repo) === undefined) return { lines: [NO_CHECKS_LINE] };
  // A commit in a folder that is not Otea's copy of the item is checked in a copy of Otea's, made at
  // that very commit and taken away after: never in the agent's folder, never in the person's.
  let tree = staged.root;
  let dispose: (() => Promise<void>) | undefined;
  const lines: string[] = [];
  if (staged.via !== undefined) {
    const made = await makeCheckCopy({
      checkout: staged.checkout ?? staged.via,
      id: staged.id,
      tip: staged.tip,
      slots: join(oteaHome(process.env), 'locks', 'copies'),
      alive: processAlive,
    });
    if ('why' in made)
      throw new OteaError(
        'missing_fields',
        `Not handed in: ${staged.via} is not Otea's copy of ${staged.id}, and Otea could not make the copy it runs the checks in: ${made.why}. Nothing was checked; run the same command again.`,
      );
    tree = made.path;
    dispose = made.dispose;
    lines.push(made.line);
  }
  let outcome: Awaited<ReturnType<typeof runChecks>>;
  try {
    outcome = await runChecks(project, {
      id: staged.id,
      tree,
      tip: staged.tip,
      repo: staged.repo,
      changedFiles: staged.files,
      scriptsChanged: staged.scriptsChanged,
      depsChanged: staged.depsChanged,
      scripts: staged.scripts,
      turns,
      ...(budgetMs === undefined ? {} : { budgetMs }),
    });
  } finally {
    // A paused run (the budget ran out) goes on from its recorded results, in a new copy.
    await dispose?.().catch(() => undefined);
  }
  if (outcome.kind === 'none')
    return {
      lines: [
        outcome.manual && outcome.manual.length > 0
          ? MANUAL_ONLY_LINE(outcome.manual)
          : NO_CHECKS_LINE,
      ],
    };
  if (outcome.kind === 'failed') throw new OteaError('missing_fields', outcome.text);
  if (outcome.kind === 'busy') throw new OteaError('missing_fields', outcome.text);
  if (outcome.kind === 'paused') throw new PausedChecks(outcome.text);
  const said = outcome.results
    .map(
      ({ name, seconds: took, cached }) =>
        `${name} passed (${cached ? 'as on this commit before' : seconds(took)})`,
    )
    .join(', ');
  return {
    lines: [
      ...lines,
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

// The budget ran out: no failure, and the same command goes on from where it was (exit 13, as a wait
// that timed out).
export class PausedChecks extends Error {}

// The step's own instruction to «make the branch from main and work only there» (the templates' words,
// in both languages) is false where Otea has just made the copy and its branch: said as what is so.
export function copyMadeWords(text: string): string {
  return text
    .replace(
      /Make [^.;\n]{1,40}? from \S+ and work only there/g,
      'Your copy and its branch are made: work only there',
    )
    .replace(
      /Crea [^.;\n]{1,40}? desde \S+ y trabaja solo ahí/g,
      'Tu copia y su rama ya están hechas: trabaja solo ahí',
    );
}
