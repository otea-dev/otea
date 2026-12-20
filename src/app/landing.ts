import { createHash } from 'node:crypto';
import { existsSync, lstatSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isClosed, isLandStep, positionOf } from '../core/board/engine.ts';
import { guardedBranch, stepById } from '../core/board/model.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { activeLease } from '../core/lease.ts';
import { selectEvents, selectItems } from '../store/queries.ts';
import { checksFor } from './checks.ts';
import { runChecks } from './checks-run.ts';
import type { Context } from './context.ts';
import { repoOfItem } from './gates.ts';
import { firstLines, gitRun, succeeded } from './git-run.ts';
import { oteaHome } from './home.ts';
import { getItem, requireItem, updateItem } from './items.ts';
import { gateAllows, landOnBaseLocally, syncLocalBase } from './landing-gate.ts';
import { takeItem } from './lease-take.ts';
import { claimItem, heartbeatItem, releaseItem } from './leases.ts';
import { handoffItem, liveBoardOf, liveBoards } from './next.ts';
import { paperworkOf } from './paperwork.ts';
import { processAlive } from './presence.ts';
import { processStartAsync, sameProcess } from './process-start.ts';
import type { Env, Project } from './project.ts';
import { takeRepoLock } from './repo-lock.ts';
import { checkoutsOf, listRepos, projectCheckouts, repoNameAt, UnknownRepo } from './repos.ts';
import { approvedTipOf, movedTipOf, type Tip } from './tips.ts';

// Landing what the person approved, by Otea (the project has it do the paperwork: app/paperwork.ts).
// The rule of every step it does: it goes on only when all is as expected, and anything else stops it,
// lands nothing, and says the exact reason, to whoever can act on it. It never guesses and never
// retries in silence.
//  - It lands only what the person approved: the item's branch at the tip its handoff recorded, or
//    that tip with the base merged into it cleanly (the same result: `landsAs`), through the one gate
//    every push goes through (`checkGate`), and then through git, so the repository's pre-push hook
//    judges it as well. A branch changed after the approval, by anyone, lands nothing.
//  - What lands is what was checked: where checks are accepted, they ran on the very commit that is
//    pushed, whatever was killed before (a merge made by an earlier try is checked like a new one).
//  - Landed is said only after reading that the commit is in the base where it must be: the remote's
//    when there is a remote, the local one when there is none.
//  - One landing per repository at a time (a lock held by a process that lives, known by pid and
//    start time), everything read again once it is held, and a landing killed at any step is read by the
//    next look as one that did not finish: nothing was recorded until the push held, so it runs again
//    from the start, and a push that already happened is found on the remote.
//  - It never force-pushes, never skips a hook, never pushes with a prompt, never pushes to a remote it
//    does not know, and never touches the person's folder beyond what `otea land sync` does (a
//    fast-forward of a clean checkout on the base).
//  - What it cannot settle says why and to whom it falls: the remote's (a push it refuses as protected,
//    a push that got no answer) is tried again by Otea and is nobody's task; the person's (their folder
//    has changes, no credentials, a remote Otea cannot tell) waits for them; an agent gets it only when
//    Otea gave up for a reason an agent can solve.
// The state is one row (`landing`) read by every surface through `landingOf`.

export type LandingState =
  | 'pending'
  | 'running'
  | 'waiting-remote'
  | 'waiting-person'
  | 'failed'
  | 'done';

// Who lands an item that waits to land, and how far it is: the one reading the desk, the phone,
// `otea show` and `otea pending` say it from.
//  - `otea`: it lands it (`pending`, `running`) or the remote makes it wait and it looks again
//    (`waiting-remote`): nobody else's task.
//  - `person`: only they can settle it (`waiting-person`).
//  - `agent`: Otea gave up for a reason an agent can solve (`failed`).
export type LandingView = {
  by: 'otea' | 'person' | 'agent';
  state: Exclude<LandingState, 'done'>;
  why?: string;
};

type Row = {
  item_id: string;
  tip: string;
  state: LandingState;
  why: string | null;
  pid: number | null;
  pid_start: number | null;
  beat: string | null;
  started_at: string | null;
  finished_at: string | null;
};

const rowOf = (ctx: Context, id: string): Row | undefined =>
  ctx.db.prepare('SELECT * FROM landing WHERE item_id = ?').get(id) as Row | undefined;

// A landing whose process is gone (or never was) did not finish.
export const lives = (row: Pick<Row, 'state' | 'pid' | 'pid_start'>): boolean =>
  row.state === 'running' &&
  row.pid !== null &&
  processAlive(row.pid) &&
  (row.pid_start === null || sameProcess(row.pid, row.pid_start));

// The land step of an item that is open there: where an approved item waits to land.
function landStepOf(ctx: Context, id: string) {
  // The record as stored: the item as the desk reads it carries this reading itself.
  const item = requireItem(ctx.db, id);
  const board = liveBoardOf(ctx, item.collection);
  const position = positionOf(item.state);
  if (!board || isClosed(position) || position.phase !== 'doing') return undefined;
  const guard = guardedBranch(board.def);
  if (!guard || guard.guard.base === undefined || !isLandStep(board.def, position.step))
    return undefined;
  return { stepId: position.step, item, board, guard };
}

// Whether the item's board lands a branch in a base through a land step, and the item is still open:
// where Otea, if the project has it do the paperwork, is the one that lands what is approved.
export function landsOnBoard(ctx: Context, item: { collection: string; state: string }): boolean {
  const board = liveBoardOf(ctx, item.collection);
  const position = positionOf(item.state);
  if (!board || isClosed(position)) return false;
  const guard = guardedBranch(board.def);
  return (
    guard?.guard.base !== undefined &&
    board.def.steps.some((step) => isLandStep(board.def, step.id))
  );
}

