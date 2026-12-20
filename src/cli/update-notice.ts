import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// The one line otea prints when npm has a newer @otea/cli, at most once a day. It never gets in the
// way: it is asked of the registry while the command runs, waits no longer than the timeout below
// for the answer, and says nothing when it cannot get one (offline, a slow network, a registry
// that answers oddly).

export const UPDATE_OFF_ENV = 'OTEA_NO_UPDATE_CHECK';

const REGISTRY_URL = 'https://registry.npmjs.org/@otea%2Fcli/latest';
const CACHE_FILE = 'update-check.json';
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
// How long the registry has to answer; the command itself never waits longer for it.
export const UPDATE_TIMEOUT_MS = 1200;

// Commands that run for a long time, or that a hook, an agent's server or a follower reads: never a
// place for a notice.
const QUIET_COMMANDS = new Set(['mcp', 'check', 'serve', 'wait', 'events', 'uninstall']);

// `checkedAt` says when the registry is asked next (a failed try is moved to an hour from now);
// `answeredAt` is when it really answered, kept through the tries that failed: what the desk says
// as «checked at».
type Cache = { checkedAt: number; latest?: string; answeredAt?: number };

export type UpdateCheck = {
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  // The version running now.
  version: string;
  fetch: typeof fetch;
  now?: () => number;
  // The command's name (`serve start`), or none for help and errors.
  command?: string | undefined;
  json: boolean;
  // Whether a person reads the output at a terminal.
  terminal: boolean;
  // Whether an agent runs the command (--as, or OTEA_AGENT / OTEA_AS in its environment): a model
  // reads an agent's output, which an update line has no business in.
  agent?: boolean;
};

// A time the registry can have been heard at: after the first release (2020) and not in the future
// beyond a minute. The file is read as data: whatever else it says is no time.
const FIRST_TIME = Date.UTC(2020, 0, 1);
const SKEW_MS = 60_000;

function readCache(home: string, now: number = Date.now()): Cache | undefined {
  try {
    const cache: unknown = JSON.parse(readFileSync(join(home, CACHE_FILE), 'utf8'));
    if (cache === null || typeof cache !== 'object') return undefined;
    const { checkedAt, latest, answeredAt } = cache as Record<string, unknown>;
    if (typeof checkedAt !== 'number') return undefined;
    const heard =
      typeof answeredAt === 'number' &&
      Number.isFinite(answeredAt) &&
      answeredAt >= FIRST_TIME &&
      answeredAt <= now + SKEW_MS;
    return {
      checkedAt,
      ...(typeof latest === 'string' ? { latest } : {}),
      ...(heard ? { answeredAt } : {}),
    };
  } catch {
    return undefined;
  }
}

// Never makes the Otea home: a computer that has none (or whose home an uninstall just deleted) is
// left without one. Written whole (a temporary file, then renamed over it), and only if what is stored
// is not a newer answer than this one: a look that was in flight while another stored its answer (the
// command, another tab's look) must not roll the file back.
function writeCache(home: string, cache: Cache): void {
  const file = join(home, CACHE_FILE);
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    if (!existsSync(home)) return;
    const stored = readCache(home, Number.POSITIVE_INFINITY);
    if (stored !== undefined && (stored.answeredAt ?? 0) > (cache.answeredAt ?? 0)) return;
    writeFileSync(temp, `${JSON.stringify(cache)}\n`);
    renameSync(temp, file);
  } catch {
    // A home that cannot be written only means the check runs again next time.
    try {
      rmSync(temp, { force: true });
    } catch {
      // Nothing more to clean.
    }
  }
}

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
// What runs may be a build ahead of its release (0.8.0-dev): older than that release.
const RUNNING = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

// Whether `latest` is a later release than `current`; false when `latest` is not a plain x.y.z or
// `current` is not x.y.z (with an optional pre-release suffix).
export function isNewer(latest: string, current: string): boolean {
  const a = VERSION.exec(latest);
  const b = RUNNING.exec(current);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) {
    const x = Number(a[i]);
    const y = Number(b[i]);
    if (x !== y) return x > y;
  }
  return b[4] !== undefined;
}

// Whether this run may look at all: a person at a terminal, not CI, not --json, not turned off, not
// the desktop app (it updates itself), and a command that is no server or hook.
function allowed({ env, json, terminal, command, agent }: UpdateCheck): boolean {
  if (agent || env.OTEA_AGENT || env.OTEA_AS) return false;
  const off = env[UPDATE_OFF_ENV];
  if (off !== undefined && off !== '' && off !== '0') return false;
  if (env.CI !== undefined && env.CI !== '' && env.CI !== '0' && env.CI !== 'false') return false;
  if (json || !terminal) return false;
  if (process.versions.electron !== undefined) return false;
  const first = command?.split(' ')[0];
  return first !== undefined && !QUIET_COMMANDS.has(first);
}

// Starts the check when it is due, and resolves with the line to print, or nothing: never rejects.
// A check that is not due (a day has not passed) costs nothing and says nothing.
export function startUpdateCheck(check: UpdateCheck): Promise<string | undefined> {
  if (!allowed(check)) return Promise.resolve(undefined);
  const now = (check.now ?? Date.now)();
  const cached = readCache(check.home);
  if (cached !== undefined && now - cached.checkedAt < DAY_MS) return Promise.resolve(undefined);
  return ask(check, now, cached?.latest).catch(() => undefined);
}

async function ask(check: UpdateCheck, now: number, before: string | undefined) {
  const latest = await lookup(check, now, before, UPDATE_TIMEOUT_MS);
  if (latest === undefined || !isNewer(latest, check.version)) return undefined;
  return `otea ${latest} is available (you have ${check.version}): npm i -g @otea/cli, or update the desktop app. Set ${UPDATE_OFF_ENV}=1 to stop this check.`;
}

