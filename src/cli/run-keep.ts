import { assistantName } from '../app/assistant.ts';
import { keepHeld, LISTEN_BEAT_MS, noteHarness, processAlive } from '../app/presence.ts';
import { type Env, openProject, type Project } from '../app/project.ts';
import { endedHarness, type Noted, notedSession, sameStart } from '../app/session-bound.ts';
import { activeLease } from '../core/lease.ts';
import { selectLeases, selectListenerProcesses } from '../store/queries.ts';
import type { Input } from './command.ts';
import { listProcesses, withoutTakenStarter, workerHarness } from './owner.ts';
import { callerIn, judgeCaller } from './session-guard.ts';
import { STARTED_BY } from './started-by.ts';

// `otea run` can wait for hours, and its command run as long, with the agent that asked making no
// otea call: what that agent holds would read as stuck and be another's to claim. While it lasts,
// Otea keeps what it keeps for a wait (presence.ts keepHeld), and only for the session noted for
// the name once the processes show this command runs under it.

// A command shorter than this lists no processes.
const FIRST_LOOK_MS = 5_000;
const LISTING_MS = 3_000;

const sameSession = (a: Noted, b: Noted): boolean =>
  a.kind === 'cli'
    ? b.kind === 'cli' && a.pid === b.pid && sameStart(a.started, b.started)
    : b.kind === 'mcp' && a.session === b.session && a.launcher === b.launcher;

// Starts looking; returns what stops it.
export function keepCaller(input: Input, env: Env, everyMs?: number): () => void {
  const me = input.agent;
  if (me === undefined) return () => {};
  const stop = new AbortController();
  let proven: Noted | undefined;
  let not = false;
  let timer: NodeJS.Timeout | undefined;

  const withProject = <T>(use: (project: Project) => T): T => {
    const project = openProject(input.cwd, env);
    try {
      return use(project);
    } finally {
      project.db.close();
    }
  };

  // The processes above this command, or nothing when they cannot be read.
  const listed = () => {
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(LISTING_MS)]);
    return input.listing ? input.listing(signal) : listProcesses(signal);
  };

  // Proves the session noted for the name is the caller's. With none noted and none ended, the
  // caller's is noted first, as its next heartbeat would.
  async function prove(): Promise<void> {
    let noted = withProject((project) => notedSession(project.db, me as string));
    const table = await listed();
    if (stop.signal.aborted || table === undefined) return;
    if (noted === undefined) {
      const harness = workerHarness(table, STARTED_BY);
      noted = withProject((project) => {
        const { db } = project;
        const known = selectListenerProcesses(db).get(me as string)?.harness ?? null;
        if (!harness || known !== null || endedHarness(db, me as string) !== undefined) return;
        if (assistantName(db) === me) return;
        noteHarness(db, me as string, harness.pid, undefined, harness.known, harness.started);
        return notedSession(db, me as string);
      });
      if (noted === undefined) return;
    }
    const caller = callerIn(
      withoutTakenStarter(table.rows, STARTED_BY),
      STARTED_BY,
      table.complete,
    );
    const { verdict } = judgeCaller(noted, caller, processAlive);
    if (verdict === 'bound') proven = noted;
    // A table that could not tell is read again at the next look.
    else if (verdict !== 'unchecked') not = true;
  }

  async function look(): Promise<void> {
    try {
      const holds = () =>
        withProject((project) => {
          const at = new Date().toISOString();
          return selectLeases(project.db).some(
            ({ lease }) => activeLease(lease, at)?.holder === me,
          );
        });
      if (not || !holds()) return;
      if (!proven) await prove();
      const session = proven;
      if (!session || stop.signal.aborted) return;
      withProject((project) => {
        // Ended, or another session has the name now: nothing of the old one is kept alive.
        const now = notedSession(project.db, me as string);
        if (now && sameSession(session, now)) keepHeld(project.db, me as string);
      });
    } catch {
      // No project here, or its file is busy: the next look tries again, and the command goes on.
    } finally {
      if (!stop.signal.aborted) schedule(everyMs ?? LISTEN_BEAT_MS);
    }
  }

  function schedule(ms: number): void {
    timer = setTimeout(() => void look(), ms);
    timer.unref();
  }

  schedule(everyMs ?? FIRST_LOOK_MS);
  return () => {
    stop.abort();
    clearTimeout(timer);
  };
}
