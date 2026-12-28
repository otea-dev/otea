import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { OTEA_ACTOR } from '../core/item.ts';
import { redactSecrets } from '../core/secrets.ts';
import { appendEvent } from '../store/queries.ts';
import { type Accepted, type Check, checksFor } from './checks.ts';
import type { Context } from './context.ts';
import { markOf, readCopyMark, removeTree, SETUP_MARK } from './copy.ts';
import { processAlive } from './presence.ts';
import { processStartAsync } from './process-start.ts';
import { takeRepoLock } from './repo-lock.ts';
import { type Ran, runTree } from './run-tree.ts';
import type { TurnsSystem } from './turns.ts';
import { againOf, type Hold, holdTurn } from './turns-hold.ts';

// Running the project's accepted checks in an agent's copy, for the handoff (the agent's own
// `otea handoff` calls it, so the transition stays the agent's and Otea's own records are signed
// `otea`). It goes on only when all is as expected, and everything else stops it with the exact
// reason: a check that fails, hangs, asks for input, prints megabytes, starts a server that never
// ends, or fails one time in two never hands anything in, never retries in silence and never takes
// the agent's word for a result.
//  - The command is the person's words, run as written by the platform's shell in the copy, with its
//    standard input closed (nothing can ask), a time limit that ends the whole process tree, and an
//    environment without Otea's variables and without names that look like secrets.
//  - What it printed is cut (the first 200 lines and the last 800, 1 MB at most), stripped of every
//    control sequence, and every secret value Otea hid from it, and every token it recognises, is
//    taken out.
//  - Each check is recorded the moment it ends: what passed on a commit is never run again on the same
//    commit and the same words, so a handoff the harness killed (at 2 minutes, at 10) goes on where it
//    was, and pays nothing twice. A check that failed on a commit and passes on the same commit is
//    said, from the records, never from the agent.
//  - One run of an item at a time: a second handoff of it waits for the first and then reads what it
//    recorded. No process of a check survives the one that started it (run-tree.ts).
//  - A foreground handoff ends in time: with a budget it stops, before the limit of whatever runs it,
//    saying what passed and what is left (the `paused` outcome). A check that takes longer than the
//    budget is run again in the foreground with a longer budget: no text tells an agent to hand in in
//    the background, where a refusal of the first seconds would end unread.

const SECRET_NAME =
  /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|PRIVATE_?KEY|AUTH|COOKIE|SESSION|^KEY$|_KEY$)/i;

// The environment a check sees: the computer's, less Otea's own variables and the names that look like
// secrets (unless the person's checks list one), plus `CI=1` so a test runner never waits or watches.
// `secrets` are the values hidden, which no output may then carry.
export function checkEnv(
  base: NodeJS.ProcessEnv,
  allow: readonly string[] = [],
): { env: NodeJS.ProcessEnv; secrets: string[] } {
  const env: NodeJS.ProcessEnv = {};
  const secrets: string[] = [];
  const allowed = new Set(allow);
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined) continue;
    const hidden = !allowed.has(name) && (/^OTEA_/i.test(name) || SECRET_NAME.test(name));
    if (hidden) {
      if (value.length >= 8) secrets.push(value);
      continue;
    }
    env[name] = value;
  }
  env.CI = '1';
  env.GIT_TERMINAL_PROMPT = '0';
  return { env, secrets };
}

// What a check printed, with no secret in it: the values Otea hid, the shapes tokens and keys have
// (one list with the commit's: src/core/secrets.ts), and the value of an assignment to a secret's name.
export const redact = redactSecrets;

// The lines of an output that say what failed; its last lines when none stands out.
export function failingLines(text: string, most = 25): string {
  const all = text.split('\n');
  const lines = all.filter((line) =>
    /FAIL|Error|error TS|expected|received|✗|×|❯ src|AssertionError|not ok|panic|failed/i.test(
      line,
    ),
  );
  return (lines.length > 0 ? lines : all.slice(-most)).slice(0, most).join('\n');
}