// The tip the person approved of the item's branch, when it has one.
function approvedOf(ctx: Context, id: string): { branch: string; tip: Tip } | { why: string } {
  const at = landStepOf(ctx, id);
  if (!at) return { why: `${id} is not at a land step` };
  const branch = String(at.item.fields[at.guard.id] ?? '').trim();
  if (branch === '') return { why: `${id} has no ${at.guard.name}` };
  const tip = approvedTipOf(ctx, id, branch);
  if (tip === undefined)
    return {
      why: `no tip was recorded when ${id} was handed in, so nothing says what the person approved`,
    };
  if (movedTipOf(ctx, id, branch))
    return { why: `the ${at.guard.name} of ${id} changed after the person approved it` };
  return { branch, tip };
}

// Who lands the item and how far it is, or nothing when it is not waiting to land. `by: otea` while it
// has not given up (and while the remote makes it wait: it looks again); `by: person` when only they
// can settle it; `by: agent` once Otea gave up for a reason an agent can solve, with why, so the land
// step is the agent's.
export function landingOf(
  ctx: Context,
  id: string,
  at = new Date().toISOString(),
): LandingView | undefined {
  if (paperworkOf(ctx) !== 'otea') return undefined;
  const here = landStepOf(ctx, id);
  const approved = here === undefined ? undefined : approvedOf(ctx, id);
  if (here === undefined || approved === undefined || 'why' in approved) return undefined;
  const row = rowOf(ctx, id);
  const current = row !== undefined && row.tip === approved.tip.commit ? row : undefined;
  const held = activeLease(here.item.lease, at);
  const why = current?.why ? { why: current.why } : {};
  if (current === undefined || current.state === 'pending') {
    // An agent that holds it lands it as it always did.
    if (held !== null && held.holder !== OTEA_ACTOR.name) return undefined;
    return { by: 'otea', state: 'pending', ...why };
  }
  if (current.state === 'done') return undefined;
  if (current.state === 'running')
    return { by: 'otea', state: lives(current) ? 'running' : 'pending' };
  if (current.state === 'waiting-remote') return { by: 'otea', state: 'waiting-remote', ...why };
  if (current.state === 'waiting-person') return { by: 'person', state: 'waiting-person', ...why };
  return { by: 'agent', state: 'failed', ...why };
}

// The landing of each of `items` that waits at a land step, in one look: the boards that land a branch
// are found once, and an item is asked only if it is on the agents' turn at one of their land steps.
export function landingsOf(
  ctx: Context,
  items: readonly { id: string; collection: string; state: string; turn: string }[],
  at: string,
): Map<string, LandingView> {
  const out = new Map<string, LandingView>();
  if (items.length === 0 || paperworkOf(ctx) !== 'otea') return out;
  const lands = new Set(
    liveBoards(ctx).flatMap((board) =>
      guardedBranch(board.def)?.guard.base !== undefined &&
      board.def.steps.some((step) => isLandStep(board.def, step.id))
        ? [board.collection]
        : [],
    ),
  );
  if (lands.size === 0) return out;
  for (const item of items) {
    if (item.turn !== 'agent' || !lands.has(item.collection)) continue;
    const view = landingOf(ctx, item.id, at);
    if (view !== undefined) out.set(item.id, view);
  }
  return out;
}

// Whether Otea has the landing of the item, whatever state it is in but «given up for an agent»: no
// agent is offered it, may take it or is told it is theirs while it stands so.
export function oteaLands(ctx: Context, item: { id: string }, at?: string): boolean {
  const view = landingOf(ctx, item.id, at);
  return view !== undefined && view.by !== 'agent';
}

function write(ctx: Context, id: string, tip: string, patch: Partial<Row>): void {
  const at = new Date().toISOString();
  const row = rowOf(ctx, id);
  const base: Row =
    row !== undefined && row.tip === tip
      ? row
      : {
          item_id: id,
          tip,
          state: 'pending',
          why: null,
          pid: null,
          pid_start: null,
          beat: at,
          started_at: at,
          finished_at: null,
        };
  const next = { ...base, ...patch };
  ctx.db
    .prepare(
      `INSERT INTO landing (item_id, tip, state, why, pid, pid_start, beat, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (item_id) DO UPDATE SET tip = excluded.tip, state = excluded.state, why = excluded.why,
         pid = excluded.pid, pid_start = excluded.pid_start, beat = excluded.beat,
         started_at = excluded.started_at, finished_at = excluded.finished_at`,
    )
    .run(
      id,
      tip,
      next.state,
      next.why,
      next.pid,
      next.pid_start,
      next.beat,
      next.started_at,
      next.finished_at,
    );
}

// What a landing ended with.
export type LandResult =
  | { kind: 'landed'; commit: string; base: string }
  // The approval was of no change: nothing was merged, and the item is Done.
  | { kind: 'nothing'; base: string }
  // Not landed, and why: the remote's (it is tried again), the person's, or an agent's.
  | { kind: 'stopped'; state: 'failed' | 'waiting-remote' | 'waiting-person'; why: string }
  // Sent back to the agent's doing step with the reason (a real conflict, or the checks fail once
  // merged).
  | { kind: 'bounced'; why: string }
  // Another landing runs in this repository: nothing was done, and it is tried again.
  | { kind: 'busy'; why: string }
  // Not Otea's to land now (not at a land step, not approved, another holds it).
  | { kind: 'not_mine'; why: string };

