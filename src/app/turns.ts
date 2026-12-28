import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { transaction } from '../store/database.ts';
import {
  deleteOldEnded,
  deleteRequest,
  deleteStaleMembers,
  insertPlace,
  insertRequest,
  openTurns,
  type RequestRow,
  readSettings,
  selectByToken,
  selectLive,
  selectMembers,
  selectSettings,
  type TurnsSettings,
  takePlace,
  updateBeat,
  updateChild,
  updateEnded,
  updateSettings,
  updateStarted,
  updateWaiting,
} from '../store/turns.ts';
import { oteaHome } from './home.ts';
import { identityOf } from './process-start.ts';
import type { Env } from './project.ts';
import {
  type Amount,
  type Computer,
  judge,
  type Load,
  type Verdict,
  type Why,
} from './turns-judge.ts';

// The queue for the computer. There is no process that rules it: whoever waits looks, and each look
// decides in one transaction, so two that look at once cannot both take what one of them may have.
// A holder that died is found by its process id and start time, and freed by the next look.

export type { TurnsSettings } from '../store/turns.ts';
export type { Mode } from './turns-judge.ts';

// How often one that waits looks.
export const POLL_MS = 500;
// How often a waiting or running one says it is still there.
export const BEAT_MS = 5000;
// One that beat this recently needs no other proof that it is the process that was noted.
const FRESH_MS = 15_000;
// A waiting one that did not beat for this long is passed, not forgotten.
const SILENT_MS = 20_000;
// The most one look adds to how long one has waited: a sleep or a clock set forward adds nothing.
const GAP_MS = 30_000;
// Where the system will not say when a process started, one that stopped beating is kept this long.
const UNKNOWN_MS = 6 * 60 * 60_000;
// How long what was measured of a turn stands: a little over two of the sampler's looks, or, where
// readings are slow, as long as the one it came from covers and a look more; never one really old.
const USED_FRESH_MS = 12_000;
const NEXT_READING_MS = 5_000;
const USED_MOST_MS = 90_000;
// How long a turn that ended is kept.
const ENDED_KEPT_MS = 60 * 60_000;
// How long a reading of the memory that can be committed stands, while the same turns run.
const COMMIT_KEPT_MS = 10_000;
// How long the place of one that left the queue without getting in (its command was cut) is kept for
// the same request asking again.
export const PLACE_KEPT_MS = 3 * 60_000;

// What the queue asks of the computer it runs on (app/turns-computer.ts; tests give their own).
export type TurnsSystem = {
  now(): number;
  alive(pid: number): boolean;
  startOf(pid: number): Promise<number | undefined>;
  // This process: its id and when it started.
  self(): Promise<{ pid: number; start: number | null }>;
  computer(): Computer;
  load(): Promise<Load>;
  // Memory that can still be committed (GB), where the system counts it apart from what is free.
  committable(): Promise<number | undefined>;
  // How long a command that was stopped has to end by itself, where a test says so.
  graceMs?: number;
  // How often `otea run` keeps what its caller holds, where a test says so.
  keepMs?: number;
};

export type TurnRequest = {
  project: string | null;
  label: string | null;
  program: string;
  cpu: number;
  ram: number;
  gpu: boolean;
  // The smallest it may be cut to; without it `cpu` and `ram` are exact.
  least?: Amount;
  // What makes it the same request when asked again (a hash), so that it keeps its place.
  again?: string;
};

export type Ticket = TurnRequest & {
  token: string;
  pid: number;
  start: number | null;
  asked: number;
  waited: number;
  commit?: { key: string; at: number; value: number | undefined };
  // What its own last look said it waits for, and in which mode.
  why?: Why;
  mode?: TurnsSettings['mode'];
};

export type Look =
  // `given`: it entered just now with less than it asked for.
  | { kind: 'running'; given?: Amount }
  | { kind: 'off' }
  | { kind: 'waiting'; why: Why; needs?: number; has?: number }
  // Nothing was decided: what runs changed during the look. The next one says.
  | { kind: 'later' };

export const turnsPath = (env: Env = process.env): string => join(oteaHome(env), 'turns.db');

// The switch and the mode. Reading them makes no file.
export const turnsSettings = (env: Env = process.env): TurnsSettings =>
  readSettings(turnsPath(env));