export type CheckResult = {
  name: string;
  run: string;
  // null: it ended by a signal or the time, or never started.
  code: number | null;
  seconds: number;
  timedOut: boolean;
  // Shaped and redacted; kept in the record only for a check that did not pass.
  output: string;
  cached: boolean;
  // Why a command that could not start did not (the system's words).
  error?: string;
};

export type ChecksOutcome =
  // Nothing Otea could run: none accepted, or all of them need a screen or a service (`manual`).
  | { kind: 'none'; manual?: string[] }
  | {
      kind: 'passed';
      run: number;
      results: CheckResult[];
      // The checks the person said need a screen or a service: Otea did not run them.
      manual: string[];
      hash: string;
      accepted: { at: string; by: string };
    }
  | { kind: 'failed'; run: number; text: string; results: CheckResult[] }
  // The budget of this command ran out: what passed is recorded, and the same command goes on.
  | { kind: 'paused'; run: number; text: string; results: CheckResult[] }
  // Another handoff of the item is running its checks and did not end in time.
  | { kind: 'busy'; text: string };

const seconds = (ms: number) => Math.max(0, Math.round(ms / 1000));

// What one check printed and how it ended, as the record keeps it.
function resultOf(check: Check, ran: Ran, secrets: readonly string[]): CheckResult {
  return {
    name: check.name,
    run: check.run,
    code: ran.code,
    seconds: seconds(ran.ms),
    timedOut: ran.timedOut,
    output: redact(ran.output, secrets),
    cached: false,
    ...(ran.error === undefined ? {} : { error: ran.error }),
  };
}

const passes = (result: CheckResult): boolean =>
  result.code === 0 && !result.timedOut && result.error === undefined;

type RunRow = { id: number; results: string; ok: number; at: string; config_hash?: string };

// What passed before on this commit with these words (a handoff run again, or killed half way).
function passedBefore(
  ctx: Context,
  id: string,
  tip: string,
  hash: string,
): Map<string, CheckResult> {
  const rows = ctx.db
    .prepare(
      'SELECT id, results, ok, at FROM checks_run WHERE item_id = ? AND tip = ? AND config_hash = ? ORDER BY id',
    )
    .all(id, tip, hash) as RunRow[];
  const found = new Map<string, CheckResult>();
  for (const row of rows) {
    for (const result of JSON.parse(row.results) as CheckResult[]) {
      if (passes(result)) found.set(result.name, { ...result, cached: true });
    }
  }
  return found;
}

// The checks that failed on this commit in some run and passed in another that ran them: whichever
// run the review looks at, and however many runs came after (a rerun with every result taken from
// the records says nothing new, and the warning stays). From the records, never the agent's word.
export function flakyOf(ctx: Context, id: string, tip: string, run: number): string[] {
  const own = ctx.db.prepare('SELECT config_hash FROM checks_run WHERE id = ?').get(run) as
    | { config_hash: string }
    | undefined;
  if (!own) return [];
  const rows = ctx.db
    .prepare('SELECT results FROM checks_run WHERE item_id = ? AND tip = ? AND config_hash = ?')
    .all(id, tip, own.config_hash) as { results: string }[];
  const failed = new Set<string>();
  const passed = new Set<string>();
  for (const row of rows)
    for (const result of JSON.parse(row.results) as CheckResult[]) {
      if (!passes(result)) failed.add(result.name);
      else if (!result.cached) passed.add(result.name);
    }
  return [...failed].filter((name) => passed.has(name));
}

