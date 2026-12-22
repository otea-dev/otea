// Finding this computer's `otea serve`, or starting it: one server per Otea home serves every
// project, each at /p/<id>/. Everything goes through the otea CLI and the files it keeps in the Otea
// home (serve.json, ui-token, a sign-in link), so the shell never opens a database itself and stays a
// client like the browser.
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { identityOf, processStartAsync } from '../../src/app/process-start.ts';
import { probeServer } from '../../src/cli/probe.ts';
import { APP_AGENT } from '../../src/core/sign-in-agents.ts';
import { signInByLink } from '../../src/server/signin-links.ts';
import type { Copy } from './copy.ts';
import type { Probe } from './pick.ts';
import { olderThan, VERSION } from './whats-new.ts';

// `env` is added to the environment the CLI runs in.
export type Cli = {
  command: string;
  args: readonly string[];
  env?: Readonly<Record<string, string>>;
};

// `home`: the Otea home whose one server serves it.
export type Project = { id: string; name: string; root: string; dataDir: string; home: string };

export type Connection = {
  project: Project;
  // The project's page on the server, without the trailing slash (`<origin>/p/<id>`): its API is
  // under it.
  url: string;
  // The session the app holds on the server (`name=value`, see appSession): the main process reads
  // the API with it and gives it to the window.
  cookie: string;
  // Set when the shell started the server, which it then stops on quit.
  child?: ChildProcess;
};

// The CLI of this checkout, run by the system's Node (the same way as `npm run otea`).
export function sourceCli(repoRoot: string): Cli {
  return {
    command: 'node',
    args: ['--disable-warning=ExperimentalWarning', join(repoRoot, 'src', 'cli', 'main.ts')],
  };
}

// The CLI the packaged app carries in resources/otea, run on the app's own Electron as Node, the
// same way its bin/otea runs it for a terminal.
export function bundledCli(resourcesPath: string, execPath: string): Cli {
  return {
    command: execPath,
    args: [
      '--disable-warning=ExperimentalWarning',
      join(resourcesPath, 'otea', 'src', 'cli', 'main.ts'),
    ],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  };
}

const envOf = (cli: Cli) => (cli.env ? { ...process.env, ...cli.env } : process.env);

// A failure of the CLI: its message, and with --json its code and details, for the shell to say
// it in its own words.
export type CliError = Error & { code?: string; details?: unknown };

export function cliError(stderr: string, fallback: string): CliError {
  try {
    const parsed = JSON.parse(stderr) as {
      error?: { code?: string; message?: string; details?: unknown };
    };
    const { code, message, details } = parsed.error ?? {};
    if (message) {
      return Object.assign(new Error(message), {
        ...(code === undefined ? {} : { code }),
        ...(details === undefined ? {} : { details }),
      });
    }
  } catch {
    // not JSON: the text itself says it
  }
  return new Error(stderr.trim() || fallback);
}

function runJson<T>(cli: Cli, cwd: string, args: readonly string[]): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile(
      cli.command,
      [...cli.args, ...args, '--json'],
      { cwd, windowsHide: true, env: envOf(cli) },
      (error, stdout, stderr) => {
        if (error) reject(cliError(stderr, error.message));
        else resolve(JSON.parse(stdout) as T);
      },
    );
  });
}

export function currentProject(cli: Cli, cwd: string): Promise<Project> {
  return runJson(cli, cwd, ['projects', 'current']);
}

// Whether the folder is in a project; when it is not, the CLI names where init would make one.
export async function probeProject(cli: Cli, cwd: string): Promise<Probe> {
  try {
    const project = await currentProject(cli, cwd);
    return { kind: 'project', root: project.root };
  } catch (error) {
    const { code, details } = error as CliError;
    const root = (details as { kind?: string; root?: unknown } | undefined)?.root;
    if (code === 'not_found' && typeof root === 'string') return { kind: 'none', root };
    throw error;
  }
}

// `otea init` in the folder: the project at its repository root (or the folder), made or reused;
// `here` makes a separate one inside a project that covers the folder.
export async function createProject(cli: Cli, cwd: string, here = false): Promise<void> {
  await runJson(cli, cwd, here ? ['init', '--here'] : ['init']);
}

