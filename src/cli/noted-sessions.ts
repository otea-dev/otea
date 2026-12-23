import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { oteaHome, withRegistry } from '../app/home.ts';
import { localProjects, machineDir, withMachine } from '../app/machine.ts';
import { identityOf } from '../app/process-start.ts';
import { databasePath, oteaDir } from '../app/project.ts';
import { OteaError } from '../core/errors.ts';
import { selectListenerProcesses } from '../store/queries.ts';
import { selectRegisteredProjects } from '../store/registry.ts';
import { isSystemProcess, isTerminalProgram, type ProcessRow } from './owner.ts';

// The sessions each project noted for its agents, looked up across every project this computer
// knows: a command run under an agent's session from another project's folder is still that
// agent's. Nothing here runs a program.

// The main checkout of the worktree `folder` is in, read from its .git file; undefined otherwise.
function mainCheckout(folder: string): string | undefined {
  for (let dir = folder; ; dir = dirname(dir)) {
    try {
      const link = /^gitdir: (.+)$/m.exec(readFileSync(join(dir, '.git'), 'utf8'))?.[1];
      if (link === undefined) return undefined;
      const gitDir = resolve(dir, link.trim());
      const common = readFileSync(join(gitDir, 'commondir'), 'utf8').trim();
      return dirname(resolve(gitDir, common));
    } catch {
      // No .git here, or it is a folder: look above.
      if (existsSync(join(dir, '.git')) || dirname(dir) === dir) return undefined;
    }
  }
}

// The databases of the projects whose folder holds `start`, which the registry need not know (a
// project made with --local).
function localDatabases(start: string): string[] {
  const found: string[] = [];
  for (let dir = start; ; dir = dirname(dir)) {
    found.push(databasePath(oteaDir(dir)));
    if (dirname(dir) === dir) return found;
  }
}

// Whether a read failed because another process holds the file (SQLITE_BUSY, SQLITE_LOCKED): it may
// well be read a moment later, so no command goes on without it.
export function isBusy(error: unknown): boolean {
  const { errcode } = error as { errcode?: number };
  return errcode !== undefined && [5, 6].includes(errcode & 0xff);
}

// The projects one of this computer's two lists names. A list that cannot be read stops the command
// as a project's data does, unless the command goes on without that file and it is not just busy.
function listed(file: string, read: () => string[], without: (path: string) => boolean): string[] {
  try {
    return read();
  } catch (error) {
    if (!isBusy(error) && without(file)) return [];
    throw new OteaError(
      'forbidden',
      `Otea could not read ${file} to see whether an agent's session runs this command, so it did not do it: ${(error as Error).message}. Run it again; if that file is damaged, restore it from a copy`,
    );
  }
}

function databases(cwd: string, without: (path: string) => boolean): string[] {
  const env = process.env;
  const registered = listed(
    join(oteaHome(env), 'registry.db'),
    () =>
      withRegistry(env, (registry) =>
        selectRegisteredProjects(registry).map(({ dataDir }) => databasePath(dataDir)),
      ) ?? [],
    without,
  );
  const machine = join(machineDir(env), 'machine.db');
  const served = listed(
    machine,
    () =>
      existsSync(machine)
        ? withMachine(env, localProjects).map(({ root }) => databasePath(oteaDir(root)))
        : [],
    without,
  );
  const here = [cwd, mainCheckout(cwd), env.OTEA_PROJECT && resolve(cwd, env.OTEA_PROJECT)];
  return [
    ...new Set([
      ...registered,
      ...served,
      ...here.flatMap((each) => (each ? localDatabases(each) : [])),
    ]),
  ].filter((path) => existsSync(path));
}

// What to do about a data file that cannot be read.
function remedy(path: string): string {
  let id: string | undefined;
  try {
    id = withRegistry(process.env, (registry) =>
      selectRegisteredProjects(registry).find(({ dataDir }) => databasePath(dataDir) === path),
    )?.id;
  } catch {
    // The registry cannot be read either: nothing says which project it is.
  }
  return id === undefined
    ? 'restore that file from a copy'
    : `restore that file from a copy, or delete its project with otea projects delete ${id}`;
}

// The harnesses one database noted. One from before they were noted has none; throws when it is
// there and cannot be read.
function readHarnesses(path: string) {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
    return [...selectListenerProcesses(db).values()];
  } catch (error) {
    if (/no such (table|column)/.test((error as Error).message)) return [];
    throw error;
  } finally {
    db?.close();
  }
}

// False only for a file that cannot be read, never for one that is busy.
export function canBeRead(path: string): boolean {
  try {
    readHarnesses(path);
    return true;
  } catch (error) {
    return isBusy(error);
  }
}

// The harnesses one project noted. A database that cannot be read stops the command, unless the
// command is one that goes on without it (`without`: the desktop app's own server, and deleting a
// project whose data cannot be read).
function harnessesIn(path: string, without: (path: string) => boolean) {
  try {
    return readHarnesses(path);
  } catch (error) {
    if (!isBusy(error) && without(path)) return [];
    throw new OteaError(
      'forbidden',
      `Otea could not read a project's data (${path}) to see whether an agent's session runs this command, so it did not do it. Run it again; if that file is damaged, ${remedy(path)}`,
    );
  }
}

// Whether one of the programs above the command is the session noted for an agent. A terminal is
// not one: a person who once ran an agent's command by hand would be refused in that window. Nor is
// a process of the system's own, which an earlier Otea could note.
export function agentSessionAmong(
  cwd: string,
  above: readonly ProcessRow[],
  without: (path: string) => boolean = () => false,
): boolean {
  const byPid = new Map(above.map((row) => [row.pid, row]));
  return databases(cwd, without).some((path) =>
    harnessesIn(path, without).some(({ harness, harnessStarted }) => {
      const row = harness === null ? undefined : byPid.get(harness);
      if (row === undefined || isSystemProcess(row) || isTerminalProgram(row.name)) return false;
      // The id of a session that ended is handed out again.
      return harnessStarted === null || identityOf(row.started, harnessStarted) !== 'another';
    }),
  );
}
