import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { withRegistry } from '../app/home.ts';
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

function databases(cwd: string): string[] {
  const env = process.env;
  const registered = withRegistry(env, (registry) =>
    selectRegisteredProjects(registry).map(({ dataDir }) => databasePath(dataDir)),
  );
  const served = existsSync(join(machineDir(env), 'machine.db'))
    ? withMachine(env, localProjects).map(({ root }) => databasePath(oteaDir(root)))
    : [];
  const here = [cwd, mainCheckout(cwd), env.OTEA_PROJECT && resolve(cwd, env.OTEA_PROJECT)];
  return [
    ...new Set([
      ...(registered ?? []),
      ...served,
      ...here.flatMap((each) => (each ? localDatabases(each) : [])),
    ]),
  ].filter((path) => existsSync(path));
}

// What to do about a data file that cannot be read.
function remedy(path: string): string {
  const id = withRegistry(process.env, (registry) =>
    selectRegisteredProjects(registry).find(({ dataDir }) => databasePath(dataDir) === path),
  )?.id;
  return id === undefined
    ? 'restore that file from a copy, or move its folder away'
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

export function canBeRead(path: string): boolean {
  try {
    readHarnesses(path);
    return true;
  } catch {
    return false;
  }
}

// The harnesses one project noted. A database that cannot be read stops the command, unless the
// command is one that goes on without it (`without`: the desktop app's own server, and deleting a
// project whose data cannot be read).
function harnessesIn(path: string, without: (path: string) => boolean) {
  try {
    return readHarnesses(path);
  } catch {
    if (without(path)) return [];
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
  return databases(cwd).some((path) =>
    harnessesIn(path, without).some(({ harness, harnessStarted }) => {
      const row = harness === null ? undefined : byPid.get(harness);
      if (row === undefined || isSystemProcess(row) || isTerminalProgram(row.name)) return false;
      // The id of a session that ended is handed out again.
      return harnessStarted === null || identityOf(row.started, harnessStarted) !== 'another';
    }),
  );
}
