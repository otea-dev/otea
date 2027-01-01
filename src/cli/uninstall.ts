import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, parse, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { runningIn } from '../app/accounts.ts';
import { removeAgentsMd } from '../app/agents.ts';
import { removeTree } from '../app/copy.ts';
import { listProjects } from '../app/home.ts';
import { databasePath, type Env, gitCommonDir, oteaDir } from '../app/project.ts';
import { agentsAtWork } from '../app/removal.ts';
import { reposInside } from '../app/repos.ts';
import { contains, pathKey } from '../core/path-key.ts';
import type { RegisteredProject } from '../store/registry.ts';
import { CommandFailure } from './command.ts';
import { goneText, inspectServer, stopServer, unresponsiveText } from './daemon.ts';
import { checkoutRoot } from './gitrepo.ts';
import { foreignGitHookRunsOtea, removeClaudeHook, removeGitHook } from './hooks.ts';
import { canBeRead } from './noted-sessions.ts';
import { readServeFile, SERVE_FILE } from './serve-file.ts';

// What `otea uninstall` did to one thing Otea put on the machine, or would do under --dry-run.
export type Step = {
  what: 'git-hook' | 'claude-hooks' | 'agents-md' | 'server' | 'data';
  path?: string;
  // Whether it changed (or would) something; false when there was nothing of Otea's there.
  changed: boolean;
  // Something of the person's that Otea left on purpose, and says so.
  kept?: true;
  // Something that went wrong and was reported; the rest of the work went on.
  failed?: true;
  // The server's file could not be read: whether one runs is not known.
  unread?: true;
  text: string;
};

const said = (dryRun: boolean, past: string, would: string) => (dryRun ? would : past);

// Every checkout whose files Otea writes: the one at cwd, and the main one when cwd is a linked
// worktree (each has its own AGENTS.md).
function checkouts(cwd: string): string[] {
  const top = checkoutRoot(cwd);
  if (top === undefined) return [];
  const common = gitCommonDir(cwd);
  const main = common === undefined ? undefined : dirname(common);
  const same = (a: string, b: string) =>
    process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  return main === undefined || same(main, top) ? [top] : [top, main];
}

export function inRepo(cwd: string): boolean {
  return checkoutRoot(cwd) !== undefined;
}

// What a repo gets back from otea init and otea connect: the pre-push hook, the Claude Code hooks
// an older Otea wrote, and the block in AGENTS.md. Only what carries Otea's mark goes; every other
// hook, rule and line of the file stays. A folder that is no repo (a project over several repos)
// has only the block.
function uninstallFolder(cwd: string, dryRun: boolean): Step[] {
  const steps: Step[] = [];
  const remove = (verb: string) => said(dryRun, `Removed ${verb}`, `Would remove ${verb}`);
  const repo = inRepo(cwd);

  if (repo) {
    steps.push(...uninstallGit(cwd, dryRun, remove));
  }
  const root = checkoutRoot(cwd) ?? resolve(cwd);
  let agents: ReturnType<typeof removeAgentsMd>;
  try {
    agents = removeAgentsMd(root, dryRun);
  } catch (error) {
    steps.push(failedStep('agents-md', join(root, 'AGENTS.md'), error));
    return steps;
  }
  if (agents.action === 'refused') {
    steps.push({
      what: 'agents-md',
      path: agents.path,
      changed: false,
      kept: true,
      text: `Left ${agents.path}: ${agents.reason}`,
    });
    return steps;
  }
  steps.push({
    what: 'agents-md',
    path: agents.path,
    changed: agents.action !== 'absent',
    text:
      agents.action === 'absent'
        ? `No Otea block in ${agents.path}`
        : agents.action === 'deleted'
          ? remove(`${agents.path}, which held only Otea's block`)
          : remove(`Otea's block from ${agents.path}`),
  });
  return steps;
}