export type RunInput = {
  id: string;
  tree: string;
  tip: string;
  repo: string;
  // The files the change touches, and what the tip's package.json says of its scripts and dependencies
  // against the base's (for the notices that the change also edits what the checks run, and changes
  // the dependencies an install brings).
  changedFiles: readonly string[];
  scriptsChanged?: readonly string[];
  depsChanged?: readonly string[];
  // The scripts of the tip's package.json: what an accepted command names there is what it runs.
  scripts?: Readonly<Record<string, string>>;
  env?: NodeJS.ProcessEnv;
  // How long this command may take in all, waiting for another run of the item included. None: no limit
  // (no limit of its own: a landing). A check cut by it is no failure: the run pauses and is run again.
  budgetMs?: number;
  // The longest this run waits for another run of the same item (a test shortens it).
  lockWaitMs?: number;
  // With the person's turns on, what these checks run waits for room on the computer. Only a handoff
  // gives it: a landing holds the repository's lock and never waits for a turn.
  turns?: { system: TurnsSystem; signal: AbortSignal };
};

// The longest a run with no budget of its own waits for a turn before it stops, its place kept: the
// item's lock is held meanwhile.
const TURN_WAIT_MS = 10 * 60_000;

// ---- What the change edits that the checks run ----------------------------------------------------

// What the checks run, among the files this change edits: a script of the manifest, a Makefile, a
// test or build configuration, a file a check's own command names, or one a script it names calls. Otea
// cannot prevent an agent from editing them, nor see all that a script runs: it says what it knows,
// beside Aprobar, as a notice and never as a block or a claim of intent.
const WATCHED =
  /^(package\.json|makefile|gnumakefile|justfile|taskfile\.ya?ml|rakefile|gemfile|cargo\.toml|build\.rs|go\.mod|pyproject\.toml|setup\.py|setup\.cfg|noxfile\.py|tox\.ini|pytest\.ini|conftest\.py|tsconfig[\w.-]*\.json|vitest\.config\.\w+|vitest\.workspace\.\w+|vite\.config\.\w+|jest\.config\.\w+|babel\.config\.\w+|\.babelrc[\w.]*|webpack\.config\.\w+|rollup\.config\.\w+|playwright\.config\.\w+|cypress\.config\.\w+|biome\.jsonc?|eslint\.config\.\w+|\.eslintrc[\w.]*|\.mocharc[\w.]*|\.npmrc|\.yarnrc(\.yml)?|\.pnpmfile\.c?js|pnpm-workspace\.yaml|bunfig\.toml|\.nvmrc|\.node-version|\.tool-versions)$/i;
// Folders whose files run at an install or at a commit, whatever they are called.
const RUNS_CODE =
  /^(\.cargo\/config(\.toml)?|\.husky\/.+|\.githooks\/.+|\.yarn\/(plugins|releases)\/.+)$/i;
// The files that say which versions an install brings.
const LOCKFILES =
  /^(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|cargo\.lock|go\.sum|poetry\.lock|uv\.lock|pipfile\.lock|requirements[\w.-]*\.txt|gemfile\.lock)$/i;

// The scripts of the manifest an accepted command runs, and the scripts those call: by name (`npm test`,
// `npm run x`, `pnpm x`, `yarn x`, `bun run x`), with the `pre` and `post` scripts that go with them.
function scriptsRun(
  commands: readonly string[],
  scripts: Readonly<Record<string, string>>,
): string[] {
  const found = new Set<string>();
  const visit = (line: string, depth: number) => {
    const named =
      /\b(?:npm|pnpm|yarn|bun)\s+(?:run(?:-script)?\s+|run\s+)?([\w:.-]+)|\b(?:npm|pnpm|yarn)\s+(test|t|start)\b/g;
    for (const match of line.matchAll(named)) {
      const raw = match[1] ?? match[2] ?? '';
      const name = raw === 't' ? 'test' : raw;
      for (const each of [`pre${name}`, name, `post${name}`]) {
        if (scripts[each] === undefined || found.has(each)) continue;
        found.add(each);
        if (depth < 4) visit(scripts[each] as string, depth + 1);
      }
    }
  };
  for (const line of commands) visit(line, 0);
  return [...found];
}

