import type { DatabaseSync } from 'node:sqlite';
import { assistantName } from '../app/assistant.ts';
import { noteHarness } from '../app/presence.ts';
import { openProject, type Project } from '../app/project.ts';
import {
  endedHarness,
  type Noted,
  notedSession,
  type SessionVerdict,
  sameStart,
} from '../app/session-bound.ts';
import { OteaError } from '../core/errors.ts';
import { findItem, forgetHarness, selectProcessBeats } from '../store/queries.ts';
import type { Command, Input } from './command.ts';
import {
  ancestorsOf,
  harnessOf,
  isKnownHarness,
  isShell,
  isWrapper,
  listProcesses,
  type ProcessRow,
} from './owner.ts';
import { STARTED_BY } from './started-by.ts';

// An agent name proves nothing: `otea say "..." --as <the assistant>` from any process spoke as it
// (field study 4, U8). The session noted for a name (app/session-bound.ts) is what ties it to one,
// so while that session runs, the commands that act under the name of the assistant, or on an item
// its worker's session leased, are refused from another session, over the command line and over MCP
// alike; once the session is gone, a new one takes the name over. Reading the processes costs a
// listing, so it happens only when a session is noted and runs, and a listing that cannot be read in
// time leaves the command alone, said as unverified (which the desk marks on the assistant's
// messages, and which never carries a card). A listing that is read but reaches no harness from the
// caller (an orphan process, an MCP server whose launcher is gone) does not leave it alone: while
// the noted session runs, what cannot be proven to be it is refused (field study 5, V8).
//
// What this stops is a process that misuses Otea's own interfaces. A local process that writes the
// SQLite file directly is outside it: Otea cannot stop that, and docs/working-with-agents.md says so.

