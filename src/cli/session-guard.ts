import type { DatabaseSync } from 'node:sqlite';
import { assistantName } from '../app/assistant.ts';
import { isDirect, linkRecord } from '../app/assistant-link.ts';
import type { ReadingSession } from '../app/guide-told.ts';
import { harnessHolds, noteHarness, processAlive } from '../app/presence.ts';
import { linuxStarts } from '../app/process-start.ts';
import { openProject, type Project } from '../app/project.ts';
import {
  endedHarness,
  type Noted,
  notedSession,
  type SessionVerdict,
  sameStart,
} from '../app/session-bound.ts';
import { OteaError } from '../core/errors.ts';
import { findItem, forgetHarness } from '../store/queries.ts';
import type { Command, Input } from './command.ts';
import { MAX_READ_MS, readMsOf, takeEarly } from './listing.ts';
import { isBusy } from './noted-sessions.ts';
import {
  ancestorsOf,
  harnessOf,
  isHarnessItself,
  isKnownHarness,
  isShell,
  isSystemProcess,
  isWrapper,
  listProcesses,
  type ProcessLister,
  type ProcessRow,
  type ProcessTable,
  parentOf,
  withoutTakenStarter,
} from './owner.ts';
import { STARTED_BY } from './started-by.ts';

// An agent name proves nothing: `otea say "..." --as <the assistant>` from any process spoke as it
// (field study 4, U8). The session noted for a name (app/session-bound.ts) is what ties it to one,
// so while that session runs, the commands that act under the name of the assistant, or on an item
// its worker's session leased, are refused from another session, over the command line and over MCP
// alike; once the session is gone, a new one takes the name over. Reading the processes costs a
// listing, so it happens only when a session is noted and runs. A listing that cannot be read is
// read once more, and is never read as «bound»: `say` and `advise` go on said as not checked (which
// the desk marks on the assistant's words as a caution, and which never carries a card nor counts
// as a sign of the session's life), and every other act the check binds is refused. A table that
// does not show the noted session (this very process, a harness or a launcher that still runs, or a
// start that was noted) is not a check either. Once the noted session is known to have ended and the
// listing cannot be read, an act under the name is refused; a declaration of the role is judged
// apart. A listing that is read but reaches no harness from the caller (an orphan process, an MCP
// server whose launcher is gone) does not leave it alone: while the noted session runs, what cannot
// be proven to be it is refused (field study 5, V8).
//
// What this stops is a process that misuses Otea's own interfaces. A local process that writes the
// SQLite file directly is outside it: Otea cannot stop that, and docs/working-with-agents.md says so.

// The commands the assistant acts through: they speak, link or hold for it.
const ASSISTANT_ACTS = new Set([
  'say',
  'advise',
  'relay',
  'conversation',
  // The older conversation it sorts (src/app/older.ts): only its own session fills the topics.
  'sort-older',
  // The person's rules it writes (src/app/rules.ts): only its own session.
  'rules add',
  'rules propose',
  'rules settle',
  'rules review',
  // The conversation is what only the assistant searches: from another session it is refused too.
  'search',
  'create',
  'update',
  'ask',
  'notes take',
  'notes close',
]);

// The commands that change an item an agent holds, by its id as the first argument.
const LEASE_ACTS = new Set([
  'claim',
  'handoff',
  'move',
  'update',
  'release',
  'attach',
  'detach',
  'ask',
  'drop',
]);

// The acts that say what Otea could not check about them (provenanceOf: the desk marks the words
// «not checked»), the only ones that go on when the table cannot be read.
const MARKED_WHEN_UNCHECKED = new Set(['say', 'advise']);

// How long a command waits for the process table to know its harness (listing.ts: OTEA_SESSION_READ_MS
// may raise it, never lower it).
export { MAX_READ_MS, MIN_READ_MS, readMsOf } from './listing.ts';

const READ_MS = readMsOf();

// What each command that was checked found out, for the ones that say it (say marks its message).
const verdicts = new WeakMap<Input, SessionVerdict>();

export function sessionVerdictOf(input: Input): SessionVerdict {
  return verdicts.get(input) ?? 'unverified';
}

// Commands that found the session noted for their name already ended. Only one of those may be the
// first of a new session: a session that ends while its own command runs says nothing of another.
const foundEnded = new WeakSet<Input>();

export const foundSessionEnded = (input: Input): boolean => foundEnded.has(input);