function uninstallGit(cwd: string, dryRun: boolean, remove: (verb: string) => string): Step[] {
  const steps: Step[] = [];
  try {
    const hook = removeGitHook(cwd, dryRun);
    steps.push(
      hook.action === 'removed'
        ? {
            what: 'git-hook',
            path: hook.path,
            changed: true,
            text: remove(`the pre-push hook ${hook.path}`),
          }
        : {
            what: 'git-hook',
            path: hook.path,
            changed: false,
            text: `No Otea pre-push hook at ${hook.path}`,
          },
    );
  } catch (error) {
    if (!(error instanceof CommandFailure)) {
      steps.push(failedStep('git-hook', undefined, error));
    } else {
      steps.push(leftHook(cwd, error));
    }
  }

  try {
    const claude = removeClaudeHook(cwd, dryRun);
    steps.push({
      what: 'claude-hooks',
      path: claude.path,
      changed: claude.action === 'removed',
      text:
        claude.action === 'removed'
          ? remove(`the Otea hooks and allow rules in ${claude.path}`)
          : `No Otea hooks in ${claude.path}`,
    });
  } catch (error) {
    steps.push(
      error instanceof CommandFailure
        ? {
            what: 'claude-hooks',
            changed: false,
            kept: true,
            text: `Left it: ${error.message}`,
          }
        : failedStep('claude-hooks', undefined, error),
    );
  }
  return steps;
}

// What went wrong with one thing, told without stopping the rest.
function failedStep(what: Step['what'], path: string | undefined, error: unknown): Step {
  const reason = error instanceof Error ? error.message : String(error);
  return {
    what,
    ...(path === undefined ? {} : { path }),
    changed: false,
    failed: true,
    text: `Could not clean ${path ?? what}: ${reason}`,
  };
}

// A pre-push hook left as it is, and why.
function leftHook(cwd: string, error: CommandFailure): Step {
  const path = foreignGitHookRunsOtea(cwd);
  return {
    what: 'git-hook',
    changed: false,
    kept: true,
    text:
      path === undefined
        ? `Left the pre-push hook: ${error.message}`
        : `Left ${path}: it is another pre-push hook, with Otea's check in it; take those lines out yourself`,
  };
}

// The folders `otea uninstall` goes through: the repo at cwd with all its worktrees (each has its
// own AGENTS.md), then every folder the registry links to a project, a repo or a folder over
// several repos (and the repos and worktrees below it): the projects Otea was set up in. Each once.
// A registered folder that is gone is skipped, and said.
export function repoTargets(
  cwd: string,
  home: string,
  warn?: (message: string) => void,
): { targets: string[]; missing: string[] } {
  const seen = new Set<string>();
  const targets: string[] = [];
  const missing: string[] = [];
  const add = (path: string) => {
    const key = process.platform === 'win32' ? path.toLowerCase() : path;
    if (seen.has(key)) return;
    seen.add(key);
    targets.push(path);
  };
  const addRepo = (path: string) => {
    add(path);
    for (const tree of worktreesOf(path)) add(tree);
  };
  if (inRepo(cwd)) addRepo(checkoutRoot(cwd) ?? resolve(cwd));
  for (const { paths } of readRegistry(home, warn) ?? []) {
    for (const { path, kind } of paths) {
      if (!existsSync(path)) {
        missing.push(path);
        continue;
      }
      if (kind === 'repo') addRepo(path);
      else {
        add(resolve(path));
        for (const repo of reposInside(path)) addRepo(resolve(repo));
      }
    }
  }
  return { targets, missing: [...new Set(missing)] };
}

const REGISTRY_FILE = 'registry.db';

// The projects the registry in `home` links to folders, read without writing anything: not
// created when missing, not migrated, not switched to WAL. No projects when there is no registry,
// and nothing at all (undefined) when there is one that cannot be read. A registry no server holds
// open is read as the file it is (immutable), so no -wal or -shm file appears beside it; one a
// server has open is read through its WAL, whose files already exist.
function readRegistry(
  home: string,
  warn?: (message: string) => void,
): ReturnType<typeof listProjects> | undefined {
  const file = join(home, REGISTRY_FILE);
  if (!existsSync(file)) return [];
  const live = existsSync(`${file}-wal`);
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(live ? file : `${pathToFileURL(file).href}?immutable=1`, {
      readOnly: true,
    });
    return listProjects(db);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    warn?.(`could not read the registry in ${home} (${reason}); only this repo was checked`);
    return undefined;
  } finally {
    db?.close();
  }
}

