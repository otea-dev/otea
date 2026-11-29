import { openProject } from '../app/project.ts';
import { OteaError } from '../core/errors.ts';
import { selectListenerProcesses } from '../store/queries.ts';
import type { Input } from './command.ts';
import { ancestorsOf, listProcesses } from './owner.ts';
import { callerIn, readMsOf } from './session-guard.ts';
import { STARTED_BY } from './started-by.ts';

// A sign-in link or a pairing code signs a browser or a phone in AS THE PERSON, with every power the
// desk gives them: approving, dropping, landing. Handing one to an agent hands it the person's
// place (field study rc10, U8: `OTEA_AGENT=intruso otea open --no-open` printed one). So the
// commands that make one are the person's act, and Otea refuses them to:
//   - a name: --as, or OTEA_AGENT in the environment (whatever the name is);
//   - a command that runs under an agent's harness without giving a name: the nearest harness above
//     its shells is one Otea knows by name (Claude Code, Codex, ...), or it is the session noted for
//     an agent of this project, however far up (a `node -e` that runs otea still stands below it).
// A process table that cannot be read in time leaves the command alone, as everywhere in the guard.
//
// What this stops is a process that asks Otea for the link. An agent that runs as the same user can
// still read the Otea home, or write the database: docs/security.md says so.
export function agentRefusal(what: string): string {
  return `${what} signs a browser in as the person, which is the person's: an agent never gets it from Otea. Ask the person to run it in a terminal of their own (otea open), or to open the desk from the Otea desktop app`;
}

export async function personOnly(input: Input, what: string): Promise<void> {
  if (input.agent !== undefined || input.channel === 'mcp') {
    throw new OteaError('forbidden', agentRefusal(what));
  }
  const table = await listProcesses(AbortSignal.timeout(readMsOf()));
  if (table === undefined) return;
  if (callerIn(table.rows, STARTED_BY, table.complete).known)
    throw new OteaError('forbidden', agentRefusal(what));
  const above = new Set([STARTED_BY, ...ancestorsOf(table.rows, STARTED_BY)]);
  if (await sessionAmong(input.cwd, above)) throw new OteaError('forbidden', agentRefusal(what));
}

// Whether one of the processes is the harness noted for an agent of the project here.
async function sessionAmong(cwd: string, processes: ReadonlySet<number>): Promise<boolean> {
  try {
    const project = openProject(cwd);
    try {
      for (const { harness } of selectListenerProcesses(project.db).values()) {
        if (harness !== null && processes.has(harness)) return true;
      }
    } finally {
      project.db.close();
    }
  } catch {
    // No project here: no session is noted to stand under.
  }
  return false;
}
