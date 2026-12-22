import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { processAlive } from '../app/presence.ts';
import { ensureUiToken } from '../server/token.ts';
import { SERVE_LOG } from './daemon.ts';
import { readServeFile, SERVE_FILE } from './serve-file.ts';
// The person at a terminal runs these: what prints a sign-in link is theirs, never an agent's.
import {
  seedOnce,
  spawnPerson as spawnCli,
  startPerson as startCli,
  type TempRepo,
  until,
} from './testing.ts';

const MAIN = fileURLToPath(new URL('./main.ts', import.meta.url));

const home = () => process.env.OTEA_HOME ?? '';

// A port nothing listens on now.
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

// A process that accepts connections and never answers, with `words` after its script on its
// command line (where a real server has its entry point and subcommand).
function hungServer(words: readonly string[]) {
  const child = spawn(
    process.execPath,
    [
      '-e',
      "require('node:net').createServer(() => {}).listen(0, '127.0.0.1', function () { console.log(this.address().port); })",
      ...words,
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const port = new Promise<number>((resolve) =>
    child.stdout.once('data', (chunk) => resolve(Number(String(chunk).trim()))),
  );
  return { child, port };
}

// otea serve start runs the server on its own, so a test that fails halfway must still end it.
async function stopWhatRuns(cwd: string) {
  const running = readServeFile(home());
  await spawnCli(cwd, 'serve', 'stop');
  if (running) await until(() => !processAlive(running.pid), 15_000);
}

// Sets an environment variable for the processes a test spawns, and returns what puts it back.
function setEnv(name: string, value: string): () => void {
  const before = process.env[name];
  process.env[name] = value;
  return () => {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  };
}

// A probe of a server that never answers waits this long, each of its three tries (the product
// waits 2 s); what the hung servers below prove does not depend on how long that is.
const SHORT_PROBE = '300';

describe('serve start, status and stop', () => {
  let repo: TempRepo;
  // A repo with a local project, made once: each test gets its own copy, as `init --local` in a
  // repo of its own left it.
  const seeded = seedOnce(async () => {});

  beforeEach(() => {
    repo = seeded.fresh().repo;
  });

  afterEach(async () => {
    await stopWhatRuns(repo.dir);
    rmSync(join(home(), SERVE_FILE), { force: true });
    rmSync(join(home(), 'serve-port'), { force: true });
    repo.remove();
  });

  // The agent's shell ends right after the command (here: the process that ran it has ended and
  // its pipes are closed, as spawnCli's resolving shows), and the server must outlive it, past
  // the checks that stop a server whose starter is gone (every 5 s in the product; here every
  // 200 ms, so a handful of them pass in two seconds: a server that kept the check would be gone).
  it('starts a server that outlives the command that started it, then stops it by its pid', async () => {
    const restore = setEnv('OTEA_OWNER_CHECK_MS', '200');
    let started: Awaited<ReturnType<typeof spawnCli>>;
    try {
      started = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    } finally {
      restore();
    }
    expect(started.err).toBe('');
    expect(started.code).toBe(0);
    expect(started.out).toMatch(
      /^Otea running in the background at http:\/\/127\.0\.0\.1:\d+\/p\//,
    );
    const info = readServeFile(home());
    if (!info) throw new Error('serve start left no serve.json');

    await new Promise((resolve) => setTimeout(resolve, 2_000));

    expect(processAlive(info.pid)).toBe(true);
    const status = await spawnCli(repo.dir, 'serve', 'status');
    expect(status.code).toBe(0);
    expect(status.out).toContain(`pid ${info.pid}`);

    const stopped = await spawnCli(repo.dir, 'serve', 'stop');
    expect(stopped.out).toBe(`Stopped otea serve (pid ${info.pid}, port ${info.port})\n`);
    expect(processAlive(info.pid)).toBe(false);
    expect(existsSync(join(home(), SERVE_FILE))).toBe(false);
    const after = await spawnCli(repo.dir, 'serve', 'status');
    expect(after.code).toBe(11);
  }, 60_000);

  // The desktop app's server shares serve.json: otea serve stop must not close it under the window.
  it("refuses to stop the desktop app's server unless --force, and records a daemon as one", async () => {
    const started = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    expect(started.code).toBe(0);
    const info = readServeFile(home());
    if (!info) throw new Error('serve start left no serve.json');
    expect(info.owner).toBe('daemon');
    writeFileSync(join(home(), SERVE_FILE), JSON.stringify({ ...info, owner: 'desktop' }));

    const refused = await spawnCli(repo.dir, 'serve', 'stop');

    expect(refused.code).toBe(7);
    expect(refused.err).toContain('belongs to the Otea desktop app');
    expect(processAlive(info.pid)).toBe(true);

    const forced = await spawnCli(repo.dir, 'serve', 'stop', '--force');

    expect(forced.out).toBe(`Stopped otea serve (pid ${info.pid}, port ${info.port})\n`);
    expect(processAlive(info.pid)).toBe(false);
  }, 60_000);

  // A harness reads a command's output through a pipe until the pipe closes. A server that held it
  // open (Windows lets a child inherit every handle of its parent) kept that read, and the agent's
  // call with it, running for as long as the server did.
  it('returns to a shell that reads its output through a pipe, with the server still running', async () => {
    const node = `"${process.execPath}" --disable-warning=ExperimentalWarning "${MAIN}" serve start --no-open --port 0`;
    const [shell, ...args] =
      process.platform === 'win32'
        ? ['powershell.exe', '-NoProfile', '-Command', `& ${node}`]
        : ['sh', '-c', node];
    const child = spawn(shell as string, args, {
      cwd: repo.dir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    // The read of its output ends with 'close', once nothing holds the pipe. The wait is long: a
    // Windows runner takes half a minute over a start (PowerShell, then cmd, then the server) when
    // it is busy, and a server that does hold the pipe never lets go, however long this waits.
    const returned = await new Promise<boolean>((resolve) => {
      child.on('close', () => resolve(true));
      setTimeout(() => resolve(false), 100_000);
    });
    if (!returned) child.kill();

    expect(returned).toBe(true);
    const info = readServeFile(home());
    expect(processAlive(info?.pid ?? 0)).toBe(true);
  }, 120_000);

  it('keeps the sign-in key out of its log, which only its owner reads', async () => {
    const started = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    expect(started.code).toBe(0);
    // The command prints a link for the person or agent that ran it, never the key (P3-F5); the
    // server prints none.
    const token = ensureUiToken(home());
    expect(started.out).toContain('/auth?token=');
    expect(started.out).not.toContain(token);

    const log = readFileSync(join(home(), SERVE_LOG), 'utf8');
    expect(log).toContain('Otea running at');
    expect(log).not.toContain(token);
    expect(log).not.toMatch(/token=|pairing/i);
    if (process.platform !== 'win32') {
      expect(statSync(join(home(), SERVE_LOG)).mode & 0o777).toBe(0o600);
    }
  }, 60_000);

  // P3-F5: the printed link signs the desk in once, within minutes; the key stays in the home.
  it('prints a single-use sign-in link that the running server takes once, in place of the key', async () => {
    const started = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    expect(started.code).toBe(0);
    const link = /Sign a browser in at (\S+) \(works once/.exec(started.out)?.[1];
    if (!link) throw new Error(`no sign-in link in: ${started.out}`);
    expect(started.out).toContain('works once, within 10 minutes');
    expect(link).not.toContain(ensureUiToken(home()));

    const first = await fetch(link, { redirect: 'manual' });
    const second = await fetch(link, { redirect: 'manual' });

    expect(first.status).toBe(302);
    // A session of the browser's own, never the key.
    expect(first.headers.get('set-cookie')).toMatch(/^otea_session_\d+=b[0-9a-f]{12}\./);
    expect(first.headers.get('set-cookie')).not.toContain(ensureUiToken(home()));
    expect(second.status).toBe(401);
    // A second start prints another one.
    const again = await spawnCli(repo.dir, 'serve', 'start', '--no-open');
    expect(/Sign a browser in at (\S+) /.exec(again.out)?.[1]).not.toBe(link);
  }, 60_000);

  // A home whose key this version made has no browser that ever held it: the key signs nobody in.
  // And changing the key takes the links that were waiting with it.
  it('never takes a new key at /auth, and drops the links waiting when the key changes', async () => {
    rmSync(join(home(), 'ui-token'), { force: true });
    const signIn = async (origin: string, token: string) =>
      (await fetch(`${origin}/auth?token=${token}`, { redirect: 'manual' })).status;
    const serve = () => spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    const started = await serve();
    const link = new URL(/Sign a browser in at (\S+) \(works once/.exec(started.out)?.[1] ?? '');
    expect(await signIn(link.origin, ensureUiToken(home()))).toBe(401);
    expect((await spawnCli(repo.dir, 'serve', 'stop')).code).toBe(0);

    rmSync(join(home(), 'ui-token'));
    const again = await serve();

    const fresh = new URL(/Sign a browser in at (\S+) \(works once/.exec(again.out)?.[1] ?? '');
    const waiting = link.searchParams.get('token') ?? '';
    expect(await signIn(fresh.origin, waiting)).toBe(401);
    expect(await signIn(fresh.origin, ensureUiToken(home()))).toBe(401);
    expect(await signIn(fresh.origin, fresh.searchParams.get('token') ?? '')).toBe(302);
  }, 90_000);

  // P6-F4: a restart without --port came back on 4400, and the bookmarks of the port before died.
  it('starts again on the port it last ran on, and says so', async () => {
    const port = await freePort();
    const first = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', String(port));
    expect(first.code, first.err).toBe(0);
    const before = readServeFile(home());
    if (!before) throw new Error('serve start left no serve.json');
    expect(before.port).toBe(port);
    expect((await spawnCli(repo.dir, 'serve', 'stop')).code).toBe(0);
    await until(() => !processAlive(before.pid), 15_000);

    const again = await spawnCli(repo.dir, 'serve', 'start', '--no-open');

    expect(again.code, again.err).toBe(0);
    expect(readServeFile(home())?.port).toBe(port);
    expect(again.out).toContain(`It uses port ${port}, where it last ran`);
  }, 90_000);

  // Only the background server's own choice is kept: a port the system picked (--port 0) or a
  // foreground otea serve is a one-off.
  it('remembers no port for --port 0, and none for a foreground serve', async () => {
    const first = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    expect(first.code).toBe(0);
    expect(existsSync(join(home(), 'serve-port'))).toBe(false);
    await stopWhatRuns(repo.dir);

    const foreground = startCli(repo.dir, 'serve', '--no-open', '--port', String(await freePort()));
    try {
      await until(() => readServeFile(home()) !== undefined, 30_000);
      expect(existsSync(join(home(), 'serve-port'))).toBe(false);
    } finally {
      await foreground.stop();
    }
  }, 90_000);

  // The server an older Otea started cannot redeem a single-use link: no link is printed for it,
  // never one that would be refused.
  it('prints no link for a server that cannot redeem one, and says how to get one', async () => {
    const first = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    expect(first.code).toBe(0);
    const running = readServeFile(home());
    if (!running) throw new Error('serve start left no serve.json');
    // As an older Otea wrote it: no word of single-use links.
    writeFileSync(
      join(home(), SERVE_FILE),
      JSON.stringify({ port: running.port, pid: running.pid }),
    );

    const again = await spawnCli(repo.dir, 'serve', 'start', '--no-open');

    expect(again.code, again.err).toBe(0);
    expect(again.out).not.toContain('/auth?token=');
    expect(again.out).toContain('older Otea');
    expect(again.out).toContain('otea serve stop');
  }, 60_000);

  // P6-F5: --port 4917 against a server on 4916 was ignored without a word.
  it('says --port was ignored when the server already runs on another port', async () => {
    const first = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    expect(first.code).toBe(0);
    const running = readServeFile(home());
    if (!running) throw new Error('serve start left no serve.json');
    const other = running.port === 4917 ? 4918 : 4917;

    const asked = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', String(other));
    const json = await spawnCli(
      repo.dir,
      'serve',
      'start',
      '--no-open',
      '--port',
      String(other),
      '--json',
    );
    const same = await spawnCli(
      repo.dir,
      'serve',
      'start',
      '--no-open',
      '--port',
      String(running.port),
    );

    expect(asked.code).toBe(0);
    expect(asked.out).toContain(
      `--port ${other} was ignored: the server already runs on port ${running.port}`,
    );
    expect(asked.out).toContain('otea serve stop');
    expect(JSON.parse(json.out)).toMatchObject({ port: running.port, ignoredPort: other });
    expect(same.out).not.toContain('was ignored');
    expect(readServeFile(home())?.port).toBe(running.port);
  }, 90_000);

  it('refuses --lan: no listener on the network runs unattended', async () => {
    const refused = await spawnCli(repo.dir, 'serve', 'start', '--lan');

    expect(refused.code).toBe(2);
    expect(refused.err).toContain('otea serve --lan');
    expect(readServeFile(home())).toBeUndefined();
  }, 60_000);

  it('starts one server when two starts run at once, and both report it', async () => {
    const [one, two] = await Promise.all([
      spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0'),
      spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0'),
    ]);

    const info = readServeFile(home());
    expect([one.code, two.code]).toEqual([0, 0]);
    expect(one.err + two.err).toBe('');
    expect(one.out).toContain(`pid ${info?.pid}`);
    expect(two.out).toContain(`pid ${info?.pid}`);
    // One of them started it, the other found it running.
    expect([one.out, two.out].filter((out) => out.includes('in the background'))).toHaveLength(1);
  }, 120_000);

  // A busy server may not answer a probe in time; a record of a live process is not stale for that.
  it('keeps the record of a live server that does not answer in time, and ends it only on stop', async () => {
    ensureUiToken(home());
    // Accepts connections and never answers; its command line is this install's background server.
    const hung = hungServer([MAIN, 'serve', '--no-owner', '--no-open', '--daemon']);
    const restore = setEnv('OTEA_PROBE_TIMEOUT_MS', SHORT_PROBE);
    try {
      const port = await hung.port;
      const pid = hung.child.pid ?? 0;
      writeFileSync(join(home(), SERVE_FILE), JSON.stringify({ port, pid }));

      const status = await spawnCli(repo.dir, 'serve', 'status');
      expect(status.code).toBe(13);
      expect(status.err).toContain('did not answer in time');
      expect(readServeFile(home())).toEqual({ port, pid });
      expect(processAlive(pid)).toBe(true);

      const again = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
      expect(again.code).not.toBe(0);
      expect(readServeFile(home())).toEqual({ port, pid });

      const stopped = await spawnCli(repo.dir, 'serve', 'stop');
      expect(stopped.out).toBe(`Stopped otea serve (pid ${pid}, port ${port})\n`);
      await until(() => !processAlive(pid), 10_000);
      expect(readServeFile(home())).toBeUndefined();
    } finally {
      restore();
      hung.child.kill();
    }
  }, 120_000);

  // What stop kills must be an Otea server: a `node … serve` of another program (vite serve, npx
  // serve) that holds a recorded pid is not proven one. It is left alone, and so is its record.
  it('does not end a live process that only looks like a serve, when it cannot be confirmed', async () => {
    ensureUiToken(home());
    const other = hungServer(['serve', '--port', '5173']);
    const restore = setEnv('OTEA_PROBE_TIMEOUT_MS', SHORT_PROBE);
    try {
      const port = await other.port;
      const pid = other.child.pid ?? 0;
      writeFileSync(join(home(), SERVE_FILE), JSON.stringify({ port, pid }));

      const stopped = await spawnCli(repo.dir, 'serve', 'stop');

      expect(stopped.code).not.toBe(0);
      expect(stopped.out).not.toContain('No otea serve is running');
      expect(stopped.err).toContain(`pid ${pid}`);
      expect(processAlive(pid)).toBe(true);
      expect(readServeFile(home())).toEqual({ port, pid });
    } finally {
      restore();
      other.child.kill();
      rmSync(join(home(), SERVE_FILE), { force: true });
    }
  }, 120_000);

  // A server in a terminal is this home's too, not only the background one.
  it('ends this install’s own foreground serve that does not answer', async () => {
    ensureUiToken(home());
    const foreground = hungServer([MAIN, 'serve']);
    const restore = setEnv('OTEA_PROBE_TIMEOUT_MS', SHORT_PROBE);
    try {
      const port = await foreground.port;
      const pid = foreground.child.pid ?? 0;
      writeFileSync(join(home(), SERVE_FILE), JSON.stringify({ port, pid }));

      const stopped = await spawnCli(repo.dir, 'serve', 'stop');

      expect(stopped.out).toBe(`Stopped otea serve (pid ${pid}, port ${port})\n`);
      await until(() => !processAlive(pid), 10_000);
    } finally {
      restore();
      foreground.child.kill();
    }
  }, 120_000);

  // Without its key nothing can ask the process anything; that is no proof it is not a server.
  it('keeps the record of a live process when the key to ask it with is missing', async () => {
    const hung = hungServer([MAIN, 'serve', '--no-owner', '--no-open', '--daemon']);
    try {
      const port = await hung.port;
      const pid = hung.child.pid ?? 0;
      rmSync(join(home(), 'ui-token'), { force: true });
      writeFileSync(join(home(), SERVE_FILE), JSON.stringify({ port, pid }));

      const status = await spawnCli(repo.dir, 'serve', 'status');

      expect(status.code).toBe(13);
      expect(status.err).toContain('ui-token');
      expect(readServeFile(home())).toEqual({ port, pid });
      expect(processAlive(pid)).toBe(true);
    } finally {
      hung.child.kill();
      rmSync(join(home(), SERVE_FILE), { force: true });
    }
  }, 120_000);

  // The lock file is made before its owner's id is written into it: an empty one is a start under
  // way, not one left behind.
  it('waits for a start whose lock is not written yet', async () => {
    const lock = join(home(), 'serve.lock');
    writeFileSync(lock, '');

    const start = spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const early = readServeFile(home());
    rmSync(lock, { force: true });
    const started = await start;

    expect(early).toBeUndefined();
    expect(started.code).toBe(0);
    expect(readServeFile(home())).toBeDefined();
  }, 120_000);

  it('runs one server per home: a second start reports the one running', async () => {
    await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    const first = readServeFile(home());

    const again = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');

    expect(again.code).toBe(0);
    expect(again.out).toContain(`Otea already runs on this computer (pid ${first?.pid})`);
    expect(readServeFile(home())).toEqual(first);
  }, 60_000);

  it('cleans up the record of a server that ended, and starts anew over it', async () => {
    // A process id no system hands out (Windows ids are multiples of 4, Linux stops at 2^22, macOS
    // at 99999). The id of a process that has just ended is not a safe "gone": Windows gives it to
    // the next process within seconds, and a busy runner starts hundreds. With the id alive again
    // (and this home without a key), `serve start` rightly refuses to end what it cannot confirm,
    // which is what made this test fail now and then.
    const gone = 2_147_483_646;
    expect(processAlive(gone)).toBe(false);
    mkdirSync(home(), { recursive: true });
    writeFileSync(join(home(), SERVE_FILE), JSON.stringify({ port: 1, pid: gone }));

    const status = await spawnCli(repo.dir, 'serve', 'status');
    expect(status.code).toBe(11);
    expect(existsSync(join(home(), SERVE_FILE))).toBe(false);

    writeFileSync(join(home(), SERVE_FILE), JSON.stringify({ port: 1, pid: gone }));
    const started = await spawnCli(repo.dir, 'serve', 'start', '--no-open', '--port', '0');
    expect(started.code, `${started.out}${started.err}`).toBe(0);
    expect(readServeFile(home())?.pid).not.toBe(gone);
  }, 60_000);

  it('never ends a live process on the recorded port that answers something else', async () => {
    ensureUiToken(home());
    // Another program that took the process id and the port: a web server of its own.
    const other = spawn(
      process.execPath,
      [
        '-e',
        "require('node:http').createServer((q, r) => r.end('not otea')).listen(0, '127.0.0.1', function () { console.log(this.address().port); })",
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    try {
      const port = await new Promise<number>((resolve) =>
        other.stdout.once('data', (chunk) => resolve(Number(String(chunk).trim()))),
      );
      const pid = other.pid ?? 0;
      writeFileSync(join(home(), SERVE_FILE), JSON.stringify({ port, pid }));

      const stopped = await spawnCli(repo.dir, 'serve', 'stop');

      expect(stopped.code).toBe(0);
      expect(stopped.out).toContain(`removed the record of ${pid}`);
      expect(processAlive(pid)).toBe(true);
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('not otea');
      expect(existsSync(join(home(), SERVE_FILE))).toBe(false);
    } finally {
      other.kill();
    }
  }, 60_000);

  it('never ends a process its record names that is no server of this home', async () => {
    // A process another program took the id of: alive, and it answers nothing.
    const bystander = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], {
      stdio: 'ignore',
    });
    try {
      const pid = bystander.pid ?? 0;
      writeFileSync(join(home(), SERVE_FILE), JSON.stringify({ port: 1, pid }));

      const stopped = await spawnCli(repo.dir, 'serve', 'stop');

      expect(stopped.code).toBe(0);
      expect(stopped.out).toContain(`removed the record of ${pid}`);
      expect(processAlive(pid)).toBe(true);
      expect(existsSync(join(home(), SERVE_FILE))).toBe(false);
    } finally {
      bystander.kill();
    }
  }, 60_000);
});