// What a command says about its own provenance: `unverified` when it was not proven to come from
// the session noted for the name, and `unchecked` when that is only because the check did not
// finish (the listing could not be read: Otea does not say why, and does not take it as a pass).
export function provenanceOf(input: Input): { unverified: boolean; unchecked: boolean } {
  const verdict = sessionVerdictOf(input);
  return { unverified: verdict !== 'bound', unchecked: verdict === 'unchecked' };
}

// The commands that read under the assistant's name from a session that is not the bound one: they
// are answered, but are no sign of life of the assistant (field study 4, T1c: `otea pending --as
// <assistant>` from any process kept a dead assistant «connected» and its role taken).
const strangers = new WeakSet<Input>();

// The commands the check does not refuse and could not judge: the project could not be read for it.
// Once the command has the project open, only one said under the assistant's name is no sign of life.
const unjudged = new WeakSet<Input>();

export const isFromAnotherSession = (db: DatabaseSync, input: Input): boolean =>
  strangers.has(input) || (unjudged.has(input) && assistantName(db) === input.agent);

// `pid` is the harness the command runs under; undefined when the table is read but reaches none: a
// process nobody started that runs (an orphan, whose parent is gone, so no harness can be resolved).
type Caller = {
  pid: number | undefined;
  started: number | undefined;
  known: boolean;
  rows: ProcessRow[];
  // The process that started the command, from which the harness was found.
  start: number;
  // Each parent in `rows` is the real one (owner.ts ProcessTable): a parent that is not listed ended.
  complete: boolean;
};

// The caller, from the processes read; the harness is none when the table does not reach one.
export function callerIn(rows: ProcessRow[], startedBy: number, complete = false): Caller {
  const pid = harnessOf(rows, startedBy);
  return {
    pid,
    started: pid === undefined ? undefined : rows.find((row) => row.pid === pid)?.started,
    known: pid !== undefined && isKnownHarness(rows, pid),
    rows,
    start: startedBy,
    complete,
  };
}

// Why a listing did not answer: it ran out of the time it was given (a slow machine), or it failed or
// was not what it should be (the system's program did not run: a container without ps, a service
// that fails). Said apart, since what to do about each is another thing.
export type Unread = 'slow' | 'cannot';

// How long the second reading of a listing waits: longer than the first, within the ceiling.
export const secondReadMsOf = (first: number): number => Math.min(MAX_READ_MS, first * 2);

// The process table, read at most twice: a listing that did not answer (it failed, or ran out of time)
// is read once more, with a longer wait, as a git that did not answer is on the paths that decide
// something: a failure that comes at once (the system's management service busy, a program that did
// not start) is often gone by the second, and a slow machine is no impostor. `early`: take the
// reading main.ts started with the process (listing.ts; the session guard alone takes it).
export async function readTable(
  early: boolean,
  // A test's own table (command.ts Input.listing); the system's otherwise.
  listing?: ProcessLister,
  // The person-only check's: the whole chain, with Git Bash's parents from any shell of it.
  whole = false,
): Promise<{ table: ProcessTable | undefined; why: Unread | undefined }> {
  const system = (signal: AbortSignal, taken?: ReturnType<typeof takeEarly>) =>
    listProcesses(signal, STARTED_BY, taken, whole);
  // For the person-only check a listing in part is one that did not answer: what is missing may be
  // what says an agent runs the command.
  const answered = (read: ProcessTable | undefined) => (whole && read?.partial ? undefined : read);
  const first = AbortSignal.timeout(READ_MS);
  let table = answered(
    listing ? await listing(first) : await system(first, early ? takeEarly(first) : undefined),
  );
  let timedOut = first.aborted;
  if (table === undefined) {
    const second = AbortSignal.timeout(secondReadMsOf(READ_MS));
    table = answered(listing ? await listing(second) : await system(second));
    timedOut = second.aborted;
  }
  // A listing taken from this process lists it: one that does not is partial, or older than this
  // process, and says nothing about who runs.
  if (table !== undefined && !table.rows.some((row) => row.pid === process.pid)) {
    return { table: undefined, why: 'cannot' };
  }
  return {
    table: table && { ...table, rows: withoutTakenStarter(table.rows, STARTED_BY) },
    why: table === undefined ? (timedOut ? 'slow' : 'cannot') : undefined,
  };
}

// What the table says about the caller, or why it does not.
type Reading = { caller: Caller | undefined; why: Unread | undefined };

// The harness this command runs under, from the processes; none when they cannot be read.
async function callerOf(): Promise<Reading> {
  const { table, why } = await readTable(true);
  return {
    caller: table === undefined ? undefined : callerIn(table.rows, STARTED_BY, table.complete),
    why,
  };
}

type Bound = { noted: Noted; refusal: string };