// Whether the person's switch is on, for what an agent is told: a file that cannot be read says
// nothing (`otea run` is what says so, when it is asked to run something).
export function turnsAreOn(env: Env = process.env): boolean {
  try {
    return turnsSettings(env).enabled;
  } catch {
    return false;
  }
}

// Sets the switch or the mode. They are the person's: only the desk may call this, never an agent's
// command or tool. Turning off what was never on makes no file.
export function setTurns(env: Env, change: Partial<TurnsSettings>): TurnsSettings {
  const before = turnsSettings(env);
  const after = { ...before, ...change };
  if (!after.enabled && !before.enabled && change.mode === undefined) return before;
  mkdirSync(oteaHome(env), { recursive: true });
  const db = openTurns(turnsPath(env));
  try {
    transaction(db, () => updateSettings(db, { ...selectSettings(db), ...change }));
    return selectSettings(db);
  } finally {
    db.close();
  }
}

export async function newTicket(request: TurnRequest, system: TurnsSystem): Promise<Ticket> {
  const { pid, start } = await system.self();
  return {
    ...request,
    token: randomBytes(12).toString('hex'),
    pid,
    start,
    asked: system.now(),
    waited: 0,
  };
}

// Whether the process noted under `pid` is still there and still that one.
async function there(
  pid: number,
  start: number | null,
  beat: number,
  system: TurnsSystem,
): Promise<boolean> {
  if (!system.alive(pid)) return false;
  const quiet = Math.abs(system.now() - beat);
  if (start === null) return quiet <= UNKNOWN_MS;
  const who = identityOf(await system.startOf(pid), start);
  if (who === 'unknown') return quiet <= UNKNOWN_MS;
  return who !== 'another';
}

// A beat says the process is that one without asking the system when it started, which costs a
// program on Windows.
const lately = (pid: number, seen: number, system: TurnsSystem) =>
  system.alive(pid) && Math.abs(system.now() - seen) <= FRESH_MS;

// Whether the process that asked for the request is still there.
const asker = async (row: RequestRow, system: TurnsSystem): Promise<boolean> =>
  lately(row.pid, row.beat, system) || (await there(row.pid, row.pid_start, row.beat, system));

// Whether a request is still held by someone: its own process, the command it started, or anything
// the sampler saw under them (a terminal's grandchildren, a child in its own group), which holds the
// room while it runs even if those above it were killed.
async function stands(db: DatabaseSync, row: RequestRow, system: TurnsSystem): Promise<boolean> {
  if (await asker(row, system)) return true;
  if (row.state !== 'running') return false;
  if (row.child_pid !== null) {
    if (await there(row.child_pid, row.child_start, row.beat, system)) return true;
  }
  const members = selectMembers(db, row.id);
  if (members.some(({ pid, seen }) => lately(pid, seen, system))) return true;
  for (const { pid, start, seen } of members) {
    if (await there(pid, start, seen, system)) return true;
  }
  return false;
}

async function deadAmong(
  db: DatabaseSync,
  rows: readonly RequestRow[],
  system: TurnsSystem,
): Promise<RequestRow[]> {
  const dead: RequestRow[] = [];
  for (const row of rows) if (!(await stands(db, row, system))) dead.push(row);
  return dead;
}

// Takes out the dead: judged outside the transaction, so each is taken only as it was judged.
function bury(db: DatabaseSync, dead: readonly RequestRow[], now: number): void {
  for (const judged of dead) {
    const row = selectByToken(db, judged.token);
    if (row === undefined || row.state !== judged.state || row.beat !== judged.beat) continue;
    // Its command noted meanwhile holds the room while it runs.
    if (row.child_pid !== judged.child_pid) continue;
    if (row.state === 'waiting') leaveQueue(db, row);
    else updateEnded(db, row.id, now);
  }
}

// One that waited and is gone: out of the queue, its place kept for the same request asking again.
function leaveQueue(db: DatabaseSync, row: RequestRow): void {
  insertPlace(db, row);
  deleteRequest(db, row.id);
}

// What a running turn's processes take, while the measure is recent; nothing else is said of it.
const measured = (row: RequestRow, now: number) =>
  row.used_cpu === null ||
  row.used_ram === null ||
  row.used_at === null ||
  Math.abs(now - row.used_at) >
    Math.min(USED_MOST_MS, Math.max(USED_FRESH_MS, (row.used_covers ?? 0) + NEXT_READING_MS))
    ? {}
    : { used: { cpu: row.used_cpu, ram: row.used_ram } };

