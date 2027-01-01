import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, vi } from 'vitest';
import { assertOwnHome } from '../../test/own-home.ts';
import { agentsShell, personsTerminal } from '../../test/testing-table.ts';
import { addCollection } from '../app/collections.ts';
import { setPaperwork } from '../app/paperwork.ts';
import { processAlive } from '../app/presence.ts';
import { useStartProbe as forgetStarts, processStart } from '../app/process-start.ts';
import { openProject } from '../app/project.ts';
import { saveProfile, updateItemState } from '../store/queries.ts';
import type { Opener } from './opener.ts';
import { listProcesses, whoRuns } from './owner.ts';
import { type Io, run } from './run.ts';

export { agentsShell, personsTerminal };

// Why a test that needs this machine to see a person cannot run here: under an agent, Otea rightly
// refuses whatever stands in between. Nothing in CI, where no agent runs the suite. The test puts a
// terminal of its own above the command: a runner has none.
export async function whyNoPerson(): Promise<string | undefined> {
  if (process.env.CI) return undefined;
  const table = await listProcesses(AbortSignal.timeout(60_000), process.pid, undefined, true);
  const who = table ? whoRuns(table.rows, process.pid) : 'unreadable';
  if (who !== 'agent' && who !== 'unreadable') return undefined;
  return `this suite does not run as a person here (${who}): run it in a terminal window`;
}

export type Result = { code: number; out: string; err: string };

export type Cli = (...argv: string[]) => Promise<Result>;

// A command run in this process opens what this process's environment names, and what it is given
// its own: neither is ever the person's (test/own-home.ts).
function assertHomes(env: Record<string, string>, cwd: string): void {
  assertOwnHome(process.env, cwd);
  if (env.OTEA_HOME !== undefined) assertOwnHome(env, cwd);
}

export function cliAt(
  cwd: string,
  env: Record<string, string> = {},
  signal = new AbortController().signal,
  openUrl: Opener = async () => {},
  ask?: (question: string) => Promise<string>,
  stdin?: string,
  // Whether stdout is a terminal a person reads (it is piped otherwise).
  terminal = false,
  // A fake tailscale CLI and network probe (otea phone), a fake forge (gh), none by default; the
  // processes above the command as the person-only check reads them, a person's terminal by default;
  // and the computer as the turns read it (the system's by default).
  network: Pick<
    Io,
    'tailscale' | 'probe' | 'forge' | 'listing' | 'turns' | 'claude' | 'platform'
  > = {},
  // Whether stdin is a terminal too: with stdout, the person at a keyboard.
  stdinTerminal = false,
): Cli {
  return async (...argv) => {
    assertHomes(env, cwd);
    let out = '';
    let err = '';
    const code = await run(argv, {
      cwd,
      env,
      signal,
      openUrl,
      listing: personsTerminal,
      ...network,
      stdinIsTTY: stdinTerminal,
      ...(ask ? { ask } : {}),
      ...(stdin === undefined ? {} : { stdin: async () => stdin }),
      stdout: { write: (chunk: string) => (out += chunk), isTTY: terminal },
      stderr: { write: (chunk: string) => (err += chunk) },
    });
    return { code, out, err };
  };
}

export type Running = {
  out: () => string;
  err: () => string;
  done: Promise<number>;
  // Interrupts the command, as Ctrl+C does, and resolves with its exit code.
  stop: () => Promise<number>;
};

// Starts a long-running command (wait, events --follow) and lets the test read its output so far.
export function startCli(cwd: string, ...argv: string[]): Running {
  return startWith(cwd, { OTEA_AGENT: 'claude' }, argv);
}

// The same, as the person at a terminal runs it: no agent name.
export function startPerson(cwd: string, ...argv: string[]): Running {
  return startWith(cwd, {}, argv);
}

function startWith(cwd: string, env: Record<string, string>, argv: string[]): Running {
  assertHomes(env, cwd);
  const interrupt = new AbortController();
  let out = '';
  let err = '';
  const done = run(argv, {
    cwd,
    env,
    signal: interrupt.signal,
    openUrl: async () => {},
    listing: personsTerminal,
    stdout: { write: (chunk: string) => (out += chunk) },
    stderr: { write: (chunk: string) => (err += chunk) },
  });
  const stop = () => {
    interrupt.abort();
    return done;
  };
  return { out: () => out, err: () => err, done, stop };
}