// The session a command runs in, as Otea tells sessions apart: the MCP server itself, or on the
// command line the harness above its shells, with when that started. None when the listing does not
// show both: nothing is proven.
export async function readingSession(input: Input): Promise<ReadingSession | undefined> {
  if (input.channel === 'mcp') {
    return { pid: process.pid, started: Math.round(performance.timeOrigin) };
  }
  const { caller } = await callerOf();
  if (caller?.pid === undefined || caller.started === undefined || caller.pid === process.pid) {
    return undefined;
  }
  return { pid: caller.pid, started: caller.started };
}

// What a command under the assistant's name is told when the session noted for it is another.
export function assistantElsewhere(agent: string): string {
  return `${agent} is this project's assistant and runs in another session: this command is not from it. If you are the assistant, it is that session; if that one ended, take over from yours once its process is gone. Otherwise use your own name (otea whoami) and ask the assistant through otea escalate`;
}

// What a command is told that Otea cannot place once the session noted for the name ended: it does
// nothing for the name and does not bring it back. `assistant`: the name is the assistant's, whose
// role a new session declares.
export function sessionEnded(agent: string, assistant: boolean): string {
  const next = assistant
    ? ', declaring the role again (otea profile --role assistant)'
    : ', or use another name (--as)';
  return `The session that ran ${agent} has ended, and Otea cannot tell whose this command is: it does nothing for ${agent}. Open a new session or terminal and run otea there${next}`;
}

// Why a check did not finish: the listing was not read (Unread), or the table that was read does
// not show the noted session.
type Unchecked = Unread | 'unseen' | 'untimed';

// Whether the start times are read apart from the table, so a longer wait can bring ones that did
// not come: not on Windows, nor where /proc gives them.
const startsAskedApart = () =>
  process.platform !== 'win32' && linuxStarts(String(process.pid)) === undefined;

// How to give the listing more time.
const longerWait = `give it more time with OTEA_SESSION_READ_MS (milliseconds, for example OTEA_SESSION_READ_MS=30000, up to ${MAX_READ_MS}) in the environment of the session that runs otea`;

// What a command is told that acts under a name bound to a session that runs, when Otea could not
// check whose command it is. Only `say` and `advise` go on in that case, marked as not checked
// (provenanceOf): they carry no card, no trust and no sign of life.
export function sessionUnchecked(
  agent: string,
  why: Unchecked = 'cannot',
  apart: boolean = startsAskedApart(),
): string {
  if (why === 'unseen' || why === 'untimed') {
    const missing =
      why === 'untimed'
        ? `when the process of the session ${agent} is bound to started`
        : `all of the session ${agent} is bound to`;
    const wait = why === 'untimed' && apart ? `, or ${longerWait}` : '';
    return `Otea read the process table, but it does not show ${missing}, so it could not check which session this command runs in: this command was not done. Try again${wait}`;
  }
  return `Otea could not read the process table ${why === 'slow' ? 'in time' : 'at all'} to check which session this command runs in, and ${agent} is bound to a session that runs: this command was not done. ${unreadHint(why)}`;
}

// What to do when the processes could not be listed, in plain words for each cause.
export function unreadHint(why: Unread): string {
  return why === 'slow'
    ? `This machine is slow to list its processes: try again, or ${longerWait}`
    : "This machine does not let Otea list its processes (a container or sandbox without ps, or one where PowerShell does not run). Run the agent and Otea where the system's own ps (/bin/ps or /usr/bin/ps) or Windows PowerShell works: install ps (procps) in the container, or run them on the host";
}

// The same, when the processes could not be read: Otea knows the session ended, but cannot tell a
// new session's command from what the ended one left running, so it treats it as the leftover.
export function sessionEndedUnread(agent: string, assistant: boolean, why: Unread): string {
  const role = assistant
    ? ' A new session declares the role again (otea profile --role assistant).'
    : '';
  return `The session that ran ${agent} has ended, and Otea could not read the processes to tell a new session's command from something the ended one left running: this command does nothing for ${agent}.${role} ${unreadHint(why)}`;
}

// What a declaration of the assistant role is told when it cannot be tied to a live session of its
// own: the process that ran it has no live harness above it, so Otea cannot tell whose it is, under
// whatever name it declares.
export function declarationUnproven(agent: string): string {
  return `This declaration cannot be tied to a live session: the process that ran it has no live parent (it was left running, started in the background, or run through a wrapper script that replaced itself, as some shells on Windows do), so Otea cannot tell whose it is and does not give the assistant role to ${agent} for it. Declare again from the new session's own shell, running otea directly; if its commands always go through such a wrapper, start the assistant from a terminal without it`;
}

