import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OteaError } from '../core/errors.ts';
import type { Actor } from '../core/item.ts';
import { responsiveCheck } from '../core/width-lens.ts';
import type { Context } from './context.ts';

// The project's checks: what Otea runs, in the agent's copy, when an agent hands work in. They are the
// person's words and nobody else's:
//  - They live in the Otea home (`checks_config`), never in the repository, which changes with the
//    branch checked out and lands through approvals: an agent could shape a file there.
//  - An agent (or Otea, from the repository's own files) only PROPOSES (`checks_proposal`): data in a
//    box, with what it printed when it ran once. Only the person accepts, on the desk or in their own
//    terminal, and what they accept is the exact bytes they saw (the hash they pass must be the
//    proposal's now), stored as a new version. What they write themselves is their words as well.
//  - No agent route writes this: the desk's routes are the signed-in desk's (`assertConfigurable`),
//    the commands that accept are the person's terminal (`personOnly`).
// What an agent can still do is edit what an accepted command executes (a script in package.json, a
// Makefile, a test configuration) in its own diff: Otea cannot prevent it, and says so beside Aprobar
// (`editsOf`, app/checks-run.ts).

export type Check = {
  name: string;
  // The command line, run by the platform's shell exactly as written, in the copy's root.
  run: string;
  // How long it may take, in milliseconds (at most TOTAL_MS).
  timeout?: number;
  // `manual`: it needs a screen or a service Otea cannot start; Otea does not run it and says so.
  when?: 'always' | 'manual';
};

export type ChecksConfig = {
  // Run once in a copy that lacks its dependencies and could not copy them (npm ci).
  setup?: string;
  checks: Check[];
  // Environment names a check may see that Otea would otherwise hide (names that look like secrets).
  env?: string[];
};

export const DEFAULT_CHECK_MS = 10 * 60_000;
export const TOTAL_MS = 30 * 60_000;
export const MAX_CHECKS = 12;
const MAX_COMMAND = 2_000;
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
// The controls but the line end and the tab, DEL and the C1 controls, and what changes how text is
// drawn or hides it: the bidirectional controls and isolates, zero-width characters, line and paragraph
// separators, the byte order mark.
const CONTROL =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: that is what it looks for
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u;

const invalid = (why: string): never => {
  throw new OteaError('invalid_fields', `The checks are not valid: ${why}`);
};

const plainCommand = (text: unknown, what: string): string => {
  if (typeof text !== 'string' || text.trim() === '') return invalid(`${what} is empty`);
  if (text.length > MAX_COMMAND) return invalid(`${what} is over ${MAX_COMMAND} characters`);
  // A command is shown to the person as it is written and run as it is written: a character that is
  // drawn as nothing, as something else or that moves what is around it (an escape, a carriage return,
  // a bidirectional override, a zero-width space) would make the one differ from the other. Line ends
  // and tabs are text: a command of several lines is shown as several lines.
  const odd = CONTROL.exec(text);
  if (odd)
    return invalid(
      `${what} holds a character that is not text (U+${(odd[0].codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')})`,
    );
  return text;
};

