import { createHash } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { isClosed, isLandStep, positionOf } from '../core/board/engine.ts';
import { guardedBranch, stepById } from '../core/board/model.ts';
import { OTEA_ACTOR } from '../core/item.ts';
import { activeLease } from '../core/lease.ts';
import { checksFor } from './checks.ts';
import { runChecks } from './checks-run.ts';
import type { Context } from './context.ts';
import { takeSlot } from './copy.ts';
import { repoOfItem } from './gates.ts';
import { firstLines, gitRun, succeeded } from './git-run.ts';
import { oteaHome } from './home.ts';
import { getItem, requireItem, updateItem } from './items.ts';
import { gateAllows, landOnBaseLocally, syncLocalBase } from './landing-gate.ts';
import { takeItem } from './lease-take.ts';
import { claimItem, heartbeatItem, releaseItem } from './leases.ts';
import { handoffItem, liveBoardOf } from './next.ts';
import { paperworkOf } from './paperwork.ts';
import { processAlive } from './presence.ts';
import { processStart, sameProcess } from './process-start.ts';
import type { Env, Project } from './project.ts';
import { checkoutsOf, listRepos, projectCheckouts, repoNameAt } from './repos.ts';
import { approvedTipOf, movedTipOf, type Tip } from './tips.ts';