// What a declaration of the assistant role is told when another session already declared it (the
// session noted for the name runs, or won the declaration at the same moment): one session is the
// assistant, the others are refused whole, nothing of theirs kept.
export function assistantDeclaredElsewhere(agent: string): string {
  return `${agent} is this project's assistant, declared by another session, and runs in another session: this declaration is not from it. If you are the assistant, it is that session; if that one ended, declare again from yours once its process is gone. Otherwise use your own name (otea whoami)`;
}

// What a command under the assistant's name is told while Otea holds the post itself.
export function assistantHeld(agent: string): string {
  return `${agent} is this project's assistant and is connected to Otea directly: this command is not from it. Only the person switches to connecting by hand; use your own name (otea whoami) and ask the assistant through otea escalate`;
}

const actsAsAssistant = (input: Input): boolean => {
  const command = input.command ?? '';
  return (
    ASSISTANT_ACTS.has(command) ||
    (command === 'profile' && input.option('role') === 'assistant') ||
    (command === 'wait' && input.flag('assistant'))
  );
};

// Whether the command acts for a post Otea holds while no program of its own runs: then it is
// nobody's, since Otea starts its program before it hands it anything. While it runs, it is the
// session noted for the name and boundOf judges the command against it.
function heldAway(project: Project, input: Input, agent: string): boolean {
  if (!actsAsAssistant(input) || assistantName(project.db) !== agent) return false;
  const { mode, program } = linkRecord(project.db);
  return mode === 'direct' && !(program !== undefined && processAlive(program.pid));
}

// Whether the command is one the check may refuse: an act of the assistant's or on an item.
const checked = (input: Input): boolean =>
  actsAsAssistant(input) || LEASE_ACTS.has(input.command ?? '');

// What a command is told when the project could not be read to check its session.
function projectUnread(error: unknown): string {
  return `Otea could not read the project to check which session this command runs in: this command was not done. Try again (${(error as Error).message.split('\n')[0]})`;
}

// The session the command is bound to, if it acts as the assistant or on an item its own session
// leased and that session runs.
function boundOf(project: Project, input: Input, agent: string): Bound | undefined {
  const command = input.command ?? '';
  const declares = command === 'profile' && input.option('role') === 'assistant';
  if (actsAsAssistant(input) && assistantName(project.db) === agent) {
    const noted = notedSession(project.db, agent);
    if (noted !== undefined) {
      const elsewhere = declares ? assistantDeclaredElsewhere(agent) : assistantElsewhere(agent);
      return { noted, refusal: isDirect(project.db) ? assistantHeld(agent) : elsewhere };
    }
  }
  if (!LEASE_ACTS.has(command)) return undefined;
  const id = input.args[0];
  const item = id === undefined ? undefined : findItem(project.db, id);
  if (item?.lease?.holder !== agent) return undefined;
  const noted = notedSession(project.db, agent);
  if (noted === undefined) return undefined;
  return {
    noted,
    refusal: `${item.id} is leased by a session of ${agent} that runs in another harness than this command: another session may not act under its name. Use your own name (otea whoami) and claim what you need; this lease ends with that session`,
  };
}

// The commands that only read. Every other one does something under the name it is given: a new
// command is taken for one of those until it is listed here (`mcp` only starts the server, whose
// calls are each checked).
export const READS: ReadonlySet<string> = new Set([
  'search',
  'list',
  'show',
  'board',
  'brief',
  'events',
  'stats',
  'assistant turns',
  'pending',
  'notes',
  'prompt',
  'whoami',
  'validate',
  'version',
  'check',
  'checks list',
  'projects list',
  'projects current',
  'rules',
  'repos list',
  'devices list',
  'serve status',
  'phone status',
  'mcp',
]);

// The harness noted for the agent whose session ended, for any command under its name: `acts` when
// the command does more than read. Undefined when the session runs (boundOf has it) or none is
// noted.
function endedOf(
  project: Project,
  input: Input,
  agent: string,
): { harness: number; acts: boolean } | undefined {
  const harness = endedHarness(project.db, agent);
  if (harness === undefined) return undefined;
  return { harness, acts: !READS.has(input.command ?? '') };
}