// A config as it stands once checked: only the known words, each of the right kind, in a fixed
// order, so the same words always make the same bytes and the same hash.
export function normalized(input: unknown): ChecksConfig {
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    return invalid('they are not an object');
  const raw = input as Record<string, unknown>;
  const list = raw.checks;
  if (!Array.isArray(list)) return invalid('"checks" is not a list');
  if (list.length > MAX_CHECKS) return invalid(`there are more than ${MAX_CHECKS} checks`);
  const names = new Set<string>();
  let total = 0;
  const checks = list.map((entry: unknown, at): Check => {
    if (typeof entry !== 'object' || entry === null) return invalid(`check ${at + 1} is no object`);
    const each = entry as Record<string, unknown>;
    const name = typeof each.name === 'string' ? each.name.trim() : '';
    if (!NAME.test(name))
      return invalid(`check ${at + 1} has no usable name (letters, digits, spaces, . _ -)`);
    if (names.has(name.toLowerCase())) return invalid(`two checks are called "${name}"`);
    names.add(name.toLowerCase());
    const run = plainCommand(each.run, `the command of "${name}"`);
    const when = each.when === undefined || each.when === 'always' ? 'always' : each.when;
    if (when !== 'always' && when !== 'manual')
      return invalid(`"${name}" says when: ${String(when)}`);
    const timeout = each.timeout === undefined ? DEFAULT_CHECK_MS : Number(each.timeout);
    if (!Number.isInteger(timeout) || timeout < 1_000 || timeout > TOTAL_MS)
      return invalid(
        `the time of "${name}" is not between 1 second and ${TOTAL_MS / 60_000} minutes`,
      );
    if (when === 'always') total += timeout;
    return {
      name,
      run,
      ...(timeout === DEFAULT_CHECK_MS ? {} : { timeout }),
      ...(when === 'manual' ? { when } : {}),
    };
  });
  if (total > TOTAL_MS)
    return invalid(
      `together they may take up to ${total / 60_000} minutes, over ${TOTAL_MS / 60_000}`,
    );
  const out: ChecksConfig = { checks };
  if (raw.setup !== undefined && raw.setup !== '')
    out.setup = plainCommand(raw.setup, 'the set-up command');
  if (raw.env !== undefined) {
    if (
      !Array.isArray(raw.env) ||
      raw.env.some((name) => typeof name !== 'string' || !ENV_NAME.test(name))
    )
      return invalid('"env" is not a list of variable names');
    if (raw.env.length > 0) out.env = [...new Set(raw.env as string[])].sort();
  }
  return {
    ...(out.setup === undefined ? {} : { setup: out.setup }),
    checks,
    ...(out.env === undefined ? {} : { env: out.env }),
  };
}

export const bytesOf = (config: ChecksConfig): string => JSON.stringify(config);
export const hashOf = (config: ChecksConfig): string =>
  createHash('sha256').update(bytesOf(config)).digest('hex');

// ---- What is in force ---------------------------------------------------------------------------

export type Accepted = {
  repo: string;
  version: number;
  config: ChecksConfig;
  hash: string;
  by: string;
  at: string;
};

type ConfigRow = {
  repo: string;
  version: number;
  config: string;
  hash: string;
  accepted_by: string;
  accepted_at: string;
};

const acceptedOf = (row: ConfigRow): Accepted => ({
  repo: row.repo,
  version: row.version,
  config: JSON.parse(row.config) as ChecksConfig,
  hash: row.hash,
  by: row.accepted_by,
  at: row.accepted_at,
});

// The checks in force for a repo: its own latest version, else the project's (`*`). None is no checks.
export function checksFor(ctx: Context, repo: string): Accepted | undefined {
  const sql =
    'SELECT * FROM checks_config WHERE lower(repo) = lower(?) ORDER BY version DESC LIMIT 1';
  for (const name of [repo, '*']) {
    const row = ctx.db.prepare(sql).get(name) as ConfigRow | undefined;
    if (row) {
      const found = acceptedOf(row);
      // A config with no checks and no set-up is «none»: the person took them away.
      return found.config.checks.length === 0 && found.config.setup === undefined
        ? undefined
        : found;
    }
  }
  return undefined;
}

// Every repo's checks in force, newest first: what Settings lists.
export function allChecks(ctx: Context): Accepted[] {
  const rows = ctx.db
    .prepare(
      'SELECT * FROM checks_config c WHERE version = (SELECT max(version) FROM checks_config WHERE repo = c.repo) ORDER BY repo',
    )
    .all() as ConfigRow[];
  return rows.map(acceptedOf);
}

function assertPerson(by: Actor): void {
  if (by.kind !== 'human')
    throw new OteaError(
      'forbidden',
      "What Otea runs is the person's to accept, on the desk or in their own terminal: an agent can only propose it (otea checks propose)",
    );
}

const nowIso = () => new Date().toISOString();