// The checkouts of the repo at `path`, the main one and every linked worktree that still exists.
function worktreesOf(path: string): string[] {
  try {
    const listed = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: path,
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return listed
      .split(/\r?\n/)
      .filter((line) => line.startsWith('worktree '))
      .map((line) => resolve(line.slice('worktree '.length)))
      .filter((tree) => existsSync(tree));
  } catch {
    return [];
  }
}

export type RepoReport = { path: string; steps: Step[] };

// Takes Otea's files out of every folder repoTargets names. A shared file (the hooks of a repo's
// worktrees) is told once.
export function uninstallRepos(
  cwd: string,
  home: string,
  dryRun: boolean,
  warn?: (message: string) => void,
): { reports: RepoReport[]; missing: string[] } {
  const { targets, missing } = repoTargets(cwd, home, warn);
  const told = new Set<string>();
  const reports = targets.map((path) => {
    let done: Step[];
    try {
      done = uninstallFolder(path, dryRun);
    } catch (error) {
      // One folder's trouble (a file in use, an unreadable one) never stops the others.
      const reason = error instanceof Error ? error.message : String(error);
      return {
        path,
        steps: [
          {
            what: 'agents-md' as const,
            path,
            changed: false,
            failed: true as const,
            text: `Could not clean ${path}: ${reason}`,
          },
        ],
      };
    }
    const steps = done.filter((step) => {
      if (step.path === undefined) return true;
      const key = `${step.what}:${step.path.toLowerCase()}`;
      if (told.has(key)) return false;
      told.add(key);
      return true;
    });
    return { path, steps };
  });
  return { reports, missing };
}

// Ends this Otea home's server, as otea serve stop does: by its process id, once it is known to be
// this home's. Nothing running is no change. A server that cannot be ended is a failure, said in
// the step.
export async function uninstallServer(home: string, main: string, dryRun: boolean): Promise<Step> {
  const none: Step = { what: 'server', changed: false, text: 'No otea serve is running' };
  const record = join(home, SERVE_FILE);
  // A file that is there and cannot be read may be a live server's: never «none is running».
  if (readServeFile(home) === undefined && existsSync(record)) {
    return {
      what: 'server',
      changed: false,
      unread: true,
      ...(dryRun ? {} : { failed: true as const }),
      // A server writes that file in place, so a second run may well read it.
      text: `Could not read ${record}, so Otea cannot tell whether a server of this home is running. Run this again; if it says the same, quit the Otea app and stop every otea serve (restarting this computer does both), delete that file, which only notes the running server, and run this again`,
    };
  }
  try {
    if (dryRun) {
      const state = await inspectServer(home);
      if (state.kind === 'running') {
        const { pid, port } = state;
        return {
          what: 'server',
          changed: true,
          text: `Would stop otea serve (pid ${pid}, port ${port})`,
        };
      }
      if (state.kind === 'unresponsive') {
        return {
          what: 'server',
          changed: false,
          text: `${unresponsiveText(state)}; a real run would try to end it`,
        };
      }
      // A dry run changes nothing, not even the record of a server that ended.
      return none;
    }
    const result = await stopServer(home, main);
    if (!result) return none;
    if ('stale' in result) {
      return {
        what: 'server',
        changed: false,
        text: `No otea serve is running: removed the record of ${result.stale.pid}, which is no server of this Otea home`,
      };
    }
    if ('gone' in result) {
      return { what: 'server', changed: false, text: goneText(result.gone) };
    }
    const { pid, port } = result.stopped;
    return {
      what: 'server',
      changed: true,
      text: `Stopped otea serve (pid ${pid}, port ${port})`,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      what: 'server',
      changed: false,
      failed: true,
      text: `Could not stop otea serve: ${reason}`,
    };
  }
}