// Whether the command runs under the noted session: `gone` when the noted harness is not the
// process it was (its id was handed out again, or it is no longer listed): a new session takes over.
// `unplaced`: the noted harness ended and no live harness stands above the command either.
async function judge(
  noted: Noted,
  input: Input,
  read: () => Promise<Reading>,
  readAgain: () => Promise<Reading>,
): Promise<Judged & { why?: Unchecked }> {
  // An MCP session is one server process: its own calls are the session's.
  if (noted.kind === 'mcp' && input.channel === 'mcp') {
    return { verdict: noted.session === process.pid ? 'bound' : 'other' };
  }
  let { caller, why } = await read();
  let judged = judgeCaller(noted, caller, processAlive);
  // A table that was read and settles nothing is read once more before the command is refused: it
  // was taken as the command started, so a session noted since, or a process id handed out again
  // after it, answers and is not in it. So is a start time one reading did not give (where it is
  // asked for apart). The newer table is judged by the same rules.
  if (caller !== undefined && (judged.verdict === 'unchecked' || startUnsaid(noted, caller))) {
    caller = (await readAgain()).caller ?? caller;
    judged = judgeCaller(noted, caller, processAlive);
  }
  if (judged.verdict !== 'unchecked') return judged;
  return { ...judged, why: why ?? (startUnsaid(noted, caller) ? 'untimed' : 'unseen') };
}

// Whether the table lists the process noted for a command-line session without the start it was
// noted with.
function startUnsaid(noted: Noted, caller: Caller | undefined): boolean {
  if (noted.kind !== 'cli' || noted.started === undefined) return false;
  return !!caller?.rows.some((row) => row.pid === noted.pid && row.started === undefined);
}

// Whether the table lacks a process that answers on the way up from an MCP server's `launcher` to
// its harness: the launcher itself, or what stands above it while it is a shell or a wrapper.
function lacksAbove(
  rows: readonly ProcessRow[],
  launcher: number,
  alive: (pid: number) => boolean,
): boolean {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  let row = byPid.get(launcher);
  if (row === undefined) return alive(launcher);
  const seen = new Set<number>();
  while (!seen.has(row.pid) && (isShell(row.name) || isWrapper(row))) {
    seen.add(row.pid);
    const next = parentOf(byPid, row);
    // A parent listed and not taken started later: its id is another process's, and the real one
    // ended.
    if (next === undefined) return row.parent > 1 && !byPid.has(row.parent) && alive(row.parent);
    row = next;
  }
  return false;
}

// Whether the process `start` is what the ended `harness` left behind. Windows keeps the parent id
// of a process whose parent ended, so some process on the way up names the harness. macOS and Linux
// hand such a process to the system's own (pid 1): a shell, or a program that only runs a command for
// someone else, whose parent is that. A command started from a live session stands below a harness
// of its own, never below the system's process.
//
// A chain that breaks at a parent that ended while its child lives on (a shell that runs another
// program in place, `exec`, ends right after starting it, and Windows keeps the dead parent's id; or
// a process an impostor detached) is a leftover too, whenever it started: a start time cannot tell a
// new session's shells from a process detached on purpose (the review of c7329880). Such a command
// is not refused for being new but for being unproven; the only way to a new session is its
// declaration, from a chain that stands below a live harness (guardSession).
//
// `takenAt`: when the process that holds the harness's id now started, if the id was handed out
// again. A shell that started before it is not that process's child but the ended harness's
// leftover; one that started after it is the child of what runs under the id now.
function leftBy(
  caller: Pick<Caller, 'rows' | 'start' | 'complete'>,
  harness: number,
  takenAt?: number,
): boolean {
  const byPid = new Map(caller.rows.map((row) => [row.pid, row]));
  const seen = new Set<number>();
  let row = byPid.get(caller.start);
  // What started the command ended: it is not listed, or one of the system's own processes is all
  // that is left as its parent (isSystemProcess: a harness known by name is none, also as process
  // 1). Such a command is not placed in any session, on any system.
  if (row === undefined || isSystemProcess(row)) return true;
  while (row && !seen.has(row.pid)) {
    const lasting = !isShell(row.name) && !isWrapper(row);
    // A harness known by name that still runs is a session of its own, also where the ended one
    // started it.
    if (lasting && isHarnessItself(caller.rows, row.pid)) return false;
    if (row.parent === harness) {
      return takenAt === undefined || (row.started !== undefined && row.started < takenAt);
    }
    seen.add(row.pid);
    if (lasting) return false;
    const next = parentOf(byPid, row);
    if (next === undefined) return caller.complete && row.parent > 0;
    if (isSystemProcess(next)) return true;
    row = next;
  }
  return false;
}