// The commands the assistant acts through: they speak, link or hold for it.
const ASSISTANT_ACTS = new Set([
  'say',
  'relay',
  'conversation',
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

// How long a command waits for the process table to know its harness.
// OTEA_SESSION_READ_MS may raise it (a test on a slow runner: a listing that takes longer reads as
// unverified, which lets the command through), never lower it: the caller sets its own environment,
// and an impostor that could shorten the wait would make every listing time out and be let through.
export const MIN_READ_MS = 3000;
export const MAX_READ_MS = 120_000;
export function readMsOf(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const given = Number(env.OTEA_SESSION_READ_MS);
  return Number.isFinite(given) ? Math.min(MAX_READ_MS, Math.max(MIN_READ_MS, given)) : MIN_READ_MS;
}
const READ_MS = readMsOf();

// What each command that was checked found out, for the ones that say it (say marks its message).
const verdicts = new WeakMap<Input, SessionVerdict>();

export function sessionVerdictOf(input: Input): SessionVerdict {
  return verdicts.get(input) ?? 'unverified';
}

// The commands that read under the assistant's name from a session that is not the bound one: they
// are answered, but are no sign of life of the assistant (field study 4, T1c: `otea pending --as
// <assistant>` from any process kept a dead assistant «connected» and its role taken).
const strangers = new WeakSet<Input>();

export const isFromAnotherSession = (input: Input): boolean => strangers.has(input);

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

// The harness this command runs under, from the processes; undefined when they cannot be read (or
// not in time).
async function callerOf(): Promise<Caller | undefined> {
  const table = await listProcesses(AbortSignal.timeout(READ_MS));
  return table === undefined ? undefined : callerIn(table.rows, STARTED_BY, table.complete);
}

type Bound = { noted: Noted; refusal: string };

// What a command under the assistant's name is told when the session noted for it is another.
export function assistantElsewhere(agent: string): string {
  return `${agent} is this project's assistant and runs in another session: this command is not from it. If you are the assistant, it is that session; if that one ended, take over from yours once its process is gone. Otherwise use your own name (otea whoami) and ask the assistant through otea escalate`;
}

// What a command is told that runs from what the session noted for the name left behind when it
// ended: it is nobody's now, and it is not a way to bring the name back.
export function sessionEnded(agent: string): string {
  return `The session that ran ${agent} has ended and this command is something it left behind: it does nothing for ${agent}, and ${agent} stays gone. If you are the one who took over, start from your own session (a new session declares the role again once this one's process is gone)`;
}

// What a declaration of the assistant role is told when another session already declared it (the
// session noted for the name runs, or won the declaration at the same moment): one session is the
// assistant, the others are refused whole, nothing of theirs kept.
export function assistantDeclaredElsewhere(agent: string): string {
  return `${agent} is this project's assistant, declared by another session, and runs in another session: this declaration is not from it. If you are the assistant, it is that session; if that one ended, declare again from yours once its process is gone. Otherwise use your own name (otea whoami)`;
}

// The session the command is bound to, if it acts as the assistant or on an item its own session
// leased and that session runs.
function boundOf(project: Project, input: Input, agent: string): Bound | undefined {
  const command = input.command ?? '';
  const declares = command === 'profile' && input.option('role') === 'assistant';
  const assistantAct =
    ASSISTANT_ACTS.has(command) || declares || (command === 'wait' && input.flag('assistant'));
  if (assistantAct && assistantName(project.db) === agent) {
    const noted = notedSession(project.db, agent);
    if (noted !== undefined) {
      return {
        noted,
        refusal: declares ? assistantDeclaredElsewhere(agent) : assistantElsewhere(agent),
      };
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

// The harness noted for the agent whose session ended, when this command is one that would be
// taken for a sign of its life or an act of it: `acts` when it is one the session guard binds (it
// speaks or holds for the agent), else it only reads under the assistant's name. Undefined when the
// session runs (boundOf has it), none is noted, or the command is none of these.
function endedOf(
  project: Project,
  input: Input,
  agent: string,
): { harness: number; acts: boolean; lastSign?: number } | undefined {
  const harness = endedHarness(project.db, agent);
  if (harness === undefined) return undefined;
  const command = input.command ?? '';
  const asAssistant = assistantName(project.db) === agent;
  const declares = command === 'profile' && input.option('role') === 'assistant';
  const speaks =
    ASSISTANT_ACTS.has(command) || declares || (command === 'wait' && input.flag('assistant'));
  const beat = selectProcessBeats(project.db).get(harness);
  const lastSign = beat === undefined ? undefined : Date.parse(beat);
  const noted = lastSign === undefined || Number.isNaN(lastSign) ? {} : { lastSign };
  if (asAssistant) return { harness, acts: speaks, ...noted };
  if (!LEASE_ACTS.has(command)) return undefined;
  const id = input.args[0];
  const item = id === undefined ? undefined : findItem(project.db, id);
  return item?.lease?.holder === agent ? { harness, acts: true, ...noted } : undefined;
}

// Whether the command runs under the noted session: `gone` when the noted harness is not the
// process it was (its id was handed out again, or it is no longer listed): a new session takes over.
async function judge(
  noted: Noted,
  input: Input,
): Promise<{ verdict: SessionVerdict | 'gone'; harness?: number; orphan?: true }> {
  // An MCP session is one server process: its own calls are the session's.
  if (noted.kind === 'mcp' && input.channel === 'mcp') {
    return { verdict: noted.session === process.pid ? 'bound' : 'other' };
  }
  return judgeCaller(noted, await callerOf());
}

// Whether the process `start` is what the ended `harness` left behind. Windows keeps the parent id
// of a process whose parent ended, so some process on the way up names the harness. macOS and Linux
// hand such a process to the system's own (pid 1): a shell, or a program that only runs a command for
// someone else, whose parent is that. A command started from a live session stands below a harness
// of its own, never below the system's process.
//
// A chain can also break at a parent that ended while its child lives on: a shell that runs another
// program in place (`exec`, as every `otea` wrapper script does) ends right after starting it, and
// Windows keeps the dead parent's id. That break says nothing about whose command it is, so it only
// reads as a leftover when the shell below it started no later than the session's last sign of
// life (`lastSign`, a little before it ended): a new session's shells start after the old one is
// gone (D-e24b1a, where the new assistant was refused as the ended one's leftover).
function leftBy(
  caller: Pick<Caller, 'rows' | 'start' | 'complete'>,
  harness: number,
  lastSign?: number,
): boolean {
  const byPid = new Map(caller.rows.map((row) => [row.pid, row]));
  const seen = new Set<number>();
  let row = byPid.get(caller.start);
  while (row && !seen.has(row.pid)) {
    if (row.parent === harness) return true;
    seen.add(row.pid);
    if (!isShell(row.name) && !isWrapper(row)) return false;
    const next = byPid.get(row.parent);
    if (next === undefined) {
      const startedAfter =
        lastSign !== undefined && row.started !== undefined && row.started > lastSign + LEFT_GAP_MS;
      return caller.complete && row.parent > 0 && !startedAfter;
    }
    if (next.pid <= 1) return true;
    row = next;
  }
  return false;
}

// Start times are read to the second: a shell that started within this of the session's last sign
// of life may still be one it left running. What the assistant's wait left behind started before its
// beat, so a shell that started later than this is a new session's.
const LEFT_GAP_MS = 2000;

// Whether the command stands under shells whose chain breaks at a parent that ended (the `exec` of
// a wrapper script, see leftBy) and the topmost shell that lives started after the noted session
// did: a process of that session's lifetime, whose launcher is gone for a reason that says nothing
// against it. What starts from nowhere (no shell above it) or before the session is no part of it.
function underBrokenShells(caller: Caller, session: ProcessRow | undefined): boolean {
  if (!caller.complete || session?.started === undefined) return false;
  const byPid = new Map(caller.rows.map((row) => [row.pid, row]));
  const seen = new Set<number>();
  let row = byPid.get(caller.start);
  while (row && !seen.has(row.pid)) {
    seen.add(row.pid);
    if (!isShell(row.name) && !isWrapper(row)) return false;
    const next = byPid.get(row.parent);
    if (next === undefined) {
      return row.parent > 1 && row.started !== undefined && row.started >= session.started - 2000;
    }
    row = next;
  }
  return false;
}

// The verdict for a caller read from the processes. While the noted session runs, a caller that
// cannot be proven to be it is not it: one the table reads but reaches no harness from (an orphan
// background process, an MCP server whose launcher is gone) is refused, not let through unverified
// (field study 5, V8). Unverified stays for what cannot be checked at all: the table cannot be read,
// or the noted harness cannot be resolved.
export function judgeCaller(
  noted: Noted,
  caller: Caller | undefined,
): { verdict: SessionVerdict | 'gone'; harness?: number; orphan?: true } {
  if (caller === undefined) return { verdict: 'unverified' };
  const bound =
    noted.kind === 'cli' ? noted.pid : harnessOf(caller.rows, noted.launcher ?? Number.NaN);
  if (bound === undefined) return { verdict: 'unverified' };
  const row = caller.rows.find(({ pid }) => pid === bound);
  if (row === undefined) {
    // A harness killed leaves its shells running, and they go on with the command lines they were in
    // (`otea wait ...; otea conversation ...`). Such a command is the ended session's leftover, not a
    // new session taking the name: it is no sign of life and never forgets the ended harness, or the
    // assistant read «connected» again for the whole hold (D-46af8a).
    if (leftBy(caller, bound)) return { verdict: 'other', orphan: true };
    return { verdict: 'gone', harness: bound };
  }
  if (noted.kind === 'cli' && !sameStart(noted.started, row.started)) {
    return { verdict: 'gone', harness: bound };
  }
  // A harness the noted one started (a helper of the same session) is the session; so is a command
  // under the noted harness itself. Only what stands below it, by parent links that hold: another
  // session's harness is never an ancestor of the noted one's command, nor of an orphan's.
  const inside =
    caller.pid !== undefined &&
    (caller.pid === bound || ancestorsOf(caller.rows, caller.start).includes(bound));
  return { verdict: inside || underBrokenShells(caller, row) ? 'bound' : 'other' };
}

// Throws when the command acts under a name bound to another session; otherwise notes what it
// found (the harness a declaration runs under, for noteDeclaringHarness).
export async function guardSession(input: Input): Promise<void> {
  const agent = input.agent;
  if (agent === undefined) return;
  let bound: Bound | undefined;
  let declares = false;
  let reading: Noted | undefined;
  let ended: { harness: number; acts: boolean; lastSign?: number } | undefined;
  try {
    const project = openProject(input.cwd);
    try {
      bound = boundOf(project, input, agent);
      if (bound === undefined) ended = endedOf(project, input, agent);
      declares = input.command === 'profile' && input.option('role') === 'assistant';
      // A read under the assistant's name: not refused, but not taken for its sign of life unless it
      // comes from its session.
      if (bound === undefined && !declares && assistantName(project.db) === agent) {
        reading = notedSession(project.db, agent);
      }
    } finally {
      project.db.close();
    }
  } catch {
    // No project here: the command says so itself.
    return undefined;
  }
  if (reading !== undefined && (await judge(reading, input)).verdict === 'other') {
    strangers.add(input);
  }
  // The session noted for the name ended: a new session takes the name over, but what the ended
  // one left running (the rest of the command line its wait was in) is no new session and no sign
  // of life (D-46af8a). It is told so, and does not forget the ended harness.
  if (ended !== undefined) {
    const caller = await callerOf();
    if (caller !== undefined && leftBy(caller, ended.harness, ended.lastSign)) {
      if (ended.acts) throw new OteaError('forbidden', sessionEnded(agent));
      strangers.add(input);
    }
  }
  if (bound !== undefined) {
    const { verdict, harness, orphan } = await judge(bound.noted, input);
    if (verdict === 'other') {
      throw new OteaError('forbidden', orphan ? sessionEnded(agent) : bound.refusal);
    }
    if (verdict === 'bound') verdicts.set(input, 'bound');
    if (verdict === 'gone' && harness !== undefined) {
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
    const caller = await callerOf();
    if (caller?.pid !== undefined && caller.pid !== process.pid) {
      declaring.set(input, { pid: caller.pid, known: caller.known, started: caller.started });
    }
  }
}

// The harness a declaration of the assistant role runs under, when the guard could read it.
type Declaring = { pid: number; known: boolean; started: number | undefined };
const declaring = new WeakMap<Input, Declaring>();

// Notes the harness of the assistant's declaration, inside the declaration's own transaction: the
// first session to note it for the name wins, and the others are refused with nothing of theirs
// kept (the transaction rolls back), like the sessions that wait together (presence.ts noteHarness).
export function noteDeclaringHarness(db: DatabaseSync, input: Input, agent: string): void {
  const harness = declaring.get(input);
  if (harness === undefined) return;
  if (!noteHarness(db, agent, harness.pid, undefined, harness.known, harness.started)) {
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