// The files a command line names: a word with a path or an extension, as written.
function filesNamedIn(line: string): string[] {
  const out: string[] = [];
  for (const word of line.split(/\s+/)) {
    const file = word.replace(/^["'`(]+|["'`);,]+$/g, '').replace(/^\.\//, '');
    if (/[./]/.test(file) && !file.startsWith('-') && !/^[a-z]+:\/\//i.test(file)) out.push(file);
  }
  return out;
}

export function editsOf(
  config: { checks: readonly Check[]; setup?: string },
  changedFiles: readonly string[],
  scriptsChanged: readonly string[] = [],
  scripts: Readonly<Record<string, string>> = {},
): string[] {
  const commands = [
    ...config.checks.map(({ run }) => run),
    ...(config.setup === undefined ? [] : [config.setup]),
  ];
  const running = scriptsRun(commands, scripts);
  const named = new Set<string>();
  for (const line of [...commands, ...running.map((name) => scripts[name] as string)])
    for (const file of filesNamedIn(line)) named.add(file);
  const out: string[] = [];
  for (const file of changedFiles) {
    const plain = file.replace(/\\/g, '/');
    if (plain === 'package.json') {
      const touched = scriptsChanged.map((name) => `scripts.${name}`);
      if (touched.length > 0) out.push(`package.json (${touched.join(', ')})`);
    } else if (WATCHED.test(basename(plain)) || RUNS_CODE.test(plain)) out.push(plain);
    else if (named.has(plain)) out.push(plain);
  }
  return out.slice(0, 12);
}

// What an install brings that this change alters: the manifest's dependency fields and the lockfiles.
// `npm ci` runs the install scripts of every package it installs, so a changed dependency is code that
// runs. A notice, with the same limits as `editsOf`.
export function depsOf(
  changedFiles: readonly string[],
  depsChanged: readonly string[] = [],
): string[] {
  const out: string[] = [];
  if (depsChanged.length > 0) out.push(`package.json (${depsChanged.join(', ')})`);
  for (const file of changedFiles) {
    const plain = file.replace(/\\/g, '/');
    if (LOCKFILES.test(basename(plain))) out.push(plain);
  }
  return out.slice(0, 12);
}

// ---- One run of an item at a time ---------------------------------------------------------------------

// Where the lock of an item's checks is: beside the project's own data (so a project never takes the
// lock of another's, and a test's project never touches the person's Otea home), a folder of its own
// for each item. It is the lock of landings (`takeRepoLock`, app/repo-lock.ts): its holder is known by
// pid and start time and by its beat, so a pid handed out again, or a process that hangs, holds nothing
// for ever, and a dead one is taken over by rename.
export function runLockDir(ctx: Context, id: string): string {
  let file = '';
  try {
    const main = (
      ctx.db.prepare('PRAGMA database_list').all() as { name: string; file: string }[]
    ).find(({ name }) => name === 'main');
    file = main?.file ?? '';
  } catch {
    // No file to name: the temporary folder.
  }
  const base = file === '' ? join(tmpdir(), 'otea-check-locks') : join(dirname(file), 'locks');
  const key = createHash('sha1').update(file).update('\0').update(id).digest('hex').slice(0, 12);
  return join(base, 'checks', `${id.replace(/[^A-Za-z0-9._-]/g, '_')}-${key}`);
}

// How long a run waits for another run of the same item, at most, whatever its own budget: a landing
// has none, and nothing in it waits without end.
export const RUN_LOCK_WAIT_MS = 120_000;

// Takes the lock of this item's checks, waiting for a run that lives until `until` (and never longer
// than `RUN_LOCK_WAIT_MS`). Undefined: another run is still going; `why` says when the lock cannot be
// made at all.
async function takeRunLock(
  ctx: Context,
  input: RunInput,
  until: number,
): Promise<{ release: () => void; touch: () => void } | { busy: string }> {
  const waitMs = Math.max(0, Math.min(until - Date.now(), input.lockWaitMs ?? RUN_LOCK_WAIT_MS));
  const taken = await takeRepoLock(runLockDir(ctx, input.id), {
    pid: process.pid,
    now: Date.now,
    startOf: processStartAsync,
    alive: processAlive,
    waitMs,
  });
  if (taken.kind === 'held') return { release: taken.release, touch: taken.touch };
  if (taken.kind === 'busy')
    return {
      busy: `another handoff of ${input.id} is running its checks (process ${taken.pid}, since ${new Date(taken.since).toISOString()}; Otea runs one at a time for an item)`,
    };
  return { busy: `Otea could not take the lock of the checks of ${input.id} (${taken.why})` };
}

// ---- Running --------------------------------------------------------------------------------------------

// How long a foreground handoff may run its checks before it stops, saying where it is. No harness is
// named: it is below the limit most environments put on a command, and `--budget` lifts it.
export const DEFAULT_BUDGET_MS = 90_000;

const SETUP_MS = 15 * 60_000;
// Less than this left of the budget is no time to start a check.
const MIN_START_MS = 3_000;

const longer = (ms: number): string =>
  ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`;

// Runs what the person accepted for the repo, on the copy's tip. Never throws: whatever goes wrong is
// a refusal saying what, with the same command to run again.
export async function runChecks(ctx: Context, input: RunInput): Promise<ChecksOutcome> {
  const { id, tree, repo } = input;
  const accepted: Accepted | undefined = checksFor(ctx, repo);
  const runnable = accepted?.config.checks.filter((check) => check.when !== 'manual') ?? [];
  if (!accepted || accepted.config.checks.length === 0) return { kind: 'none' };
  const manual = accepted.config.checks
    .filter((check) => check.when === 'manual')
    .map((c) => c.name);
  if (runnable.length === 0) return { kind: 'none', manual };
  const started = Date.now();
  const deadline =
    input.budgetMs === undefined ? Number.POSITIVE_INFINITY : started + input.budgetMs;
  const held = await takeRunLock(ctx, input, deadline);
  if ('busy' in held)
    return {
      kind: 'busy',
      text: `Not handed in yet: ${held.busy}. Run the same command again in a minute: it reads what that run recorded and pays nothing twice.`,
    };
  // The lock is beaten while the checks run, so a run that hangs or dies is never waited for.
  const beat = setInterval(held.touch, 60_000);
  // One turn for all this run starts, asked only once something is really about to run (what passed
  // on this commit before is not run again, and needs none).
  let turn: Hold | undefined;
  // What of the budget went waiting for it.
  let waitedMs = 0;
  const room = async (): Promise<Hold> => {
    if (turn) return turn;
    if (!input.turns) {
      turn = { kind: 'free' };
      return turn;
    }
    const asked = Date.now();
    turn = await holdTurn(
      input.env ?? process.env,
      {
        project: projectIdOf(ctx),
        label: `Checks of ${id}`,
        program: 'otea',
        again: againOf('checks', projectIdOf(ctx), id, input.tip),
      },
      {
        system: input.turns.system,
        signal: input.turns.signal,
        // With a budget, at most half of what is left goes waiting, so that the checks have the rest.
        waitMs:
          input.budgetMs === undefined ? TURN_WAIT_MS : Math.max(0, (deadline - Date.now()) / 2),
      },
    );
    if (turn.kind === 'held' && turn.waited) waitedMs = Date.now() - asked;
    return turn;
  };
  try {
    return await runLocked(
      ctx,
      input,
      accepted,
      runnable,
      manual,
      started,
      deadline,
      room,
      () => waitedMs,
    );
  } finally {
    if (turn?.kind === 'held') turn.release();
    clearInterval(beat);
    held.release();
  }
}

const projectIdOf = (ctx: Context): string | null =>
  (ctx as Context & { identity?: { id: string } }).identity?.id ?? null;

async function runLocked(
  ctx: Context,
  input: RunInput,
  accepted: Accepted,
  runnable: readonly Check[],
  manual: string[],
  started: number,
  deadline: number,
  room: () => Promise<Hold>,
  waitedMs: () => number,
): Promise<ChecksOutcome> {
  const { id, tree, tip } = input;
  const { env, secrets } = checkEnv(input.env ?? process.env, accepted.config.env);
  // What runs in the copy knows the turn it runs in, so that an `otea run` there asks for no second.
  const inTurn = (turn: Exclude<Hold, { kind: 'waiting' }>) => ({
    env: turn.token === undefined ? env : { ...env, OTEA_TURN: turn.token },
    ...(turn.kind === 'held' ? { low: true } : {}),
  });
  const before = passedBefore(ctx, id, tip, accepted.hash);
  const results: CheckResult[] = [];
  const edits = editsOf(accepted.config, input.changedFiles, input.scriptsChanged, input.scripts);
  const deps = depsOf(input.changedFiles, input.depsChanged);
  // The run is a row from its start, kept up to date as each check ends: a killed handoff leaves
  // what passed on its commit where the next one finds it.
  const run = openRun(ctx, input, accepted, edits, deps);
  // Set up the copy once, when it was made without its dependencies and the person accepted a way.
  const setup = accepted.config.setup;
  const marked = markOf(tree, SETUP_MARK);
  const state =
    marked !== undefined && existsSync(marked) ? readFileSync(marked, 'utf8').trim() : '';
  const hasModules = existsSync(join(tree, 'node_modules'));
  if (
    setup !== undefined &&
    marked !== undefined &&
    readCopyMark(tree) !== undefined &&
    state !== 'done' &&
    (!hasModules || state === 'started')
  ) {
    // A set-up that was killed half way left a half install: it goes, and the set-up is run whole.
    if (hasModules) await removeTree(join(tree, 'node_modules')).catch(() => undefined);
    const turn = await room();
    if (turn.kind === 'waiting') return queued(run, results, input, runnable, turn.why);
    const left = deadline - Date.now();
    if (left < MIN_START_MS)
      return pause(run, results, input, started, runnable, undefined, waitedMs());
    writeFileSync(marked, 'started\n');
    const ran = await runTree(setup, [], {
      cwd: tree,
      ...inTurn(turn),
      shell: true,
      timeoutMs: Math.min(SETUP_MS, left),
    });
    if (ran.timedOut && deadline - Date.now() <= 0)
      return pause(run, results, input, started, runnable, undefined, waitedMs());
    if (ran.code !== 0 || ran.timedOut || !ran.started) {
      const why = redact(ran.output, secrets).split('\n').slice(-12).join('\n');
      return failed(
        ctx,
        run,
        accepted,
        [],
        `Not handed in: the set-up of your copy (${setup}) did not work${ran.timedOut ? ' (it took too long)' : ''}. It printed:\n${why}\nFix it and run the same command again.`,
        input,
      );
    }
    writeFileSync(marked, 'done\n');
  }
  for (const check of runnable) {
    const again = before.get(check.name);
    if (again) {
      results.push(again);
      save(ctx, run, results);
      continue;
    }
    const turn = await room();
    if (turn.kind === 'waiting') return queued(run, results, input, runnable, turn.why);
    const left = deadline - Date.now();
    if (left < MIN_START_MS)
      return pause(run, results, input, started, runnable, undefined, waitedMs());
    const limit = check.timeout ?? 600_000;
    const ran = await runTree(check.run, [], {
      cwd: tree,
      ...inTurn(turn),
      shell: true,
      timeoutMs: Math.min(limit, left),
    });
    // Cut by the budget, not by its own limit: no verdict, nothing recorded, and the run pauses.
    if (ran.timedOut && left < limit)
      return pause(run, results, input, started, runnable, check, waitedMs());
    results.push(resultOf(check, ran, secrets));
    // Recorded as it ends, before the next begins.
    save(ctx, run, results);
    // The first that fails stops the rest: what follows would only say the same of a broken copy.
    if (!passes(results.at(-1) as CheckResult)) break;
  }
  const bad = results.find((result) => !passes(result));
  closeRun(ctx, run, accepted, input, results, bad === undefined);
  if (bad) {
    const how =
      bad.error !== undefined
        ? `could not start (${bad.error})`
        : bad.timedOut
          ? `did not finish in ${seconds((bad.seconds ?? 0) * 1000)} s and was stopped`
          : `failed on ${tip.slice(0, 7)} after ${bad.seconds} s`;
    const lines = failingLines(bad.output);
    return {
      kind: 'failed',
      run,
      results,
      text: `Not handed in: ${bad.name} (${bad.run}) ${how}. It printed:\n${lines}\nFix it and run the same command again.`,
    };
  }
  return {
    kind: 'passed',
    run,
    results,
    manual,
    hash: accepted.hash,
    accepted: { at: accepted.at, by: accepted.by },
  };
}

// The budget ran out: what passed stays recorded, and the same command goes on from here. Said as what
// it is (no failure), with what passed, what is left, and how to go on.
function pause(
  run: number,
  results: CheckResult[],
  input: RunInput,
  started: number,
  runnable: readonly Check[],
  cut?: Check,
  // What of the time went waiting for a turn of the computer.
  waitedMs = 0,
): ChecksOutcome {
  const done = results.filter(passes).map(({ name }) => name);
  const left = runnable.filter(({ name }) => !done.includes(name)).map(({ name }) => name);
  const spent = Date.now() - started;
  // What the checks had of the budget: not what went waiting.
  const had = (input.budgetMs ?? spent) - waitedMs;
  const text = [
    `Not handed in yet: this command stopped after ${longer(spent)}, before the time limit of whatever runs it, and it is no failure.`,
    waitedMs > 0
      ? `Part of that time went waiting for a turn on this computer: the checks had ${longer(had)}.`
      : '',
    cut === undefined
      ? ''
      : `${cut.name} (${cut.run}) was still running and was stopped: it has no result yet.`,
    done.length > 0
      ? `Passed on ${input.tip.slice(0, 7)} and kept: ${done.join(', ')}.`
      : 'Nothing has passed yet on this commit.',
    `Left: ${left.join(', ')}.`,
    `Run the same command again: it goes on from there and pays nothing twice. If one check takes longer than ${longer(had)}, run the same command again in the foreground with a longer --budget than that check needs, as long as your environment lets a command run; if it lets none that long, ask the person with otea ask.`,
  ]
    .filter((line) => line !== '')
    .join('\n');
  return { kind: 'paused', run, results, text };
}

// No room on the computer in time: nothing more ran, and the same command takes its place again.
function queued(
  run: number,
  results: CheckResult[],
  input: RunInput,
  runnable: readonly Check[],
  why: string,
): ChecksOutcome {
  const done = results.filter(passes).map(({ name }) => name);
  const left = runnable.filter(({ name }) => !done.includes(name)).map(({ name }) => name);
  const text = [
    `Not handed in yet: turns for this computer are on and there was no room to run the checks in time (${why}). It is no failure.`,
    done.length > 0 ? `Passed on ${input.tip.slice(0, 7)} and kept: ${done.join(', ')}.` : '',
    `Left: ${left.join(', ')}.`,
    'Run the same command again: asked again within 3 minutes, it keeps its place in the line. If your environment lets a command run longer, a longer --budget waits longer.',
  ]
    .filter((line) => line !== '')
    .join('\n');
  return { kind: 'paused', run, results, text };
}

function failed(
  ctx: Context,
  run: number,
  accepted: Accepted,
  results: CheckResult[],
  text: string,
  input: RunInput,
): ChecksOutcome {
  closeRun(ctx, run, accepted, input, results, false);
  return { kind: 'failed', run, results, text };
}

type Stored = { edits: string[]; deps: string[] };

// The run, begun: one row (what a failing check printed stays here, never on the review page).
function openRun(
  ctx: Context,
  input: RunInput,
  accepted: Accepted,
  edits: string[],
  deps: string[],
): number {
  const stored: Stored = { edits, deps };
  const row = ctx.db
    .prepare(
      'INSERT INTO checks_run (item_id, tip, config_hash, ok, at, results, edits) VALUES (?, ?, ?, 0, ?, ?, ?) RETURNING id',
    )
    .get(
      input.id,
      input.tip,
      accepted.hash,
      new Date().toISOString(),
      '[]',
      edits.length === 0 && deps.length === 0 ? null : JSON.stringify(stored),
    ) as { id: number };
  return row.id;
}

// What every check printed is kept (shaped, with no secret in it): what passed is what the review
// shows as evidence, and a run done again on the same commit finds it here; what failed stays here.
function save(ctx: Context, run: number, results: CheckResult[]): void {
  ctx.db
    .prepare('UPDATE checks_run SET results = ? WHERE id = ?')
    .run(JSON.stringify(results), run);
}

// The run, ended: whether it passed, and one event signed `otea`.
function closeRun(
  ctx: Context,
  run: number,
  accepted: Accepted,
  input: RunInput,
  results: CheckResult[],
  ok: boolean,
): void {
  const at = new Date().toISOString();
  ctx.db
    .prepare('UPDATE checks_run SET ok = ?, at = ?, results = ? WHERE id = ?')
    .run(ok ? 1 : 0, at, JSON.stringify(results), run);
  const stored = storedOf(
    (
      ctx.db.prepare('SELECT edits FROM checks_run WHERE id = ?').get(run) as {
        edits: string | null;
      }
    ).edits,
  );
  appendEvent(ctx.db, {
    itemId: input.id,
    type: 'checks_run',
    actor: OTEA_ACTOR,
    at,
    data: {
      run,
      tip: input.tip,
      ok,
      hash: accepted.hash,
      results: results.map(({ name, run: command, code, seconds: took, cached }) => ({
        name,
        run: command,
        code,
        seconds: took,
        cached,
      })),
      ...(stored.edits.length === 0 ? {} : { edits: stored.edits }),
      ...(stored.deps.length === 0 ? {} : { deps: stored.deps }),
    },
  });
}

function storedOf(text: string | null): Stored {
  if (text === null) return { edits: [], deps: [] };
  const parsed = JSON.parse(text) as unknown;
  if (Array.isArray(parsed)) return { edits: parsed as string[], deps: [] };
  const object = parsed as Partial<Stored>;
  return { edits: object.edits ?? [], deps: object.deps ?? [] };
}

// What the review says of the last run of an item, from the records: it ran, on which commit, which
// checks and how long, whether any failed on this commit before, what the change edits of what the
// checks run, and what it changes of what an install brings. Undefined when Otea ran none.
export type ChecksView = {
  tip: string;
  ok: boolean;
  at: string;
  checks: { name: string; run: string; seconds: number; cached: boolean }[];
  flaky: string[];
  edits: string[];
  deps: string[];
};

export function checksView(
  ctx: Context,
  id: string,
  tip: string | undefined,
): ChecksView | undefined {
  if (tip === undefined) return undefined;
  const row = ctx.db
    .prepare(
      'SELECT id, ok, at, results, edits FROM checks_run WHERE item_id = ? AND tip = ? AND ok = 1 ORDER BY id DESC LIMIT 1',
    )
    .get(id, tip) as
    | { id: number; ok: number; at: string; results: string; edits: string | null }
    | undefined;
  if (!row) return undefined;
  const results = JSON.parse(row.results) as CheckResult[];
  const stored = storedOf(row.edits);
  return {
    tip,
    ok: true,
    at: row.at,
    checks: results.map(({ name, run, seconds, cached }) => ({ name, run, seconds, cached })),
    flaky: flakyOf(ctx, id, tip, row.id),
    edits: stored.edits,
    deps: stored.deps,
  };
}
