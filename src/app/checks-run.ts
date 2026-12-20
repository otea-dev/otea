import { existsSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { OTEA_ACTOR } from '../core/item.ts';
import { appendEvent } from '../store/queries.ts';
import { type Accepted, type Check, checksFor } from './checks.ts';
import type { Context } from './context.ts';
import { type Ran, runTree } from './run-tree.ts';

// Running the project's accepted checks in an agent's copy, for the handoff (the agent's own
// `otea handoff` calls it, so the transition stays the agent's and Otea's own records are signed
// `otea`). It goes on only when all is as expected, and everything else stops it with the exact
// reason: a check that fails, hangs, asks for input, prints megabytes, starts a server that never
// ends, or fails one time in two never hands anything in, never retries in silence and never takes
// the agent's word for a result.
//  - The command is the person's words, run as written by the platform's shell in the copy, with its
//    standard input closed (nothing can ask), a time limit that ends the whole process tree, and an
//    environment without Otea's variables and without names that look like secrets.
//  - What it printed is cut (the first 200 lines and the last 800, 1 MB at most), stripped of colour,
//    and every secret value Otea hid from it, and every token it recognises, is taken out.
//  - What passed on a commit is not run again on the same commit and the same words (a handoff killed
//    by its harness resumes), and a check that failed on a commit and passes on the same commit is
//    said, from the records, never from the agent.

const SECRET_NAME =
  /(TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|PRIVATE_?KEY|AUTH|COOKIE|SESSION|^KEY$|_KEY$)/i;
const SECRET_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bnpm_[A-Za-z0-9]{30,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/g,
];
const HIDDEN = '[hidden by Otea]';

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

// What a check printed, with no secret in it: the values Otea hid, the shapes tokens and keys have,
// and the value of an assignment to a name that looks like a secret.
export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) out = out.split(secret).join(HIDDEN);
  for (const shape of SECRET_SHAPES) out = out.replace(shape, HIDDEN);
  return out.replace(
    /^(\s*(?:export\s+)?[A-Za-z0-9_.-]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY)[A-Za-z0-9_.-]*\s*[=:]\s*)(\S.*)$/gim,
    `$1${HIDDEN}`,
  );
}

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
  | { kind: 'none' }
  | {
      kind: 'passed';
      run: number;
      results: CheckResult[];
      // The checks the person said need a screen or a service: Otea did not run them.
      manual: string[];
      hash: string;
      accepted: { at: string; by: string };
    }
  | { kind: 'failed'; run: number; text: string; results: CheckResult[] };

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

type RunRow = { id: number; results: string; ok: number; at: string };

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

// The checks that failed on this commit in an earlier run and pass in this one: the review says so,
// from the records.
export function flakyOf(ctx: Context, id: string, tip: string, run: number): string[] {
  const rows = ctx.db
    .prepare('SELECT results FROM checks_run WHERE item_id = ? AND tip = ? AND id < ? ORDER BY id')
    .all(id, tip, run) as { results: string }[];
  const failed = new Set<string>();
  for (const row of rows)
    for (const result of JSON.parse(row.results) as CheckResult[])
      if (!passes(result)) failed.add(result.name);
  const now = ctx.db.prepare('SELECT results FROM checks_run WHERE id = ?').get(run) as
    | { results: string }
    | undefined;
  if (!now) return [];
  return (JSON.parse(now.results) as CheckResult[])
    .filter((result) => passes(result) && !result.cached && failed.has(result.name))
    .map(({ name }) => name);
}

export type RunInput = {
  id: string;
  tree: string;
  tip: string;
  repo: string;
  // The files the change touches, and what the tip's package.json says of its scripts against the
  // base's (for the notice that the change also edits what the checks run).
  changedFiles: readonly string[];
  scriptsChanged?: readonly string[];
  env?: NodeJS.ProcessEnv;
};

// What the checks run, among the files this change edits: a script of the manifest, a Makefile, a
// test or build configuration, a file a check's own command names. Otea cannot prevent an agent from
// editing them; it says so, beside Aprobar, as a notice and never as a block or a claim of intent.
const WATCHED =
  /^(package\.json|makefile|gnumakefile|justfile|cargo\.toml|go\.mod|pyproject\.toml|setup\.cfg|tox\.ini|pytest\.ini|conftest\.py|tsconfig[\w.-]*\.json|vitest\.config\.\w+|vite\.config\.\w+|jest\.config\.\w+|biome\.jsonc?|eslint\.config\.\w+|\.eslintrc[\w.]*|\.npmrc|\.mocharc[\w.]*)$/i;