// The verdict for a caller read from the processes. While the noted session runs, a caller that
// cannot be proven to be it is not it: one the table reads but reaches no harness from (an orphan
// background process, an MCP server whose launcher is gone) is refused, not let through unverified
// (field study 5, V8). Unverified stays for what cannot be tied: the noted harness cannot be
// resolved; unchecked for what could not be checked: the table cannot be read.
//
// `alive`: whether a process id answers now. A table that lacks a harness whose process answers is
// partial or older than that harness, which proves nothing of its end: it is not checked, and never
// «gone», which lets the command through and forgets the real session.
//
// Only a command with a live harness above it is a new session: one with none is what the ended
// session left running, also where the shell it names ended with it, as on Windows.
type Judged = {
  verdict: SessionVerdict | 'gone';
  harness?: number;
  orphan?: true;
  unplaced?: true;
};

export function judgeCaller(
  noted: Noted,
  caller: Caller | undefined,
  alive: (pid: number) => boolean = () => false,
): Judged {
  const takenOver = (harness: number): Judged =>
    caller?.pid === undefined
      ? { verdict: 'other', orphan: true, unplaced: true }
      : { verdict: 'gone', harness };
  // The table could not be read: the check did not happen, which is not a check that passed.
  if (caller === undefined) return { verdict: 'unchecked' };
  const bound =
    noted.kind === 'cli' ? noted.pid : harnessOf(caller.rows, noted.launcher ?? Number.NaN);
  if (bound === undefined) {
    // A table without a process that answers is partial or older than it, as for a harness below.
    const launcher = noted.kind === 'mcp' ? noted.launcher : null;
    const partial = launcher !== null && lacksAbove(caller.rows, launcher, alive);
    return { verdict: partial ? 'unchecked' : 'unverified' };
  }
  const row = caller.rows.find(({ pid }) => pid === bound);
  if (row === undefined) {
    // A harness killed leaves its shells running, and they go on with the command lines they were in
    // (`otea wait ...; otea conversation ...`). Such a command is the ended session's leftover, not a
    // new session taking the name: it is no sign of life and never forgets the ended harness, or the
    // assistant read «connected» again for the whole hold (D-46af8a).
    // A harness whose process answers has not ended, whatever the table says: it is partial, or older
    // than the harness, and what stands below the harness in it is never the leftover of an ended
    // session («the session has ended» is said only of one that is gone).
    if (alive(bound)) return { verdict: 'unchecked' };
    if (leftBy(caller, bound)) return { verdict: 'other', orphan: true };
    return takenOver(bound);
  }
  // One of the system's own processes, which an earlier Otea could note: it is nobody's session.
  if (isSystemProcess(row)) return { verdict: 'unverified' };
  if (noted.kind === 'cli' && !sameStart(noted.started, row.started)) {
    // The noted harness ended and its id is another process's: what its shells left running is still
    // its leftover (D-46af8a), not a new session that takes the name over.
    if (row.started !== undefined && leftBy(caller, bound, row.started)) {
      return { verdict: 'other', orphan: true };
    }
    // Another program has the id: a shell that came from outside has no harness to show, and nothing
    // the ended session left has that shape, so it is a new session.
    return fromOutside(caller) ? { verdict: 'gone', harness: bound } : takenOver(bound);
  }
  // A harness the noted one started (a helper of the same session) is the session; so is a command
  // under the noted harness itself. Only what stands below it, by parent links that hold (a parent
  // that started after its child is a process id handed out again, ancestorsOf): another session's
  // harness is never an ancestor of the noted one's command, nor of an orphan's, nor is a process
  // that took the noted harness's id after it ended.
  const inside =
    caller.pid !== undefined &&
    (caller.start === bound || ancestorsOf(caller.rows, caller.start).includes(bound));
  if (!inside) return { verdict: 'other' };
  // The noted session says when it started and the table does not say it of the process under its
  // id: nothing shows it is still that process.
  const unconfirmed =
    noted.kind === 'cli' && noted.started !== undefined && row.started === undefined;
  return { verdict: unconfirmed ? 'unchecked' : 'bound' };
}

// Whether the shells above the command end at a parent of id 0: they were started from outside what
// the table shows (`docker exec`), not by a process that ended. Process 1 is where orphans go.
function fromOutside(caller: Pick<Caller, 'rows' | 'start'>): boolean {
  const byPid = new Map(caller.rows.map((row) => [row.pid, row]));
  const seen = new Set<number>();
  let row = byPid.get(caller.start);
  while (row && row.pid > 1 && !seen.has(row.pid)) {
    if (row.parent === 0) return true;
    if (!isShell(row.name) && !isWrapper(row)) return false;
    seen.add(row.pid);
    row = parentOf(byPid, row);
  }
  return false;
}

// Whether the noted session holds its name (presence.ts harnessHolds).
function notedHolds(cwd: string, noted: { pid: number; started?: number }): boolean {
  try {
    const project = openProject(cwd);
    try {
      return harnessHolds(project.db, noted.pid, noted.started ?? null);
    } finally {
      project.db.close();
    }
  } catch {
    return true;
  }
}

