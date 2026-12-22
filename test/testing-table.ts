import type { ProcessLister, ProcessRow } from '../src/cli/owner.ts';
import { STARTED_BY } from '../src/cli/started-by.ts';

// The processes above a command as a test says them: the person-only check (person-only.ts) reads
// this table instead of the machine's, so what a test gets does not depend on who runs the suite
// (an agent does, often). `top` ends at the process that runs the command's shell. No test tool is
// imported here: testing-main.ts loads it in a process of its own.
const above =
  (...top: ProcessRow[]): ProcessLister =>
  async () => ({
    rows: [
      ...top,
      { pid: STARTED_BY, parent: top.at(-1)?.pid ?? 0, name: 'zsh' },
      { pid: process.pid, parent: STARTED_BY, name: 'node', command: 'node otea.mjs' },
    ],
    complete: true,
  });
// The processes as ending one reads them, for a test to change while it waits: who is under an id and
// when it started. What it was asked to end is noted in `signals` and ends nothing.
export function processesOf(...rows: ProcessRow[]) {
  const table = new Map(rows.map((row) => [row.pid, row]));
  const signals: string[] = [];
  return {
    table,
    signals,
    alive: (pid: number) => table.has(pid),
    startOf: async (pid: number) => table.get(pid)?.started,
    signal: (pid: number, signal?: NodeJS.Signals) => {
      signals.push(`${signal ?? 'SIGTERM'} ${pid}`);
    },
  };
}
// Ids no real process has here, so they never meet this process's or its parent's.
const INIT = { pid: 1, parent: 0, name: 'launchd' };
export const personsTerminal = above(INIT, { pid: 2_000_000_001, parent: 1, name: 'Terminal' });
export const agentsShell = above(INIT, { pid: 2_000_000_002, parent: 1, name: 'claude' });
