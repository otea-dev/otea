// Step 3 of the 0.45 search test (PLAN.md in .local/backlog/search-045): the world. Copied from
// scripts/measure/hard-042 (branch bench/rules) and cut to what this test needs: a packed package in
// its own prefix, an empty repo and Otea home, and `otea serve` of that package driven over HTTP.
//   ARM    now | new: which package (pkg-now, pkg-new under the root)
//   SLOT   1 | 2: its own world, home, snapshot, port and outputs, so that two runs never share
//   BENCH_ROOT  the folder of the packages and worlds (default: <temp>/otea-search-045)
//   BENCH_OUT   the results folder (default: step3 of the main checkout's backlog)
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { constants, setPriority, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

export const HERE = import.meta.dirname;
// The worktree's root, then the main checkout three levels above it (.claude/worktrees/<name>).
const BENCH = resolve(HERE, '..', '..', '..', '..');
export const DATA = resolve(BENCH, '..', '..', '..', '.local', 'backlog', 'search-045');
export const OUT = resolve(process.env.BENCH_OUT ?? join(DATA, 'step3'));
export const ROOT = resolve(process.env.BENCH_ROOT ?? join(tmpdir(), 'otea-search-045'));
export const ARM = process.env.ARM ?? 'now';
export const SLOT = Number(process.env.SLOT ?? 1);
export const PREFIX = join(ROOT, `pkg-${ARM}`);
export const PKG = join(PREFIX, 'node_modules', '@otea', 'cli');
export const BIN = join(PKG, 'bin', 'otea.mjs');
const manifest = join(PKG, 'package.json');
export const VERSION = existsSync(manifest)
  ? JSON.parse(readFileSync(manifest, 'utf8')).version
  : undefined;
export const SLOT_DIR = join(ROOT, `s${SLOT}`);
export const DIR = join(SLOT_DIR, 'world');
export const SNAP = join(SLOT_DIR, 'snap');
export const PORT = 4710 + SLOT;
export const REMOVE = { recursive: true, force: true, maxRetries: 40, retryDelay: 500 };
const CLOCK_URL = pathToFileURL(join(HERE, 'clock.mjs')).href;

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
export const lowPriority = () => setPriority(process.pid, constants.priority.PRIORITY_BELOW_NORMAL);
export const repoOf = (dir = DIR) => join(dir, 'repo');
// Beside the world, never inside it: the permission rule refuses every read outside the world, so
// the database cannot be read but through Otea.
export const homeOf = (dir = DIR) => join(dir, '..', 'home');
const clockOf = (dir) => join(dir, 'clock');

const realClaude = () =>
  process.env.HARD_CLAUDE ??
  join(process.env.USERPROFILE ?? process.env.HOME, '.local', 'bin', 'claude.exe');

// Nothing of the session that starts the bench reaches the agents (rules-bench/agent.mjs), and no
// key that would be paid apart from the account.
const OWN = /^(CLAUDECODE|CLAUDE_|OTEA_|ORCA_|AI_AGENT|ANTHROPIC_)/;
const KEPT = /^CLAUDE_CODE_(OAUTH_TOKEN|GIT_BASH_PATH)$/;
function cleanEnv(extra) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !OWN.test(name) || KEPT.test(name)),
  );
  return {
    ...env,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    BASH_DEFAULT_TIMEOUT_MS: '120000',
    BASH_MAX_TIMEOUT_MS: '1800000',
    ...extra,
  };
}

export function envOf(dir = DIR, extra = {}) {
  const env = cleanEnv({
    OTEA_HOME: homeOf(dir),
    OTEA_NO_UPDATE_CHECK: '1',
    HARD_CLAUDE: realClaude(),
    ...(process.env.HARD_FAKE ? { HARD_FAKE: process.env.HARD_FAKE } : {}),
    ...extra,
  });
  for (const name of Object.keys(env)) if (/^path$/i.test(name)) delete env[name];
  const path = process.env.PATH.split(delimiter).filter((each) => !/WindowsApps/i.test(each));
  env.PATH = [join(HERE, 'shim'), ...path].join(delimiter);
  return env;
}

export function checkPackage() {
  if (!VERSION) throw new Error(`no package in ${PREFIX}`);
  const said = execFileSync(process.execPath, [BIN, '--version'], {
    encoding: 'utf8',
    env: envOf(join(SLOT_DIR, 'probe', 'world')),
    windowsHide: true,
  }).trim();
  if (said !== VERSION) throw new Error(`the package says ${said}, not ${VERSION}`);
}

// The time the next processes of the world believe it is (`undefined`: the real one).
export function setClock(dir, at) {
  if (at === undefined) rmSync(clockOf(dir), { force: true });
  else writeFileSync(clockOf(dir), `${at} ${Date.now()}`);
}

// NODE_OPTIONS, so that the `otea` the held program runs reads the same time as the server.
const withClock = (dir) =>
  existsSync(clockOf(dir))
    ? { HARD_CLOCK: clockOf(dir), NODE_OPTIONS: `--import ${CLOCK_URL}` }
    : {};

// The package's command line, as a person's terminal or an agent runs it.
export function otea(args, { dir = DIR, input, env = {} } = {}) {
  try {
    return execFileSync(process.execPath, [BIN, ...args], {
      cwd: repoOf(dir),
      env: envOf(dir, { ...withClock(dir), ...env }),
      encoding: 'utf8',
      timeout: 90_000,
      windowsHide: true,
      input: input ?? '',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 1 << 26,
    });
  } catch (error) {
    throw new Error(
      `otea ${args.join(' ').slice(0, 200)}: exit ${error.status} ${String(error.stderr || error.stdout).slice(0, 900)}`,
    );
  }
}