// Resolves once `ready` holds, polling, or rejects after `timeoutMs`.
export async function until(ready: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the condition');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

// The text of a file another process writes, once it has written something. A file exists from the
// moment the writer opens it, before its text is in: a test that waits for `existsSync` and reads
// reads '' (or half a JSON) on a loaded runner, and passes when it runs again. A writer that can
// should write a `.part` and rename it; this is for the one that does not.
export async function untilWritten(file: string, timeoutMs = 20_000): Promise<string> {
  let text = '';
  await until(() => {
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return false;
    }
    return text !== '';
  }, timeoutMs);
  return text;
}

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));
const PERSON_MAIN = fileURLToPath(new URL('../../test/testing-main.ts', import.meta.url));

// Runs the CLI as a separate process, for tests that need real concurrent writers.
export function spawnCli(cwd: string, ...argv: string[]): Promise<Result> {
  return spawnWith(cwd, { ...process.env, OTEA_AGENT: 'claude' }, argv);
}

// The same as the person at a terminal runs it: no agent name (what prints a sign-in is theirs).
export function spawnPerson(cwd: string, ...argv: string[]): Promise<Result> {
  const { OTEA_AGENT: _agent, ...env } = process.env;
  // With the processes above it given (testing-main.ts): these tests are not about who runs it.
  return spawnWith(cwd, env, argv, PERSON_MAIN);
}

function spawnWith(
  cwd: string,
  env: NodeJS.ProcessEnv,
  argv: string[],
  entry = MAIN,
): Promise<Result> {
  return new Promise((resolve, reject) => {
    assertOwnHome(env, cwd);
    const args = ['--disable-warning=ExperimentalWarning', entry, ...argv];
    const child = spawn(process.execPath, args, { cwd, env });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? -1, out, err }));
  });
}

// The bash a test runs: on Windows Git's, by its own path. A bare `bash` is the first one on the
// PATH of whatever started the suite, and from PowerShell that is WSL's, which runs no Windows path.
export function gitBash(): string {
  if (process.platform !== 'win32') return 'bash';
  // <Git>/mingw64/libexec/git-core, three folders below the root.
  const core = execFileSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true }).trim();
  return join(core, '..', '..', '..', 'bin', 'bash.exe');
}

// An agent's harness as a real process, for tests of what the session's end does: a process called
// claude-code that runs each command line in its own shell, in turn, as a real one runs the commands
// of its tool calls (`cmd` on Windows, `sh`, or Git's `bash` with `viaBash`). The exit code and the
// error of each line go to a file; killing `child` ends the session, and what it started goes on.
export type Harness = {
  child: ChildProcess;
  // The code and stderr of the line at `at`, once it ended.
  result: (at: number) => { code: number; err: string } | undefined;
  remove: () => void;
};

export function startHarness(cwd: string, lines: string[], viaBash = false): Harness {
  assertOwnHome(process.env, cwd);
  const shell = viaBash ? gitBash() : '';
  const dir = mkdtempSync(join(tmpdir(), 'otea-harness-'));
  const script = join(dir, 'claude-code.js');
  writeFileSync(
    script,
    [
      "const { spawn } = require('node:child_process');",
      "const { renameSync, writeFileSync } = require('node:fs');",
      'const dir = process.argv[2];',
      'const lines = JSON.parse(process.argv[3]);',
      'const bash = process.argv[4];',
      "const win = process.platform === 'win32' && !bash;",
      'const run = (at) => {',
      '  if (at >= lines.length) return;',
      "  const c = spawn(win ? 'cmd.exe' : bash || 'sh',win ? ['/d', '/s', '/c', '\"' + lines[at] + '\"'] : ['-c', lines[at]], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, windowsVerbatimArguments: win });",
      // The shell's id and program are kept so the clean-up can end what it started (endTree).
      "  writeFileSync(dir + '/' + at + '.pid', c.pid + ' ' + (win ? 'cmd.exe' : bash ? (process.platform === 'win32' ? 'bash.exe' : 'bash') : 'sh'));",
      "  let err = ''; c.stderr.setEncoding('utf8').on('data', (t) => { err += t; });",
      // Written whole, then put in place: the test reads the file as soon as it exists, and a read of
      // the half-written one failed with «Unexpected end of JSON input» (CI, assistant-session-change).
      "  c.on('exit', (code) => { writeFileSync(dir + '/' + at + '.part', JSON.stringify({ code, err })); renameSync(dir + '/' + at + '.part', dir + '/' + at + '.json'); run(at + 1); });",
      '};',
      'run(0);',
      'setTimeout(() => {}, 180_000);',
    ].join('\n'),
  );
  const child = spawn(process.execPath, [script, dir, JSON.stringify(lines), shell], {
    cwd,
    // What a test of the guard asserts rests on the listing completing, not on the machine's speed
    // (Windows' WMI answered after 20 s on a busy runner), so the commands get the longest wait
    // (session-guard.ts readMsOf).
    env: { ...process.env, OTEA_SESSION_READ_MS: '60000' },
    stdio: 'ignore',
  });
  return {
    child,
    result: (at) => {
      const file = join(dir, `${at}.json`);
      return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
    },
    remove: () => {
      // Through its handle, never by its id: the test often ended it long before, and Windows may have
      // given the id to a process of another test, which was then killed in the middle of its work (CI:
      // a command that ended with code 1 and no word, a listing cut short and the guard with nothing to
      // judge by).
      child.kill();
      // What the harness left running (a command's shell and what it started: an orphaned wait) goes
      // with it. Left to end by itself it holds the test's folder as its working directory, and on
      // Windows the folder cannot be removed until it does: that takes as long as the process table
      // takes to read (CI: «EPERM, Permission denied» after 10 s of tries, in worker-gone).
      for (const file of readdirSync(dir)) {
        if (!file.endsWith('.pid')) continue;
        // A shell that ended before its result was written is no longer there to end.
        if (existsSync(join(dir, file.replace(/\.pid$/, '.json')))) continue;
        const [pid, program] = readFileSync(join(dir, file), 'utf8').split(' ');
        endTree(Number(pid), program ?? '', statSync(join(dir, file)).mtimeMs);
      }
      removeFolder(dir);
    },
  };
}

