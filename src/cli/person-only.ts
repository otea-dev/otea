import { OteaError } from '../core/errors.ts';
import type { Input } from './command.ts';
import { agentSessionAmong } from './noted-sessions.ts';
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
//     between them or not, or is the session noted for an agent of any project on this computer;
//   - a command whose starter the programs above it do not show (whoRuns, owner.ts).
// A process table that cannot be read (after a second reading) refuses the command: it says nothing
// of who runs it. So does a runtime above it whose command line did not come, and a project's data
// that cannot be read to see its sessions.
//
// This is a guard against an agent signing in through Otea's own commands, not a wall: it tells who
// started a command by the programs above it, and a process of the same user can read that user's
// files (docs/security.md).
// `desk`: whether the desk can do the act too.
export function agentRefusal(what: string, act?: string, desk = true): string {
  if (act !== undefined)
    return `${what} ${act}: it is the person's, and an agent never does it. Ask the person to run it in a terminal of their own${desk ? ', or to do it from the desk' : ''}`;
  return `${what} signs a browser in as the person, which is the person's: an agent never gets it from Otea. Ask the person to run it in a terminal of their own (otea open), or to open the desk from the Otea desktop app`;
}

// What a command is told when Otea cannot place it. It says the person's, as the refusal above,
// and what to do. `app`: it is the server the desktop app starts, whose person reads this in the
// app's own dialog.
export function detachedRefusal(what: string, act?: string, app = false): string {
  const lost =
    "Otea cannot tell whose this command is (it may have been left running, started in the background or by a scheduled job), so it is not taken as the person's";
  // Processes started before a clock was set back read as younger than what they start afterwards,
  // and one a terminal stands on may live as long as the person's session.
  const still = 'if it is still refused, sign out of this computer and in again';
  if (app)
    return `${what} signs a browser in as the person, which is the person's. ${lost}. Quit the Otea app completely (from its icon or menu: closing the window may leave it running) and open it again; ${still}`;
  const clock = `If this computer's clock was just set back, quit the terminal, or the Otea app, completely and open it again; ${still}`;
  if (act !== undefined)
    return `${what} ${act}: ${lost}. Run it yourself in a terminal window, or in your system's own terminal. ${clock}`;
  return `${what} signs a browser in as the person, which is the person's. ${lost}. Run it yourself in a terminal window or in your system's own terminal, or open the desk from the Otea desktop app. ${clock}`;
}

// What a command is told when the processes could not be read: Otea cannot tell a person's terminal
// from an agent's process, and does not guess.
export function unreadableRefusal(what: string, act: string | undefined, why: Unread = 'cannot') {
  const doing = act === undefined ? 'signs a browser in as the person' : act;
  return `${what} ${doing}, which is the person's, and Otea could not read the process table to tell whether an agent runs this command, so it did not do it. ${unreadHint(why)}`;
}

// Whose the command is: `unreadable` when the processes could not be read (`why` says how).
// `without`: the project data the command goes on without when it cannot be read
// (noted-sessions.ts).
export async function whoAsks(
  input: Input,
  without?: (path: string) => boolean,
): Promise<{ who: Who | 'unreadable'; why?: Unread }> {
  if (input.agent !== undefined || input.channel === 'mcp') return { who: 'agent' };
  // Read twice, and refused when it stays unreadable: the caller sets its own environment, so it can
  // make the listing fail at will, and a table that was not read says nothing about who runs this.
  const { table, why } = await readTable(false, input.listing, true);
  if (table === undefined) return { who: 'unreadable', ...(why ? { why } : {}) };
  const who = whoRuns(table.rows, STARTED_BY, process.pid);
  if (who !== 'person') return { who };
  const above = new Set([STARTED_BY, ...ancestorsOf(table.rows, STARTED_BY)]);
  const rows = table.rows.filter((row) => above.has(row.pid));
  return { who: agentSessionAmong(input.cwd, rows, without) ? 'agent' : 'person' };
}

export async function personOnly(
  input: Input,
  what: string,
  act?: string,
  without?: (path: string) => boolean,
  desk = true,
): Promise<void> {
  const { who, why } = await whoAsks(input, without);
  if (who === 'person') return;
  const refusal =
    who === 'agent'
      ? agentRefusal(what, act, desk)
      : who === 'detached'
        ? detachedRefusal(what, act, input.option('served-by') === 'desktop')
        : unreadableRefusal(what, act, why);
  throw new OteaError('forbidden', refusal);
}