function save(
  ctx: Context,
  repo: string,
  config: ChecksConfig,
  by: string,
  from?: number,
  at = nowIso(),
): Accepted {
  const next =
    (
      ctx.db.prepare('SELECT max(version) AS v FROM checks_config WHERE repo = ?').get(repo) as {
        v: number | null;
      }
    ).v ?? 0;
  ctx.db
    .prepare(
      'INSERT INTO checks_config (repo, version, config, hash, accepted_by, accepted_at, from_proposal) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(repo, next + 1, bytesOf(config), hashOf(config), by, at, from ?? null);
  return checksFor(ctx, repo) ?? { repo, version: next + 1, config, hash: hashOf(config), by, at };
}

// The person writes the checks themselves: their words, a new version.
export function setChecks(
  ctx: Context,
  repo: string,
  input: unknown,
  by: Actor,
  at = nowIso(),
): Accepted {
  assertPerson(by);
  const config = normalized(input);
  return save(ctx, repo, config, by.name, undefined, at);
}

// ---- Proposals ----------------------------------------------------------------------------------

export type Proposal = {
  id: number;
  repo: string;
  config: ChecksConfig;
  hash: string;
  why: string | null;
  by: string;
  at: string;
  // What its commands printed when Otea ran them once, so the person sees the real thing.
  output: string | null;
};

type ProposalRow = {
  id: number;
  repo: string;
  config: string;
  hash: string;
  why: string | null;
  proposed_by: string;
  proposed_at: string;
  output: string | null;
};

const proposalOf = (row: ProposalRow): Proposal => ({
  id: row.id,
  repo: row.repo,
  config: JSON.parse(row.config) as ChecksConfig,
  hash: row.hash,
  why: row.why,
  by: row.proposed_by,
  at: row.proposed_at,
  output: row.output,
});

export function openProposals(ctx: Context): Proposal[] {
  return (
    ctx.db
      .prepare("SELECT * FROM checks_proposal WHERE state = 'open' ORDER BY id")
      .all() as ProposalRow[]
  ).map(proposalOf);
}

// An agent's (or Otea's own, from the repository's files) proposal: stored as data, never run for the
// project and never in force. The same words proposed twice stay one open proposal.
export function propose(
  ctx: Context,
  input: { repo: string; config: unknown; why?: string; by: Actor; output?: string },
  at = nowIso(),
): Proposal {
  const config = normalized(input.config);
  const hash = hashOf(config);
  const open = ctx.db
    .prepare("SELECT * FROM checks_proposal WHERE state = 'open' AND repo = ? AND hash = ?")
    .get(input.repo, hash) as ProposalRow | undefined;
  if (open) return proposalOf(open);
  const why = input.why === undefined ? null : input.why.slice(0, 600);
  const row = ctx.db
    .prepare(
      'INSERT INTO checks_proposal (repo, config, hash, why, proposed_by, proposed_at, output) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *',
    )
    .get(
      input.repo,
      bytesOf(config),
      hash,
      why,
      `${input.by.kind}:${input.by.name}`,
      at,
      input.output ?? null,
    ) as ProposalRow;
  return proposalOf(row);
}

// The person accepts what they saw: the hash they pass is the proposal's now, so a proposal changed or
// replaced after they looked is never accepted for them. The accepted bytes are the proposal's.
export function acceptProposal(
  ctx: Context,
  id: number,
  hash: string,
  by: Actor,
  at = nowIso(),
): Accepted {
  assertPerson(by);
  const row = ctx.db
    .prepare("SELECT * FROM checks_proposal WHERE id = ? AND state = 'open'")
    .get(id) as ProposalRow | undefined;
  if (!row) throw new OteaError('not_found', `No open proposal of checks numbered ${id}`);
  if (row.hash !== hash)
    throw new OteaError(
      'invalid_fields',
      `Proposal ${id} is not what you looked at: it changed. Look at it again before you accept it`,
    );
  ctx.db
    .prepare("UPDATE checks_proposal SET state = 'accepted', answered_at = ? WHERE id = ?")
    .run(at, id);
  return save(ctx, row.repo, proposalOf(row).config, by.name, id, at);
}

export function declineProposal(ctx: Context, id: number, by: Actor, at = nowIso()): void {
  assertPerson(by);
  const done = ctx.db
    .prepare(
      "UPDATE checks_proposal SET state = 'declined', answered_at = ? WHERE id = ? AND state = 'open'",
    )
    .run(at, id);
  if (done.changes === 0)
    throw new OteaError('not_found', `No open proposal of checks numbered ${id}`);
}

// ---- What the repository itself suggests --------------------------------------------------------

const readJson = (path: string): Record<string, unknown> | undefined => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return undefined;
  }
};

// What a package that serves a web page lists among its dependencies, and the commands that serve one.
const WEB_PACKAGES =
  /^(next|nuxt|astro|vite|react|react-dom|vue|svelte|@sveltejs\/kit|solid-js|preact|@angular\/core|@remix-run\/react|gatsby|@11ty\/eleventy|@builder\.io\/qwik|lit|parcel|webpack-dev-server|@docusaurus\/core|vitepress|@vitejs\/plugin-react|react-scripts)$/;