const running = (rows: readonly RequestRow[]) => rows.filter((row) => row.state === 'running');
const runningKey = (rows: readonly RequestRow[]) =>
  running(rows)
    .map((row) => row.id)
    .join(',');

function decide(
  rows: readonly RequestRow[],
  self: string,
  now: number,
  computer: Computer,
  mode: TurnsSettings['mode'],
  load: Load,
): Map<number, Verdict> {
  return judge({
    computer,
    mode,
    load,
    running: running(rows).map((row) => ({
      cpu: row.cpu,
      ram: row.ram,
      gpu: row.gpu === 1,
      ageMs: row.started === null ? 0 : now - row.started,
      ...measured(row, now),
    })),
    waiting: rows
      .filter((row) => row.state === 'waiting')
      .map((row) => ({
        id: row.id,
        cpu: row.cpu,
        ram: row.ram,
        gpu: row.gpu === 1,
        ...(row.least_cpu === null || row.least_ram === null
          ? {}
          : { least: { cpu: row.least_cpu, ram: row.least_ram } }),
        waitedMs: row.waited,
        silent: row.token !== self && Math.abs(now - row.beat) > SILENT_MS,
      })),
  });
}

const withCommit = (load: Load, commit: number | undefined): Load =>
  commit === undefined ? load : { ...load, ramFreeGb: Math.min(load.ramFreeGb ?? commit, commit) };

// What every one waits for, written for all of them from one look: rows that each wrote for itself,
// with a load of its own, would say different amounts left of the same resource.
function tell(db: DatabaseSync, rows: readonly RequestRow[], verdicts: Map<number, Verdict>): void {
  for (const row of rows) {
    if (row.state !== 'waiting') continue;
    const verdict = verdicts.get(row.id);
    const reason = verdict?.admitted === false ? verdict.reason : undefined;
    updateWaiting(db, row.id, row.waited, reason?.why ?? null, row.beat, {
      needs: reason?.needs ?? null,
      has: reason?.has ?? null,
    });
  }
}

// The row this ticket would have, for a look made before it has one.
const unsaved = (ticket: Ticket, now: number): RequestRow => ({
  id: Number.MAX_SAFE_INTEGER,
  token: ticket.token,
  project: ticket.project,
  label: ticket.label,
  program: ticket.program,
  cpu: ticket.cpu,
  ram: ticket.ram,
  gpu: ticket.gpu ? 1 : 0,
  state: 'waiting',
  asked: ticket.asked,
  started: null,
  ended: null,
  waited: ticket.waited,
  reason: null,
  pid: ticket.pid,
  pid_start: ticket.start,
  child_pid: null,
  child_start: null,
  beat: now,
  used_cpu: null,
  used_ram: null,
  used_at: null,
  reason_needs: null,
  reason_has: null,
  again: ticket.again ?? null,
  least_cpu: ticket.least?.cpu ?? null,
  least_ram: ticket.least?.ram ?? null,
});