// Ends the process `pid` and everything it started that still runs, only if it is still the one that
// was noted at `notedAt` (epoch ms): the same `program`, begun by then. A process id of one that ended
// may be another process's by now (Windows hands them out again within a second), and that one must
// not be ended: by its name alone another test's node was. One that is gone is no error.
export function endTree(pid: number, program: string, notedAt: number): void {
  if (!Number.isInteger(pid) || pid <= 0 || program === '' || !processAlive(pid)) return;
  // Read now: this process keeps the starts it read for a while, and the id may have changed hands.
  forgetStarts();
  const began = processStart(pid);
  if (began === undefined || began > notedAt + 2000) return;
  if (process.platform === 'win32') {
    try {
      execFileSync(
        'taskkill',
        ['/FI', `PID eq ${pid}`, '/FI', `IMAGENAME eq ${program}`, '/T', '/F'],
        { stdio: 'ignore' },
      );
    } catch {
      // Not running (taskkill says so by failing).
    }
    return;
  }
  const told = (what: string) => {
    try {
      return execFileSync('ps', ['-o', `${what}=`, '-p', String(pid)], { encoding: 'utf8' }).trim();
    } catch {
      return '';
    }
  };
  // Recent Node names its main thread, which is what Linux tells as the program: its command says it.
  const comm = told('comm');
  const name = comm === 'MainThread' ? (told('args').split(/\s+/)[0] ?? '') : comm;
  if (basename(name) !== program) return;
  const descend = (of: number): void => {
    let children: number[] = [];
    try {
      children = execFileSync('pgrep', ['-P', String(of)], { encoding: 'utf8' })
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map(Number);
    } catch {
      // No children (pgrep fails when it finds none).
    }
    for (const child of children) descend(child);
    try {
      process.kill(of);
    } catch {
      // Already gone.
    }
  };
  descend(pid);
}

// The command line that runs the CLI from source, as a harness's shell would.
export function oteaLine(...words: string[]): string {
  return [process.execPath, '--disable-warning=ExperimentalWarning', MAIN, ...words]
    .map((word) => `"${word}"`)
    .join(' ');
}

export type TempRepo = {
  dir: string;
  write: (path: string, content: string) => void;
  remove: () => void;
};

export function tempGitRepo(): TempRepo {
  const dir = tempFolder();
  execFileSync('git', ['init', '--quiet'], { cwd: dir, stdio: 'ignore' });
  return tempRepoAt(dir);
}

const tempFolder = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'otea-cli-')));