const SERVES_PAGES =
  /\b(vite|next|astro|nuxt|svelte-kit|gatsby|eleventy|ng serve|parcel|webpack serve|vitepress|docusaurus|react-scripts|remix|http-server|serve)\b/;

// Whether the repository is a web project: it has a page to look at in a browser, so a check that
// measures it (Responsive, by Width Lens) means something. By its files only: a framework or a
// dev-server command in package.json, or an index.html at its root or in public/.
export function webProjectAt(root: string): boolean {
  const manifest = readJson(join(root, 'package.json'));
  if (manifest) {
    const names = ['dependencies', 'devDependencies'].flatMap((field) => {
      const list = manifest[field];
      return typeof list === 'object' && list !== null ? Object.keys(list) : [];
    });
    if (names.some((name) => WEB_PACKAGES.test(name))) return true;
    const scripts = (manifest.scripts ?? {}) as Record<string, unknown>;
    for (const name of ['dev', 'start', 'serve', 'preview'])
      if (typeof scripts[name] === 'string' && SERVES_PAGES.test(scripts[name] as string))
        return true;
  }
  return existsSync(join(root, 'index.html')) || existsSync(join(root, 'public', 'index.html'));
}

// The checks a repository's own files suggest (a script named test, typecheck, check or lint; a go,
// cargo or python marker; a Makefile with a test target): a suggestion for the person to look at,
// never in force. Reading a file of the repository decides nothing.
export function suggestedBy(root: string): ChecksConfig | undefined {
  const checks: Check[] = [];
  let setup: string | undefined;
  const manifest = readJson(join(root, 'package.json'));
  if (manifest) {
    const scripts = (manifest.scripts ?? {}) as Record<string, unknown>;
    const pm = existsSync(join(root, 'pnpm-lock.yaml'))
      ? 'pnpm'
      : existsSync(join(root, 'yarn.lock'))
        ? 'yarn'
        : 'npm';
    const run = (script: string) =>
      script === 'test' && pm !== 'pnpm' ? `${pm} test` : `${pm} run ${script}`;
    const real = (script: string) =>
      typeof scripts[script] === 'string' && !/no test specified/.test(String(scripts[script]));
    if (real('test')) checks.push({ name: 'tests', run: run('test') });
    // What a project plainly has: its types script under any of its usual names, a check, a lint.
    for (const script of ['typecheck', 'types', 'type-check', 'check', 'lint'])
      if (real(script)) checks.push({ name: script, run: run(script) });
    if (existsSync(join(root, 'package-lock.json'))) setup = 'npm ci';
    else if (pm === 'pnpm') setup = 'pnpm install --frozen-lockfile';
    else if (pm === 'yarn') setup = 'yarn install --frozen-lockfile';
  }
  if (existsSync(join(root, 'go.mod')))
    checks.push({ name: 'tests', run: 'go test ./...' }, { name: 'vet', run: 'go vet ./...' });
  if (existsSync(join(root, 'Cargo.toml'))) checks.push({ name: 'tests', run: 'cargo test' });
  if (existsSync(join(root, 'pyproject.toml')))
    checks.push({ name: 'tests', run: 'python -m pytest -q -x' });
  const makefile = join(root, 'Makefile');
  if (checks.length === 0 && existsSync(makefile) && /^test:/m.test(readFileSync(makefile, 'utf8')))
    checks.push({ name: 'tests', run: 'make test' });
  // A web project is offered the Responsive check (Width Lens): manual, so Otea never runs it; the
  // person reads its command and accepts it, or not, with the rest.
  if (checks.length > 0 && webProjectAt(root)) checks.push(responsiveCheck());
  if (checks.length === 0) return undefined;
  const seen = new Set<string>();
  const unique = checks.filter(({ name }) => !seen.has(name) && seen.add(name));
  return normalized({ ...(setup === undefined ? {} : { setup }), checks: unique });
}

// Otea's own proposal from the repository, once: nothing when checks are in force, one is open, or
// the person declined this very one.
export function suggestChecks(ctx: Context, repo: string, root: string): Proposal | undefined {
  if (checksFor(ctx, repo)) return undefined;
  const config = suggestedBy(root);
  if (!config) return undefined;
  const same = ctx.db
    .prepare('SELECT 1 AS found FROM checks_proposal WHERE repo = ? AND hash = ?')
    .get(repo, hashOf(config));
  if (same) return undefined;
  return propose(ctx, {
    repo,
    config,
    why: "from the repository's own files",
    by: { kind: 'otea', name: 'otea' },
  });
}
