import { openProject, type Project } from '../app/project.ts';
import { OteaError } from '../core/errors.ts';
import { selectListenerProcesses } from '../store/queries.ts';
import type { Input } from './command.ts';
import { ancestorsOf, type Who, whoRuns } from './owner.ts';
import { readTable, type Unread, unreadHint } from './session-guard.ts';
import { STARTED_BY } from './started-by.ts';

// A sign-in link or a pairing code signs a browser or a phone in AS THE PERSON, with every power the
// desk gives them: approving, dropping, landing. Handing one to an agent hands it the person's
// place (field study rc10, U8: `OTEA_AGENT=intruso otea open --no-open` printed one). So the
// commands that make one are the person's act, and Otea refuses them to:
//   - a name: --as, or OTEA_AGENT in the environment (whatever the name is);
//   - a command that runs under an agent's harness without giving a name: any process above it is a
//     harness Otea knows by name (Claude Code, Codex, ...), a script or a tool of the agent's own
//     between them or not, or is the session noted for an agent of this project. On a first run no
//     session is noted: only the processes say it;
//   - a command whose chain is lost: a parent ended above a shell or a script (a double fork, nohup,
//     `start /b`, a fork of Git Bash that nothing lists), so what stands above cannot be named, and
//     Otea cannot tell whose it is (whoRuns, owner.ts).
// What is left: a process an agent starts from outside its tree under a parent that lasts (WMI,
// Task Scheduler, cron, an ssh back to this computer) has a live chain like a terminal's.
// A process table that cannot be read (after a second reading) refuses the command: it says nothing
// of who runs it, and the caller can make the listing fail at will. So does a runtime above it whose
// command line did not come, and a project here that cannot be opened to see its sessions.
//
// What this stops is a process that asks Otea for the link. An agent that runs as the same user can
// still read the Otea home, or write the database: docs/security.md says so.
export function agentRefusal(what: string, act?: string): string {
  if (act !== undefined)
    return `${what} ${act}: it is the person's, and an agent never does it. Ask the person to run it in a terminal of their own, or to do it from the desk`;
  return `${what} signs a browser in as the person, which is the person's: an agent never gets it from Otea. Ask the person to run it in a terminal of their own (otea open), or to open the desk from the Otea desktop app`;
}

// What a command is told when a process above it has ended: it was left running, started in the
// background, or run from a script whose links are gone, so Otea cannot tell a person's terminal
// from an agent's leftover. It says the person's, as the refusal above, and how to run it.
export function detachedRefusal(what: string, act?: string): string {
  const lost =
    "Otea cannot tell whose this command is (a process above it has ended: it was left running, started in the background, or run from a script), so it is not taken as the person's";
  if (act !== undefined)
    return `${what} ${act}: ${lost}. Run the command directly in a terminal window`;
  return `${what} signs a browser in as the person, which is the person's. ${lost}. Run the command directly in a terminal window, or open the desk from the Otea desktop app`;
}

// What a command is told when the processes could not be read: Otea cannot tell a person's terminal
// from an agent's process, and does not guess.
export function unreadableRefusal(what: string, act: string | undefined, why: Unread = 'cannot') {
  const doing = act === undefined ? 'signs a browser in as the person' : act;
  return `${what} ${doing}, which is the person's, and Otea could not read the process table to tell whether an agent runs this command, so it did not do it. ${unreadHint(why)}`;
}

// Whose the command is: `unreadable` when the processes could not be read (`why` says how).
export async function whoAsks(input: Input): Promise<{ who: Who | 'unreadable'; why?: Unread }> {
  if (input.agent !== undefined || input.channel === 'mcp') return { who: 'agent' };
  // Read twice, and refused when it stays unreadable: the caller sets its own environment, so it can
  // make the listing fail at will, and a table that was not read says nothing about who runs this.
  const { table, why } = await readTable(false, input.listing, true);
  if (table === undefined) return { who: 'unreadable', ...(why ? { why } : {}) };
  const who = whoRuns(table.rows, STARTED_BY);
  if (who !== 'person') return { who };
  const above = new Set([STARTED_BY, ...ancestorsOf(table.rows, STARTED_BY)]);
  return { who: sessionAmong(input.cwd, above) ? 'agent' : 'person' };
}

export async function personOnly(input: Input, what: string, act?: string): Promise<void> {
  const { who, why } = await whoAsks(input);
  if (who === 'person') return;
  const refusal =
    who === 'agent'
      ? agentRefusal(what, act)
      : who === 'detached'
        ? detachedRefusal(what, act)
        : unreadableRefusal(what, act, why);
  throw new OteaError('forbidden', refusal);
}

// Whether one of the processes is the harness noted for an agent of the project here. Only «not
// found» (no project here, or its data is gone) says no session is noted: a project that is there
// and cannot be read stops the command.
function sessionAmong(cwd: string, processes: ReadonlySet<number>): boolean {
  let project: Project;
  try {
    project = openProject(cwd);
  } catch (error) {
    if (error instanceof OteaError && error.code === 'not_found') return false;
    throw error;
  }
  try {
    return [...selectListenerProcesses(project.db).values()].some(
      ({ harness }) => harness !== null && processes.has(harness),
    );
  } finally {
    project.db.close();
  }
}