type ServeRecord = {
  port: number;
  pid: number;
  owner?: string;
  proves?: boolean;
  version?: string;
};

export function readServeFile(home: string): ServeRecord | undefined {
  try {
    const info = JSON.parse(readFileSync(join(home, 'serve.json'), 'utf8'));
    return Number.isInteger(info.port) && Number.isInteger(info.pid) ? info : undefined;
  } catch {
    return undefined;
  }
}

// What the app is to a server it finds: its own version, the only one it attaches to.
export type AppServer = {
  version: string;
  // Which build of the app this is: each has one session on the server.
  instance: string;
  // The server this app started itself and has running, when it does.
  ownPid?: number | undefined;
  // Asked before a server run in a terminal is ended. `background`: it was started with `otea serve
  // start`, and the app's own takes its place only while the app runs. `about` names that very
  // server: its process and when it started.
  confirm: (version: string | undefined, background: boolean, about: string) => Promise<boolean>;
  // What to say when the person keeps it.
  kept: (version: string | undefined) => string;
  // Another program has the port of the server replaced (`from`): the app's is on `to`.
  moved?: (from: number, to: number) => void;
  // The session the app holds already, which the next open goes on with.
  signedIn?: { home: string; cookie: string } | undefined;
};

// The question before a server of another version is ended. Nothing is ended unless the person
// picks it: the button a key press takes is Cancel.
export function otherServerQuestion(copy: Copy, version: string | undefined, background: boolean) {
  const detail = copy.otherServerDetail(version);
  return {
    type: 'question' as const,
    message: copy.otherServer,
    detail: background ? `${detail} ${copy.otherServerBackground}` : detail,
    buttons: [copy.otherServerEnd, copy.cancel],
    defaultId: 1,
    cancelId: 1,
  };
}

// One question at a time. Asked again about the same thing while it waits, the one answer serves
// both; about another, it is put after.
export function oneAtATime<A extends unknown[], R>(ask: (...args: A) => Promise<R>) {
  let last: { about: string; answer: Promise<R> } | undefined;
  return (about: string, ...args: A): Promise<R> => {
    if (last?.about === about) return last.answer;
    const before = last?.answer.then(
      () => {},
      () => {},
    );
    const answer = (before ? before.then(() => ask(...args)) : ask(...args)).finally(() => {
      if (last?.answer === answer) last = undefined;
    });
    last = { about, answer };
    return answer;
  };
}

type Recorded = { pid: number; version?: string };

// Whether what the home records now is still the server that was asked about. A start that cannot
// be read, or reads a little differently, says nothing: only a process started well after is
// another. `serve stop` itself ends nothing it cannot confirm is an Otea server.
export function stillAsked(
  asked: Recorded,
  began: number | undefined,
  now: Recorded | undefined,
  started: number | undefined,
): boolean {
  if (now?.pid !== asked.pid || now.version !== asked.version) return false;
  return began === undefined || identityOf(started, began) !== 'another';
}