export type LandOptions = {
  env?: Env;
  now?: () => string;
  // How long to wait for another landing in the same repository.
  waitMs?: number;
  // The longest a push, the person's folder following it, and a look at the remote may take.
  pushMs?: number;
  fetchMs?: number;
  syncMs?: number;
};

const MAX_TRIES = 3;
const HOLD_MS = 10 * 60_000;
const PUSH_MS = 60_000;
const FETCH_MS = 30_000;
const SYNC_MS = 30_000;
// How long a landing that waits for the remote, or behind another landing, is left before it is tried
// again.
export const RETRY_MS = 2 * 60_000;
export const BUSY_RETRY_MS = 15_000;

// A test makes the process end at a named step of a landing, to look at what a kill there leaves and
// what the next look makes of it (src/cli/land-kill.test.ts). Nothing sets it outside a test.
function crashPoint(step: string): void {
  if (process.env.OTEA_LAND_CRASH === step) process.exit(97);
  if (process.env.OTEA_LAND_THROW === step) throw new Error(`a test made it fail at ${step}`);
}

// Why a name from an item or a board cannot be given to git as a branch, or undefined when it can.
// The Branch is written by an agent: it never starts with a dash (git would read an option), and it
// is a name git accepts (`git check-ref-format`).
export function refFault(name: string): string | undefined {
  if (name === '') return 'it is empty';
  if (name.startsWith('-')) return 'it starts with a dash';
  if (name.startsWith('/') || name.endsWith('/') || name.endsWith('.') || name === '@')
    return 'it is not a name git accepts';
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
  if (/[\x00-\x20\x7f~^:?*[\\]|\.\.|@\{|\/\/|\.lock(\/|$)|(^|\/)\./.test(name))
    return 'it is not a name git accepts';
  return undefined;
}

type Where = { checkout: string; repo: string };
type Stopped = { why: string; state: 'failed' | 'waiting-person' };

// The person's checkout of the repository the item is worked in, and the repo's name.
function whereOf(project: Project, id: string, env: Env): Where | Stopped {
  const named = repoOfItem(project, getItem(project, id));
  let checkouts: string[];
  if (typeof named === 'string' && named.trim() !== '')
    checkouts = checkoutsOf(project, named.trim(), env);
  else {
    const repos = listRepos(project, env);
    if (repos.length > 1)
      return {
        state: 'failed',
        why: `this project has ${repos.length} repositories and ${id} names none.`,
      };
    checkouts = projectCheckouts(project, env);
  }
  const [checkout] = checkouts;
  if (checkout === undefined)
    return { state: 'failed', why: `Otea found no checkout of the repository of ${id}.` };
  try {
    return { checkout, repo: repoNameAt(project, checkout, env) };
  } catch (error) {
    // A repository Otea does not know (a remote added or repointed after it last saw it) is never
    // pushed to: the person says whether it is the same one.
    if (error instanceof UnknownRepo)
      return {
        state: 'waiting-person',
        why: `Otea does not know this repository as one of the project's, so it pushed nothing: ${error.message}.`,
      };
    return {
      state: 'failed',
      why: `Otea could not tell which repository ${checkout} is, so it landed nothing: ${(error as Error).message}.`,
    };
  }
}

const lockDir = (env: Env, checkout: string): string =>
  join(
    oteaHome(env),
    'locks',
    'landing',
    createHash('sha1').update(checkout.toLowerCase()).digest('hex').slice(0, 16),
  );

type Run = {
  project: Project;
  id: string;
  stepId: string;
  base: string;
  branch: string;
  approved: Tip;
  checkout: string;
  repo: string;
  commitPart: string | undefined;
  now: () => string;
  mark: (patch: Partial<Row>) => void;
  pushMs: number;
  fetchMs: number;
  syncMs: number;
};

type Stop = 'failed' | 'waiting-remote' | 'waiting-person';

// The state an item is in for Otea to land it now: at a land step with a tip the person approved, not
// held by an agent. Read at the start and again once the repository's lock is held.
function readyToLand(
  project: Project,
  id: string,
  now: string,
): { here: NonNullable<ReturnType<typeof landStepOf>>; branch: string; tip: Tip } | LandResult {
  if (paperworkOf(project) !== 'otea')
    return { kind: 'not_mine', why: 'the agent does the paperwork here' };
  const here = landStepOf(project, id);
  if (!here) return { kind: 'not_mine', why: `${id} is not at a land step` };
  const approved = approvedOf(project, id);
  if ('why' in approved) return { kind: 'not_mine', why: approved.why };
  const lease = activeLease(here.item.lease, now);
  if (lease !== null && lease.holder !== OTEA_ACTOR.name)
    return { kind: 'not_mine', why: `${lease.holder} holds ${id}` };
  return { here, branch: approved.branch, tip: approved.tip };
}

// Lands `id` if it is Otea's to land. Everything it writes is signed `otea`. It never throws: what goes
// wrong ends in a state that says so.
export async function landByOtea(
  project: Project,
  id: string,
  options: LandOptions = {},
): Promise<LandResult> {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date().toISOString());
  const first = readyToLand(project, id, now());
  if ('kind' in first) {
    await catchUp(project, id, env, options);
    return first;
  }
  const { tip } = first;
  const row = rowOf(project, id);
  if (row?.tip === tip.commit && row.state === 'running' && row.pid !== process.pid && lives(row))
    return { kind: 'busy', why: `another landing of ${id} is running (process ${row.pid})` };
  const where = whereOf(project, id, env);
  const mark = (patch: Partial<Row>) => write(project, id, tip.commit, patch);
  if ('why' in where) {
    mark({ state: where.state, why: where.why, finished_at: now() });
    return { kind: 'stopped', state: where.state, why: where.why };
  }
  const { checkout, repo } = where;
  const lock = await takeRepoLock(lockDir(env, checkout), {
    pid: process.pid,
    now: Date.now,
    startOf: processStartAsync,
    alive: processAlive,
    waitMs: options.waitMs ?? 120_000,
  });
  if (lock.kind === 'failed') {
    const why = `Otea could not take the lock of this repository (${lock.why}), so it landed nothing.`;
    mark({ state: 'failed', why, finished_at: now() });
    return { kind: 'stopped', state: 'failed', why };
  }
  if (lock.kind === 'busy') {
    const why = `another landing in this repository has been running since ${new Date(lock.since).toISOString()} (process ${lock.pid}): this one goes after it.`;
    mark({ state: 'pending', why, beat: now() });
    return { kind: 'busy', why };
  }
  const beat = setInterval(() => {
    lock.touch();
    try {
      heartbeatItem(project, { id, actor: OTEA_ACTOR, ttlMs: HOLD_MS }, now);
      mark({ beat: now() });
    } catch {
      // The next look finds what it finds.
    }
  }, 60_000);
  let run: Run | undefined;
  try {
    // Everything is read again now that the lock is held: another landing may have closed it, or the
    // person may have changed what stands, while this one waited.
    const held = readyToLand(project, id, now());
    if ('kind' in held) return held;
    run = {
      project,
      id,
      stepId: held.here.stepId,
      base: held.here.guard.guard.base ?? '',
      branch: held.branch,
      approved: held.tip,
      checkout,
      repo,
      commitPart: held.here.guard.guard.commit,
      now,
      mark: (patch) => write(project, id, held.tip.commit, patch),
      pushMs: options.pushMs ?? PUSH_MS,
      fetchMs: options.fetchMs ?? FETCH_MS,
      syncMs: options.syncMs ?? SYNC_MS,
    };
    run.mark({
      state: 'running',
      why: null,
      pid: process.pid,
      pid_start: (await processStartAsync(process.pid)) ?? null,
      started_at: now(),
      finished_at: null,
    });
    crashPoint('running');
    // The hold, as Otea, so no agent takes it meanwhile.
    try {
      claimItem(project, { id, actor: OTEA_ACTOR, ttlMs: HOLD_MS }, now);
    } catch (error) {
      if (activeLease(requireItem(project.db, id).lease, now())?.holder !== OTEA_ACTOR.name) {
        const why = `Otea could not hold ${id} to land it (${(error as Error).message})`;
        return stop(run, 'failed', why);
      }
    }
    return await attempt(run);
  } catch (error) {
    // Whatever went wrong ends in a state that says so, and the next approval gets a new try.
    const why = `Otea stopped landing ${id} on an error: ${(error as Error).message}. Nothing it knows of was landed.`;
    if (run === undefined) throw error;
    return stop(run, 'failed', why);
  } finally {
    clearInterval(beat);
    lock.release();
  }
}

// Gives the item back to the queue, so the land step is whoever's it is now (the agent's, or nobody's
// while it waits): Otea's hold ends with its landing.
function letGo(run: Run): void {
  try {
    const item = requireItem(run.project.db, run.id);
    if (activeLease(item.lease, run.now())?.holder === OTEA_ACTOR.name)
      releaseItem(run.project, { id: run.id, actor: OTEA_ACTOR }, run.now);
  } catch {
    // Nothing to let go of.
  }
}

const stop = (run: Run, state: Stop, why: string): LandResult => {
  try {
    run.mark({ state, why, finished_at: run.now() });
  } finally {
    letGo(run);
  }
  return { kind: 'stopped', state, why };
};

// An item Otea closed, whose landing was killed after: the record says done, and the person's folder
// follows what was landed (the one thing a kill after the close left undone).
async function catchUp(
  project: Project,
  id: string,
  env: Env,
  options: LandOptions,
): Promise<void> {
  try {
    const landed = landedByOtea(project, id);
    if (landed === undefined) return;
    // Only what Otea itself closed: what an agent landed is its own to sync (`otea land sync`).
    const closing = selectEvents(project.db, id).findLast(
      ({ type, data }) => type === 'transitioned' && isClosed(positionOf(String(data.to))),
    );
    if (closing?.actor.kind !== 'otea' || closing.data.nothingLanded === true) return;
    const where = whereOf(project, id, env);
    if ('why' in where) return;
    const row = rowOf(project, id);
    if (row !== undefined && row.state !== 'done') write(project, id, row.tip, { state: 'done' });
    await syncLocalBase(where.checkout, landed.base, landed.commit, options.syncMs ?? SYNC_MS);
  } catch {
    // A look that finds nothing to do.
  }
}

// The files of a merge that conflicted, as git lists them.
async function conflictsIn(tree: string): Promise<string[]> {
  const out = await gitRun(tree, ['diff', '--name-only', '--diff-filter=U']);
  return out.output.split('\n').filter((line) => line.trim() !== '' && !line.startsWith('('));
}

type Target = { kind: 'remote'; name: string } | { kind: 'local' } | Stopped;

// Where the base is pushed: the remote its branch tracks, else the only one there is, else none when
// the repository has none. Several and none tracked: Otea does not guess.
async function targetOf(checkout: string, base: string): Promise<Target> {
  const listed = await gitRun(checkout, ['remote']);
  if (!succeeded(listed))
    return {
      state: 'failed',
      why: `git did not answer (${firstLines(listed.output || listed.error || 'no answer')}), so nothing was landed.`,
    };
  const names = listed.output.split('\n').filter((line) => line.trim() !== '');
  const dashed = names.find((name) => name.startsWith('-'));
  if (dashed !== undefined)
    return {
      state: 'failed',
      why: `a remote of this repository is called ${dashed}, a name git would read as an option: Otea pushed nothing.`,
    };
  if (names.length === 0) return { kind: 'local' };
  const tracked = await gitRun(checkout, ['config', '--get', `branch.${base}.remote`]);
  const named = succeeded(tracked) ? tracked.output.trim() : '';
  if (named !== '' && names.includes(named)) return { kind: 'remote', name: named };
  const [only] = names;
  if (names.length === 1 && only !== undefined) return { kind: 'remote', name: only };
  return {
    state: 'waiting-person',
    why: `${base} tracks no remote and this repository has ${names.length} (${names.join(', ')}): Otea cannot tell which one ${base} goes to, so it pushed nothing. Say it to git (git branch --set-upstream-to=<remote>/${base} ${base}), then try again.`,
  };
}

// Whether `target` is in the base now, asked of the remote itself (a fetch, then git's own answer).
// Never a guess: «unknown» when git or the remote did not answer.
async function holds(run: Run, remote: string, target: string): Promise<'in' | 'not' | 'unknown'> {
  const { checkout, base } = run;
  const fetched = await gitRun(
    checkout,
    ['fetch', '--quiet', '--', remote, `+refs/heads/${base}:refs/remotes/${remote}/${base}`],
    { timeoutMs: run.fetchMs },
  );
  if (!succeeded(fetched)) return 'unknown';
  const asked = await gitRun(checkout, [
    'merge-base',
    '--is-ancestor',
    target,
    `refs/remotes/${remote}/${base}`,
  ]);
  return asked.code === 0 ? 'in' : asked.code === 1 ? 'not' : 'unknown';
}

async function attempt(run: Run): Promise<LandResult> {
  const { project, id, base, branch, checkout, repo, approved } = run;
  const tip = approved.commit;
  const bad = refFault(branch) ?? refFault(base);
  if (bad !== undefined)
    return stop(
      run,
      'failed',
      `the ${refFault(branch) === undefined ? 'base' : 'branch'} of ${id} (${refFault(branch) === undefined ? base : branch}) cannot be given to git: ${bad}. Nothing was landed.`,
    );
  const treePath = join(checkout, '.otea', 'worktrees', id);
  const tree =
    existsSync(treePath) &&
    lstatSync(treePath).isDirectory() &&
    !lstatSync(treePath).isSymbolicLink()
      ? treePath
      : undefined;
  // The branch is what the person approved: nothing else is landed, whoever moved it.
  const here = await gitRun(checkout, [
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/heads/${branch}^{commit}`,
  ]);
  const at = here.output.trim();
  // (a merge of the base made in an earlier try, that did not finish, is a descendant of it: the gate
  // below decides whether what is pushed is exactly the approval and that merge)
  const descends =
    succeeded(here) &&
    (at === tip || succeeded(await gitRun(checkout, ['merge-base', '--is-ancestor', tip, at])));
  if (!descends)
    return stop(
      run,
      'failed',
      `${branch} is not at the commit the person approved (${tip.slice(0, 7)}): ${at === '' ? 'it is gone' : `it is at ${at.slice(0, 7)}`}. Nothing was landed: it needs the person's review again.`,
    );
  // An approval of no change lands nothing, and says so: the branch must still be where it was.
  if (approved.unchanged === true || approved.noChange !== undefined) {
    if (at !== tip)
      return stop(
        run,
        'failed',
        `${id} was approved with no code change, but ${branch} holds a commit made after (${at.slice(0, 7)}): nobody reviewed it. Nothing was landed: it needs the person's review again.`,
      );
    return closedNothing(run);
  }
  const where = await targetOf(checkout, base);
  if ('why' in where) return stop(run, where.state, where.why);
  const remote = where.kind === 'remote' ? where.name : undefined;
  const baseRef = remote === undefined ? `refs/heads/${base}` : `refs/remotes/${remote}/${base}`;
  if (tree !== undefined) {
    const cleaned = await cleanCopy(run, tree, at);
    if (cleaned !== undefined) return cleaned;
  }
  let target = at;
  for (let tries = 1; tries <= MAX_TRIES; tries++) {
    if (remote !== undefined) {
      const fetched = await gitRun(
        checkout,
        ['fetch', '--quiet', '--', remote, `+refs/heads/${base}:refs/remotes/${remote}/${base}`],
        { timeoutMs: run.fetchMs },
      );
      if (!succeeded(fetched))
        return stop(
          run,
          'waiting-remote',
          `Otea could not fetch ${remote} (${firstLines(fetched.output || fetched.error || 'no answer')}), so it did not land ${id}. It tries again.`,
        );
      crashPoint('fetched');
    }
    // Already in the base (a landing that was killed after its push): nothing to push, only to close.
    const landed = await gitRun(checkout, ['merge-base', '--is-ancestor', target, baseRef]);
    if (landed.code === 0) return closed(run, target, baseRef);
    const moved = await gitRun(checkout, ['merge-base', '--is-ancestor', baseRef, target]);
    if (moved.code !== 0 && moved.code !== 1)
      return stop(
        run,
        'failed',
        `git did not answer (${firstLines(moved.output || moved.error || 'no answer')}), so nothing was landed.`,
      );
    if (moved.code === 1) {
      // Main moved: it is merged into the copy, and what is merged is checked again.
      if (tree === undefined)
        return stop(
          run,
          'failed',
          `${base} moved after ${id} was approved and its copy is gone, so Otea cannot merge it: an agent merges ${base} into ${branch} and hands it in again.`,
        );
      // A mark kept while the merge is half done, so a landing killed there knows the dirt in the copy
      // is its own merge (the copy was clean before it) and takes it back (`cleanCopy`).
      const mark = await mergingMark(tree);
      if (mark !== undefined) writeFileSync(mark, `${baseRef}\n`);
      const merged = await gitRun(tree, ['merge', '--no-edit', baseRef], { identity: true });
      if (succeeded(merged) && mark !== undefined) rmSync(mark, { force: true });
      if (!succeeded(merged)) {
        const files = await conflictsIn(tree);
        await undoMerge(tree);
        if (mark !== undefined) rmSync(mark, { force: true });
        // Only a real conflict goes back to the agent as one: any other failure of the merge (a hook
        // of the person's, a signing key, unrelated histories) is said as it is.
        if (files.length === 0)
          return stop(
            run,
            'failed',
            `Otea could not merge ${base} into ${branch}, and it is no conflict: ${firstLines(merged.output || merged.error || 'no answer', 6)}`,
          );
        return bounce(
          run,
          `${base} moved and conflicts with what you handed in (${files.join(', ')}). Merge ${base} into your branch and resolve it, changing nothing else; then hand it in again.`,
        );
      }
      const head = await gitRun(tree, ['rev-parse', 'HEAD']);
      target = head.output.trim();
      crashPoint('merged');
    }
    // What lands is what was checked: every commit that is not exactly the one the person approved
    // (a merge made now, or by an earlier try that was killed) is checked where checks are accepted.
    // What passed on a commit is not run again on it.
    if (target !== tip && checksFor(project, repo) !== undefined) {
      if (tree === undefined)
        return stop(
          run,
          'failed',
          `${branch} holds a merge Otea has not checked and its copy is gone, so it cannot check it: an agent hands it in again.`,
        );
      const ran = await runChecks(project, { id, tree, tip: target, repo, changedFiles: [] });
      if (ran.kind === 'failed')
        return bounce(
          run,
          `${base} moved; merged into your branch (${target.slice(0, 7)}), the checks fail. ${ran.text.replace(/^Not handed in: /, '')}`,
        );
      // Still the commit that was checked.
      const checked = await gitRun(tree, ['rev-parse', 'HEAD']);
      if (!succeeded(checked) || checked.output.trim() !== target)
        return stop(
          run,
          'failed',
          `the copy of ${id} changed while its checks ran, so what was checked is not what would land. Nothing was landed.`,
        );
    }
    crashPoint('checked');
    // The branch goes up as it is now (the base merged into it), a plain push of the item's own branch:
    // main takes a branch only as it was pushed, so what the person approved plus that merge is what
    // the remote has before main takes it.
    if (remote !== undefined && target !== tip) {
      const up = await gitRun(
        tree ?? checkout,
        ['push', '--', remote, `refs/heads/${branch}:refs/heads/${branch}`],
        { timeoutMs: run.pushMs },
      );
      if (!succeeded(up))
        return stop(
          run,
          up.timedOut ? 'waiting-remote' : 'failed',
          `Otea merged ${base} into ${branch} but could not push the branch to ${remote}${up.timedOut ? ' (no answer in time)' : ''}: ${firstLines(`${up.output} ${up.error ?? ''}`, 6)}`,
        );
    }
    crashPoint('branch-pushed');
    // What lands is the person's approval, through the gate every push goes through.
    const refused = gateAllows(project, {
      checkout,
      base,
      repo,
      target,
      remoteBase: baseRef,
      approved,
    });
    if (refused !== undefined) return stop(run, 'failed', refused);
    if (remote === undefined) {
      const waits = await landOnBaseLocally(checkout, base, target, run.syncMs);
      return waits === undefined
        ? closed(run, target, baseRef)
        : stop(run, 'waiting-person', waits);
    }
    const pushed = await gitRun(
      tree ?? checkout,
      ['push', '--', remote, `${target}:refs/heads/${base}`],
      { timeoutMs: run.pushMs },
    );
    crashPoint('pushed');
    // Whatever the push said, the remote is looked at before anything is said: a push that timed out
    // may be there, and one that worked may have been followed by another on top of it.
    const seen = await holds(run, remote, target);
    if (seen === 'in') return closed(run, target, baseRef);
    const said = `${pushed.output} ${pushed.error ?? ''}`;
    if (succeeded(pushed))
      return seen === 'not'
        ? stop(
            run,
            'failed',
            `git said the push to ${remote} worked, but ${base} on ${remote} does not hold ${target.slice(0, 7)}: Otea did not close ${id}. Look at ${remote} before anything else.`,
          )
        : stop(
            run,
            'waiting-remote',
            `the push to ${remote} worked, but Otea could not read ${remote} to see that ${base} holds ${target.slice(0, 7)}, so it did not close ${id}. It looks again.`,
          );
    if (pushed.timedOut)
      return stop(
        run,
        'waiting-remote',
        seen === 'unknown'
          ? `no answer from ${remote} in ${Math.round(run.pushMs / 1000)} s, and Otea could not read it: ${base} may or may not have ${target.slice(0, 7)}. It looks again before it says anything.`
          : `no answer from ${remote} in ${Math.round(run.pushMs / 1000)} s: ${base} on ${remote} does not hold ${target.slice(0, 7)} yet. It tries again.`,
      );
    const rejected = /non-fast-forward|fetch first|stale info/i.test(said);
    const protectedBase =
      /protected branch|GH006|GH013|pre-receive hook declined|required status check|must be made through a pull request/i.test(
        said,
      );
    if (rejected && !protectedBase) {
      if (tries < MAX_TRIES) continue;
      return stop(
        run,
        'waiting-remote',
        `${base} on ${remote} moved ${MAX_TRIES} times while Otea tried to land ${id}: nothing was landed. It tries again.`,
      );
    }
    if (protectedBase)
      return stop(
        run,
        'waiting-remote',
        `${remote} does not take a push to ${base} (${firstLines(said)}). It waits for the remote: a pull request, or its own rules. Otea looks again.`,
      );
    if (
      /could not read (Username|Password)|Authentication failed|Permission denied|terminal prompts disabled|\b40[13]\b/i.test(
        said,
      )
    )
      return stop(
        run,
        'waiting-person',
        `Otea could not push to ${remote}: it has no credentials in the environment it runs in (${firstLines(said)}). Give them, or push it yourself.`,
      );
    return stop(
      run,
      'failed',
      `the push of ${id} to ${remote} was refused: ${firstLines(said, 8)}`,
    );
  }
  return stop(run, 'failed', `${id} was not landed.`);
}

// Where the mark of a merge Otea began in the copy is kept: the copy's own git folder.
async function mergingMark(tree: string): Promise<string | undefined> {
  const dir = await gitRun(tree, ['rev-parse', '--absolute-git-dir']);
  return succeeded(dir) ? join(dir.output.trim(), 'otea-merging') : undefined;
}

// Takes back a merge that did not finish, to the commit the copy stood on: `merge --abort` where git
// kept the merge state, else `reset --merge` (which keeps what git would lose). True when the copy has
// nothing uncommitted left.
async function undoMerge(tree: string): Promise<boolean> {
  await gitRun(tree, ['merge', '--abort']);
  const left = await gitRun(tree, ['status', '--porcelain', '--untracked-files=no']);
  if (succeeded(left) && left.output.trim() === '') return true;
  await gitRun(tree, ['reset', '--merge']);
  const after = await gitRun(tree, ['status', '--porcelain', '--untracked-files=no']);
  return succeeded(after) && after.output.trim() === '';
}

// The copy as an earlier try may have left it: a merge that did not finish is Otea's own (the item was
// approved, so no agent holds its copy, and a handoff refuses a copy with a merge half done) and is
// taken back to the commit it started from; anything else the copy holds is somebody's and stops the
// landing.
async function cleanCopy(run: Run, tree: string, at: string): Promise<LandResult | undefined> {
  const { id, base, branch } = run;
  const mark = await mergingMark(tree);
  const merging = await gitRun(tree, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']);
  if ((mark !== undefined && existsSync(mark)) || succeeded(merging)) {
    const head = await gitRun(tree, ['rev-parse', 'HEAD']);
    // Only a merge Otea began on the commit it started from: whatever stands after is what it left.
    if (!succeeded(head) || head.output.trim() !== at)
      return stop(
        run,
        'failed',
        `the copy of ${id} has a merge half done on a commit that is not ${branch}'s tip, so Otea did not land it from there.`,
      );
    const undone = await undoMerge(tree);
    if (mark !== undefined) rmSync(mark, { force: true });
    if (!undone)
      return stop(
        run,
        'failed',
        `the copy of ${id} has a merge of ${base} that did not finish and could not be taken back, so Otea did not land it from there.`,
      );
  }
  const status = await gitRun(tree, ['status', '--porcelain', '--untracked-files=no']);
  if (!succeeded(status) || status.output.trim() !== '')
    return stop(
      run,
      'failed',
      `the copy of ${id} has changes nobody committed, so Otea did not land it from there.`,
    );
  const head = await gitRun(tree, ['rev-parse', 'HEAD']);
  if (!succeeded(head) || head.output.trim() !== at)
    return stop(
      run,
      'failed',
      `the copy of ${id} is not on ${branch} as git has it (${at.slice(0, 7)}). Nothing was landed.`,
    );
  return undefined;
}

// The push held: record it and close the item as Done, signed `otea`, then bring the person's folder up
// to date if that is safe. Said only after reading that `target` is in the base where it must be.
async function closed(run: Run, target: string, baseRef: string): Promise<LandResult> {
  const { project, id, base, checkout } = run;
  const short = target.slice(0, 7);
  const proof = await gitRun(checkout, ['merge-base', '--is-ancestor', target, baseRef]);
  if (proof.code !== 0)
    return stop(
      run,
      'failed',
      proof.code === 1
        ? `${base} does not hold ${short}, so Otea did not close ${id}: nothing it knows of was landed.`
        : `git did not answer (${firstLines(proof.output || proof.error || 'no answer')}), so Otea did not close ${id}.`,
    );
  try {
    const item = getItem(project, id);
    const board = liveBoardOf(project, item.collection);
    const part = run.commitPart === undefined ? undefined : board?.def.parts[run.commitPart];
    if (part) updateItem(project, { id, fields: { [part.name]: short }, actor: OTEA_ACTOR });
    crashPoint('committed');
    handoffItem(project, { id, actor: OTEA_ACTOR, channel: 'cli' }, run.now);
    crashPoint('handed-off');
  } catch (error) {
    return stop(
      run,
      'failed',
      `${id} landed in ${base} (${short}), but Otea could not close it: ${(error as Error).message}. An agent closes it.`,
    );
  }
  run.mark({ state: 'done', why: null, finished_at: run.now() });
  crashPoint('marked');
  await syncLocalBase(checkout, base, target, run.syncMs);
  return { kind: 'landed', commit: target, base };
}

// An approval of no change: nothing is merged and nothing is pushed, and the item is Done, said as that
// («nothing was merged»), never as landed.
function closedNothing(run: Run): LandResult {
  const { project, id, base } = run;
  try {
    handoffItem(project, { id, actor: OTEA_ACTOR, channel: 'cli', landsNothing: true }, run.now);
  } catch (error) {
    return stop(
      run,
      'failed',
      `${id} was approved with no code change, but Otea could not close it: ${(error as Error).message}. An agent closes it.`,
    );
  }
  run.mark({ state: 'done', why: null, finished_at: run.now() });
  return { kind: 'nothing', base };
}

// Back to the agent's doing step, with the reason, signed `otea`: the same move as an agent's own
// bounce, so the person reviews what the agent changes once.
function bounce(run: Run, why: string): LandResult {
  const { project, id, stepId } = run;
  try {
    const board = liveBoardOf(project, requireItem(project.db, id).collection);
    if (!board) throw new Error('its board is gone');
    const way = stepById(board.def, stepId)
      ?.ways.map((target) =>
        typeof target === 'string' ? stepById(board.def, target)?.name : undefined,
      )
      .find((name) => name !== undefined);
    if (way === undefined) throw new Error('its board has no step to send it back to');
    handoffItem(
      project,
      { id, actor: OTEA_ACTOR, channel: 'cli', way, reason: why.slice(0, 900) },
      run.now,
    );
    run.mark({ state: 'done', why, finished_at: run.now() });
    return { kind: 'bounced', why };
  } catch (error) {
    return stop(
      run,
      'failed',
      `${why} (and Otea could not send it back: ${(error as Error).message})`,
    );
  }
}

// The items at a land step of a board that lands a branch, whatever their state.
function atLandSteps(ctx: Context): string[] {
  return liveBoards(ctx).flatMap((board) => {
    const guard = guardedBranch(board.def);
    if (!guard?.guard.base || !board.def.steps.some((step) => isLandStep(board.def, step.id)))
      return [];
    return selectItems(ctx.db, { collection: board.collection })
      .filter((item) => landStepOf(ctx, item.id) !== undefined)
      .map(({ id }) => id);
  });
}

export type DueOptions = { retryMs?: number; now?: () => string };

// The items Otea has yet to land, or whose landing did not finish, or that wait for the remote and
// are due to be looked at again: what a server start and a look of its clock run. Every item at a land
// step is looked at, whatever row it has: an item already waiting there when the project turned to
// Otea has none.
export function landingsDue(ctx: Context, options: DueOptions = {}): string[] {
  if (paperworkOf(ctx) !== 'otea') return [];
  const at = (options.now ?? (() => new Date().toISOString()))();
  const retryMs = options.retryMs ?? RETRY_MS;
  return atLandSteps(ctx).filter((id) => {
    const view = landingOf(ctx, id, at);
    if (view?.by !== 'otea') return false;
    const row = rowOf(ctx, id);
    const since = (stamp: string | null | undefined) =>
      stamp === null || stamp === undefined ? Infinity : Date.parse(at) - Date.parse(stamp);
    if (view.state === 'waiting-remote') return since(row?.finished_at) >= retryMs;
    if (view.state === 'pending')
      return row?.why ? since(row.beat) >= Math.min(BUSY_RETRY_MS, retryMs) : true;
    return false;
  });
}

// The approval, in its own transaction: when Otea is the one to land the item, it takes the hold as
// `otea` and the landing is recorded as pending, so an agent waiting for work cannot claim it first
// and a server that dies right after the approval leaves a landing the next look runs. A fresh
// approval always gets a new try: a reason an earlier landing of the same tip left is gone. False when
// the agent lands it (an agent that holds it, or the agent's paperwork).
export function holdForLanding(
  ctx: Context,
  id: string,
  now = () => new Date().toISOString(),
): boolean {
  if (paperworkOf(ctx) !== 'otea') return false;
  const here = landStepOf(ctx, id);
  if (here === undefined) return false;
  const approved = approvedOf(ctx, id);
  if ('why' in approved) return false;
  const held = activeLease(here.item.lease, now());
  if (held !== null && held.holder !== OTEA_ACTOR.name) return false;
  try {
    // In the transaction of the approval itself (a claim opens its own, which cannot nest).
    takeItem(ctx.db, here.item, OTEA_ACTOR, now(), HOLD_MS);
  } catch {
    return false;
  }
  const row = rowOf(ctx, id);
  // A landing of this very tip that runs now keeps running: the approval changes nothing it does.
  if (row?.tip === approved.tip.commit && row.state === 'running' && lives(row)) return true;
  write(ctx, id, approved.tip.commit, {
    state: 'pending',
    why: null,
    pid: null,
    pid_start: null,
    beat: now(),
    started_at: now(),
    finished_at: null,
  });
  return true;
}

// The base an item Otea landed went into and the commit it landed there, as the item says.
export function landedByOtea(
  ctx: Context,
  id: string,
): { base: string; commit: string } | undefined {
  const item = requireItem(ctx.db, id);
  const board = liveBoardOf(ctx, item.collection);
  const guard = board && guardedBranch(board.def);
  if (!board || !guard?.guard.base || !guard.guard.commit) return undefined;
  const commit = String(item.fields[guard.guard.commit] ?? '').trim();
  return commit === '' ? undefined : { base: guard.guard.base, commit };
}

const running = new Set<string>();

// Runs every landing that is due, one after another per repository, and says when each ends: what a
// server does right after an approval, at its start and on every look of its clock.
export function landDueLater(
  project: Project,
  env: Env,
  done: () => void,
  options: DueOptions = {},
): void {
  let due: string[];
  try {
    due = landingsDue(project, options);
  } catch {
    // The project was closed under this look (a server stopping): nothing to run.
    return;
  }
  for (const id of due) {
    const key = `${project.identity.id}:${id}`;
    if (running.has(key)) continue;
    running.add(key);
    void landByOtea(project, id, { env })
      .catch(() => undefined)
      .finally(() => {
        running.delete(key);
        done();
      });
  }
}