function userHome(): string | undefined {
  try {
    return realpathSync.native(homedir());
  } catch {
    return undefined;
  }
}

// The real path of a folder, or its resolved one when it does not exist.
const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
};

// Why `folder`, an Otea home about to be deleted, must not be: it is a filesystem root, the
// person's own home folder, or holds the folder the command runs in or their home folder. Real
// paths, compared in the form the file system compares them (case-insensitively where it is), and
// by containment, never by how the text starts. Nothing when it is safe to delete.
export function unsafeHome(
  folder: string,
  cwd: string,
  own: string | undefined,
  registered: readonly string[] = [],
): string | undefined {
  const at = real(folder);
  const key = (path: string) => pathKey(path, process.platform);
  const here = key(at);
  if (here === key(parse(at).root)) return 'a filesystem root';
  // Without the person's home folder there is no telling whether this holds it: refused.
  if (own === undefined) return 'a folder that may hold your home folder (it could not be found)';
  if (contains(here, key(own))) return 'or holds your home folder';
  if (contains(here, key(real(cwd)))) return 'or holds the folder you are in';
  const inside = registered.find((path) => contains(here, key(real(path))));
  if (inside !== undefined) return `or holds ${inside}, a folder registered to a project`;
  return undefined;
}

// What deleting the person's Otea data would remove: the Otea home (every project registered
// there, its boards and its history) when it holds a registry, and the .otea folder of a local
// project in the repo at cwd. Only for --purge-data. `home` is resolved against `cwd`. Refuses a
// folder that is more than Otea's home (unsafeHome), and deletes nothing then. `own` is where the
// person's home folder is, and fails closed when it cannot be found.
export function dataTargets(
  home: string,
  cwd: string,
  repoScope: boolean,
  own: () => string | undefined = userHome,
): string[] {
  const targets: string[] = [];
  const folder = resolve(cwd, home);
  // Accounts are data too, and there may be some before there is any project.
  if (existsSync(join(folder, REGISTRY_FILE)) || accountFolders(folder).length > 0) {
    const projects = readRegistry(folder);
    // A registry that cannot be read cannot say which folders are registered in it: refused.
    if (projects === undefined) {
      throw new CommandFailure(
        'forbidden',
        `${folder} holds a registry.db that cannot be read, so Otea cannot tell what is registered in it: nothing was deleted. If it is Otea's home, quit Otea first, check that the folder holds nothing else of yours, and delete the folder yourself`,
      );
    }
    const registered = projects.flatMap(({ paths }) => paths.map(({ path }) => path));
    const why = unsafeHome(folder, cwd, own(), registered);
    if (why !== undefined) {
      throw new CommandFailure(
        'forbidden',
        `${folder} holds Otea's registry but is also ${why}: nothing was deleted; point OTEA_HOME at a folder of its own`,
      );
    }
    targets.push(real(folder));
  }
  if (repoScope) {
    for (const root of checkouts(cwd)) {
      const local = oteaDir(root);
      if (existsSync(databasePath(local))) targets.push(local);
    }
  }
  return targets;
}

// The folders of the accounts added in an Otea home (app/accounts.ts); `machine.db` marks it as one.
function accountFolders(home: string): string[] {
  const dir = join(home, 'accounts');
  if (!existsSync(join(home, 'machine.db')) || !existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(dir, entry.name));
}

// The names of the accounts by their folder's, read without writing anything; a folder whose name
// cannot be read is told by its own.
function accountNames(home: string): Map<string, string> {
  const file = join(home, 'machine.db');
  let db: DatabaseSync | undefined;
  try {
    const live = existsSync(`${file}-wal`);
    db = new DatabaseSync(live ? file : `${pathToFileURL(file).href}?immutable=1`, {
      readOnly: true,
    });
    const rows = db.prepare('SELECT id, name FROM accounts').all() as {
      id: string;
      name: string;
    }[];
    return new Map(rows.map(({ id, name }) => [id, name]));
  } catch {
    return new Map();
  } finally {
    db?.close();
  }
}

