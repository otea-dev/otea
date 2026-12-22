import { openProject, type Project } from '../app/project.ts';
import { OteaError } from '../core/errors.ts';
import { selectListenerProcesses } from '../store/queries.ts';
import type { Input } from './command.ts';
import { agentAbove, ancestorsOf, detachedFrom } from './owner.ts';
import { callerIn, readTable, type Unread, unreadHint } from './session-guard.ts';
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
//   - a command whose parent ended (a double fork, nohup, `start /b`): it stands under no harness,
//     so nothing above it can be named, and Otea cannot tell whose it is (detachedFrom, owner.ts).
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

// What a command is told whose parent ended: it was left running, started in the background or run
// through a wrapper that replaced itself, so Otea cannot tell a person's terminal from an agent's
// leftover. It says the person's, as the refusal above, and how to run it.
export function detachedRefusal(what: string, act?: string): string {
  if (act !== undefined)
    return `${what} ${act}: this command's parent process has ended (it runs detached), so Otea cannot tell whose it is. Run it directly in a terminal of your own`;
  return `${what} signs a browser in as the person, which is the person's: this command's parent process has ended (it runs detached: left running, started in the background, or through a wrapper script that replaced itself), so Otea cannot tell whose it is and an agent never gets it from Otea. Run it directly in a terminal of your own (otea open), or open the desk from the Otea desktop app`;
}

// What a command is told when the processes could not be read: Otea cannot tell a person's terminal
// from an agent's process, and does not guess.
export function unreadableRefusal(what: string, act: string | undefined, why: Unread = 'cannot') {
  const doing = act === undefined ? 'signs a browser in as the person' : act;
  return `${what} ${doing}, which is the person's, and Otea could not read the process table to tell whether an agent runs this command, so it did not do it. ${unreadHint(why)}`;
}

export async function personOnly(input: Input, what: string, act?: string): Promise<void> {
  if (input.agent !== undefined || input.channel === 'mcp') {
    throw new OteaError('forbidden', agentRefusal(what, act));
  }
  // Read twice, and refused when it stays unreadable: the caller sets its own environment, so it can
  // make the listing fail at will, and a table that was not read says nothing about who runs this.
  const { table, why } = await readTable(false);
  if (table === undefined) throw new OteaError('forbidden', unreadableRefusal(what, act, why));
  if (callerIn(table.rows, STARTED_BY, table.complete).known)
    throw new OteaError('forbidden', agentRefusal(what, act));
  // A command whose parent ended stands under no harness at all, so the checks below find nothing
  // to refuse: it is the way round them, and Otea cannot tell whose it is (docs/working-with-agents.md).
  if (detachedFrom(table.rows, STARTED_BY))
    throw new OteaError('forbidden', detachedRefusal(what, act));
  const further = agentAbove(table.rows, STARTED_BY);
  if (further === 'agent') throw new OteaError('forbidden', agentRefusal(what, act));
  if (further === 'unknown')
    throw new OteaError('forbidden', unreadableRefusal(what, act, 'cannot'));
  const above = new Set([STARTED_BY, ...ancestorsOf(table.rows, STARTED_BY)]);
  if (sessionAmong(input.cwd, above)) throw new OteaError('forbidden', agentRefusal(what, act));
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