// A folder a test made in the OS's temp folder and could not take away (a process that just ended, or
// that a test left running, still holds it on Windows: EPERM, EBUSY) is no reason to fail the test
// that passed: CI failed jobs whose every assertion held on this, and a rerun passed. The leftover is
// in the temp folder, which the OS and the runner clear. A folder that is not there is no error either.
const LEFT_BEHIND = new Set(['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES']);
export function leftBehind(error: unknown): boolean {
  return (
    process.platform === 'win32' &&
    typeof error === 'object' &&
    error !== null &&
    LEFT_BEHIND.has(String((error as { code?: unknown }).code))
  );
}

// A process that just ended can hold the folder a moment longer on Windows: it is tried again for
// five seconds, then left.
const removeFolder = (dir: string) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 50 });
  } catch (error) {
    if (!leftBehind(error)) throw error;
  }
};

// Removes the folder of a project an `otea serve` run in this process served, once the server, just
// interrupted, lets go of it. The server closes the project on the event loop, so this polls without
// blocking it: rmSync's own retries sleep synchronously, holding up the very close they wait on, and
// cost ~5.5s each time.
export async function removeOnceReleased(dir: string): Promise<void> {
  try {
    await vi.waitFor(() => rmSync(dir, { recursive: true, force: true }), {
      timeout: 10_000,
      interval: 20,
    });
  } catch (error) {
    // Held for ten seconds: left in the temp folder (see removeFolder), never a failed test.
    if (!leftBehind(error)) throw error;
  }
}

