import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { readRaw } from '../cli/listing.ts';
import { readProcessTable } from '../cli/owner.ts';
import { startGuard } from './guard.ts';

// Nothing a held program started goes on spending once the server that holds it is gone, however it
// went: real processes, a server killed with no chance to say anything.

const LINE_PROCESS = pathToFileURL(
  fileURLToPath(new URL('./line-process.ts', import.meta.url)),
).href;
const posix = process.platform !== 'win32';

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (ready: () => boolean, ms: number, what: () => string) => {
  const end = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > end) throw new Error(`Timed out: ${what()}`);
    await new Promise((done) => setTimeout(done, 50));
  }
};
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

const IDLE = 'setTimeout(() => {}, 120000)';

// The fake program: a child in its own group, and one in a group of the child's own (as an agent's
// background command is) with a child below it. It says their ids once all run. `leaves`: it ends
// when its input closes, so what it started has lost its parent before anybody looks. Each hides its
// console: on Windows one in a group of its own opens a window.
const PROGRAM = `
import { spawn } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
const [mode, file] = process.argv.slice(2);
const near = spawn(process.execPath, ['-e', '${IDLE}'], { stdio: 'ignore', windowsHide: true });
const far = spawn(process.execPath, ['-e', ${JSON.stringify(
  `const c = require('node:child_process').spawn(process.execPath, ['-e', '${IDLE}'], { stdio: 'ignore', windowsHide: true });
require('node:fs').writeFileSync(process.argv[1], String(c.pid));
${IDLE}`,
)}, file + '.deep'], { detached: true, stdio: 'ignore', windowsHide: true });
const wait = setInterval(() => {
  let deep;
  try { deep = Number(readFileSync(file + '.deep', 'utf8')); } catch { return; }
  if (!deep) return;
  clearInterval(wait);
  writeFileSync(file + '.tmp', JSON.stringify([process.pid, near.pid, far.pid, deep]));
  renameSync(file + '.tmp', file);
}, 50);
process.stdin.on('data', () => process.exit(0));
process.stdin.on('end', () => { if (mode === 'leaves') process.exit(0); });
setTimeout(() => process.exit(0), 120000);
`;

// The server: it holds the program as Otea does. `graceful`: it has its own way out on a signal, so
// it lives a moment after its programs were told to end.
const HOLDER = `
import { lineProcess } from ${JSON.stringify(LINE_PROCESS)};
const [program, mode, file, way] = process.argv.slice(2);
const held = lineProcess({
  command: process.execPath, args: [program, mode, file], cwd: process.cwd(), env: process.env,
  onLine: () => {}, onEnd: () => {},
});
process.stdin.on('data', () => held.write({ quit: true }));
if (way === 'graceful') process.on('SIGTERM', () => setTimeout(() => process.exit(0), 1500));
setTimeout(() => process.exit(0), 120000);
`;

let dir: string | undefined;
let started: ChildProcess[] = [];
let seen: number[] = [];
afterEach(async () => {
  for (const child of started) child.kill('SIGKILL');
  for (const pid of seen)
    if (alive(pid))
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Gone already.
      }
  started = [];
  seen = [];
  await pause(200);
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  dir = undefined;
});

const run = (args: string[]) => {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', ...args], {
    cwd: dir,
    stdio: ['pipe', 'ignore', 'inherit'],
    windowsHide: true,
  });
  started.push(child);
  return child;
};

const files = () => {
  dir = mkdtempSync(join(tmpdir(), 'otea-guard-'));
  const program = join(dir, 'program.mjs');
  const holder = join(dir, 'holder.mjs');
  writeFileSync(program, PROGRAM);
  writeFileSync(holder, HOLDER);
  return { program, holder, pids: join(dir, 'pids') };
};

const family = async (file: string) => {
  await until(
    () => existsSync(file),
    30_000,
    () => 'the program never ran',
  );
  const pids = JSON.parse(readFileSync(file, 'utf8')) as number[];
  seen.push(...pids);
  return pids as [number, number, number, number];
};

// What the server started besides its program: its guard. conhost is Windows' own.
const guardsOf = async (server: number, program: number) => {
  const raw = await readRaw(AbortSignal.timeout(30_000));
  const found = readProcessTable(raw?.out ?? '')
    .filter((row) => row.parent === server && row.pid !== program)
    .filter((row) => row.name !== 'conhost.exe' && row.name !== 'ps')
    .map((row) => row.pid);
  seen.push(...found);
  return found;
};

const hold = async (mode: 'stays' | 'leaves', way = 'plain') => {
  const { program, holder, pids } = files();
  const server = run([holder, program, mode, pids, way]);
  const all = await family(pids);
  const guards = await guardsOf(server.pid as number, all[0]);
  expect(all.map(alive)).toEqual([true, true, true, true]);
  // macOS and Linux: the guard has to have seen what is below while it still said whose it was.
  if (posix) await pause(5_000);
  return { server, all, guards };
};

const allGone = async (pids: number[]) => {
  await until(
    () => !pids.some(alive),
    30_000,
    () => `still running (program, near, far, deep, guard): ${pids.map(alive).join(' ')}`,
  );
};

describe('a held program when the server is gone', () => {
  it.each(['stays', 'leaves'] as const)(
    'is ended with all it started when the server is killed (a program that %s)',
    async (mode) => {
      const stranger = run(['-e', IDLE]);
      const { server, all, guards } = await hold(mode);
      server.kill('SIGKILL');
      await allGone(all);
      expect(guards).toHaveLength(1);
      await allGone(guards);
      expect(alive(stranger.pid as number)).toBe(true);
    },
    90_000,
  );

  // Windows has no signal to tell it: every way of stopping it there is the kill above.
  it.runIf(posix)(
    'is ended with all it started when the server is told to stop and takes a moment',
    async () => {
      const { server, all, guards } = await hold('leaves', 'graceful');
      server.kill('SIGTERM');
      await allGone(all);
      await allGone(guards);
    },
    90_000,
  );

  it('has no guard left soon after the program ends and the server lives', async () => {
    const { program, holder, pids } = files();
    const server = run([holder, program, 'stays', pids, 'plain']);
    const all = await family(pids);
    const guards = await guardsOf(server.pid as number, all[0]);
    expect(guards).toHaveLength(1);
    server.stdin?.write('quit\n');
    await until(
      () => !alive(all[0]),
      20_000,
      () => 'the program did not end',
    );
    await allGone(guards);
    expect(alive(server.pid as number)).toBe(true);
  }, 90_000);

  it('is not fooled by another process holding the id the server had', async () => {
    const { program, pids } = files();
    const stranger = run(['-e', IDLE]);
    const since = Date.now() - 1_000;
    const held = run([program, 'stays', pids]);
    const all = await family(pids);
    const guard = startGuard(held.pid as number, since, stranger.pid as number);
    expect(guard).toBeDefined();
    seen.push(guard?.pid as number);
    // What the system does to the pipe when the server that held it ends.
    guard?.stdin?.destroy();
    await allGone(all);
    expect(alive(stranger.pid as number)).toBe(true);
  }, 90_000);
});