// The accounts whose sign-ins go with `targets`, and those a program is running in.
export async function accountsIn(
  targets: readonly string[],
): Promise<{ names: string[]; running: string[] }> {
  const names: string[] = [];
  const running: string[] = [];
  for (const target of targets) {
    const folders = accountFolders(target);
    if (folders.length === 0) continue;
    const known = accountNames(target);
    for (const folder of folders) {
      const name = known.get(basename(folder)) ?? basename(folder);
      names.push(name);
      const pid = await runningIn(folder);
      if (pid !== undefined) running.push(`${name} (process ${pid})`);
    }
  }
  return { names, running };
}

// Takes the accounts out before the rest, their links as links: a clone links the person's own
// folders. A target whose accounts could not be taken out whole is left out, and said.
export async function removeAccountsData(
  targets: readonly string[],
): Promise<{ rest: string[]; failed: Step[] }> {
  const rest: string[] = [];
  const failed: Step[] = [];
  for (const target of targets) {
    try {
      if (accountFolders(target).length > 0) await removeTree(join(target, 'accounts'));
      rest.push(target);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      failed.push({
        what: 'data',
        path: target,
        changed: false,
        failed: true,
        text: `Could not delete the accounts in ${target}: ${reason} (is something still using them? close it, then run this again)`,
      });
    }
  }
  return { rest, failed };
}

// What the person is told goes with `targets`, beside their records: who is at work in the
// projects deleted, the projects whose agents could not be read (`unsure`: those among them whose
// data can be read, so agents may well be at work), and the folders of a local project that hold its
// items' copies of the code, committed or not.
export function atRisk(targets: readonly string[]): {
  agents: string[];
  unread: string[];
  unsure: string[];
  worktrees: string[];
} {
  const agents: string[] = [];
  const unread: string[] = [];
  const unsure: string[] = [];
  const worktrees: string[] = [];
  const look = (env: Env, project: RegisteredProject, root: string) => {
    const held = agentsAtWork(env, project, root);
    if (held === null) {
      unread.push(project.name);
      if (canBeRead(databasePath(project.dataDir))) unsure.push(project.name);
    }
    for (const { name, holding } of held ?? []) {
      agents.push(`${name} (${holding} ${holding === 1 ? 'item' : 'items'}) in ${project.name}`);
    }
  };
  for (const target of targets) {
    if (existsSync(join(target, REGISTRY_FILE)) || accountFolders(target).length > 0) {
      const env = { ...process.env, OTEA_HOME: target };
      for (const project of readRegistry(target) ?? []) {
        // A project whose data is elsewhere is not deleted with this folder.
        const data = pathKey(real(project.dataDir), process.platform);
        if (!contains(pathKey(target, process.platform), data)) continue;
        look(env, project, project.paths.find(({ missing }) => !missing)?.path ?? project.dataDir);
      }
    } else {
      const root = dirname(target);
      const name = basename(root);
      look(process.env, { id: name, name, storage: 'local', dataDir: target }, root);
      const copies = join(target, 'worktrees');
      if (existsSync(copies) && readdirSync(copies).length > 0) worktrees.push(copies);
    }
  }
  return { agents, unread, unsure, worktrees };
}

// Deletes what dataTargets named; one that cannot be (in use: EBUSY, EPERM) is reported and the
// rest goes on.
export function purgeData(targets: readonly string[], dryRun: boolean): Step[] {
  if (targets.length === 0) {
    return [{ what: 'data', changed: false, text: 'No Otea data to delete' }];
  }
  return targets.map((path): Step => {
    try {
      if (!dryRun) rmSync(path, { recursive: true, force: true, maxRetries: 5 });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        what: 'data',
        path,
        changed: false,
        failed: true,
        text: `Could not delete the Otea data in ${path}: ${reason} (is something still using it? close it, then run this again)`,
      };
    }
    return {
      what: 'data',
      path,
      changed: true,
      text: `${said(dryRun, 'Deleted', 'Would delete')} the Otea data in ${path}`,
    };
  });
}