// Which Otea answers at `origin`, as it says; undefined when it does not.
async function versionAt(origin: string, cookie: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${origin}/api/version`, {
      headers: { cookie },
      signal: AbortSignal.timeout(5000),
    });
    const { version } = (await response.json()) as { version?: unknown };
    return typeof version === 'string' ? version : undefined;
  } catch {
    return undefined;
  }
}

// Ends the server of another version the home records, so one of the app's can start. An older one
// in the background (the app's own, or `serve start`'s) by itself; one in a terminal, one that does
// not say where it runs and one newer than the app only on the person's yes. Only that very server:
// by the time of the answer another may be recorded, the app's own among them. Returns the port it
// was on.
async function endOther(
  cli: Cli,
  cwd: string,
  home: string,
  version: string | undefined,
  app: AppServer,
): Promise<number | undefined> {
  const asked = readServeFile(home);
  if (!asked) return undefined;
  const began = await processStartAsync(asked.pid);
  const newer = version !== undefined && VERSION.test(version) && olderThan(app.version, version);
  const itself = !newer && (asked.owner === 'desktop' || asked.owner === 'daemon');
  const about = `${asked.pid}:${began}`;
  if (!itself && !(await app.confirm(version, asked.owner === 'daemon', about))) {
    throw new Error(app.kept(version));
  }
  const now = readServeFile(home);
  const started = now && (await processStartAsync(now.pid));
  if (stillAsked(asked, began, now, started)) {
    await runJson(cli, cwd, ['serve', 'stop', '--force']);
  }
  return asked.port;
}

// Starts on the port the replaced server was on, which paired phones and bookmarks point at; when
// another program has it, as `otherwise` starts, and the person is told.
export async function startWhereItWas<T extends { url: string }>(
  start: (port: number) => Promise<T>,
  was: number,
  otherwise: () => Promise<T>,
  moved: (from: number, to: number) => void,
): Promise<T> {
  try {
    return await start(was);
  } catch (error) {
    if (!portTaken(error)) throw error;
  }
  const served = await otherwise();
  const to = Number(new URL(served.url).port);
  if (to !== was) moved(was, to);
  return served;
}

export const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

export function readUiToken(home: string): string | undefined {
  try {
    const token = readFileSync(join(home, 'ui-token'), 'utf8').trim();
    return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
  } catch {
    return undefined;
  }
}

// The page the window went to, when it is another project's on the same server: its base
// (`<origin>/p/<id>`), which the tray and the notices then watch.
export function followedBase(watched: string, url: string): string | undefined {
  try {
    const now = new URL(url);
    if (now.origin !== new URL(watched).origin) return undefined;
    const id = /^\/p\/([a-z0-9-]+)\//.exec(now.pathname)?.[1];
    const base = id === undefined ? undefined : `${now.origin}/p/${id}`;
    return base === watched ? undefined : base;
  } catch {
    return undefined;
  }
}

// Whether the server at `origin` has shown it holds this home's key (probe.ts). A busy one answers
// late, which says nothing yet: it is asked `tries` times.
export async function provesItself(origin: string, home: string, tries = 1): Promise<boolean> {
  const token = readUiToken(home);
  if (token === undefined) return false;
  for (let at = 1; ; at++) {
    const answer = await probeServer(Number(new URL(origin).port), token);
    if (answer !== 'slow' || at >= tries) return answer === 'ours';
  }
}

// A session's own cookie, not the home's key, which a server from before sessions sets.
const isSession = (cookie: string) => /=b[0-9a-f]{12}\./.test(cookie);

async function stillSignedIn(origin: string, cookie: string): Promise<boolean> {
  try {
    const response = await fetch(`${origin}/api/session`, {
      headers: { cookie },
      signal: AbortSignal.timeout(5000),
    });
    return ((await response.json()) as { canConfigure?: unknown }).canConfigure === true;
  } catch {
    return false;
  }
}

// The cookie of the app's session on this home's server, named after its port: the one it holds
// while that still signs it in, else a new one. Nothing is sent to a server that has not shown it
// holds the home's key, and the key itself is never sent.
export async function appSession(
  origin: string,
  home: string,
  { version, instance }: Pick<AppServer, 'version' | 'instance'>,
  held?: string,
): Promise<string> {
  if (!(await provesItself(origin, home, 5))) {
    throw new Error(`The server at ${origin} did not show it is this computer's Otea`);
  }
  if (held !== undefined && isSession(held)) {
    const value = held.slice(held.indexOf('=') + 1);
    const again = `otea_session_${new URL(origin).port}=${value}`;
    if (await stillSignedIn(origin, again)) return again;
  }
  const agent = `${APP_AGENT}/${version} (${process.platform})`;
  return signInByLink(origin, home, agent, { as: 'app', instance });
}

// `otea serve --json` prints {"url": ...} once it listens and keeps running until it is stopped;
// when this computer's otea serve runs already it prints {"url": ..., "attached": true} and ends.
export function startServe(
  cli: Cli,
  cwd: string,
  port?: number,
): Promise<{ url: string; child: ChildProcess; attached: boolean }> {
  // `--served-by desktop` records the app as the owner of this server: otea serve stop refuses it,
  // and no notice tells anyone to stop it.
  const args = [...cli.args, 'serve', '--no-open', '--json', '--served-by', 'desktop'];
  if (port !== undefined) args.push('--port', String(port));
  const child = spawn(cli.command, args, {
    cwd,
    env: envOf(cli),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.once('error', reject);
    child.once('exit', (code) => reject(cliError(stderr, `otea serve exited with code ${code}`)));
    const lines = createInterface({ input: child.stdout as NodeJS.ReadableStream });
    lines.once('line', (line) => {
      try {
        const { url, attached } = JSON.parse(line) as { url: string; attached?: boolean };
        child.removeAllListeners('exit');
        resolve({ url, child, attached: attached === true });
      } catch {
        child.kill();
        reject(new Error(`Unexpected output from otea serve: ${line}`));
      }
    });
  });
}