// Landing what the person approved, by Otea (the project has it do the paperwork: app/paperwork.ts).
// The rule of every step it does: it goes on only when all is as expected, and anything else stops it,
// lands nothing, and says the exact reason, to whoever can act on it. It never guesses and never
// retries in silence.
//  - It lands only what the person approved: the item's branch at the tip its handoff recorded, or
//    that tip with the base merged into it cleanly (the same result: `landsAs`), through the one gate
//    every push goes through (`checkGate`), and then through git, so the repository's pre-push hook
//    judges it as well. A branch changed after the approval, by anyone, lands nothing.
//  - One landing per repository at a time (a lock held by a process that lives), and a landing killed
//    at any step is read by the next look as one that did not finish: nothing was recorded until the
//    push held, so it runs again from the start, and a push that already happened is found on the
//    remote.
//  - It never force-pushes, never skips a hook, never pushes with a prompt, and never touches the
//    person's folder beyond what `otea land sync` does (a fast-forward of a clean checkout on the base).
//  - What it cannot settle falls to the agent's land step with the reason (an agent only when Otea
//    cannot), or to the person when only they can (their folder has changes of its own).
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
export type LandingView = {
  by: 'otea' | 'agent';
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

// Who lands the item and how far it is, or nothing when it is not waiting to land. `by: otea` while
// Otea has not given up; `by: agent` once it could not, with why, so the land step is the agent's.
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
  if (current === undefined || current.state === 'pending') {
    // An agent that holds it lands it as it always did.
    if (held !== null && held.holder !== OTEA_ACTOR.name) return undefined;
    return { by: 'otea', state: 'pending', ...(current?.why ? { why: current.why } : {}) };
  }
  if (current.state === 'done') return undefined;
  if (current.state === 'running')
    return { by: 'otea', state: lives(current) ? 'running' : 'pending' };
  return { by: 'agent', state: current.state, ...(current.why ? { why: current.why } : {}) };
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
  // Not by Otea: the item is the agent's land step (or the person's answer), with why.
  | { kind: 'stopped'; state: 'failed' | 'waiting-remote' | 'waiting-person'; why: string }
  // Sent back to the agent's doing step with the reason (a conflict, or the checks fail once merged).
  | { kind: 'bounced'; why: string }
  // Another landing runs: nothing was done, and it is tried again.
  | { kind: 'busy' }
  // Not Otea's to land now (not at a land step, not approved, another holds it).
  | { kind: 'not_mine'; why: string };

export type LandOptions = {
  env?: Env;
  now?: () => string;
  // How long to wait for another landing in the same repository.
  waitMs?: number;
};

const MAX_TRIES = 3;
const HOLD_MS = 10 * 60_000;

// A test makes the process end at a named step of a landing, to look at what a kill there leaves and
// what the next look makes of it (src/cli/land-kill.test.ts). Nothing sets it outside a test.
function crashPoint(step: string): void {
  if (process.env.OTEA_LAND_CRASH === step) process.exit(97);
  if (process.env.OTEA_LAND_THROW === step) throw new Error(`a test made it fail at ${step}`);
}

// The person's checkout of the repository the item is worked in, and the repo's name.
function whereOf(
  project: Project,
  id: string,
  env: Env,
): { checkout: string; repo: string } | { why: string } {
  const named = repoOfItem(project, getItem(project, id));
  let checkouts: string[];
  if (typeof named === 'string' && named.trim() !== '')
    checkouts = checkoutsOf(project, named.trim(), env);
  else {
    const repos = listRepos(project, env);
    if (repos.length > 1)
      return { why: `this project has ${repos.length} repositories and ${id} names none` };
    checkouts = projectCheckouts(project, env);
  }
  const [checkout] = checkouts;
  if (checkout === undefined) return { why: `Otea found no checkout of the repository of ${id}` };
  let repo = '*';
  try {
    repo = repoNameAt(project, checkout, env);
  } catch {
    // The checks of every repo then.
  }
  return { checkout, repo };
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
  tip: string;
  approved: Tip;
  checkout: string;
  repo: string;
  commitPart: string | undefined;
  now: () => string;
  mark: (patch: Partial<Row>) => void;
};

type Stop = 'failed' | 'waiting-remote' | 'waiting-person';

// Lands `id` if it is Otea's to land. Everything it writes is signed `otea`.
export async function landByOtea(
  project: Project,
  id: string,
  options: LandOptions = {},
): Promise<LandResult> {
  const env = options.env ?? process.env;
  const now = options.now ?? (() => new Date().toISOString());
  if (paperworkOf(project) !== 'otea')
    return { kind: 'not_mine', why: 'the agent does the paperwork here' };
  const here = landStepOf(project, id);
  if (!here) return { kind: 'not_mine', why: `${id} is not at a land step` };
  const approved = approvedOf(project, id);
  if ('why' in approved) return { kind: 'not_mine', why: approved.why };
  const { tip, branch } = approved;
  const lease = activeLease(here.item.lease, now());
  if (lease !== null && lease.holder !== OTEA_ACTOR.name)
    return { kind: 'not_mine', why: `${lease.holder} holds ${id}` };
  const row = rowOf(project, id);
  if (row?.tip === tip.commit && row.state === 'running' && row.pid !== process.pid && lives(row))
    return { kind: 'busy' };
  const where = whereOf(project, id, env);
  const mark = (patch: Partial<Row>) => write(project, id, tip.commit, patch);
  if ('why' in where) {
    mark({ state: 'failed', why: `${where.why}.`, finished_at: now() });
    return { kind: 'stopped', state: 'failed', why: `${where.why}.` };
  }
  const { checkout, repo } = where;
  const slot = await takeSlot(
    lockDir(env, checkout),
    1,
    (pid) => processAlive(pid),
    options.waitMs ?? 120_000,
  );
  if (slot === undefined) {
    mark({ state: 'pending', why: 'another landing in this repository is running' });
    return { kind: 'busy' };
  }
  const run: Run = {
    project,
    id,
    stepId: here.stepId,
    base: here.guard.guard.base ?? '',
    branch,
    tip: tip.commit,
    approved: tip,
    checkout,
    repo,
    commitPart: here.guard.guard.commit,
    now,
    mark,
  };
  try {
    mark({
      state: 'running',
      why: null,
      pid: process.pid,
      pid_start: processStart(process.pid) ?? null,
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
        mark({ state: 'failed', why, finished_at: now() });
        return { kind: 'stopped', state: 'failed', why };
      }
    }
    const beat = setInterval(() => {
      try {
        heartbeatItem(project, { id, actor: OTEA_ACTOR, ttlMs: HOLD_MS }, now);
        mark({ beat: now() });
      } catch {
        // The next look finds what it finds.
      }
    }, 60_000);
    try {
      return await attempt(run);
    } finally {
      clearInterval(beat);
    }
  } finally {
    slot();
  }
}

// Gives the item back to the queue, so the land step is the agent's when Otea stopped.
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
  run.mark({ state, why, finished_at: run.now() });
  letGo(run);
  return { kind: 'stopped', state, why };
};

// The files of a merge that conflicted, as git lists them.
async function conflictsIn(tree: string): Promise<string[]> {
  const out = await gitRun(tree, ['diff', '--name-only', '--diff-filter=U']);
  return out.output.split('\n').filter((line) => line.trim() !== '' && !line.startsWith('('));
}