export function editsOf(
  config: { checks: readonly Check[]; setup?: string },
  changedFiles: readonly string[],
  scriptsChanged: readonly string[] = [],
): string[] {
  const named = new Set<string>();
  for (const check of [
    ...config.checks,
    ...(config.setup === undefined ? [] : [{ run: config.setup }]),
  ]) {
    for (const word of check.run.split(/\s+/)) {
      const file = word.replace(/^["'`(]+|["'`);,]+$/g, '').replace(/^\.\//, '');
      if (/[./]/.test(file) && !file.startsWith('-')) named.add(file);
    }
  }
  const out: string[] = [];
  for (const file of changedFiles) {
    const plain = file.replace(/\\/g, '/');
    if (plain === 'package.json' && scriptsChanged.length > 0)
      out.push(`package.json (${scriptsChanged.map((name) => `scripts.${name}`).join(', ')})`);
    else if (WATCHED.test(basename(plain)) && plain !== 'package.json') out.push(plain);
    else if (named.has(plain)) out.push(plain);
  }
  return out.slice(0, 12);
}

// Runs what the person accepted for the repo, on the copy's tip. Never throws: whatever goes wrong is
// a refusal saying what, with the same command to run again.
export async function runChecks(ctx: Context, input: RunInput): Promise<ChecksOutcome> {
  const { id, tree, tip, repo } = input;
  const accepted: Accepted | undefined = checksFor(ctx, repo);
  const runnable = accepted?.config.checks.filter((check) => check.when !== 'manual') ?? [];
  if (!accepted || accepted.config.checks.length === 0) return { kind: 'none' };
  const { env, secrets } = checkEnv(input.env ?? process.env, accepted.config.env);
  const before = passedBefore(ctx, id, tip, accepted.hash);
  const results: CheckResult[] = [];
  // Set up the copy once, when it was made without its dependencies and the person accepted a way.
  const setup = accepted.config.setup;
  const mark = join(tree, '.otea-setup');
  if (
    setup !== undefined &&
    existsSync(join(tree, '.otea-copy.json')) &&
    !existsSync(join(tree, 'node_modules')) &&
    !existsSync(mark)
  ) {
    const ran = await runTree(setup, [], { cwd: tree, env, shell: true, timeoutMs: 15 * 60_000 });
    if (ran.code !== 0 || ran.timedOut || !ran.started) {
      const why = redact(ran.output, secrets).split('\n').slice(-12).join('\n');
      return failed(
        ctx,
        accepted,
        [],
        `Not handed in: the set-up of your copy (${setup}) did not work${ran.timedOut ? ' (it took too long)' : ''}. It printed:\n${why}\nFix it and run the same command again.`,
        input,
      );
    }
    writeFileSync(mark, `${accepted.hash}\n`);
  }
  for (const check of runnable) {
    const again = before.get(check.name);
    if (again) {
      results.push(again);
      continue;
    }
    const ran = await runTree(check.run, [], {
      cwd: tree,
      env,
      shell: true,
      timeoutMs: check.timeout ?? 600_000,
    });
    results.push(resultOf(check, ran, secrets));
    // The first that fails stops the rest: what follows would only say the same of a broken copy.
    if (!passes(results.at(-1) as CheckResult)) break;
  }
  const bad = results.find((result) => !passes(result));
  const edits = editsOf(accepted.config, input.changedFiles, input.scriptsChanged);
  const run = record(ctx, input, accepted, results, bad === undefined, edits);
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
    manual: accepted.config.checks
      .filter((check) => check.when === 'manual')
      .map(({ name }) => name),
    hash: accepted.hash,
    accepted: { at: accepted.at, by: accepted.by },
  };
}

function failed(
  ctx: Context,
  accepted: Accepted,
  results: CheckResult[],
  text: string,
  input: RunInput,
): ChecksOutcome {
  const run = record(ctx, input, accepted, results, false, []);
  return { kind: 'failed', run, results, text };
}

// The run, kept: one row (what a failing check printed stays here, never on the review page) and one
// event signed `otea`.
function record(
  ctx: Context,
  input: RunInput,
  accepted: Accepted,
  results: CheckResult[],
  ok: boolean,
  edits: string[],
): number {
  const at = new Date().toISOString();
  // What every check printed is kept (shaped, with no secret in it): what passed is what the review
  // shows as evidence, and a run done again on the same commit finds it here; what failed stays here.
  const kept = results;
  const row = ctx.db
    .prepare(
      'INSERT INTO checks_run (item_id, tip, config_hash, ok, at, results, edits) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id',
    )
    .get(
      input.id,
      input.tip,
      accepted.hash,
      ok ? 1 : 0,
      at,
      JSON.stringify(kept),
      edits.length === 0 ? null : JSON.stringify(edits),
    ) as { id: number };
  appendEvent(ctx.db, {
    itemId: input.id,
    type: 'checks_run',
    actor: OTEA_ACTOR,
    at,
    data: {
      run: row.id,
      tip: input.tip,
      ok,
      hash: accepted.hash,
      results: results.map(({ name, run, code, seconds, cached }) => ({
        name,
        run,
        code,
        seconds,
        cached,
      })),
      ...(edits.length === 0 ? {} : { edits }),
    },
  });
  return row.id;
}

// What the review says of the last run of an item, from the records: it ran, on which commit, which
// checks and how long, whether any failed on this commit before, and what the change edits of what the
// checks run. Undefined when Otea ran none.
export type ChecksView = {
  tip: string;
  ok: boolean;
  at: string;
  checks: { name: string; run: string; seconds: number; cached: boolean }[];
  flaky: string[];
  edits: string[];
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
  return {
    tip,
    ok: true,
    at: row.at,
    checks: results.map(({ name, run, seconds, cached }) => ({ name, run, seconds, cached })),
    flaky: flakyOf(ctx, id, tip, row.id),
    edits: row.edits === null ? [] : (JSON.parse(row.edits) as string[]),
  };
}