// One look of a request that waits: it enters if it may now. Throws what the database says (busy, or
// damaged): then nothing was decided.
export async function lookTurn(
  db: DatabaseSync,
  ticket: Ticket,
  system: TurnsSystem,
): Promise<Look> {
  const settings = selectSettings(db);
  if (!settings.enabled) return { kind: 'off' };
  const rows = selectLive(db);
  const dead = await deadAmong(
    db,
    rows.filter((row) => row.token !== ticket.token),
    system,
  );
  const alive = rows.filter((row) => !dead.includes(row));
  const mine = alive.find((row) => row.token === ticket.token);
  const seen = mine ? alive : [...alive, unsaved(ticket, system.now())];
  const computer = system.computer();
  const load = await system.load();

  const key = runningKey(alive);
  const readFor = (turns: string) =>
    ticket.commit?.key === turns && Math.abs(system.now() - ticket.commit.at) < COMMIT_KEPT_MS;
  const fresh = () => readFor(key);
  const judged = () =>
    decide(
      seen,
      ticket.token,
      system.now(),
      computer,
      settings.mode,
      withCommit(load, fresh() ? ticket.commit?.value : undefined),
    );
  let verdicts = judged();
  // Asked only when somebody would enter: it costs a program on Windows. For all of them, so that
  // every one judges those ahead of it with the same measures.
  if (!fresh() && [...verdicts.values()].some((verdict) => verdict.admitted)) {
    ticket.commit = { key, at: system.now(), value: await system.committable() };
    verdicts = judged();
  }

  const own = verdicts.get(mine?.id ?? Number.MAX_SAFE_INTEGER);
  // A look that changes nothing takes no lock. It is held to what this one last said, never to what
  // the row says now: another's look writes that too, and two that judge differently would write it
  // in turns, each waking the other.
  if (
    mine?.state === 'waiting' &&
    dead.length === 0 &&
    own?.admitted === false &&
    own.reason.why === ticket.why &&
    // What is left is said for a mode: another one is another number.
    settings.mode === ticket.mode &&
    Math.abs(system.now() - mine.beat) < BEAT_MS
  ) {
    return { kind: 'waiting', ...own.reason };
  }

  // The decision. `unread`: it would enter, but the memory was not read for the turns that run now.
  const settle = (): Look | { kind: 'unread'; key: string } => {
    const current = selectSettings(db);
    if (!current.enabled) return { kind: 'off' };
    const now = system.now();
    bury(db, dead, now);
    let row = selectByToken(db, ticket.token);
    if (row?.state === 'running') return { kind: 'running' };
    if (row?.state === 'ended') {
      deleteRequest(db, row.id);
      row = undefined;
    }
    if (row === undefined) {
      // After the dead were buried: one cut a moment ago and asking again is found here.
      const place = ticket.again ? takePlace(db, ticket.again, now, PLACE_KEPT_MS) : undefined;
      // What had that order before is over: a waiting one is gone, only its place was left.
      if (place) deleteRequest(db, place.request);
      insertRequest(db, {
        ...ticket,
        ...(place ? { id: place.request } : {}),
        gpu: ticket.gpu ? 1 : 0,
        asked: place?.asked ?? ticket.asked,
        waited: place?.waited ?? ticket.waited,
        pid_start: ticket.start,
        again: ticket.again ?? null,
        least_cpu: ticket.least?.cpu ?? null,
        least_ram: ticket.least?.ram ?? null,
      });
      row = selectByToken(db, ticket.token) as RequestRow;
      updateBeat(db, row.id, now);
      row.beat = now;
    }
    const passed = now - row.beat;
    const waited = row.waited + (passed > 0 && passed <= GAP_MS ? passed : 0);
    ticket.waited = waited;
    const live = selectLive(db).map((each) =>
      each.token === ticket.token ? { ...each, waited, beat: now } : each,
    );
    const judgedNow = (rows: readonly RequestRow[]) =>
      decide(
        rows,
        ticket.token,
        now,
        computer,
        current.mode,
        withCommit(load, ticket.commit?.value),
      );
    const verdicts = judgedNow(live);
    const verdict = verdicts.get(row.id) as Verdict;
    if (verdict.admitted) {
      const turns = runningKey(live);
      if (!readFor(turns)) {
        updateWaiting(db, row.id, waited, row.reason, now, {
          needs: row.reason_needs,
          has: row.reason_has,
        });
        return { kind: 'unread', key: turns };
      }
      const { given } = verdict;
      updateStarted(db, row.id, waited, now, given);
      // Those still waiting have less left from this moment.
      const entered = live.map((each) =>
        each.id === row.id ? { ...each, ...given, state: 'running' as const } : each,
      );
      tell(db, entered, judgedNow(entered));
      return { kind: 'running', ...(given ? { given } : {}) };
    }
    ticket.why = verdict.reason.why;
    ticket.mode = current.mode;
    tell(db, live, verdicts);
    return { kind: 'waiting', ...verdict.reason };
  };
  let decided = transaction(db, settle);
  if (decided.kind === 'unread') {
    // The turns that run changed while the measures were taken: read the memory for them, outside
    // the lock, and decide once more. Never more: the next look does.
    ticket.commit = { key: decided.key, at: system.now(), value: await system.committable() };
    decided = transaction(db, settle);
  }
  return decided.kind === 'unread' ? { kind: 'later' } : decided;
}

// The turn that holds under `token` now, for a command started inside it.
export function holdingTurn(env: Env, token: string): { gpu: boolean } | undefined {
  const db = openTurns(turnsPath(env));
  try {
    const row = selectByToken(db, token);
    return row?.state === 'running' ? { gpu: row.gpu === 1 } : undefined;
  } finally {
    db.close();
  }
}

