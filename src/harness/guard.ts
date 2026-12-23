import { type ChildProcess, spawn } from 'node:child_process';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { DATES, powershellProgram, psEnv, psProgram } from '../app/process-start.ts';
import { WINDOWS_CIM_LISTING } from '../cli/listing.ts';

// Ends a held program and everything below it when the server that holds it is gone with no chance
// to do it: Windows' TerminateProcess (the app's quit, `otea serve stop`), SIGKILL, a crash. It
// stands beside the program, not between, so the program stays the server's own child.
//
// The server holds a pipe to it: the pipe closes when the server ends, however it ends and whoever
// gets its id next. «bye» first says there is nothing left to do.
const GUARD = String.raw`
const { execFile } = require('node:child_process');
let [server, program, since, born] = process.argv.slice(1, 5).map(Number);
const [command, args] = JSON.parse(process.argv[5]);
const win = process.platform === 'win32';
// ps says a start to the second, after a boot time that is itself rounded.
if (!win) { since -= 2000; born += 2000; }
// What was seen below the program, id and start. Outside Windows an orphan no longer says whose it
// was, so it has to be known from before.
let known = new Map();

// Undefined when the system did not answer in full.
const read = (out) => {
  if (win) {
    if (!/\nend\r?\n?$/.test(out)) return undefined;
    return [...out.matchAll(/^(\d+) (\d+) .*\t@(\d+)\r?$/gm)].map((m) => ({ pid: +m[1], parent: +m[2], started: +m[3] }));
  }
  return [...out.matchAll(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S.*?)\s*$/gm)].map((m) => ({ pid: +m[1], parent: +m[2], group: +m[3], started: Date.parse(m[4] + ' UTC') }));
};
const list = () => new Promise((done) => {
  execFile(command, args, { windowsHide: true, timeout: 60000, maxBuffer: 16777216 }, (error, out) => done(error ? undefined : read(out)));
});

// The program and what is below it, in this listing. An id handed out again has another start, and
// whoever holds the program's id later has children of its own.
const below = (rows, goneAt) => {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const same = (row) => known.has(row.pid) && Math.abs(known.get(row.pid) - row.started) <= 2000;
  const root = byPid.get(program);
  const ours = root !== undefined && (same(root) || (!win && root.parent === server) || (root.started >= since && root.started <= born));
  const until = ours ? Infinity : root ? root.started : goneAt;
  // Its group too (there is none on Windows), unless a stranger now has its id.
  const found = new Set(rows.filter((row) => same(row) || ((ours || !root) && row.group === program && row.started >= since)).map((row) => row.pid));
  if (ours) found.add(program);
  const parents = new Set([program, ...found]);
  for (const parent of parents) {
    const from = parent === program && !ours ? since : byPid.get(parent)?.started ?? since;
    for (const row of rows) {
      if (row.parent !== parent || row.started < from || (parent === program && row.started >= until)) continue;
      found.add(row.pid);
      parents.add(row.pid);
    }
  }
  return [...found].map((pid) => byPid.get(pid)).filter(Boolean);
};

const kill = (pid) => { try { process.kill(pid, 'SIGKILL'); } catch {} };
let ending = false;
const end = async () => {
  if (ending) return;
  ending = true;
  const goneAt = Date.now();
  let listed = false;
  // Again until nothing is left: one may start another while it is listed. Windows once: the child
  // of one just ended names a parent that is no longer listed.
  for (let pass = 0; pass < 3; pass++) {
    const rows = await list();
    if (!rows) continue;
    listed = true;
    const found = below(rows, goneAt);
    for (const row of found) kill(row.pid);
    if (win || !found.length) break;
  }
  // No ps to ask: the group is still the program's. (On Windows the system ends the program itself.)
  if (!listed && !win) kill(-program);
  process.exit(0);
};

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
let said = '';
process.stdin.on('data', (data) => { said += data; });
process.stdin.on('end', () => (said === 'bye' ? process.exit(0) : end()));
process.stdin.on('error', end);
// Should something else still hold the pipe open.
setInterval(() => { if (!alive(server) || (!win && process.ppid !== server)) end(); }, 400);

const remember = async () => {
  const rows = await list();
  if (ending) return;
  if (rows) {
    const found = below(rows, Date.now());
    // Nothing that could ever be found again.
    if (!found.length) process.exit(0);
    known = new Map(found.map((row) => [row.pid, row.started]));
  }
  setTimeout(remember, 2000);
};
// Windows still names a parent that has gone, and listing there is dear: only at the end.
if (!win) remember();
`;

// Undefined when it could not be started: the program works all the same.
export function startGuard(
  program: number,
  since: number,
  server: number = process.pid,
): ChildProcess | undefined {
  try {
    const listing =
      process.platform === 'win32'
        ? [powershellProgram(), ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_CIM_LISTING]]
        : [psProgram() ?? '/bin/ps', ['-A', '-o', 'pid=,ppid=,pgid=,lstart=']];
    const told = [server, program, since, Date.now() + 1_000].map(String);
    const guard = spawn(process.execPath, ['-e', GUARD, ...told, JSON.stringify(listing)], {
      // On Windows a process keeps the folder it runs in from being removed.
      cwd: tmpdir(),
      env: psEnv({ ...DATES, ...(process.versions.electron && { ELECTRON_RUN_AS_NODE: '1' }) }),
      // Not ended by the system with the server, which is when it has its work to do.
      detached: true,
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    guard.on('error', () => {});
    guard.stdin?.on('error', () => {});
    // It never keeps the server running.
    guard.unref();
    (guard.stdin as Socket | null)?.unref();
    return guard;
  } catch {
    return undefined;
  }
}

export function dismissGuard(guard: ChildProcess | undefined): void {
  guard?.stdin?.end('bye');
}
