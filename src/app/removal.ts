import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hasOteaGitHook } from '../cli/hooks.ts';
import { listBoards } from '../store/boards.ts';
import type { RegisteredProject } from '../store/registry.ts';
import { listDevices } from './devices.ts';
import { listProjects, withRegistry } from './home.ts';
import { listItems } from './items.ts';
import { openMachine } from './machine.ts';
import { listAgents } from './presence.ts';
import { databasePath, type Env, openRegistered } from './project.ts';
import { reposInside } from './repos.ts';
import type { Facts } from './trash.ts';

// What a person is told before a project is deleted, every number read from the project itself and
// never written to it: the database is opened read-only (never migrated), and what only the app's own
// reading can tell (the items, which are open, the agents at work) is read from a copy of it in a
// temporary folder. A project whose database cannot be read (broken, newer, files missing) is the one
// that most needs deleting: each number that cannot be read is null, said as not known, and the rest goes on.

function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

const count = (db: DatabaseSync, table: string): number =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

// Files and bytes of everything the project keeps besides its database: evidence and what was
// attached to the conversation and to notes. A link inside the folder is counted as the link it is,
// never followed.
function attached(dataDir: string): { files: number; bytes: number } {
  const database = databasePath(dataDir);
  const keep = new Set([database, `${database}-wal`, `${database}-shm`]);
  const walk = (dir: string): { files: number; bytes: number } =>
    readdirSync(dir, { withFileTypes: true }).reduce(
      (sum, entry) => {
        const path = join(dir, entry.name);
        if (keep.has(path) || entry.isSymbolicLink()) return sum;
        if (entry.isDirectory()) {
          const inner = walk(path);
          return { files: sum.files + inner.files, bytes: sum.bytes + inner.bytes };
        }
        return { files: sum.files + 1, bytes: sum.bytes + statSync(path).size };
      },
      { files: 0, bytes: 0 },
    );
  return walk(dataDir);
}

type Read = Pick<Facts, 'items' | 'open' | 'agents'>;

// The app's own reading of the project, on a copy made with VACUUM INTO from a read-only connection.
function fromCopy(env: Env, project: RegisteredProject, root: string): Read | null {
  const work = mkdtempSync(join(tmpdir(), 'otea-facts-'));
  try {
    const source = new DatabaseSync(databasePath(project.dataDir), { readOnly: true });
    try {
      source.exec(`VACUUM INTO '${join(work, 'otea.db').replaceAll("'", "''")}'`);
    } finally {
      source.close();
    }
    const presets = join(project.dataDir, 'presets');
    if (existsSync(presets)) cpSync(presets, join(work, 'presets'), { recursive: true });
    const opened = openRegistered({ ...project, dataDir: work }, root, env);
    try {
      const items = listItems(opened);
      return {
        items: items.length,
        open: items.filter((item) => item.turn !== 'none').length,
        agents: listAgents(opened.db)
          .filter((agent) => agent.holding.length > 0)
          .map((agent) => ({ name: agent.name, holding: agent.holding.length })),
      };
    } finally {
      opened.db.close();
    }
  } catch {
    return null;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function devicesCount(env: Env): number {
  const machine = openMachine(env);
  try {
    return listDevices(machine).length;
  } finally {
    machine.close();
  }
}

export function factsOf(env: Env, project: RegisteredProject): Facts {
  const paths =
    attempt(() => withRegistry(env, listProjects)?.find((each) => each.id === project.id)?.paths) ??
    [];
  const folders = paths
    .filter(({ missing }) => !missing)
    .flatMap(({ path, kind }) =>
      kind === 'repo' ? [path] : (attempt(() => reposInside(path)) ?? []),
    );
  const hooks = [...new Set(folders)].filter(
    (folder) => attempt(() => hasOteaGitHook(folder)) ?? false,
  );
  const root = paths.find(({ missing }) => !missing)?.path ?? paths[0]?.path ?? project.dataDir;
  const files = attempt(() => attached(project.dataDir));
  const database = databasePath(project.dataDir);
  const raw = attempt(() => new DatabaseSync(database, { readOnly: true }));
  let messages: number | null = null;
  let notes: number | null = null;
  let boards: number | null = null;
  if (raw) {
    try {
      messages = attempt(() => count(raw, 'conversation_messages'));
      notes = attempt(() => count(raw, 'bandeja_entries'));
      boards = attempt(() => listBoards(raw, { archived: true }).length);
    } finally {
      raw.close();
    }
  }
  const read = raw ? fromCopy(env, project, root) : null;
  return {
    items: read?.items ?? null,
    open: read?.open ?? null,
    messages,
    notes,
    files: files?.files ?? null,
    bytes: files?.bytes ?? null,
    boards,
    agents: read?.agents ?? null,
    phones: attempt(() => devicesCount(env)),
    hooks,
  };
}