// otea serve's default port; the shell tries the next ones when another program (or another Otea
// home's server) holds it, so opening a project never fails on a taken port.
const DEFAULT_PORT = 4400;
const NEARBY_PORTS = 9;

const portTaken = (error: unknown) =>
  error instanceof Error && /is already in use/.test(error.message);

// Starts on the port asked for; without one, on the default, then the next ports, then any free one
// the system picks (port 0). A port asked for is kept: when taken, that is the error.
export async function startOnFreePort<T>(
  start: (port?: number) => Promise<T>,
  port?: number,
): Promise<T> {
  if (port !== undefined) return start(port);
  const candidates = [...Array.from({ length: NEARBY_PORTS }, (_, n) => DEFAULT_PORT + 1 + n), 0];
  try {
    return await start();
  } catch (error) {
    if (!portTaken(error)) throw error;
  }
  for (const candidate of candidates) {
    try {
      return await start(candidate);
    } catch (error) {
      if (!portTaken(error) || candidate === 0) throw error;
    }
  }
  throw new Error('No free port to serve on');
}

// Opens the project on this computer's one server: otea serve points at it when it runs (from a
// terminal, or started by this app before), and starts it otherwise, the app then owning it. It
// never attaches to a server of another version: the pages an old server reads are no longer its.
export async function connect(
  cli: Cli,
  cwd: string,
  port: number | undefined,
  app: AppServer,
): Promise<Connection> {
  const project = await currentProject(cli, cwd);
  const serve = () => startOnFreePort((free) => startServe(cli, cwd, free), port);
  // One open signs in once: what it got asking the version is what it goes on with.
  let held = app.signedIn?.home === project.home ? app.signedIn.cookie : undefined;
  const signIn = async (origin: string) => {
    held = await appSession(origin, project.home, app, held);
    return held;
  };
  // The server attached to, when it says it is of another version than the app's.
  const otherThan = async ({ url, attached }: { url: string; attached: boolean }) => {
    const record = readServeFile(project.home);
    if (!attached || (record && record.pid === app.ownPid)) return undefined;
    if (!readUiToken(project.home)) return undefined;
    const { origin } = new URL(url);
    // Asked with a session; a server that gives none is taken at what it recorded.
    const cookie = await signIn(origin).catch(() => undefined);
    const asked =
      cookie !== undefined && isSession(cookie) ? await versionAt(origin, cookie) : undefined;
    const version = asked ?? record?.version;
    return version === app.version ? undefined : { version };
  };
  // Ends the other one and starts the app's in its place. A port the person gave the app wins.
  const replace = async (version: string | undefined) => {
    const was = await endOther(cli, cwd, project.home, version, app);
    if (was === undefined || port !== undefined) return serve();
    return startWhereItWas(
      (free) => startServe(cli, cwd, free),
      was,
      serve,
      (from, to) => app.moved?.(from, to),
    );
  };
  let served = await serve().catch(async (error: unknown) => {
    // The command line would not start over a record it cannot confirm: one of another version, or
    // one that proves nothing, is ended as above. Anything else is said as it is.
    const record = readServeFile(project.home);
    const other = record && (record.proves !== true || record.version !== app.version);
    if (!other || !running(record.pid)) throw error;
    return replace(record.version);
  });
  const found = await otherThan(served);
  if (found) {
    served = await replace(found.version);
    const still = await otherThan(served);
    if (still) throw new Error(app.kept(still.version));
  }
  const { url, child, attached } = served;
  const { origin } = new URL(url);
  const cookie = await signIn(origin).catch((error: unknown) => {
    if (!attached) child.kill();
    throw error;
  });
  const page = `${origin}/p/${project.id}`;
  return attached ? { project, url: page, cookie } : { project, url: page, cookie, child };
}