function tempRepoAt(dir: string): TempRepo {
  return {
    dir,
    write: (path, content) => {
      const target = join(dir, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    },
    remove: () => removeFolder(dir),
  };
}

// The one hook that seeds a suite runs, once per file, the git spawns and CLI commands a hook before
// each test used to; a Windows runner that stalls for half a minute (other suites run 9 times
// slower then) has taken it past the 30s every other hook gets. It alone gets more.
export const SEED_TIMEOUT_MS = 90_000;

// A repo with a local project (`init --local`, so all its data sits in the folder) seeded once by
// `seed`; `fresh` hands each test its own copy. Seeding through the CLI costs seconds on a loaded
// Windows runner, so a suite whose every test starts from the same items seeds them once.
export type SeededRepo = { fresh: () => TempRepo; remove: () => void };

export async function seededLocalRepo(seed: (dir: string) => Promise<void>): Promise<SeededRepo> {
  const template = tempGitRepo();
  await seed(template.dir);
  return {
    fresh: () => {
      const dir = tempFolder();
      cpSync(template.dir, dir, { recursive: true });
      return tempRepoAt(dir);
    },
    remove: template.remove,
  };
}

// Registers, for the enclosing describe block, one local project seeded once (`init --local`, then
// `seed`); `fresh` hands each test its own copy and a CLI on it, as the agent named claude. Suites
// whose every test starts from the same items use it instead of seeding through the CLI per test.
export function seedOnce(seed: (otea: Cli, dir: string) => Promise<void>): {
  fresh: () => { repo: TempRepo; otea: Cli };
} {
  const agent = { OTEA_AGENT: 'claude' };
  let seeded: SeededRepo | undefined;
  beforeAll(async () => {
    seeded = await seededLocalRepo(async (dir) => {
      const otea = cliAt(dir, agent);
      await otea('init', '--local');
      await seed(otea, dir);
    });
  }, SEED_TIMEOUT_MS);
  afterAll(() => seeded?.remove());
  return {
    fresh: () => {
      if (!seeded) throw new Error('seedOnce: the project is not seeded yet');
      const repo = seeded.fresh();
      return { repo, otea: cliAt(repo.dir, agent) };
    },
  };
}

// A checkout with a local project and the bare repo it pushes to, side by side in one temp folder,
// seeded once by `seed` for the enclosing describe block. `seed` gets the checkout (git init done)
// and the path of the bare repo (made, HEAD on main), and adds it as origin. `fresh` hands each test
// its own copy of the folder, origin pointing at the copy's bare repo, with an empty folder beside
// them (`aside`) for another clone. Suites whose every test starts from the same pushed branch seed
// it once: seeding it before each test took a loaded Windows runner past the hook's 30s.
export type CheckoutWithOrigin = { repo: TempRepo; origin: string; aside: string };

export function seedOnceWithOrigin(seed: (dir: string, origin: string) => Promise<void>): {
  fresh: () => CheckoutWithOrigin;
} {
  const layout = (root: string) => ({
    dir: join(root, 'checkout'),
    origin: join(root, 'origin.git'),
    aside: join(root, 'aside'),
  });
  let template: string | undefined;
  beforeAll(async () => {
    template = tempFolder();
    const { dir, origin, aside } = layout(template);
    mkdirSync(dir);
    mkdirSync(aside);
    execFileSync('git', ['init', '--quiet'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['init', '--quiet', '--bare', origin], { stdio: 'ignore' });
    // A clone checks out main, whatever git's default branch name is where the test runs.
    execFileSync('git', ['--git-dir', origin, 'symbolic-ref', 'HEAD', 'refs/heads/main']);
    await seed(dir, origin);
  }, SEED_TIMEOUT_MS);
  afterAll(() => {
    if (template) removeFolder(template);
  });
  return {
    fresh: () => {
      if (!template) throw new Error('seedOnceWithOrigin: the checkout is not seeded yet');
      const root = tempFolder();
      cpSync(template, root, { recursive: true });
      const { dir, origin, aside } = layout(root);
      execFileSync('git', ['remote', 'set-url', 'origin', origin], { cwd: dir, stdio: 'ignore' });
      return { repo: { ...tempRepoAt(dir), remove: () => removeFolder(root) }, origin, aside };
    },
  };
}

// A collection on a preset, as projects made them before boards: the next command that opens the
// project reads it as a board, keeping the preset's states as its steps. Tests that stand on those
// states seed one this way; nothing in the CLI makes one any more.
export function presetCollection(cwd: string, name: string, preset = 'tasks'): void {
  assertOwnHome();
  const project = openProject(cwd);
  try {
    addCollection(project, { name, preset });
  } finally {
    project.db.close();
  }
}

// An item discarded, the way the person's tap on the desk leaves it: no command of an agent drops an
// item for good (a relay never does), so tests that need a closed one set it here.
export function dropItemDirectly(cwd: string, id: string, state = 'dropped'): void {
  assertOwnHome();
  const project = openProject(cwd);
  try {
    updateItemState(project.db, id, state, new Date().toISOString());
  } finally {
    project.db.close();
  }
}

// Agents with a declared profile, confirmed for their session, as `otea profile` leaves them: next
// and claim need one. Run after init.
export function declareProfiles(dir: string, ...agents: string[]): void {
  assertOwnHome();
  const project = openProject(dir);
  try {
    const profile = { harness: 'claude-code', model: 'claude-opus-5-5', effort: 'high' };
    const at = new Date().toISOString();
    for (const agent of agents) {
      saveProfile(project.db, agent, profile, { at, channel: 'cli', confirmed: true });
    }
  } finally {
    project.db.close();
  }
}

// The project at `dir` has its agents do the paperwork, as a project that had work before Otea could do
// it: what is approved is landed by an agent, through the gate. A project made by `init --local` has
// Otea do it (and land what the person approves itself: src/cli/land-by-otea.test.ts). Run after init.
export function agentsDoPaperwork(dir: string): void {
  assertOwnHome();
  const project = openProject(dir);
  try {
    setPaperwork(project, 'agent', { kind: 'human', name: 'human' });
  } finally {
    project.db.close();
  }
}

// A real failure of git, with no stand-in for it: a loose object of the repo at `dir` is damaged
// (`how: 'corrupt'`: git says the object is corrupt and exits 128) or taken out (`'missing'`: a
// read of it says it is not there, exit 1). The returned function puts it back as it was.
export function damageObject(dir: string, sha: string, how: 'corrupt' | 'missing'): () => void {
  const file = join(dir, '.git', 'objects', sha.slice(0, 2), sha.slice(2));
  const kept = readFileSync(file);
  chmodSync(file, 0o666);
  if (how === 'missing') rmSync(file);
  else writeFileSync(file, 'not a git object');
  return () => {
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file)) chmodSync(file, 0o666);
    writeFileSync(file, kept);
  };
}

// Waits for a child to be over. One that ended before this was asked gives no more `exit`: waiting for
// it would hold the test to its time limit and hide why the child ended.
export async function ended(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => child.once('exit', resolve));
}

// What the project's assistant reads when it runs `otea show <id>`: the state view. The assistant is
// declared here when the project has none, under the name `sol`.
export async function assistantShows(dir: string, id: string, ...more: string[]): Promise<string> {
  const sol = cliAt(dir, { OTEA_AGENT: 'sol' });
  await sol('profile', '--role', 'assistant', '--as', 'sol');
  const shown = await sol('show', id, '--as', 'sol', ...more);
  if (shown.code !== 0) throw new Error(`otea show ${id} as sol: ${shown.err}`);
  return shown.out;
}