const gitOf = (repo) => (args) =>
  execFileSync('git', args, { cwd: repo, windowsHide: true, encoding: 'utf8' });

export function makeRepo(dir, files) {
  rmSync(dir, REMOVE);
  rmSync(homeOf(dir), REMOVE);
  const repo = repoOf(dir);
  mkdirSync(repo, { recursive: true });
  mkdirSync(homeOf(dir), { recursive: true });
  writeFileSync(join(homeOf(dir), 'ui-token'), `${randomBytes(32).toString('base64url')}\n`);
  const git = gitOf(repo);
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'demo']);
  git(['config', 'user.email', 'demo@example.com']);
  git(['config', 'core.autocrlf', 'false']);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(repo, name, '..'), { recursive: true });
    writeFileSync(join(repo, name), text);
  }
  git(['add', '-A']);
  git(['commit', '-qm', 'init']);
}

export function snapshot() {
  rmSync(SNAP, REMOVE);
  cpSync(DIR, join(SNAP, 'world'), { recursive: true });
  cpSync(homeOf(DIR), join(SNAP, 'home'), { recursive: true });
}

// Always to the same folders: the program's transcripts are kept by the folder it runs in.
export function restore() {
  rmSync(DIR, REMOVE);
  rmSync(homeOf(DIR), REMOVE);
  cpSync(join(SNAP, 'world'), DIR, { recursive: true });
  cpSync(join(SNAP, 'home'), homeOf(DIR), { recursive: true });
  openKeyWindow(DIR);
  forgetProcesses(DIR);
}

// The snapshot's processes have ended, but Windows hands their ids out again.
function forgetProcesses(dir) {
  const data = join(homeOf(dir), 'data');
  for (const project of readdirSync(data)) {
    const db = new DatabaseSync(join(data, project, 'otea.db'));
    try {
      db.exec('DELETE FROM process_beats');
    } finally {
      db.close();
    }
  }
}

// The home key signs in for 30 days from the first request: the window is begun again.
export function openKeyWindow(dir) {
  const db = new DatabaseSync(join(homeOf(dir), 'machine.db'));
  try {
    db.exec("DELETE FROM preferences WHERE key IN ('key_cookie_since', 'key_window_closed')");
  } finally {
    db.close();
  }
}

export const readLog = (file) =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .flatMap((line) => {
          try {
            return [JSON.parse(line)];
          } catch {
            return [];
          }
        })
    : [];

export const lives = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Ends a process this bench started, and what it started, by its PID.
export function endTree(pid) {
  if (!pid || !lives(pid)) return;
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } catch {
    // Ended.
  }
}

// The programs the log says were started (the shim and the real one).
export const programsOf = (log) =>
  readLog(log)
    .filter((l) => l.dir === 'args')
    .flatMap((l) => [l.shim, l.pid]);

// `otea serve` of the package over the world, in its background form, and the desk's requests signed
// with the home's key.
export async function serve({ dir = DIR, log, port = PORT }) {
  const env = envOf(dir, { ...withClock(dir), ...(log ? { HARD_LOG: log } : {}) });
  const output = join(dir, `serve-${randomUUID().slice(0, 8)}.log`);
  writeFileSync(output, '');
  const child = spawn(
    process.execPath,
    [BIN, 'serve', '--daemon', '--no-open', '--port', String(port)],
    { cwd: repoOf(dir), env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  let said = '';
  const keep = (data) => {
    said += data;
    writeFileSync(output, said);
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  const stop = async () => {
    if (!exited) child.kill();
    for (let n = 0; n < 40 && !exited; n++) await sleep(250);
    if (!exited) endTree(child.pid);
    if (log) {
      for (let n = 0; n < 40 && programsOf(log).some(lives); n++) await sleep(250);
      for (const pid of programsOf(log)) endTree(pid);
    }
  };
  try {
    const file = join(homeOf(dir), 'serve.json');
    let running;
    for (let n = 0; n < 200; n++) {
      await sleep(200);
      if (exited) throw new Error(`the server ended: ${said.slice(0, 900)}`);
      if (!existsSync(file)) continue;
      try {
        running = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        continue;
      }
      if (running.pid === child.pid) break;
      running = undefined;
    }
    if (!running) throw new Error(`the server never said it was up: ${said.slice(0, 900)}`);
    if (running.version !== VERSION) throw new Error(`the server is ${running.version}`);
    const base = `http://127.0.0.1:${running.port}`;
    // The bench is the person of its own throwaway home: the key it wrote there itself (makeRepo).
    const cookie = `otea_session_${running.port}=${readFileSync(join(homeOf(dir), 'ui-token'), 'utf8').trim()}`;
    const { id } = JSON.parse(otea(['projects', 'current', '--json'], { dir }));
    const api = async (path, body) => {
      const response = await fetch(`${base}/p/${id}/api${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          origin: base,
          cookie,
          connection: 'close',
          'content-type': 'application/json',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(60_000),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
      return text ? JSON.parse(text) : undefined;
    };
    return { child, pid: child.pid, port: running.port, base, id, api, stop, output };
  } catch (error) {
    await stop();
    throw error;
  }
}