// The one request to the registry, and its stored answer (update-check.json): what the command and
// the desk's notice share, so a day has one request however many ask. A try that fails (offline, too
// slow, an answer that is not x.y.z) is tried again in an hour, not at every ask, and keeps what was
// known before. Resolves with the version the registry gave, or nothing.
async function lookup(
  check: Pick<UpdateCheck, 'home' | 'fetch'>,
  now: number,
  before: string | undefined,
  timeoutMs: number,
): Promise<string | undefined> {
  const answeredBefore = readCache(check.home)?.answeredAt;
  const failed = {
    checkedAt: now - DAY_MS + HOUR_MS,
    ...(before ? { latest: before } : {}),
    ...(answeredBefore === undefined ? {} : { answeredAt: answeredBefore }),
  };
  try {
    const response = await check.fetch(REGISTRY_URL, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
    });
    if (!response.ok) {
      writeCache(check.home, failed);
      return undefined;
    }
    const body: unknown = await response.json();
    const latest = (body as { version?: unknown } | null)?.version;
    if (typeof latest !== 'string' || !VERSION.test(latest)) {
      writeCache(check.home, failed);
      return undefined;
    }
    writeCache(check.home, { checkedAt: now, latest, answeredAt: now });
    return latest;
  } catch {
    writeCache(check.home, failed);
    return undefined;
  }
}

// What the stored answer says, read at once and with no request: for a desk that has just started and
// must not say «none» while it looks. Nothing when the check is off or in CI, or the file says no version.
export function latestStored(o: {
  home: string;
  env: Readonly<Record<string, string | undefined>>;
}): string | undefined {
  const off = o.env[UPDATE_OFF_ENV];
  if (off !== undefined && off !== '' && off !== '0') return undefined;
  if (o.env.CI !== undefined && o.env.CI !== '' && o.env.CI !== '0' && o.env.CI !== 'false')
    return undefined;
  const latest = readCache(o.home)?.latest;
  return latest !== undefined && VERSION.test(latest) ? latest : undefined;
}

// The newest version npm is known to have, for the desk's notice: the stored answer while a day has
// not passed (no request at all), else one request by the same rules as the command's. Nothing when
// the check is turned off (OTEA_NO_UPDATE_CHECK, or CI, as for the command) or when it fails. Never throws.
export async function latestKnown(o: {
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  fetch: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}): Promise<string | undefined> {
  try {
    const off = o.env[UPDATE_OFF_ENV];
    if (off !== undefined && off !== '' && off !== '0') return undefined;
    // As the command: never in CI.
    if (o.env.CI !== undefined && o.env.CI !== '' && o.env.CI !== '0' && o.env.CI !== 'false')
      return undefined;
    const now = (o.now ?? Date.now)();
    const cached = readCache(o.home);
    // Only a plain x.y.z is a version: whatever the file says is read as data.
    const known =
      cached?.latest !== undefined && VERSION.test(cached.latest) ? cached.latest : undefined;
    if (cached !== undefined && now - cached.checkedAt < DAY_MS) return known;
    return (await lookup(o, now, known, o.timeoutMs ?? 5_000)) ?? known;
  } catch {
    return undefined;
  }
}

// Whether the check is turned off for this environment: OTEA_NO_UPDATE_CHECK, or CI. Off means no
// request to the registry at all, the person's own ask included: the switch is for whoever does not
// want Otea to call anyone, and a button that did would make it a lie.
export function checkIsOff(env: Readonly<Record<string, string | undefined>>): boolean {
  const off = env[UPDATE_OFF_ENV];
  if (off !== undefined && off !== '' && off !== '0') return true;
  return env.CI !== undefined && env.CI !== '' && env.CI !== '0' && env.CI !== 'false';
}

// When the registry last really answered, from the stored file (a failed try never moves it).
export function answeredAtStored(home: string, now: number = Date.now()): number | undefined {
  return readCache(home, now)?.answeredAt;
}

// Whether the registry is due to be asked: nothing stored, or the stored answer is a day old. Not when
// the check is off.
export function registryDue(o: {
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  now?: () => number;
}): boolean {
  if (checkIsOff(o.env)) return false;
  const cached = readCache(o.home);
  return cached === undefined || (o.now ?? Date.now)() - cached.checkedAt >= DAY_MS;
}

// A look the person asked for: the registry now, whatever the answer of the day says, and what it said
// is stored where the command keeps it. Never throws. `answered` is false when the registry did not
// answer with a version (offline, slow, an answer that is not x.y.z), and nothing is said then of the
// latest: what was known before comes back only as `latest`.
export async function askNow(o: {
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  fetch: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}): Promise<{ answered: boolean; latest?: string }> {
  try {
    if (checkIsOff(o.env)) return { answered: false };
    const now = (o.now ?? Date.now)();
    const cached = readCache(o.home);
    const known =
      cached?.latest !== undefined && VERSION.test(cached.latest) ? cached.latest : undefined;
    const latest = await lookup(o, now, known, o.timeoutMs ?? 5_000);
    if (latest !== undefined) return { answered: true, latest };
    return known === undefined ? { answered: false } : { answered: false, latest: known };
  } catch {
    return { answered: false };
  }
}

// Waits for the line, no longer than the check itself is allowed.
export async function updateLine(
  pending: Promise<string | undefined>,
): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), UPDATE_TIMEOUT_MS + 100);
    timer.unref();
  });
  try {
    return await Promise.race([pending, wait]);
  } finally {
    clearTimeout(timer);
  }
}