async function attempt(run: Run): Promise<LandResult> {
  const { project, id, base, branch, tip, checkout, repo, approved } = run;
  const treePath = join(checkout, '.otea', 'worktrees', id);
  const tree =
    existsSync(treePath) &&
    lstatSync(treePath).isDirectory() &&
    !lstatSync(treePath).isSymbolicLink()
      ? treePath
      : undefined;
  const remotes = await gitRun(checkout, ['remote']);
  if (!succeeded(remotes))
    return stop(
      run,
      'failed',
      `git did not answer (${firstLines(remotes.output || remotes.error || 'no answer')}), so nothing was landed.`,
    );
  const remote = remotes.output.split('\n').includes('origin') ? 'origin' : undefined;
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
  if (tree !== undefined) {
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
  }
  let target = at;
  for (let tries = 1; tries <= MAX_TRIES; tries++) {
    if (remote !== undefined) {
      const fetched = await gitRun(checkout, ['fetch', '--quiet', remote, base], {
        timeoutMs: 30_000,
      });
      if (!succeeded(fetched))
        return stop(
          run,
          'failed',
          `Otea could not fetch ${remote} (${firstLines(fetched.output || fetched.error || 'no answer')}), so it did not land ${id}.`,
        );
      crashPoint('fetched');
    }
    const baseRef = remote === undefined ? `refs/heads/${base}` : `refs/remotes/${remote}/${base}`;
    // Already in the base (a landing that was killed after its push): nothing to push, only to close.
    const landed = await gitRun(checkout, ['merge-base', '--is-ancestor', target, baseRef]);
    if (landed.code === 0) return closed(run, target, remote);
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
      const merged = await gitRun(tree, ['merge', '--no-edit', baseRef], { identity: true });
      if (!succeeded(merged)) {
        const files = await conflictsIn(tree);
        await gitRun(tree, ['merge', '--abort']);
        const said =
          files.length > 0
            ? files.join(', ')
            : firstLines(merged.output || merged.error || 'no answer');
        return bounce(
          run,
          `${base} moved and conflicts with what you handed in (${said}). Merge ${base} into your branch and resolve it, changing nothing else; then hand it in again.`,
        );
      }
      const head = await gitRun(tree, ['rev-parse', 'HEAD']);
      target = head.output.trim();
      crashPoint('merged');
      if (checksFor(project, repo) !== undefined) {
        const ran = await runChecks(project, { id, tree, tip: target, repo, changedFiles: [] });
        if (ran.kind === 'failed')
          return bounce(
            run,
            `${base} moved; merged into your branch (${target.slice(0, 7)}), the checks fail. ${ran.text.replace(/^Not handed in: /, '')}`,
          );
      }
    }
    // The branch goes up as it is now (the base merged into it), a plain push of the item's own branch:
    // main takes a branch only as it was pushed, so what the person approved plus that merge is what
    // the remote has before main takes it.
    crashPoint('checked');
    if (remote !== undefined && target !== at && tree !== undefined) {
      const up = await gitRun(tree, ['push', remote, `${branch}:refs/heads/${branch}`], {
        timeoutMs: 60_000,
      });
      if (!succeeded(up))
        return stop(
          run,
          'failed',
          `Otea merged ${base} into ${branch} but could not push the branch to ${remote}: ${firstLines(`${up.output} ${up.error ?? ''}`, 6)}`,
        );
    }
    crashPoint('branch-pushed');
    // What lands is the person's approval, through the gate every push goes through.
    const refused = gateAllows(project, {
      checkout,
      base,
      repo,
      target,
      remoteBase: remote === undefined ? undefined : baseRef,
      approved,
    });
    if (refused !== undefined) return stop(run, 'failed', refused);
    if (remote === undefined) {
      const waits = landOnBaseLocally(checkout, id, base, branch, target, approved);
      return waits === undefined
        ? closed(run, target, undefined)
        : stop(run, 'waiting-person', waits);
    }
    const pushed = await gitRun(
      tree ?? checkout,
      ['push', remote, `${target}:refs/heads/${base}`],
      { timeoutMs: 60_000 },
    );
    crashPoint('pushed');
    if (succeeded(pushed)) {
      const there = await gitRun(checkout, ['ls-remote', remote, `refs/heads/${base}`], {
        timeoutMs: 30_000,
      });
      if (!succeeded(there) || !there.output.startsWith(target))
        return stop(
          run,
          'failed',
          `git said the push to ${remote} worked, but ${base} on ${remote} is not at ${target.slice(0, 7)}: Otea did not close ${id}. Look at ${remote} before anything else.`,
        );
      await gitRun(checkout, ['fetch', '--quiet', remote, base], { timeoutMs: 30_000 });
      return closed(run, target, remote);
    }
    const said = `${pushed.output} ${pushed.error ?? ''}`;
    const rejected = /non-fast-forward|fetch first|stale info/i.test(said);
    const protectedBase =
      /protected branch|GH006|GH013|pre-receive hook declined|required status check|must be made through a pull request/i.test(
        said,
      );
    if (rejected && !protectedBase) {
      if (tries < MAX_TRIES) continue;
      return stop(
        run,
        'failed',
        `${base} on ${remote} moved ${MAX_TRIES} times while Otea tried to land ${id}: nothing was landed. Try again.`,
      );
    }
    if (protectedBase)
      return stop(
        run,
        'waiting-remote',
        `${remote} does not take a push to ${base} (${firstLines(said)}). It waits for the remote: a pull request, or its own rules.`,
      );
    if (
      /could not read (Username|Password)|Authentication failed|Permission denied|terminal prompts disabled|\b40[13]\b/i.test(
        said,
      )
    )
      return stop(
        run,
        'waiting-person',
        `Otea could not push to ${remote}: it has no credentials in the environment it runs in (${firstLines(said)}). The person gives them, or an agent pushes.`,
      );
    return stop(
      run,
      'failed',
      `the push of ${id} to ${remote} was refused: ${firstLines(said, 8)}`,
    );
  }
  return stop(run, 'failed', `${id} was not landed.`);
}