const own = (db: DatabaseSync, ticket: Ticket) => selectByToken(db, ticket.token);

// The command of a running turn, noted as soon as it starts.
export function noteChild(
  db: DatabaseSync,
  ticket: Ticket,
  pid: number,
  start: number | null,
): void {
  const row = own(db, ticket);
  if (row) updateChild(db, row.id, pid, start);
}

export function beatTurn(db: DatabaseSync, ticket: Ticket, now: number): void {
  const row = own(db, ticket);
  if (row) updateBeat(db, row.id, now);
}

// Gives the turn back, or leaves the queue.
export function endTurn(db: DatabaseSync, ticket: Ticket, now: number): void {
  transaction(db, () => {
    const row = own(db, ticket);
    if (row?.state === 'waiting') leaveQueue(db, row);
    else if (row?.state === 'running') updateEnded(db, row.id, now);
    deleteStaleMembers(db);
    deleteOldEnded(db, now, ENDED_KEPT_MS);
  });
}

export type Turn = {
  id: number;
  project: string | null;
  label: string | null;
  program: string;
  cpu: number;
  ram: number;
  gpu: boolean;
  askedAt: number;
  startedAt: number | null;
  waitedMs: number;
  supervisorPid: number;
  commandPid: number | null;
};

export type TurnsState = TurnsSettings & {
  computer: Computer;
  // `left`: the process that asked for it is gone and its programs still run, which holds the room
  // until they end or the person frees it (freeTurn).
  working: Array<Turn & { left: boolean }>;
  // In the order they asked; `why` as of its last look (none before the first one), with the
  // numbers it was said with where it has some.
  waiting: Array<Turn & { why: Why | null; needs?: number; has?: number }>;
};

const turnOf = (row: RequestRow): Turn => ({
  id: row.id,
  project: row.project,
  label: row.label,
  program: row.program,
  cpu: row.cpu,
  ram: row.ram,
  gpu: row.gpu === 1,
  askedAt: row.asked,
  startedAt: row.started,
  waitedMs: row.waited,
  supervisorPid: row.pid,
  commandPid: row.child_pid,
});

// Who works, who waits and why, for the desk. With the switch off there is nobody, and no file is
// made. Those found dead are freed by this look too.
export async function readTurns(env: Env, system: TurnsSystem): Promise<TurnsState> {
  const settings = turnsSettings(env);
  const state = { ...settings, computer: system.computer(), working: [], waiting: [] };
  if (!settings.enabled) return state;
  const db = openTurns(turnsPath(env));
  try {
    const rows = selectLive(db);
    const dead = await deadAmong(db, rows, system);
    if (dead.length > 0) transaction(db, () => bury(db, dead, system.now()));
    const live = rows.filter((row) => !dead.includes(row));
    const working: TurnsState['working'] = [];
    for (const row of running(live)) {
      working.push({ ...turnOf(row), left: !(await asker(row, system)) });
    }
    return {
      ...state,
      working,
      waiting: live
        .filter((row) => row.state === 'waiting')
        .map((row) => ({
          ...turnOf(row),
          why: row.reason as Why | null,
          ...(row.reason_needs === null ? {} : { needs: row.reason_needs }),
          ...(row.reason_has === null ? {} : { has: row.reason_has }),
        })),
    };
  } finally {
    db.close();
  }
}

// Gives back the room of a turn whose asker is gone while its programs run, when the person says so:
// nothing is ended. `held`: its asker is there, so it is its own to give back. `gone`: no such turn
// holds anything. The person's alone: only the desk and a paired phone may call this.
export async function freeTurn(
  env: Env,
  system: TurnsSystem,
  id: number,
): Promise<'freed' | 'held' | 'gone'> {
  if (!turnsSettings(env).enabled) return 'gone';
  const db = openTurns(turnsPath(env));
  try {
    const row = selectLive(db).find((each) => each.id === id && each.state === 'running');
    if (row === undefined) return 'gone';
    if (await asker(row, system)) return 'held';
    return transaction(db, () => {
      if (selectByToken(db, row.token)?.state !== 'running') return 'gone';
      updateEnded(db, row.id, system.now());
      deleteStaleMembers(db);
      return 'freed';
    });
  } finally {
    db.close();
  }
}
