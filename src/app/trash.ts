import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { uptime as osUptime } from 'node:os';
import { join, relative, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { OteaError } from '../core/errors.ts';
import { pathKey } from '../core/path-key.ts';
import { standingOf } from '../core/standing.ts';
import { deleteLocalProject } from '../store/machine.ts';
import {
  type AgentHome,
  deleteRegisteredProject,
  insertProjectPath,
  insertRegisteredProject,
  type ProjectPath,
  type RegisteredProject,
  selectAgentHome,
  selectAgentHomesOf,
  selectProjectPaths,
  selectRegisteredProject,
  selectRegisteredProjects,
  upsertAgentHome,
} from '../store/registry.ts';
import { forgetDirectChoice } from './assistant-consent.ts';
import { openRegistry, oteaHome, withRegistry } from './home.ts';
import { withMachine } from './machine.ts';
import type { Env } from './project.ts';

// What deleting a project does to the disk, and nothing else.
//
// THE RULE: the registry decides. A project that is registered is live, and nothing here ever moves,
// renames or removes the data of a live project, whatever a manifest on disk says. A look at the trash
// checks the registry in the same immediate transaction as the move it makes (the registry's write
// lock is the one lock between processes), so two processes that look, delete or restore at once do
// it one after the other, and a manifest that outlived its delete or its restore is taken away, never
// obeyed. When in doubt, the data is kept.
//
// The states a folder can be in, and the one reading of each (what a look does with it):
//   registered, no manifest            live, as ever.
//   registered, a manifest             a delete that did not finish, or a restore that did not clean up:
//                                      the manifest goes; the data, never.
//   not registered, kept, data in data/<id>      a delete whose move did not happen (held, or a crash):
//                                      it is moved into trash/<id>/data.
//   not registered, kept, data in trash/<id>/data   kept: counts its days.
//   not registered, kept, data in both            kept as it is: both folders stay, and it is said where.
//   not registered, purging            the person chose to delete it (or its days ran out): the data,
//                                      wherever it is, is renamed to trash/<id>/doomed-N and then removed;
//                                      the manifest goes last. Repeated from any point.
//   not registered, no manifest, data in data/<id>   not ours: never touched.
//
// The folders this touches are the ones of one id inside the Otea home: an id that is not an id, a
// folder that is a link, one that resolves outside the home or a registry row that points elsewhere is
// refused (ownFolder). A link inside a project's own folder is removed as a link, never followed
// (purgeTree). Nothing is ever copied: a rename between two disks cannot happen here (the home, data/
// and trash/ are never links, so they are one file system), and one that failed anyway is a folder
// held, which waits. The repository, its files and its git hooks are never here.

export const KEEP_DAYS = 30;
const DAY_MS = 86_400_000;
const KEEP_MS = KEEP_DAYS * DAY_MS;
// A kept project is purged at 31 counted days while every surface says 30: what is counted can be a
// day off the wall clock's own span (the skew of a moment), and a project is never purged early for it.
const PURGE_MS = KEEP_MS + DAY_MS;
// A look adds the time since the last one to the days a kept project has lived, at most one day, and
// only once a minute has passed.
const LOOK_EVERY_MS = 60_000;

// A project id: a slug and a suffix, lowercase letters, digits and single dashes.
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// What the numbers say before a project goes, read from the project itself (app/removal.ts). A number
// that could not be read is null, and is said not to be known, never as zero.
export type Facts = {
  items: number | null;
  open: number | null;
  messages: number | null;
  notes: number | null;
  files: number | null;
  bytes: number | null;
  boards: number | null;
  // The agents that hold work there now, with the items each holds.
  agents: { name: string; holding: number }[] | null;
  // The paired phones, which lose it with the rest of the computer's projects they see there.
  phones: number | null;
  // The folders of the project whose git hooks are Otea's: it never takes them out.
  hooks: string[];
};

// A test makes the process end at a named step, to look at what a crash leaves.
export function crashPoint(step: string): void {
  if (process.env.OTEA_TRASH_CRASH === step) process.exit(97);
}

// A test makes the process wait at a named step, so another process can act in the gap.
export function pausePoint(step: string): void {
  if (process.env.OTEA_TRASH_PAUSE !== step) return;
  if (process.env.OTEA_TRASH_PAUSE_FILE) writeFileSync(process.env.OTEA_TRASH_PAUSE_FILE, step);
  const nap = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  // The other process says it is there by a file, however slow the machine is; with none, a moment.
  const go = process.env.OTEA_TRASH_PAUSE_GO;
  if (go === undefined) nap(1500);
  else for (let i = 0; i < 1000 && !existsSync(go); i++) nap(20);
}

// How long a look waits for the registry's lock: a moment, never the 5 s a delete or a restore may wait.
const lookPatience = () => Number(process.env.OTEA_LOOK_PATIENCE_MS) || 300;

// The machine's own rows that name the project (a local project served from its folder).
function forgetInMachine(env: Env, id: string): void {
  if (!existsSync(join(homeOf(env), 'machine.db'))) return;
  withMachine(env, (machine) => {
    deleteLocalProject(machine, id);
    // A project restored asks the person again how its assistant is connected.
    forgetDirectChoice(machine, id);
  });
}

export type Manifest = {
  version: 2;
  id: string;
  name: string;
  storage: 'common';
  paths: ProjectPath[];
  agentHomes: AgentHome[];
  facts: Facts;
  deletedAt: string;
  // The time of day-counting: the days a kept project has lived are the time between looks, each at
  // most one day (a clock that jumps, or a computer that was off, counts one day), never a date.
  lived: number;
  lastSeen: number;
  // The computer's uptime, in seconds, at the last look: a clock that swings cannot count more than this.
  lastUptime: number;
  // 'kept': it can come back. 'purging': deleted for good (the person chose it, or its days ran out).
  state: 'kept' | 'purging';
};

const homeOf = (env: Env) => oteaHome(env);
const trashRoot = (env: Env) => join(homeOf(env), 'trash');

export function assertId(id: string): void {
  if (!ID.test(id) || id.length > 120) {
    throw new OteaError('invalid_id', `"${id}" is not a project id`);
  }
}

const sameFolder = (a: string, b: string) =>
  pathKey(resolve(a), process.platform) === pathKey(resolve(b), process.platform);

const isLink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

// The folder of one project inside `<home>/<base>`, once it is certain that it is that one: the id is
// an id, no step of the way is a link, and the real folder is the one the id names.
export function ownFolder(env: Env, base: 'data' | 'trash' | 'accounts', id: string): string {
  assertId(id);
  const home = homeOf(env);
  const parent = join(home, base);
  const folder = join(parent, id);
  for (const step of [home, parent, folder]) {
    if (isLink(step)) {
      throw new OteaError('forbidden', `${step} is a link: Otea never deletes through one`);
    }
  }
  if (existsSync(folder)) {
    const real = realpathSync.native(folder);
    const realParent = realpathSync.native(parent);
    const inside = relative(realParent, real);
    if (inside !== id && !sameFolder(real, join(realParent, id))) {
      throw new OteaError('forbidden', `${folder} is not inside ${parent}`);
    }
  }
  return folder;
}

const trashDirOf = (env: Env, id: string) => ownFolder(env, 'trash', id);
const manifestFile = (env: Env, id: string) => join(trashDirOf(env, id), 'manifest.json');

function writeManifest(env: Env, manifest: Manifest): void {
  const file = manifestFile(env, manifest.id);
  mkdirSync(join(file, '..'), { recursive: true });
  const part = `${file}.part`;
  // The bytes are on the disk before the name is: a power cut leaves the old manifest or the new, never half of one.
  const fd = openSync(part, 'w');
  try {
    writeSync(fd, `${JSON.stringify(manifest, null, 2)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(part, file);
}

function readManifest(env: Env, id: string): Manifest | undefined {
  try {
    const manifest = JSON.parse(readFileSync(manifestFile(env, id), 'utf8')) as Manifest;
    return manifest.version === 2 && manifest.id === id ? manifest : undefined;
  } catch {
    return undefined;
  }
}

// What the trash holds, by name. A folder with no readable manifest is none of ours and stays.
export function trashed(env: Env): Manifest[] {
  const root = trashRoot(env);
  if (!existsSync(root) || isLink(root)) return [];
  const found: Manifest[] = [];
  for (const entry of readdirSync(root)) {
    if (!ID.test(entry)) continue;
    const manifest = readManifest(env, entry);
    if (manifest) found.push(manifest);
  }
  return found.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

// Runs `use` holding the registry's write lock: what it checks of the registry stays true while it
// moves a folder, and no other process registers, deletes or restores meanwhile.
export function withRegistryLock<T>(env: Env, use: (registry: DatabaseSync) => T): T {
  return locked(env, use);
}

function locked<T>(env: Env, use: (registry: DatabaseSync) => T, patience?: number): T {
  const registry = openRegistry(env);
  try {
    if (patience !== undefined) registry.exec(`PRAGMA busy_timeout = ${patience}`);
    registry.exec('BEGIN IMMEDIATE');
    try {
      const result = use(registry);
      registry.exec('COMMIT');
      return result;
    } catch (error) {
      if (registry.isTransaction) registry.exec('ROLLBACK');
      throw error;
    }
  } finally {
    registry.close();
  }
}

export const registered = (registry: DatabaseSync, id: string) =>
  selectRegisteredProject(registry, id) !== undefined;

// Whether the trash holds a folder for this id (a kept project, or what is left of one).
export const inTrash = (env: Env, id: string) => exists(trashDirOf(env, id));

// Removes a folder and what is in it, never following a link: a link (a junction on Windows) is
// removed as a link, and what it points at is left as it is. Throws while something holds a file.
export function purgeTree(dir: string): void {
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(dir);
  } catch {
    return;
  }
  if (stat.isSymbolicLink()) {
    removeLink(dir);
    return;
  }
  if (!stat.isDirectory()) {
    unlinkSync(dir);
    return;
  }
  for (const entry of readdirSync(dir)) purgeTree(join(dir, entry));
  rmdirSync(dir);
}

function removeLink(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // a directory link (a junction) goes with rmdir, which removes the link and not its target
    rmdirSync(path);
  }
}

// Whether a folder is in a state a look may leave to its holder: it exists and cannot be moved now.
const exists = (path: string) => existsSync(path) || isLink(path);

export type Kept = {
  id: string;
  name: string;
  deletedAt: string;
  // At least this many whole days are left (0: less than a day): the days a kept project lives are
  // counted as lived, never read off a date.
  daysLeft: number;
  paths: { path: string; kind: 'folder' | 'repo'; missing: boolean }[];
  facts: Facts;
  // Its folder has not moved into the trash yet: another program holds it, and it moves when that lets go.
  folderHeld: boolean;
  // Where the data is, said when two folders hold it.
  conflict?: { home: string; trash: string };
  // A project with this id is registered and a parked copy of an older one stays: both are kept.
  alsoLive?: boolean;
  // Neither folder holds its data: there is nothing to bring back.
  dataMissing?: boolean;
  // A folder of the trash with data and no manifest Otea can read: kept as it is, and said.
  unreadable?: boolean;
  // Deleted for good, its folder still to go: listed as that until it is gone.
  finishing?: boolean;
  // The folder of the trash is a link (never followed): told apart from a folder with no readable manifest.
  linked?: boolean;
  // It can come back, as far as the manifest goes: the flags above say when it cannot (standingOf).
  kept: boolean;
};

// Whole days that are left: «at least N», so the minutes of a day that is not over are not a day.
export function daysLeft(lived: number): number {
  return Math.max(0, Math.min(KEEP_DAYS, Math.floor((KEEP_MS - lived) / DAY_MS)));
}

const NO_FACTS: Facts = {
  items: null,
  open: null,
  messages: null,
  notes: null,
  files: null,
  bytes: null,
  boards: null,
  agents: null,
  phones: null,
  hooks: [],
};

// A folder of the trash that holds something and has no manifest Otea can read (a power cut, a manifest
// from another version): it is never silent, and never touched.
function unreadableFolders(env: Env): string[] {
  const root = trashRoot(env);
  if (!existsSync(root) || isLink(root)) return [];
  return readdirSync(root).filter((entry) => {
    if (!ID.test(entry) || readManifest(env, entry)) return false;
    try {
      return readdirSync(join(root, entry)).some((name) => name !== 'manifest.json.part');
    } catch {
      return false;
    }
  });
}

// An entry for a folder of the trash Otea cannot read (a link on the way, a manifest it does not
// understand): listed as such, with the two folders it names, never touched. No path of it is resolved.
function strayEntry(env: Env, id: string, name = id): Kept {
  const home = join(homeOf(env), 'data', id);
  const trash = join(trashRoot(env), id);
  return {
    id,
    name,
    deletedAt: '',
    daysLeft: 0,
    paths: [],
    facts: NO_FACTS,
    folderHeld: false,
    unreadable: true,
    kept: false,
    ...(isLink(home) || isLink(trash) ? { linked: true } : {}),
    conflict: { home, trash },
  };
}

// One manifest, as every surface reads it: where its data is now, by looking, and the flags
// `standingOf` (src/core/standing.ts) turns into what may be said of it.
function entryOf(env: Env, each: Manifest, live: ReadonlySet<string>): Kept {
  try {
    const home = ownFolder(env, 'data', each.id);
    const parked = join(trashDirOf(env, each.id), 'data');
    const atHome = exists(home);
    const atTrash = exists(parked);
    const base = {
      id: each.id,
      name: each.name,
      deletedAt: each.deletedAt,
      paths: each.paths.map(({ path, kind }) => ({ path, kind, missing: !existsSync(path) })),
      facts: each.facts,
    };
    // Deleted for good and its folder still to go (another program holds it): listed as that, so a
    // folder that never goes is seen.
    if (each.state === 'purging') {
      const left =
        atHome ||
        atTrash ||
        readdirSync(trashDirOf(env, each.id)).some((name) => name.startsWith('doomed-'));
      return { ...base, daysLeft: 0, folderHeld: left, finishing: true, kept: false };
    }
    return {
      ...base,
      kept: true,
      daysLeft: daysLeft(each.lived),
      folderHeld: atHome && !atTrash,
      ...(atHome && atTrash ? { conflict: { home, trash: parked } } : {}),
      ...(live.has(each.id) ? { alsoLive: true, conflict: { home, trash: parked } } : {}),
      ...(!atHome && !atTrash ? { dataMissing: true } : {}),
    };
  } catch {
    return strayEntry(env, each.id, each.name);
  }
}

export function keptProjects(env: Env): Kept[] {
  const live = new Set(
    (withRegistry(env, (registry) => selectRegisteredProjects(registry).map((each) => each.id)) ??
      []) as string[],
  );
  const listed = trashed(env).map((each) => entryOf(env, each, live));
  const seen = new Set(listed.map((each) => each.id));
  const stray = unreadableFolders(env)
    .filter((id) => !seen.has(id))
    .map((id) => strayEntry(env, id));
  return [...listed, ...stray];
}

// Counts the days a kept project lived. Forward: the time since the last look, at most one day, and
// within one boot never more than the computer's own uptime says went by (so a clock that jumps or
// swings counts what really passed); after a reboot only the day's cap bounds it (a computer that is
// off every night must still count its days). Backward: a clock found behind the last look is taken off
// what was counted, whole and never under 0, so what is counted never passes the wall clock's own span
// and only the skew of the moment is left (hence PURGE_MS). Written at most once a minute.
// While two folders hold the data (frozen) no day runs, and what was counted is never past a week
// before the end (FROZEN_KEEPS): the person who removes the stray folder as Otea advises finds the real
// data kept for at least a week more, never purged by the very next look.
const FROZEN_KEEPS = KEEP_MS - 8 * DAY_MS;
function counted(
  env: Env,
  manifest: Manifest,
  now: number,
  uptime: number,
  frozen = false,
): Manifest {
  if (frozen) {
    const lived = Math.min(manifest.lived, FROZEN_KEEPS);
    if (lived === manifest.lived && Math.abs(now - manifest.lastSeen) < LOOK_EVERY_MS)
      return manifest;
    const next = { ...manifest, lived, lastSeen: now, lastUptime: uptime };
    writeManifest(env, next);
    return next;
  }
  const wall = now - manifest.lastSeen;
  if (wall >= 0 && wall < LOOK_EVERY_MS) return manifest;
  const span = livedSince(manifest.lastSeen, manifest.lastUptime, now, uptime);
  const next = {
    ...manifest,
    lived: Math.max(0, manifest.lived + span),
    lastSeen: now,
    lastUptime: uptime,
  };
  writeManifest(env, next);
  return next;
}

// What the time since the last look counts for, by the rules above (the project trash and the freed
// files of app/disk.ts count by them): nothing within a minute, a negative span for a clock found
// behind, else what passed, at most a day and within one boot never more than the uptime says.
export function livedSince(
  lastSeen: number,
  lastUptime: number,
  now: number,
  uptime: number,
): number {
  const wall = now - lastSeen;
  if (wall < 0) return wall;
  if (wall < LOOK_EVERY_MS) return 0;
  const real = uptime >= lastUptime ? (uptime - lastUptime) * 1000 : Infinity;
  return Math.min(wall, real, DAY_MS);
}

// Where the data of an id is now, by looking, never by what a manifest says.
function placesOf(env: Env, id: string) {
  const home = ownFolder(env, 'data', id);
  const parked = join(trashDirOf(env, id), 'data');
  return { home, parked, atHome: exists(home), atTrash: exists(parked) };
}

// Parks the data of a kept project that is not registered, with the registry checked in the move's own
// lock. True when it is in the trash (or there is nothing at home to move).
function park(env: Env, id: string, patience?: number): boolean {
  return locked(
    env,
    (registry) => {
      if (registered(registry, id)) return true;
      const manifest = readManifest(env, id);
      if (manifest?.state !== 'kept') return true;
      const { home, parked, atHome, atTrash } = placesOf(env, id);
      if (!atHome || atTrash) return !atHome;
      try {
        renameSync(home, parked);
      } catch {
        return false;
      }
      crashPoint('delete:park');
      return true;
    },
    patience,
  );
}

// Renames the data, wherever it is, out of every path a project could be read from (inside the lock).
function doom(env: Env, id: string): string {
  const dir = trashDirOf(env, id);
  const { home, parked, atHome, atTrash } = placesOf(env, id);
  let n = 0;
  for (const source of [atHome ? home : undefined, atTrash ? parked : undefined]) {
    if (source === undefined) continue;
    n += 1;
    try {
      renameSync(source, join(dir, `doomed-${Date.now()}-${n}`));
    } catch {
      // held: it stays where it is, and the next look tries again
    }
  }
  return dir;
}

// Deletes for good what the person (or the days) chose, and only a manifest that is already marked
// `purging`: the data is renamed out of reach under the lock, removed outside it, and the lock is
// taken again to check, before the manifest goes, that nothing came back meanwhile. True when nothing is left.
function purge(env: Env, id: string, patience?: number): boolean {
  const dir = locked(
    env,
    (registry) => {
      if (registered(registry, id)) return undefined;
      if (readManifest(env, id)?.state !== 'purging') return undefined;
      crashPoint('purge:marked');
      const doomed = doom(env, id);
      crashPoint('purge:doomed');
      return doomed;
    },
    patience,
  );
  if (dir === undefined) return false;
  try {
    for (const entry of readdirSync(dir)) {
      if (entry.startsWith('doomed-')) purgeTree(join(dir, entry));
    }
    crashPoint('purge:gone');
    pausePoint('purge:before-final');
    return locked(
      env,
      (registry) => {
        if (registered(registry, id)) return false;
        const manifest = readManifest(env, id);
        if (manifest && manifest.state !== 'purging') return false;
        const { atHome, atTrash } = placesOf(env, id);
        if (atHome || atTrash) return false;
        purgeTree(dir);
        return true;
      },
      patience,
    );
  } catch {
    return false;
  }
}

// A manifest of a project that is registered again is no more than a leftover: it goes, unless a
// parked copy of the data is still there, in which case both stay and `keptProjects` says so.
function liveLeftover(env: Env, id: string): void {
  const dir = trashDirOf(env, id);
  if (exists(join(dir, 'data'))) return;
  rmSync(manifestFile(env, id), { force: true });
  rmSync(`${manifestFile(env, id)}.part`, { force: true });
  try {
    rmdirSync(dir);
  } catch {
    // it holds something else: it stays
  }
}

// A kept project looked at a moment ago, whose data is parked and whose days are not over: nothing to
// do, and no lock taken. This read only ever decides to skip, never to write.
function quiet(env: Env, id: string, now: number): boolean {
  const manifest = readManifest(env, id);
  if (manifest?.state !== 'kept' || manifest.lived >= PURGE_MS) return false;
  const since = now - manifest.lastSeen;
  if (since < 0 || since >= LOOK_EVERY_MS) return false;
  const { atHome, atTrash } = placesOf(env, id);
  return !atHome && atTrash;
}

type Act = 'none' | 'park' | 'purge';

// What a look does with each id the trash holds (see the table at the top). Reading, counting, the
// expiry and the `purging` mark are one step under the registry's lock.
function lookAt(
  env: Env,
  id: string,
  { now, uptime, mayPurge }: { now: number; uptime: number; mayPurge: boolean },
): void {
  if (quiet(env, id, now)) return;
  const act = locked(
    env,
    (registry): Act => {
      if (registered(registry, id)) {
        liveLeftover(env, id);
        return 'none';
      }
      let manifest = readManifest(env, id);
      if (!manifest) return 'none';
      if (manifest.state === 'kept') {
        const both = placesOf(env, id);
        manifest = counted(env, manifest, now, uptime, both.atHome && both.atTrash);
        // Two folders holding the data: no day ran, so nothing is purged and both stay.
        if (manifest.lived >= PURGE_MS && mayPurge && !(both.atHome && both.atTrash)) {
          manifest = { ...manifest, state: 'purging' };
          writeManifest(env, manifest);
        }
      }
      if (manifest.state === 'purging') return mayPurge ? 'purge' : 'none';
      return 'park';
    },
    lookPatience(),
  );
  if (act === 'park') {
    pausePoint('look:before-park');
    park(env, id, lookPatience());
  } else if (act === 'purge') {
    pausePoint('look:before-purge');
    purge(env, id, lookPatience());
  }
}

// What any process that looks at the projects does on the way: finishes what an earlier delete left (a
// folder that was held, a crash), takes away the manifests that outlived their project and counts the
// days of the kept ones. `mayPurge` is the person's desk server, or a command of the person's: a read
// an agent can run never deletes anything. A look does not wait for the registry's lock longer than a
// moment: a busy registry is looked at again next time.
export function tidyTrash(
  env: Env,
  now = new Date(),
  {
    mayPurge = false,
    uptime = () => osUptime(),
  }: { mayPurge?: boolean; uptime?: () => number } = {},
): void {
  const root = trashRoot(env);
  if (!existsSync(root) || isLink(root)) return;
  for (const entry of readdirSync(root)) {
    if (!ID.test(entry)) continue;
    try {
      lookAt(env, entry, { now: now.getTime(), uptime: uptime(), mayPurge });
    } catch (error) {
      // A busy registry ends this look: the next one starts again, and no project waits its turn for
      // the same lock. Any other trouble with one folder leaves it as it is, told by the next look.
      if (isBusy(error)) return;
    }
  }
}

// The registry's write lock stayed taken by another process.
export const isBusy = (error: unknown) =>
  /database is locked|SQLITE_BUSY/i.test(error instanceof Error ? error.message : String(error));

// Whether the registry's lock cannot be had within a moment: the desk says so at once, with nothing done.
export function registryBusy(env: Env, patienceMs = 1500): boolean {
  try {
    locked(env, () => undefined, patienceMs);
    return false;
  } catch (error) {
    if (isBusy(error)) return true;
    throw error;
  }
}

export type RemovalMode = 'keep' | 'now';

export type Removal = {
  id: string;
  name: string;
  // 'kept': it can come back (`held`: its folder moves into the trash when the program that holds it
  // lets go). 'deleted': gone. 'finishing': deleted, its folder still to go.
  status: 'kept' | 'deleted' | 'finishing';
  held: boolean;
  // There was no data folder: nothing was kept, and there is nothing to bring back.
  nothingKept?: true;
  // Two folders hold its data (the one at home and one already in the trash): both stay, and it says where.
  conflict?: { home: string; trash: string };
};

// The one place a project is deleted. `release` lets go of whatever this process holds of it (the
// server closes the project's database) and runs after the checks, before anything is moved. From the
// moment the project is out of the registry nothing is a failure any more: what is left of its folder
// is told as still to go.
export function removeProject(
  env: Env,
  ref: string,
  options: {
    mode: RemovalMode;
    facts: (project: RegisteredProject) => Facts;
    release?: (id: string) => void;
    now?: Date;
  },
): Removal {
  const now = (options.now ?? new Date()).getTime();
  const registry = openRegistry(env);
  let project: RegisteredProject;
  try {
    project = findRegistered(registry, ref);
  } finally {
    registry.close();
  }
  if (project.storage !== 'common') {
    throw new OteaError(
      'forbidden',
      `${project.name} keeps its data in the .otea folder of its own folder, which Otea never deletes; run otea migrate --to common first, or remove that folder yourself`,
    );
  }
  const own = ownFolder(env, 'data', project.id);
  if (!sameFolder(project.dataDir, own)) {
    throw new OteaError(
      'forbidden',
      `The data of ${project.name} is at ${project.dataDir}, not in this Otea home: Otea does not delete it`,
    );
  }
  trashDirOf(env, project.id);
  const facts = options.facts(project);
  options.release?.(project.id);
  let keeps = options.mode === 'keep';
  // The manifest and the registry's delete are one step under the registry's lock: a look cannot see
  // the manifest of a project that is still registered, and a crash before the commit leaves a live
  // project with a manifest that the next look takes away.
  locked(env, (locked_) => {
    if (!registered(locked_, project.id)) {
      throw new OteaError('not_found', `${project.name} is not a registered project any more`);
    }
    // With no data folder anywhere there is nothing to keep, and it is not said to be kept.
    const found = placesOf(env, project.id);
    // Deleting for good a live project must not destroy an older kept copy parked under the same id.
    if (options.mode === 'now' && found.atTrash) {
      throw new OteaError(
        'already_exists',
        `An older kept copy of the data of ${project.name} is parked in ${found.parked}, beside its live data in ${found.home}. Deleting for good would destroy it without a word: Otea keeps both; remove the one that is not wanted, by hand, and delete again`,
      );
    }
    keeps = keeps && (found.atHome || found.atTrash);
    writeManifest(env, {
      version: 2,
      id: project.id,
      name: project.name,
      storage: 'common',
      paths: selectProjectPaths(locked_).filter(({ projectId }) => projectId === project.id),
      agentHomes: selectAgentHomesOf(locked_, project.id),
      facts,
      deletedAt: new Date(now).toISOString(),
      lived: 0,
      lastSeen: now,
      lastUptime: osUptime(),
      state: keeps ? 'kept' : 'purging',
    });
    crashPoint('delete:manifest');
    deleteRegisteredProject(locked_, project.id);
  });
  crashPoint('delete:registry');
  try {
    forgetInMachine(env, project.id);
    if (keeps) park(env, project.id);
    else purge(env, project.id);
  } catch {
    // out of the registry already: what is left of its folder is still to go
  }
  return outcome(env, project, keeps, options.mode === 'keep');
}

function outcome(env: Env, project: RegisteredProject, kept: boolean, asked: boolean): Removal {
  const base = { id: project.id, name: project.name };
  try {
    const { home, parked, atHome, atTrash } = placesOf(env, project.id);
    if (kept) {
      if (atHome && atTrash) {
        return { ...base, status: 'kept', held: false, conflict: { home, trash: parked } };
      }
      return { ...base, status: 'kept', held: atHome };
    }
    const left = exists(trashDirOf(env, project.id));
    const status = left || atHome ? 'finishing' : 'deleted';
    return { ...base, status, held: false, ...(asked ? { nothingKept: true as const } : {}) };
  } catch {
    return { ...base, status: kept ? 'kept' : 'finishing', held: kept };
  }
}

function findRegistered(registry: DatabaseSync, ref: string): RegisteredProject {
  const all = selectRegisteredProjects(registry);
  const byId = all.find((each) => each.id === ref);
  if (byId) return byId;
  const named = all.filter((each) => each.name === ref);
  if (named.length === 1 && named[0]) return named[0];
  if (named.length > 1) {
    throw new OteaError(
      'invalid_name',
      `Several projects are named "${ref}" (${named.map((each) => each.id).join(', ')}); use its id`,
    );
  }
  throw new OteaError('not_found', `No registered project "${ref}"; run otea projects list`);
}

// A kept project deleted for good before its days are over (or one that is still being finished).
export function purgeKept(env: Env, ref: string): Removal {
  const manifest = findKept(env, ref);
  locked(env, (registry) => {
    if (registered(registry, manifest.id)) {
      throw new OteaError('already_exists', `${manifest.name} is a project again`);
    }
    const fresh = readManifest(env, manifest.id);
    if (fresh?.state !== 'kept') {
      throw new OteaError('not_found', `${manifest.name} is not kept any more`);
    }
    writeManifest(env, { ...fresh, state: 'purging' });
  });
  pausePoint('purge-kept:marked');
  // From here it is deleted: what cannot be finished now (a lock that stays busy, a folder that is
  // held) is told as still to go, never as a failure, for the next look finishes it.
  let gone = false;
  try {
    gone = purge(env, manifest.id);
  } catch {
    gone = false;
  }
  return {
    id: manifest.id,
    name: manifest.name,
    status: gone ? 'deleted' : 'finishing',
    held: false,
  };
}

export const keptRef = (env: Env, ref: string) => findKept(env, ref);

function findKept(env: Env, ref: string): Manifest {
  const all = trashed(env);
  const byId = all.find((each) => each.id === ref);
  const named = all.filter((each) => each.name === ref);
  const found = byId ?? (named.length === 1 ? named[0] : undefined);
  if (named.length > 1 && !byId) {
    throw new OteaError(
      'invalid_name',
      `Several kept projects are named "${ref}" (${named.map(({ id }) => id).join(', ')}); use its id`,
    );
  }
  if (found?.state !== 'kept') {
    throw new OteaError('not_found', `No kept project "${ref}"; run otea projects list`);
  }
  return found;
}

export type Relinked = {
  path: string;
  // linked; its folder is gone (linked all the same, relink it when it comes back); another project
  // has the folder now (not linked).
  result: 'linked' | 'gone' | 'taken';
  // The project that has it now.
  takenBy?: string;
};

export type Restored = {
  id: string;
  name: string;
  paths: Relinked[];
  // The ids of other projects that have the name this one came back with: they are told apart by id.
  sameName: string[];
};

// Brings a kept project back: its data folder wherever it is, its row, its folder links and the agents'
// homes it had (the ones another project took since stay with it). It can be repeated from any point:
// the data is adopted where it stands, and a restore that stopped halfway just goes on. A folder that
// is gone is linked again all the same and said; one another project links now is not. The name it
// had is the name it comes back with; another project that has it is said, and they differ by id.
export function restoreProject(env: Env, ref: string): Restored {
  const manifest = findKept(env, ref);
  const outcomeOf = locked(env, (registry): Restored => {
    if (registered(registry, manifest.id)) {
      const there = placesOf(env, manifest.id);
      throw new OteaError(
        'already_exists',
        there.atTrash
          ? `A project with the id ${manifest.id} is registered, and an older copy of its data is parked in ${there.parked}: Otea keeps both and restores nothing over a live project`
          : `${manifest.name} (${manifest.id}) is already a project`,
      );
    }
    const fresh = readManifest(env, manifest.id);
    if (fresh?.state !== 'kept') {
      throw new OteaError('not_found', `${manifest.name} is not kept any more`);
    }
    const { home, parked, atHome, atTrash } = placesOf(env, manifest.id);
    if (atHome && atTrash) {
      throw new OteaError(
        'already_exists',
        `Two folders hold the data of ${manifest.name}: ${home} and ${parked}. Otea keeps both and puts neither over the other: look at them, remove the one that is not the project's, and restore again`,
      );
    }
    if (!atHome && !atTrash) {
      throw new OteaError(
        'not_found',
        `Nothing of ${manifest.name} is left to bring back: its data folder is in neither ${home} nor ${parked}. It can only be deleted now`,
      );
    }
    if (atTrash) {
      try {
        mkdirSync(join(home, '..'), { recursive: true });
        renameSync(parked, home);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        throw new OteaError(
          'in_use',
          code === 'EPERM' || code === 'EBUSY' || code === 'EACCES'
            ? `Another program holds the data of ${manifest.name} (${parked}); try again in a moment`
            : `The data of ${manifest.name} could not be moved from ${parked} to ${home}: ${(error as Error).message}`,
        );
      }
    }
    crashPoint('restore:moved');
    insertRegisteredProject(registry, {
      id: manifest.id,
      name: manifest.name,
      storage: 'common',
      dataDir: home,
    });
    const paths: Relinked[] = [];
    const taken = new Map(selectProjectPaths(registry).map((each) => [each.pathKey, each]));
    for (const old of manifest.paths) {
      const holder = taken.get(old.pathKey);
      if (holder) {
        const other = selectRegisteredProject(registry, holder.projectId)?.name ?? holder.projectId;
        paths.push({ path: old.path, result: 'taken', takenBy: other });
        continue;
      }
      insertProjectPath(registry, { ...old, projectId: manifest.id });
      taken.set(old.pathKey, old);
      paths.push({ path: old.path, result: existsSync(old.path) ? 'linked' : 'gone' });
    }
    for (const agent of manifest.agentHomes) {
      if (!selectAgentHome(registry, agent.name)) upsertAgentHome(registry, agent);
    }
    const sameName = selectRegisteredProjects(registry)
      .filter((each) => each.name === manifest.name && each.id !== manifest.id)
      .map((each) => each.id);
    return { id: manifest.id, name: manifest.name, paths, sameName };
  });
  crashPoint('restore:registered');
  // The project is live now: its manifest goes (and a look would take it away all the same).
  try {
    rmSync(manifestFile(env, manifest.id), { force: true });
    rmdirSync(trashDirOf(env, manifest.id));
  } catch {
    // left over: the next look takes away what is no more than a manifest of a live project
  }
  return outcomeOf;
}

