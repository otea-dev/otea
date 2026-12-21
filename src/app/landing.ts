import { createHash } from 'node:crypto';
import { existsSync, lstatSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isClosed, isLandStep, positionOf } from '../core/board/engine.ts';
import { guardedBranch, stepById } from '../core/board/model.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { fromStored, type Reason, reason, reasonText, toStored } from '../core/landing-reason.ts';
import { activeLease } from '../core/lease.ts';
import { appendEvent, selectEvents, selectItems } from '../store/queries.ts';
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
import { identityOf, processStart, processStartAsync } from './process-start.ts';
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
//  - What lands is what was checked, as far as Otea knows: the commit the person approved was checked at
//    its handoff where checks were accepted then (the review says when none ran), and every commit that
//    is not exactly that one (a merge made now, or by an earlier try that was killed) is checked here
//    before it is pushed.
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
  // Why it waits or stopped, as a key with its facts: each surface words it in its own language
  // (src/core/landing-reason.ts).
  reason?: Reason;
};

type Row = {
  item_id: string;
  tip: string;
  state: LandingState;
  // The reason, as stored (`toStored`).
  reason: string | null;
  // How many times in a row the remote made it wait, and since when: the delay between tries grows
  // with them, and past a limit it waits for the person.
  tries: number;
  waiting_since: string | null;
  // The commit this landing was about to push to the base (kept across tries of the same tip).
  pushing: string | null;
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
  (row.pid_start === null ||
    ['same', 'unknown'].includes(identityOf(processStart(row.pid), row.pid_start)));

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
function approvedOf(ctx: Context, id: string): { branch: string; tip: Tip } | { why: Reason } {
  const at = landStepOf(ctx, id);
  if (!at) return { why: reason('not_at_land_step', { id }) };
  const branch = String(at.item.fields[at.guard.id] ?? '').trim();
  if (branch === '') return { why: reason('no_branch', { id, field: at.guard.name }) };
  // The Rama is judged first: a handoff that recorded a commit of another branch is a Rama that
  // changed, never «no commit was recorded».
  if (movedTipOf(ctx, id, branch))
    return { why: reason('branch_changed_after', { id, field: at.guard.name }) };
  const tip = approvedTipOf(ctx, id, branch);
  if (tip === undefined) return { why: reason('no_tip', { id }) };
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
  const said = fromStored(current?.reason);
  const why = said === undefined ? {} : { reason: said };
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

// The English words of what a landing says: for the CLI, `otea show`, `otea pending`, an agent and the
// assistant. The desk says the same from the reason in the person's language.
export const viewWhy = (view: Pick<LandingView, 'reason'> | undefined): string | undefined =>
  view?.reason === undefined ? undefined : reasonText(view.reason);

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
          reason: null,
          tries: 0,
          waiting_since: null,
          pushing: null,
          pid: null,
          pid_start: null,
          beat: at,
          started_at: at,
          finished_at: null,
        };
  const next = { ...base, ...patch };
  ctx.db
    .prepare(
      `INSERT INTO landing (item_id, tip, state, reason, tries, waiting_since, pushing, pid, pid_start, beat, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (item_id) DO UPDATE SET tip = excluded.tip, state = excluded.state, reason = excluded.reason,
         tries = excluded.tries, waiting_since = excluded.waiting_since, pushing = excluded.pushing,
         pid = excluded.pid, pid_start = excluded.pid_start, beat = excluded.beat,
         started_at = excluded.started_at, finished_at = excluded.finished_at`,
    )
    .run(
      id,
      tip,
      next.state,
      next.reason,
      next.tries,
      next.waiting_since,
      next.pushing,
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
  | {
      kind: 'stopped';
      state: 'failed' | 'waiting-remote' | 'waiting-person';
      reason: Reason;
    }
  // Sent back to the agent's doing step with the reason (a real conflict, or the checks fail once
  // merged).
  | { kind: 'bounced'; reason: Reason }
  // Another landing runs in this repository: nothing was done, and it is tried again.
  | { kind: 'busy'; reason: Reason }
  // Not Otea's to land now (not at a land step, not approved, another holds it).
  | { kind: 'not_mine'; reason: Reason };

export type LandOptions = {
  env?: Env;
  now?: () => string;
  // How long to wait for another landing in the same repository.
  waitMs?: number;
  // The longest a push, the person's folder following it, and a look at the remote may take.
  pushMs?: number;
  fetchMs?: number;
  syncMs?: number;
  // The person asked for this try (`otea land`): the count of times the remote made it wait starts again.
  manual?: boolean;
  // After how many waits for the remote in a row Otea stops asking it and waits for the person.
  giveUpTries?: number;
};

const MAX_TRIES = 3;
// How long the hold Otea takes on an approved item lasts without a beat (the landing beats it).
export const HOLD_MS = 10 * 60_000;
const PUSH_MS = 60_000;
const FETCH_MS = 30_000;
const SYNC_MS = 30_000;
// How long a landing that waits for the remote is left before it is tried again, and how that grows:
// twice as long after each wait in a row, up to a limit, and after enough of them it waits for the
// person instead (their pre-push hook runs at every push, so Otea never asks a remote that does not
// answer every two minutes for ever). A landing behind another one is looked at again sooner.
export const RETRY_MS = 2 * 60_000;
export const MAX_RETRY_MS = 60 * 60_000;
export const GIVE_UP_TRIES = 8;
export const BUSY_RETRY_MS = 15_000;

// The time to leave a landing that has waited for the remote `tries` times in a row.
export const retryAfter = (tries: number, baseMs = RETRY_MS, maxMs = MAX_RETRY_MS): number =>
  Math.min(baseMs * 2 ** Math.max(0, tries - 1), Math.max(maxMs, baseMs));

// A test makes the process end at a named step of a landing, to look at what a kill there leaves and
// what the next look makes of it (src/cli/land-kill.test.ts). The product reads no variable of the
// environment for it: a test's own entry (src/cli/land-child.ts) or the test itself puts a function
// here, and nothing else ever does, so nothing a person or a program sets can end a landing midway.
export const seams: { at: (step: string) => void } = { at: () => undefined };

function crashPoint(step: string): void {
  seams.at(step);
}

// Why a name from an item or a board cannot be given to git as a branch, or undefined when it can.
// The Branch is written by an agent: it never starts with a dash (git would read an option), and it
// is a name git accepts (`git check-ref-format`).
export function refFault(name: string): 'ref_empty' | 'ref_dash' | 'ref_name' | undefined {
  if (name === '') return 'ref_empty';
  if (name.startsWith('-')) return 'ref_dash';
  if (name.startsWith('/') || name.endsWith('/') || name.endsWith('.') || name === '@')
    return 'ref_name';
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
  if (/[\x00-\x20\x7f~^:?*[\\]|\.\.|@\{|\/\/|\.lock(\/|$)|(^|\/)\./.test(name)) return 'ref_name';
  return undefined;
}

type Where = { checkout: string; repo: string };
type Stopped = { why: Reason; state: 'failed' | 'waiting-person' };

// What an error says, as a fact: its first lines, never a stack.
const said = (error: unknown): string =>
  firstLines(error instanceof Error ? error.message : String(error));

// The person's checkout of the repository the item is worked in, and the repo's name.
function whereOf(project: Project, id: string, env: Env): Where | Stopped {
  const named = repoOfItem(project, getItem(project, id));
  let checkouts: string[];
  if (typeof named === 'string' && named.trim() !== '')
    checkouts = checkoutsOf(project, named.trim(), env);
  else {
    const repos = listRepos(project, env);
    if (repos.length > 1)
      return { state: 'failed', why: reason('many_repos', { n: repos.length, id }) };
    checkouts = projectCheckouts(project, env);
  }
  const [checkout] = checkouts;
  if (checkout === undefined) return { state: 'failed', why: reason('no_checkout', { id }) };
  try {
    return { checkout, repo: repoNameAt(project, checkout, env) };
  } catch (error) {
    // A repository Otea does not know (a remote added or repointed after it last saw it) is never
    // pushed to: the person says whether it is the same one.
    if (error instanceof UnknownRepo) {
      const { facts } = error;
      return {
        state: 'waiting-person',
        why:
          error.kind === 'remote_added'
            ? reason('repo_remote_added', { checkout: facts.checkout, repo: facts.repo ?? '' })
            : error.kind === 'no_identity'
              ? reason('repo_no_identity', { checkout: facts.checkout })
              : reason('repo_unknown', { checkout: facts.checkout, project: facts.project }),
      };
    }
    return { state: 'failed', why: reason('repo_unreadable', { checkout, said: said(error) }) };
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
  giveUpTries: number;
  // The remote this landing goes to, once known: said when it stops asking it.
  remote?: string | undefined;
  // The base was merged into the branch and the project's checks all need a screen or a service Otea
  // cannot start: no check ran on the merge, and the person is told when it is closed.
  unchecked?: true;
  // Whether this process still holds the repository's lock: looked at before each push.
  holds?: () => boolean;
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
    return { kind: 'not_mine', reason: reason('agent_paperwork') };
  const here = landStepOf(project, id);
  if (!here) return { kind: 'not_mine', reason: reason('not_at_land_step', { id }) };
  const approved = approvedOf(project, id);
  if ('why' in approved) return { kind: 'not_mine', reason: approved.why };
  const lease = activeLease(here.item.lease, now);
  if (lease !== null && lease.holder !== OTEA_ACTOR.name)
    return { kind: 'not_mine', reason: reason('held_by', { holder: lease.holder, id }) };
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
    return { kind: 'busy', reason: reason('another_landing', { id, pid: row.pid ?? 0 }) };
  const where = whereOf(project, id, env);
  const mark = (patch: Partial<Row>) => write(project, id, tip.commit, patch);
  // The person asked for this try: the remote's waits are counted again from none.
  if (options.manual && row?.tip === tip.commit) mark({ tries: 0, waiting_since: null });
  if ('why' in where) {
    mark({ state: where.state, reason: toStored(where.why), finished_at: now() });
    return { kind: 'stopped', state: where.state, reason: where.why };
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
    const why = reason('lock_failed', { said: firstLines(lock.why) });
    mark({ state: 'failed', reason: toStored(why), finished_at: now() });
    return { kind: 'stopped', state: 'failed', reason: why };
  }
  if (lock.kind === 'busy') {
    const why = reason('lock_busy', { since: new Date(lock.since).toISOString(), pid: lock.pid });
    // A landing of this very commit that runs (in this process or another) owns the row: this one
    // only waits its turn and writes nothing over it.
    const current = rowOf(project, id);
    if (!(current?.tip === tip.commit && current.state === 'running' && lives(current)))
      mark({ state: 'pending', reason: toStored(why), beat: now() });
    return { kind: 'busy', reason: why };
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
      giveUpTries: options.giveUpTries ?? GIVE_UP_TRIES,
      holds: lock.held,
    };
    run.mark({
      state: 'running',
      reason: null,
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
      if (activeLease(requireItem(project.db, id).lease, now())?.holder !== OTEA_ACTOR.name)
        return stop(run, 'failed', reason('hold_failed', { id, said: said(error) }));
    }
    return await attempt(run);
  } catch (error) {
    // Whatever went wrong ends in a state that says so, and the next approval gets a new try.
    if (run === undefined) throw error;
    return stop(run, 'failed', reason('error', { id, said: said(error) }));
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

// The landing stops, and says why. The remote that does not answer is waited for again and again, each
// time after longer, and after enough of them it waits for the person (their pre-push hook runs at every
// push): the reason then says how often and for how long.
const stop = (run: Run, state: Stop, why: Reason): LandResult => {
  let ended: Stop = state;
  let told: Reason = why;
  try {
    if (state === 'waiting-remote') {
      const row = rowOf(run.project, run.id);
      const tries = (row?.tip === run.approved.commit ? row.tries : 0) + 1;
      const since = (row?.tip === run.approved.commit ? row.waiting_since : null) ?? run.now();
      if (tries >= run.giveUpTries) {
        ended = 'waiting-person';
        told = reason('remote_gave_up', {
          tries,
          hours: Math.max(1, Math.round((Date.parse(run.now()) - Date.parse(since)) / 3_600_000)),
          remote: run.remote ?? '',
          id: run.id,
          last: why,
        });
      }
      run.mark({
        state: ended,
        reason: toStored(told),
        tries,
        waiting_since: since,
        finished_at: run.now(),
      });
    } else {
      run.mark({
        state,
        reason: toStored(why),
        tries: 0,
        waiting_since: null,
        finished_at: run.now(),
      });
    }
  } finally {
    letGo(run);
  }
  return { kind: 'stopped', state: ended, reason: told };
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
      why: reason('git_silent', { said: firstLines(listed.output || listed.error || 'no answer') }),
    };
  const names = listed.output.split('\n').filter((line) => line.trim() !== '');
  const dashed = names.find((name) => name.startsWith('-'));
  if (dashed !== undefined)
    return { state: 'failed', why: reason('remote_dashed', { name: dashed }) };
  if (names.length === 0) return { kind: 'local' };
  const tracked = await gitRun(checkout, ['config', '--get', `branch.${base}.remote`]);
  const named = succeeded(tracked) ? tracked.output.trim() : '';
  if (named !== '' && names.includes(named)) return { kind: 'remote', name: named };
  const [only] = names;
  if (names.length === 1 && only !== undefined) return { kind: 'remote', name: only };
  return {
    state: 'waiting-person',
    why: reason('remote_untracked', { base, n: names.length, names: names.join(', ') }),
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

// The landing ends because what it was started for is no longer so (the item was sent back, the person
// turned the setting off, another approval stands): nothing was pushed, so nothing is told but that. It
// lets go of Otea's hold, so whoever lands it now (the agent, with the setting off) can.
function abandon(run: Run, gone: Extract<LandResult, { kind: 'not_mine' }>): LandResult {
  try {
    run.mark({
      state: 'pending',
      reason: null,
      pid: null,
      pid_start: null,
      finished_at: run.now(),
    });
  } finally {
    letGo(run);
  }
  return gone;
}

// Whether what `target` holds beyond the approved commit and the base is only merges of the base: a chain
// of merge commits, each with the line built so far (the approved commit, then the merge before it) as its
// first parent and a commit of the base as its second, and nothing else. A try that was cut after a merge
// and a base that moved since make a second merge on top of the first; an extra commit, or a merge of
// anything but the base, is what nobody reviewed.
async function onlyMergesOfTheBase(
  checkout: string,
  approved: string,
  target: string,
  baseRef: string,
): Promise<boolean> {
  const brought = await gitRun(checkout, [
    'rev-list',
    '--parents',
    target,
    `^${approved}`,
    `^${baseRef}`,
  ]);
  if (!succeeded(brought)) return false;
  const rows = brought.output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => line.trim().split(' '));
  const listed = new Set(rows.map(([commit]) => commit));
  for (const [, first, second, ...more] of rows) {
    if (first === undefined || second === undefined || more.length > 0) return false;
    if (first !== approved && !listed.has(first)) return false;
    // The second parent is a commit of the base, never one of the line being built.
    if (second === approved || listed.has(second)) return false;
    const inBase = await gitRun(checkout, ['merge-base', '--is-ancestor', second, baseRef]);
    if (inBase.code !== 0) return false;
  }
  return true;
}

// Judged again right before each push: the land step, the approval and its tip, the setting and the
// hold, as at the start (`readyToLand`), and then the gate every push goes through. The checks, the
// branch's push and the person's own hooks take minutes, and the person may change their mind in them.
// Before the branch's own push the gate's question is the one it can answer before the branch is up:
// that the commit is what the person approved, and nothing but the base merged into it (never a commit
// nobody reviewed); the gate itself, with the branch on the remote, is asked before main's push.
// Undefined when it may push.
async function beforePush(
  run: Run,
  target: string,
  baseRef: string,
  phase: 'branch' | 'main',
): Promise<LandResult | undefined> {
  const { project, id, base, repo, checkout, approved, branch } = run;
  // The lock may have been taken from under it (three processes judging one dead lock at once): never
  // push without it.
  if (run.holds?.() === false) {
    const why = reason('lock_busy', { since: run.now(), pid: 0 });
    run.mark({ state: 'pending', reason: toStored(why), beat: run.now() });
    letGo(run);
    return { kind: 'busy', reason: why };
  }
  const again = readyToLand(project, id, run.now());
  if ('kind' in again) return abandon(run, again as Extract<LandResult, { kind: 'not_mine' }>);
  if (again.tip.commit !== approved.commit)
    return abandon(run, { kind: 'not_mine', reason: reason('stopped_by_person', { id }) });
  if (phase === 'branch' && target !== approved.commit) {
    if (!(await onlyMergesOfTheBase(checkout, approved.commit, target, baseRef)))
      return stop(
        run,
        'failed',
        reason('branch_moved', {
          branch,
          tip: approved.commit.slice(0, 7),
          at: target.slice(0, 7),
        }),
      );
    return undefined;
  }
  const refused = gateAllows(project, {
    checkout,
    base,
    repo,
    target,
    remoteBase: baseRef,
    approved,
  });
  return refused === undefined ? undefined : stop(run, 'failed', refused);
}

async function attempt(run: Run): Promise<LandResult> {
  const { project, id, base, branch, checkout, repo, approved } = run;
  const tip = approved.commit;
  const bad = refFault(branch) ?? refFault(base);
  if (bad !== undefined) {
    const ofBranch = refFault(branch) !== undefined;
    return stop(run, 'failed', reason(bad, { id, name: ofBranch ? branch : base }));
  }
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
  // «No such branch» is git's own answer (exit 1, nothing printed): a git that did not answer is never
  // read as a branch that is gone.
  if (!succeeded(here) && !(here.started && !here.timedOut && here.code === 1 && at === ''))
    return stop(
      run,
      'failed',
      reason('git_silent', { said: firstLines(here.output || here.error || 'no answer') }),
    );
  // (a merge of the base made in an earlier try, that did not finish, is a descendant of it: the gate
  // below decides whether what is pushed is exactly the approval and that merge)
  const ancestor =
    succeeded(here) && at !== tip
      ? await gitRun(checkout, ['merge-base', '--is-ancestor', tip, at])
      : undefined;
  if (ancestor !== undefined && ancestor.code !== 0 && ancestor.code !== 1)
    return stop(
      run,
      'failed',
      reason('git_silent', { said: firstLines(ancestor.output || ancestor.error || 'no answer') }),
    );
  const descends = succeeded(here) && (at === tip || ancestor?.code === 0);
  if (!descends)
    return stop(
      run,
      'failed',
      at === ''
        ? reason('branch_gone', { branch, tip: tip.slice(0, 7) })
        : reason('branch_moved', { branch, tip: tip.slice(0, 7), at: at.slice(0, 7) }),
    );
  // An approval of no change lands nothing, and says so: the branch must still be where it was.
  if (approved.unchanged === true || approved.noChange !== undefined) {
    if (at !== tip)
      return stop(run, 'failed', reason('nochange_moved', { id, branch, at: at.slice(0, 7) }));
    return closedNothing(run);
  }
  const where = await targetOf(checkout, base);
  if ('why' in where) return stop(run, where.state, where.why);
  const remote = where.kind === 'remote' ? where.name : undefined;
  run.remote = remote;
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
          reason('fetch_failed', {
            remote,
            id,
            said: firstLines(fetched.output || fetched.error || 'no answer'),
          }),
        );
      crashPoint('fetched');
    }
    // Already in the base: nothing to push, only to close, and closed as what it is. Otea's own push of
    // this very commit that a kill cut before the close (its row says it was pushing it) is Otea's; the
    // approved commit pushed by anyone else is landed by their push, and said so; anything else the
    // base holds of this branch (a commit nobody approved) is the person's to look at, never closed in
    // Otea's name.
    const landed = await gitRun(checkout, ['merge-base', '--is-ancestor', target, baseRef]);
    // Exit 1 is git's «no»: any other end (a spawn error, a signal, a broken repository) is no answer,
    // and is never read as «not in the base».
    if (landed.code !== 0 && landed.code !== 1)
      return stop(
        run,
        'failed',
        reason('git_silent', { said: firstLines(landed.output || landed.error || 'no answer') }),
      );
    if (landed.code === 0) {
      if (pushingOf(project, id, tip) === target) return closed(run, target, baseRef);
      if (target === tip) return closed(run, target, baseRef, 'other');
      return stop(
        run,
        'waiting-person',
        reason('base_holds_other', { id, base, at: target.slice(0, 7), tip: tip.slice(0, 7) }),
      );
    }
    const moved = await gitRun(checkout, ['merge-base', '--is-ancestor', baseRef, target]);
    if (moved.code !== 0 && moved.code !== 1)
      return stop(
        run,
        'failed',
        reason('git_silent', { said: firstLines(moved.output || moved.error || 'no answer') }),
      );
    if (moved.code === 1) {
      // Main moved: it is merged into the copy, and what is merged is checked again.
      if (tree === undefined)
        return stop(run, 'failed', reason('base_moved_no_copy', { id, base, branch }));
      // A repository that asks every commit to be signed: the merge below is a commit, and the signing
      // program may ask for a passphrase. Otea opens no prompt, so it stops here and says so.
      const signs = await gitRun(tree, ['config', '--type=bool', '--get', 'commit.gpgsign']);
      if (signs.code === 0 && signs.output.trim() === 'true')
        return stop(run, 'waiting-person', reason('signing_required', { base, branch, id }));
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
            reason('merge_failed', {
              base,
              branch,
              said: firstLines(merged.output || merged.error || 'no answer', 6),
            }),
          );
        return bounce(run, reason('bounce_conflict', { base, files: files.join(', ') }));
      }
      const head = await gitRun(tree, ['rev-parse', 'HEAD']);
      target = head.output.trim();
      crashPoint('merged');
    }
    // What lands is what was checked: every commit that is not exactly the one the person approved
    // (a merge made now, or by an earlier try that was killed) is checked where checks are accepted.
    // What passed on a commit is not run again on it.
    if (target !== tip && checksFor(project, repo) !== undefined) {
      // Only a chain of merges of the base into the approved commit is ever pushed: a commit that is
      // anything else is never going to land, so the person's checks are not run on it.
      if (!(await onlyMergesOfTheBase(checkout, tip, target, baseRef)))
        return stop(
          run,
          'failed',
          reason('branch_moved', { branch, tip: tip.slice(0, 7), at: target.slice(0, 7) }),
        );
      if (tree === undefined)
        return stop(run, 'failed', reason('merge_unchecked_no_copy', { branch }));
      const ran = await runChecks(project, { id, tree, tip: target, repo, changedFiles: [] });
      // Another run of the checks of this item that does not end (the wait for it has an end): nothing
      // was checked, so nothing lands; this landing is tried again, after it.
      if (ran.kind === 'busy' || ran.kind === 'paused') {
        const why = reason('checks_busy', { id, said: firstLines(ran.text, 2) });
        run.mark({ state: 'pending', reason: toStored(why), beat: run.now() });
        letGo(run);
        return { kind: 'busy', reason: why };
      }
      if (ran.kind === 'none') run.unchecked = true;
      if (ran.kind === 'failed')
        return bounce(
          run,
          reason('bounce_checks_failed', {
            base,
            tip: target.slice(0, 7),
            said: ran.text.replace(/^Not handed in: /, ''),
          }),
        );
      // Still the commit that was checked.
      const checked = await gitRun(tree, ['rev-parse', 'HEAD']);
      if (!succeeded(checked) || checked.output.trim() !== target)
        return stop(run, 'failed', reason('copy_changed', { id }));
    }
    crashPoint('checked');
    // The branch goes up as it is now (the base merged into it), a plain push of the item's own branch:
    // main takes a branch only as it was pushed, so what the person approved plus that merge is what
    // the remote has before main takes it. Judged again first, and through the gate: what the person
    // did while the checks ran (a send-back, the setting turned off) stops it before anything leaves.
    if (remote !== undefined && target !== tip) {
      const stopped = await beforePush(run, target, baseRef, 'branch');
      if (stopped !== undefined) return stopped;
      const up = await gitRun(
        tree ?? checkout,
        ['push', '--', remote, `refs/heads/${branch}:refs/heads/${branch}`],
        { timeoutMs: run.pushMs },
      );
      if (!succeeded(up))
        return stop(
          run,
          up.timedOut ? 'waiting-remote' : 'failed',
          reason(up.timedOut ? 'branch_push_silent' : 'branch_push_failed', {
            base,
            branch,
            remote,
            said: firstLines(`${up.output} ${up.error ?? ''}`, 6),
          }),
        );
    }
    crashPoint('branch-pushed');
    // What lands is the person's approval, through the gate every push goes through, and judged again
    // right before the push: the checks and the branch's push took time.
    const stopped = await beforePush(run, target, baseRef, 'main');
    if (stopped !== undefined) return stopped;
    if (remote === undefined) {
      const waits = await landOnBaseLocally(checkout, base, target, run.syncMs);
      return waits === undefined
        ? closed(run, target, baseRef)
        : stop(run, 'waiting-person', waits);
    }
    // Said before it is done: a kill after the push finds what this push was, and closes it as Otea's.
    run.mark({ pushing: target });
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
    // The remote was read and does not hold it: the push surely did not take, so nothing says Otea was
    // pushing it any more (a later push of that very commit by someone else is theirs). Unknown keeps it.
    if (seen === 'not') run.mark({ pushing: null });
    const output = `${pushed.output} ${pushed.error ?? ''}`;
    const short = target.slice(0, 7);
    if (succeeded(pushed))
      return seen === 'not'
        ? stop(run, 'failed', reason('push_ok_not_held', { remote, base, tip: short, id }))
        : stop(run, 'waiting-remote', reason('push_ok_unread', { remote, base, tip: short, id }));
    if (pushed.timedOut)
      return stop(
        run,
        'waiting-remote',
        reason(seen === 'unknown' ? 'push_silent_unknown' : 'push_silent', {
          remote,
          base,
          tip: short,
          seconds: Math.round(run.pushMs / 1000),
        }),
      );
    const rejected = /non-fast-forward|fetch first|stale info/i.test(output);
    const protectedBase =
      /protected branch|GH006|GH013|pre-receive hook declined|required status check|must be made through a pull request/i.test(
        output,
      );
    if (rejected && !protectedBase) {
      if (tries < MAX_TRIES) continue;
      return stop(
        run,
        'waiting-remote',
        reason('remote_moved_often', { base, remote, id, n: MAX_TRIES }),
      );
    }
    if (protectedBase)
      return stop(
        run,
        'waiting-remote',
        reason('remote_protected', { remote, base, said: firstLines(output) }),
      );
    if (
      /could not read (Username|Password)|Authentication failed|Permission denied|terminal prompts disabled|\b40[13]\b/i.test(
        output,
      )
    )
      return stop(
        run,
        'waiting-person',
        reason('no_credentials', { remote, said: firstLines(output) }),
      );
    return stop(run, 'failed', reason('push_refused', { id, remote, said: firstLines(output, 8) }));
  }
  return stop(run, 'failed', reason('not_landed', { id }));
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
      return stop(run, 'failed', reason('copy_merge_foreign', { id, branch }));
    const undone = await undoMerge(tree);
    if (mark !== undefined) rmSync(mark, { force: true });
    if (!undone) return stop(run, 'failed', reason('copy_merge_stuck', { id, base }));
  }
  const status = await gitRun(tree, ['status', '--porcelain', '--untracked-files=no']);
  if (!succeeded(status) || status.output.trim() !== '')
    return stop(run, 'failed', reason('copy_dirty', { id }));
  const head = await gitRun(tree, ['rev-parse', 'HEAD']);
  if (!succeeded(head) || head.output.trim() !== at)
    return stop(run, 'failed', reason('copy_off_branch', { id, branch, at: at.slice(0, 7) }));
  return undefined;
}

// The push held: record it and close the item as Done, signed `otea`, then bring the person's folder up
// to date if that is safe. Said only after reading that `target` is in the base where it must be.
// The commit a landing of `tip` said it was pushing, when one did: what a try that was cut after the
// push leaves, and what tells it from somebody else's push.
function pushingOf(ctx: Context, id: string, tip: string): string | undefined {
  const row = rowOf(ctx, id);
  return row?.tip === tip ? (row.pushing ?? undefined) : undefined;
}

async function closed(
  run: Run,
  target: string,
  baseRef: string,
  by: 'otea' | 'other' = 'otea',
): Promise<LandResult> {
  const { project, id, base, checkout } = run;
  const short = target.slice(0, 7);
  const proof = await gitRun(checkout, ['merge-base', '--is-ancestor', target, baseRef]);
  if (proof.code !== 0)
    return stop(
      run,
      'failed',
      proof.code === 1
        ? reason('base_lacks', { base, tip: short, id })
        : reason('close_git_silent', {
            said: firstLines(proof.output || proof.error || 'no answer'),
            id,
          }),
    );
  try {
    const item = getItem(project, id);
    const board = liveBoardOf(project, item.collection);
    const part = run.commitPart === undefined ? undefined : board?.def.parts[run.commitPart];
    if (part) updateItem(project, { id, fields: { [part.name]: short }, actor: OTEA_ACTOR });
    crashPoint('committed');
    // Landed by somebody else's push: Otea closes it and says so, never that it landed it.
    const other =
      by === 'other'
        ? reason('landed_by_other', { id, base, tip: short })
        : run.unchecked
          ? reason('merge_unchecked_manual', { id, base })
          : undefined;
    handoffItem(
      project,
      {
        id,
        actor: OTEA_ACTOR,
        channel: 'cli',
        ...(other === undefined ? {} : { reason: reasonText(other), reasonOf: other }),
      },
      run.now,
    );
    crashPoint('handed-off');
  } catch (error) {
    // The remote took it, and the item is no longer at the land step: the person sent it back while
    // the push ran. Main holds what they sent back, and they are told, on the item and in Your turn.
    if (
      landStepOf(project, id) === undefined &&
      !isClosed(positionOf(requireItem(project.db, id).state))
    )
      return heldAgainstSendBack(run, target);
    return stop(
      run,
      'failed',
      reason('landed_not_closed', { id, base, tip: short, said: said(error) }),
    );
  }
  run.mark({
    state: 'done',
    reason: null,
    tries: 0,
    waiting_since: null,
    finished_at: run.now(),
  });
  crashPoint('marked');
  await syncLocalBase(checkout, base, target, run.syncMs);
  return { kind: 'landed', commit: target, base };
}

// What `heldInMainOf` reads: the event that says the remote took what the person had approved after they
// sent the item back.
export const HELD_EVENT = 'landed_against_send_back';

// The remote took the push, and the item was sent back while it ran: main holds a change the person
// has since refused. Never silence: an event on the item (its history) and the item's `heldInMain`,
// which the person's wait (Your turn, `otea pending`, the notifier) and the item's page read.
function heldAgainstSendBack(run: Run, target: string): LandResult {
  const { project, id, base, branch } = run;
  const why = reason('main_holds_sent_back', { id, base, tip: target.slice(0, 7) });
  try {
    appendEvent(project.db, {
      itemId: id,
      type: HELD_EVENT,
      actor: OTEA_ACTOR,
      at: run.now(),
      data: { commit: target, base, branch, reason: toStored(why) },
    });
  } catch {
    // The row below still says it; the next look finds what it finds.
  }
  run.mark({
    state: 'done',
    reason: toStored(why),
    tries: 0,
    waiting_since: null,
    finished_at: run.now(),
  });
  letGo(run);
  return { kind: 'stopped', state: 'failed', reason: why };
}

// The commit main holds although the person sent the item back, while the item is open: what the
// person is told on its page and in their turn. Never for an item that closed since.
export type HeldInMain = { commit: string; base: string; at: string };

export function heldInMainsOf(
  ctx: Context,
  items: readonly { id: string; collection: string; state: string }[],
): Map<string, HeldInMain> {
  const out = new Map<string, HeldInMain>();
  if (items.length === 0 || paperworkOf(ctx) !== 'otea') return out;
  const find = ctx.db.prepare(
    'SELECT at, data FROM events WHERE item_id = ? AND type = ? ORDER BY id DESC LIMIT 1',
  );
  for (const item of items) {
    if (isClosed(positionOf(item.state)) || !landsOnBoard(ctx, item)) continue;
    const row = find.get(item.id, HELD_EVENT) as { at: string; data: string } | undefined;
    if (row === undefined) continue;
    try {
      const data = JSON.parse(row.data) as { commit?: unknown; base?: unknown };
      if (typeof data.commit === 'string' && typeof data.base === 'string')
        out.set(item.id, { commit: data.commit, base: data.base, at: row.at });
    } catch {
      // Not what Otea wrote: nothing is said of it.
    }
  }
  return out;
}

// An approval of no change: nothing is merged and nothing is pushed, and the item is Done, said as that
// («nothing was merged»), never as landed.
function closedNothing(run: Run): LandResult {
  const { project, id, base } = run;
  try {
    handoffItem(project, { id, actor: OTEA_ACTOR, channel: 'cli', landsNothing: true }, run.now);
  } catch (error) {
    return stop(run, 'failed', reason('nothing_not_closed', { id, said: said(error) }));
  }
  run.mark({ state: 'done', reason: null, finished_at: run.now() });
  return { kind: 'nothing', base };
}

// Back to the agent's doing step, with the reason, signed `otea`: the same move as an agent's own
// bounce, so the person reviews what the agent changes once.
function bounce(run: Run, why: Reason): LandResult {
  const { project, id, stepId } = run;
  const text = reasonText(why);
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
      {
        id,
        actor: OTEA_ACTOR,
        channel: 'cli',
        way,
        reason: text.slice(0, 900),
        reasonOf: why,
      },
      run.now,
    );
    run.mark({ state: 'done', reason: toStored(why), finished_at: run.now() });
    return { kind: 'bounced', reason: why };
  } catch (error) {
    return stop(run, 'failed', reason('bounce_unsent', { last: why, said: said(error) }));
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

export type DueOptions = { retryMs?: number; maxRetryMs?: number; now?: () => string };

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
    // After longer each time the remote made it wait (the person's pre-push hook runs at every push).
    if (view.state === 'waiting-remote')
      return since(row?.finished_at) >= retryAfter(row?.tries ?? 1, retryMs, options.maxRetryMs);
    if (view.state === 'pending')
      return row?.reason ? since(row.beat) >= Math.min(BUSY_RETRY_MS, retryMs) : true;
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
    reason: null,
    tries: 0,
    waiting_since: null,
    pushing: null,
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