// Throws when the command acts under a name bound to another session; otherwise notes what it
// found (the harness a declaration runs under, for noteDeclaringHarness).
export async function guardSession(input: Input): Promise<void> {
  const agent = input.agent;
  if (agent === undefined) return;
  let bound: Bound | undefined;
  let declares = false;
  let reading: Noted | undefined;
  let ended: { harness: number; acts: boolean } | undefined;
  let assistant = false;
  // The processes are listed once for the command, the first time something needs the caller.
  let listed: Promise<Reading> | undefined;
  const readNow = () => {
    listed ??= callerOf();
    return listed;
  };
  // A second reading stands for the command only when it gave a table.
  const readAgain = async () => {
    const next = await callerOf();
    if (next.caller !== undefined) listed = Promise.resolve(next);
    return next;
  };
  const callerNow = async () => (await readNow()).caller;
  let held = false;
  const readProject = () => {
    const project = openProject(input.cwd);
    try {
      held = heldAway(project, input, agent);
      bound = boundOf(project, input, agent);
      ended = bound === undefined ? endedOf(project, input, agent) : undefined;
      declares = input.command === 'profile' && input.option('role') === 'assistant';
      assistant = assistantName(project.db) === agent;
      // A read under the assistant's name: not refused, but not taken for its sign of life unless it
      // comes from its session.
      reading =
        bound === undefined && !declares && assistant ? notedSession(project.db, agent) : undefined;
    } finally {
      project.db.close();
    }
  };
  try {
    try {
      readProject();
    } catch (error) {
      // Held by another process: read once more.
      if (!isBusy(error)) throw error;
      readProject();
    }
  } catch (error) {
    // No project here: the command says so itself.
    if (error instanceof OteaError && error.code === 'not_found') return;
    // A project that could not be read says nothing of what is noted for the name. A database held
    // by another process is worth another try, so no command that does more than read is done
    // without the check. Anything else says what it is in its own words: an act the check binds is
    // not done, and any other command is judged by name once it has the project open.
    const busy = isBusy(error);
    const bindable = checked(input) || (busy && !READS.has(input.command ?? ''));
    if (!bindable) {
      unjudged.add(input);
      return;
    }
    if (busy) throw new OteaError('forbidden', projectUnread(error));
    throw error;
  }
  if (held) throw new OteaError('forbidden', assistantHeld(agent));
  if (ended !== undefined) foundEnded.add(input);
  if (reading !== undefined) {
    const { verdict } = await judge(reading, input, readNow, readAgain);
    // A read that is not proven to come from the noted session (another's, or one the table could not
    // tell) is answered and is no sign of life.
    if (verdict === 'other' || verdict === 'unchecked') strangers.add(input);
    // A read proven to come from the noted session is a sign of its own work (boundAt).
    if (verdict === 'bound' || verdict === 'unchecked') verdicts.set(input, verdict);
  }
  // The session noted for the name ended. A command of a new session takes the name over; what the
  // ended one left running (the rest of the command line its wait was in) does not (D-46af8a). A
  // command shown to be the ended one's, or with no live harness above it, is told so: it does
  // nothing under the name, is no sign of its life and does not forget the ended harness. It may
  // still read (READS), and `say` and `advise` go in, marked as not checked, where it is not shown
  // to be the ended one's. A declaration of the assistant role (`otea profile --role assistant`)
  // from a table that is read needs a live harness above it, which noteDeclaringHarness then binds.
  if (ended !== undefined) {
    const { caller, why } = await readNow();
    if (caller === undefined) {
      // The table cannot be read, but Otea knows from its own records that the session ended: with
      // nothing to tell a new session's command from what the ended one left running, every command
      // that does more than read is refused, never taken as merely «not checked» (that label is for
      // a session that runs). A declaration of the assistant role is the exception: it takes the
      // role.
      if (!declares) {
        if (ended.acts) {
          throw new OteaError('forbidden', sessionEndedUnread(agent, assistant, why ?? 'cannot'));
        }
        strangers.add(input);
      }
    } else {
      if (declares && ended.acts && caller.pid === undefined) {
        throw new OteaError('forbidden', declarationUnproven(agent));
      }
      const leftover = leftBy(caller, ended.harness);
      if (leftover || caller.pid === undefined) {
        const words = !leftover && MARKED_WHEN_UNCHECKED.has(input.command ?? '');
        if (words) verdicts.set(input, 'unchecked');
        else if (ended.acts) throw new OteaError('forbidden', sessionEnded(agent, assistant));
        strangers.add(input);
      }
    }
  }
  if (bound !== undefined) {
    const judged = await judge(bound.noted, input, readNow, readAgain);
    const { verdict, harness, orphan, unplaced, why } = judged;
    // Its session ended while it was checked: words still go in, marked, as for one that found it
    // ended, and a declaration is judged below by its own proof.
    const words = unplaced && MARKED_WHEN_UNCHECKED.has(input.command ?? '');
    if (words) {
      verdicts.set(input, 'unchecked');
      strangers.add(input);
    }
    // A declaration while the noted id runs, but not as the session (harnessHolds: its id was handed
    // out again): the declaration is judged below by its own proof like any other, and noteHarness
    // takes the role in its own transaction, told which id was judged here (this command's own sign
    // under the name would make it beat). Nothing is forgotten before that proof, and the other acts
    // under the name are refused as before.
    const idReused =
      verdict === 'other' &&
      !orphan &&
      declares &&
      bound.noted.kind === 'cli' &&
      !notedHolds(input.cwd, bound.noted);
    if (idReused && bound.noted.kind === 'cli') reused.set(input, bound.noted.pid);
    if (verdict === 'other' && !idReused && !(unplaced && (declares || words))) {
      throw new OteaError('forbidden', orphan ? sessionEnded(agent, assistant) : bound.refusal);
    }
    if (verdict === 'unchecked' && !MARKED_WHEN_UNCHECKED.has(input.command ?? '')) {
      throw new OteaError('forbidden', sessionUnchecked(agent, why));
    }
    // What was not checked only adds its words, marked: it is no sign of the session's life, acks
    // nothing it was returned, answers nothing and renews nothing (commands.ts seen, ackAfterAct, and
    // the say that drops what it would answer or link).
    if (verdict === 'unchecked') strangers.add(input);
    if (verdict === 'bound' || verdict === 'unchecked') verdicts.set(input, verdict);
    if (verdict === 'gone' && harness !== undefined && !declares) {
      try {
        const project = openProject(input.cwd);
        try {
          forgetHarness(project.db, agent, harness);
        } finally {
          project.db.close();
        }
      } catch {
        // Nothing to forget it in.
      }
    }
  }
  // An assistant's declaration notes the harness it runs under, so its binding stands before any
  // wait of anyone's: an impersonator's first wait cannot take the role before the real one. The
  // harness is read here (a listing takes long); the declaration notes it in its own transaction
  // (declaredHarnessOf), where sessions that declare together find one winner. Over MCP the server
  // is the session, noted when it hears the name.
  if (declares && input.channel === 'cli') {
    const caller = await callerNow();
    // Whatever the name: nothing noted for it can vouch for a declaration, so it must carry its own
    // proof, a live harness above it. A table that is read and reaches none (a detached shell, an
    // orphan, a wrapper that replaced itself) takes nothing, not even unbound. Only a table that was
    // read is judged here.
    // Where the system hands an orphan to its own process (macOS and Linux: pid 1), no harness is
    // reached (harnessOf); a harness known by name is one also as process 1.
    if (caller !== undefined && caller.pid === undefined) {
      throw new OteaError('forbidden', declarationUnproven(agent));
    }
    if (caller?.pid !== undefined && caller.pid !== process.pid) {
      declaring.set(input, { pid: caller.pid, known: caller.known, started: caller.started });
    }
  }
}

// The harness a declaration of the assistant role runs under, when the guard could read it.
type Declaring = { pid: number; known: boolean; started: number | undefined };
const declaring = new WeakMap<Input, Declaring>();
// The noted harness a declaration was judged to find ended, its id another process's.
const reused = new WeakMap<Input, number>();

// Notes the harness of the assistant's declaration, inside the declaration's own transaction: the
// first session to note it for the name wins, and the others are refused with nothing of theirs
// kept (the transaction rolls back), like the sessions that wait together (presence.ts noteHarness).
export function noteDeclaringHarness(db: DatabaseSync, input: Input, agent: string): void {
  const harness = declaring.get(input);
  if (harness === undefined) return;
  const { pid, known, started } = harness;
  const ended = reused.get(input);
  if (!noteHarness(db, agent, pid, undefined, known, started, undefined, undefined, ended)) {
    throw new OteaError('forbidden', assistantDeclaredElsewhere(agent));
  }
}

// A command that checks the session before it runs.
export function sessionBound(command: Command): Command {
  return {
    ...command,
    execute: async (input) => {
      await guardSession(input);
      return command.execute(input);
    },
  };
}