// The kept project whose folders hold `path`, for the message an agent gets in a folder whose project
// was deleted: it says what happened and who can undo it, and never offers to make it again.
export function deletedAt(env: Env, path: string): Manifest | undefined {
  const key = pathKey(resolve(path), process.platform);
  return trashed(env).find((each) =>
    each.paths.some(
      (linked) => key === linked.pathKey || key.startsWith(`${linked.pathKey.replace(/\/$/, '')}/`),
    ),
  );
}

export function deletedMessage(env: Env, manifest: Manifest): string {
  const day = manifest.deletedAt.slice(0, 10);
  const entry = entryOf(env, manifest, new Set());
  const standing = standingOf(entry);
  const how = {
    kept: `It is kept for ${leftWords(entry.daysLeft)}; the person brings it back with otea projects restore ${manifest.id}`,
    finishing: 'It was deleted for good, and its folder is still to go',
    nothing: 'Nothing of it is kept',
    blocked:
      'It is kept, but two folders hold its data (or its folder cannot be read), so it cannot be brought back by itself: the person looks at it with otea projects list',
  }[standing.kind];
  return `The project ${manifest.name} (${manifest.id}) was deleted on ${day}. ${how}. Stop and tell the person: do not run otea init to make it again`;
}

// «at least 5 more days», or «less than a day» when the last day is not over.
export function leftWords(days: number): string {
  return days === 0 ? 'less than a day more' : `at least ${days} more day${days === 1 ? '' : 's'}`;
}

// The parked copy of an older kept project under this id, when there is one (a live project's delete
// would meet it): its folder, else none.
export function parkedCopyOf(env: Env, id: string): string | null {
  const parked = join(trashDirOf(env, id), 'data');
  return exists(parked) ? parked : null;
}

// What the trash holds for an id: a kept project, one deleted for good with its folder still to go, or
// nothing Otea can read.
export function trashStateOf(env: Env, id: string): 'kept' | 'purging' | 'unknown' | 'none' {
  if (!inTrash(env, id)) return 'none';
  return readManifest(env, id)?.state ?? 'unknown';
}