// The push held: record it and close the item as Done, signed `otea`, then bring the person's folder up
// to date if that is safe.
function closed(run: Run, target: string, remote: string | undefined): LandResult {
  const { project, id, base, checkout } = run;
  const short = target.slice(0, 7);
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
  if (remote !== undefined) syncLocalBase(checkout, base, target);
  return { kind: 'landed', commit: target, base };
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

// The items Otea has yet to land, or whose landing did not finish: what a server start and a look of
// its clock run again.
export function landingsDue(ctx: Context): string[] {
  if (paperworkOf(ctx) !== 'otea') return [];
  const rows = ctx.db
    .prepare("SELECT item_id FROM landing WHERE state IN ('pending', 'running')")
    .all() as { item_id: string }[];
  return rows.flatMap(({ item_id: id }) => {
    const view = landingOf(ctx, id);
    return view?.by === 'otea' && view.state === 'pending' ? [id] : [];
  });
}

// The approval, in its own transaction: when Otea is the one to land the item, it takes the hold as
// `otea` and the landing is recorded as pending, so an agent waiting for work cannot claim it first
// and a server that dies right after the approval leaves a landing the next look runs. Undefined when
// the agent lands it (an agent that holds it, or the agent's paperwork).
export function holdForLanding(
  ctx: Context,
  id: string,
  now = () => new Date().toISOString(),
): boolean {
  const view = landingOf(ctx, id, now());
  if (view?.by !== 'otea') return false;
  const approved = approvedOf(ctx, id);
  if ('why' in approved) return false;
  try {
    // In the transaction of the approval itself (a claim opens its own, which cannot nest).
    takeItem(ctx.db, requireItem(ctx.db, id), OTEA_ACTOR, now(), HOLD_MS);
  } catch {
    return false;
  }
  write(ctx, id, approved.tip.commit, { state: 'pending', why: null, finished_at: null });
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
export function landDueLater(project: Project, env: Env, done: () => void): void {
  let due: string[];
  try {
    due = landingsDue(project);
  } catch {
    // The project was closed under this look (a server stopping): nothing to run.
    return;
  }
  for (const id of due) {
    if (running.has(id)) continue;
    running.add(id);
    void landByOtea(project, id, { env })
      .catch(() => undefined)
      .finally(() => {
        running.delete(id);
        done();
      });
  }
}
