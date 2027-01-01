import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  type Stats,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { removeTree, samePlace } from '../app/copy.ts';
import { processAlive } from '../app/presence.ts';
import { processStartAsync } from '../app/process-start.ts';
import { type LockEnv, takeRepoLock } from '../app/repo-lock.ts';
import { mergeFiles, type Side } from './merge.ts';
import {
  asJson,
  HALF,
  halfOf,
  isHalfOf,
  objectIn,
  type ReadFile,
  readWhole,
  removeWhole,
  writeWhole,
} from './whole.ts';

// A second account of Claude Code: a clone of the first one's configuration folder that stays equal to
// it in both directions (docs/specs/2026-12-31-harness-accounts.md, «What a clone is»). Its own files
// (the credential, `.claude.json`, every file not named here) are never read, linked or copied; the
// MCP servers come from the caller (`claudeServers`, mcp.ts, reads their one key).

export type Paths = {
  // The person's own configuration folder.
  first: string;
  // The account's folder, `<Otea home>/accounts/<id>`: the clone is `claude` in it.
  account: string;
};

export const cloneOf = (paths: Paths): string => join(paths.account, 'claude');

// The program's MCP servers of one configuration folder. Both are given: how the program is run, and
// how its servers are read, are the caller's.
export type Mcp = {
  // The person's own (user scope) servers by name, and when they were last written. Undefined when
  // the folder has no record of them at all. It must throw when the record cannot be read whole.
  list(
    folder: string,
  ): Promise<{ servers: Record<string, unknown>; writtenMs: number } | undefined>;
  // Runs the program with these arguments over that folder. `input` goes to its stdin (a definition
  // may hold a token: it is never an argument). Claude Code refuses it when its environment says it
  // runs inside a session of its own (`CLAUDECODE`), so the environment given to it must not.
  run(folder: string, args: string[], input?: string): Promise<void>;
};

export type Deps = {
  mcp: Mcp;
  lock?: LockEnv;
  // Whether a program runs in the account now, or its process id: asked before a removal, under the
  // lock, so one that starts later finds its sync refused.
  inUse?: () => Promise<boolean | number | undefined>;
  // What goes once the clone is removed, still under the lock.
  gone?: () => Promise<void>;
  // Asked by a creation once it holds the lock: false when a removal took the account meanwhile.
  wanted?: () => boolean;
  // Asked once the files are brought together and before the program is run for the servers: why
  // nothing of it may run in the account.
  check?: () => string | undefined;
};

export type Problem = {
  item: string;
  message: string;
  // False: said, and no reason not to start (an edited CLAUDE.md is left as it is).
  fails: boolean;
};

export type Synced = {
  // False: nothing may be started with this clone.
  ok: boolean;
  problems: Problem[];
  // What was written, linked, moved or removed, as `side:item`.
  changed: string[];
  // What both sides had changed to different things; the value that lost is in the backups.
  conflicts: string[];
  // It did not run: another one holds the first folder, and asking again later may do.
  again?: boolean;
  // Why the servers were not brought together: `check` said the program may not run here.
  refused?: string;
};

const SIDES = ['first', 'clone'] as const;
const MERGED = ['settings.json', 'settings.local.json', 'keybindings.json'];
const TEXT = 'CLAUDE.md';
// The folders that are each account's own; every other one is shared.
const OWN = new Set([
  'sessions',
  'cache',
  'state',
  'backups',
  'daemon',
  'statsig',
  'telemetry',
  // Never a shared one: the name of the credential and of the program's own record.
  '.credentials.json',
  '.claude.json',
]);
const isOwn = (name: string) => OWN.has(name.toLowerCase());

const STATE = 'sync.json';
// How many backups of each file of each side are kept.
const KEPT = 20;
// How long after it is found missing a merged file is looked for again.
const GONE_MS = 250;
// The names the program takes for a server.
const NAME = /^(?!__proto__$)[A-Za-z0-9_-]+$/;

type Value = Record<string, unknown>;
type Values = { first?: Value | undefined; clone?: Value | undefined };
// A file being written on both sides: what it is to hold and what each side held before, so a sync
// that ends half way is settled by the next one, whatever is edited in between.
type Journal = {
  merged?: Value | undefined;
  held: Values;
  done: Side[];
  // The file written aside for one side: while it is named and not there, that side was written.
  half?: { side: Side; path: string };
};
// A server being changed: the program has no replace, so a kill between its two commands would leave
// it absent, which must never read as removed by the person. `removed`: the first command returned.
type Pending = {
  folder: Side;
  name: string;
  definition?: unknown;
  before?: unknown;
  removed?: boolean;
};
type State = {
  first: string;
  // The merged content of each file after the last sync: the last common copy.
  files: Record<string, Value>;
  writing?: Record<string, Journal>;
  // What each side showed of each server after the last sync (the program may rewrite what it is
  // given, so the two need not be equal).
  servers: Record<string, { first?: unknown; clone?: unknown }>;
  pending?: Pending;
  // The line written in the clone's CLAUDE.md, and the one before it.
  lines?: string[];
  removing?: boolean;
  // A sync has run to its end: before that, the addition is not finished.
  synced?: boolean;
};

type Run = {
  paths: Paths;
  clone: string;
  // Whose the temporary files and notes of this account in the shared places are.
  tag: string;
  mcp: Mcp;
  // Whether the lock is still this process's own.
  held: () => boolean;
  state: State;
  problems: Problem[];
  changed: string[];
  conflicts: string[];
};

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'error';

const fail = (run: Run, item: string, message: string) =>
  run.problems.push({ item, message, fails: true });

const note = (run: Run, item: string, message: string) =>
  run.problems.push({ item, message, fails: false });

const entryOf = (path: string): Stats | undefined =>
  lstatSync(path, { throwIfNoEntry: false }) ?? undefined;

const folderOf = (run: Run, side: Side) => (side === 'first' ? run.paths.first : run.clone);

const other = (side: Side): Side => (side === 'first' ? 'clone' : 'first');

const random = () => randomBytes(6).toString('hex');

// Asked before every write: without the lock another process may be writing the same.
function still(run: Run): void {
  if (!run.held()) throw Object.assign(new Error('the lock was lost'), { code: 'lock-lost' });
}

function readState(account: string): State | undefined | 'bad' {
  const read = readWhole(join(account, STATE));
  if (read.kind === 'none') return undefined;
  const value = read.kind === 'file' ? objectIn(read.bytes) : undefined;
  return typeof value?.first === 'string' ? (value as unknown as State) : 'bad';
}

function saveState(account: string, state: State): void {
  const path = join(account, STATE);
  if (!writeWhole(path, asJson(state), readWhole(path))) throw new Error(`${path} changed`);
}

function save(run: Run): void {
  still(run);
  saveState(run.paths.account, run.state);
}

// What is about to be overwritten or taken out, kept where only the person reads it.
function keep(run: Run, side: Side, name: string, bytes: Buffer | string): void {
  still(run);
  const dir = join(run.paths.account, 'backups');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-');
  const end = `-${side}-${name.replaceAll(/[^A-Za-z0-9._-]/g, '_')}`;
  const file = `${stamp}-${randomBytes(3).toString('hex')}${end}`;
  writeFileSync(join(dir, file), bytes, { flag: 'wx', mode: 0o600, flush: true });
  const same = readdirSync(dir)
    .filter((each) => each.endsWith(end))
    .sort();
  for (const old of same.slice(0, -KEPT)) unlinkSync(join(dir, old));
}

// ---- Folders -------------------------------------------------------------------------------------

type FirstIs = 'folder' | 'file' | 'none' | 'nothing' | 'unknown';

// `nothing`: a link of the first folder to a place that is not there.
function firstIs(path: string): FirstIs {
  try {
    return statSync(path).isDirectory() ? 'folder' : 'file';
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') return 'unknown';
    return entryOf(path) ? 'nothing' : 'none';
  }
}

// Whether the link at `path` names `target`, there or not.
function linksTo(path: string, target: string): boolean {
  const named = readlinkSync(path).replace(/^\\\\\?\\/, '');
  return samePlace(resolve(dirname(path), named), target);
}

const link = (target: string, path: string) =>
  symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');

const isEmpty = (folder: string) => readdirSync(folder).length === 0;

// Whether everything in `folder` is in the folder `within`, the same: nothing is lost with it.
function contained(folder: string, within: string): boolean {
  if (firstIs(within) !== 'folder') return false;
  return readdirSync(folder, { withFileTypes: true }).every((entry) => {
    const [a, b] = [join(folder, entry.name), join(within, entry.name)];
    const there = entryOf(b);
    if (entry.isSymbolicLink())
      return !!there?.isSymbolicLink() && readlinkSync(a) === readlinkSync(b);
    if (entry.isDirectory()) return !!there?.isDirectory() && contained(a, b);
    return entry.isFile() && !!there?.isFile() && readFileSync(a).equals(readFileSync(b));
  });
}

// Copies a folder, its links as links.
function copyAll(from: string, to: string): void {
  mkdirSync(to, { mode: 0o700 });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const [a, b] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isSymbolicLink()) {
      const kind = firstIs(a) === 'folder' ? 'junction' : 'file';
      symlinkSync(readlinkSync(a), b, process.platform === 'win32' ? kind : undefined);
    } else if (entry.isDirectory()) copyAll(a, b);
    else if (entry.isFile()) copyFileSync(a, b, constants.COPYFILE_EXCL);
    else throw Object.assign(new Error('not a file or a folder'), { code: 'not-a-file' });
  }
  // Last, so a folder that nobody may write in is filled first; and not cut by the umask.
  chmodSync(to, statSync(from).mode & 0o7777);
}

// Puts a link where a folder is that the first one holds whole. It is renamed aside first: what is
// written into it meanwhile is kept there, and said by the next sync.
async function replaceWithLink(run: Run, source: string, path: string): Promise<void> {
  still(run);
  const aside = `${path}.${random()}.otea-tmp`;
  renameSync(path, aside);
  link(source, path);
  if (contained(aside, source)) await removeTree(aside);
}

// Moves a folder made in the clone to the first one, and links it. Across two drives it is copied
// aside, renamed into its place, and only then taken from the clone.
async function share(run: Run, path: string, source: string): Promise<void> {
  still(run);
  try {
    renameSync(path, source);
  } catch (error) {
    if (codeOf(error) !== 'EXDEV') throw error;
    const copy = halfOf(source, run.tag);
    copyAll(path, copy);
    still(run);
    renameSync(copy, source);
    return replaceWithLink(run, source, path);
  }
  link(source, path);
}

// The names that are folders, or links, in either side and are no account's own.
function folderNames(paths: Paths, clone: string): string[] {
  const names = new Set<string>();
  for (const root of [paths.first, clone])
    for (const entry of readdirSync(root, { withFileTypes: true }))
      if (entry.isDirectory() || entry.isSymbolicLink()) names.add(entry.name);
  return [...names]
    .filter((name) => !isOwn(name) && !MERGED.includes(name) && name !== TEXT && !HALF.test(name))
    .sort();
}

export type FolderState =
  // A link to the first one's.
  | 'linked'
  // To be linked, or unlinked, or moved to the first one, or linked in place of a copy of it.
  | 'to-link'
  | 'to-unlink'
  | 'to-share'
  | 'copied'
  // Not ours to touch, and nothing wrong.
  | 'left'
  // Wrong: said, and nothing is touched.
  | 'own-content'
  | 'elsewhere'
  | 'not-a-folder'
  | 'unreadable';

function folderState(paths: Paths, clone: string, name: string): FolderState {
  const source = join(paths.first, name);
  const path = join(clone, name);
  const first = firstIs(source);
  const entry = entryOf(path);
  if (first === 'unknown') return 'unreadable';
  if (entry?.isSymbolicLink()) {
    if (linksTo(path, source)) return first === 'none' ? 'to-unlink' : 'linked';
    return first === 'folder' ? 'elsewhere' : 'left';
  }
  if (!entry) return first === 'folder' ? 'to-link' : 'left';
  // An unknown file of the first one is left alone.
  if (!entry.isDirectory()) return first === 'folder' ? 'not-a-folder' : 'left';
  if (isEmpty(path)) return first === 'folder' ? 'to-link' : 'left';
  if (first === 'none') return 'to-share';
  return contained(path, source) ? 'copied' : 'own-content';
}

const WRONG: Partial<Record<FolderState, string>> = {
  'own-content':
    'the clone has a folder of its own with content where the shared one goes; nothing was touched',
  elsewhere: 'the clone has a link to another place; nothing was touched',
  'not-a-folder': 'the clone has a file where the shared folder goes; nothing was touched',
  unreadable: 'the first folder could not be looked at',
};

async function syncFolder(run: Run, name: string): Promise<void> {
  const source = join(run.paths.first, name);
  const path = join(run.clone, name);
  const state = folderState(run.paths, run.clone, name);
  const wrong = WRONG[state];
  if (wrong) fail(run, name, wrong);
  if (state === 'to-unlink') {
    unlinkSync(path);
    run.changed.push(`clone:${name}`);
  } else if (state === 'to-link') {
    // `rmdir` takes an empty folder and no other.
    if (entryOf(path)) rmdirSync(path);
    link(source, path);
    run.changed.push(`clone:${name}`);
  } else if (state === 'copied') {
    await replaceWithLink(run, source, path);
    run.changed.push(`clone:${name}`);
  } else if (state === 'to-share') {
    // Made under this account: it goes to the first folder, so every account has it.
    await share(run, path, source);
    run.changed.push(`first:${name}`);
  }
}

// ---- CLAUDE.md -----------------------------------------------------------------------------------

const importLine = (first: string) =>
  `@${join(first, TEXT).replaceAll('\\', '/').replaceAll(' ', '\\ ')}\n`;

// Whether the text is one Otea wrote.
const isOurs = (bytes: Buffer, first: string, state: State): boolean =>
  [importLine(first), ...(state.lines ?? [])]
    .map((line) => line.trim())
    .includes(bytes.toString('utf8').trim());

function syncText(run: Run): void {
  const source = join(run.paths.first, TEXT);
  const path = join(run.clone, TEXT);
  const there = firstIs(source);
  if (there === 'unknown') return void fail(run, TEXT, 'the first one could not be looked at');
  const read = readWhole(path);
  if (read.kind === 'bad') return void fail(run, TEXT, 'the one in the clone could not be read');
  if (read.kind === 'file' && !isOurs(read.bytes, run.paths.first, run.state))
    return void note(run, TEXT, 'edited in the clone: it is left as it is');
  if (there !== 'file') {
    if (read.kind === 'none') return;
    still(run);
    unlinkSync(path);
    run.changed.push(`clone:${TEXT}`);
    return;
  }
  const line = importLine(run.paths.first);
  // Noted before it is written, with the one before: a kill between the two leaves a line still
  // known as Otea's.
  if (run.state.lines?.[0] !== line) {
    run.state.lines = [line, ...(run.state.lines ?? []).slice(0, 1)];
    save(run);
  }
  if (read.kind === 'file' && read.bytes.toString('utf8').trim() === line.trim()) return;
  still(run);
  if (!writeWhole(path, line, read)) return void fail(run, TEXT, 'it changed while being written');
  run.changed.push(`clone:${TEXT}`);
}

// ---- The merged files ----------------------------------------------------------------------------

type SideFile = { read: ReadFile; value: Value | undefined; bad: boolean };

function fileOf(folder: string, name: string): SideFile {
  const read = readWhole(join(folder, name));
  const value = read.kind === 'file' ? objectIn(read.bytes) : undefined;
  return { read, value, bad: read.kind === 'bad' || (read.kind === 'file' && !value) };
}

// A file there was and is not is looked for again a moment later: a program may replace it in two
// steps.
function lookAt(folder: string, name: string, was: boolean): SideFile {
  const seen = fileOf(folder, name);
  if (seen.read.kind !== 'none' || !was) return seen;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, GONE_MS);
  return fileOf(folder, name);
}

const writtenAt = ({ read }: SideFile) => (read.kind === 'file' ? read.writtenMs : 0);

// What each side holds, once what a sync that ended half way had still to bring it is in: a side it
// wrote is as it stands; one it did not gets the merge under what was changed there since.
function settled(journal: Journal, now: Values): Values {
  const of = (side: Side): Value | undefined => {
    const written =
      journal.done.includes(side) ||
      (journal.half?.side === side && !entryOf(journal.half.path)) ||
      isDeepStrictEqual(now[side], journal.merged);
    if (written) return now[side];
    const [held, merged, is] = [journal.held[side], journal.merged, now[side]];
    // Each side in its own place: only what the first one deletes is a deletion.
    return (
      side === 'first' && merged !== undefined
        ? mergeFiles(held, is, merged, 'first', [])
        : mergeFiles(held, merged, is, 'clone', [])
    ) as Value;
  };
  return { first: of('first'), clone: of('clone') };
}

// One pass over a file: false when a side changed between being read and being written.
function mergeFile(run: Run, name: string): boolean {
  const journal = run.state.writing?.[name];
  const common = run.state.files[name];
  const was = common !== undefined || journal !== undefined;
  const sides = {
    first: lookAt(run.paths.first, name, was),
    clone: lookAt(run.clone, name, was),
  };
  const bad = SIDES.filter((side) => sides[side].bad);
  if (bad.length > 0) {
    for (const side of bad)
      fail(run, name, `the ${side} folder's cannot be read as JSON; neither side was written`);
    return true;
  }
  const now: Values = { first: sides.first.value, clone: sides.clone.value };
  const view = journal ? settled(journal, now) : now;
  const base = journal ? journal.merged : common;
  // With no common copy the first one wins: the clone's is what a new program wrote.
  const wins: Side = !base || writtenAt(sides.first) >= writtenAt(sides.clone) ? 'first' : 'clone';
  const conflicts: string[] = [];
  const merged = mergeFiles(base, view.first, view.clone, wins, conflicts) as Value | undefined;
  const need = SIDES.filter((side) => !isDeepStrictEqual(now[side], merged));
  const end = () => {
    if (merged === undefined) delete run.state.files[name];
    else run.state.files[name] = merged;
    delete run.state.writing?.[name];
  };
  // The file the earlier journal wrote aside and never renamed: only once no journal names it, or
  // its absence would read as written.
  const dropStale = () => {
    const half = journal?.half?.path;
    if (half && entryOf(half)) unlinkSync(half);
  };
  if (need.length === 0) {
    if (journal || !isDeepStrictEqual(common, merged)) {
      end();
      save(run);
      dropStale();
    }
    return true;
  }
  const writing: Journal = { merged, held: now, done: [] };
  run.state.writing = { ...run.state.writing, [name]: writing };
  save(run);
  dropStale();
  for (const side of need) {
    const { read } = sides[side];
    const path = join(folderOf(run, side), name);
    if (read.kind === 'file') keep(run, side, name, read.bytes);
    still(run);
    const noted = (half: string | undefined) => {
      if (half) writing.half = { side, path: half };
      else delete writing.half;
      save(run);
    };
    const done =
      merged === undefined
        ? removeWhole(path, read)
        : writeWhole(path, asJson(merged), read, noted, run.tag);
    if (!done) return false;
    writing.done.push(side);
    run.changed.push(`${side}:${name}`);
  }
  end();
  save(run);
  if (merged === undefined)
    note(run, name, `deleted whole in one folder, so taken out of the ${need.join(' and ')} too`);
  else if (!journal && common !== undefined && now.clone === undefined)
    note(run, name, 'deleted whole in the clone: it is brought back from the first folder');
  run.conflicts.push(...conflicts.map((key) => `${name}: ${key}`));
  return true;
}

function syncFile(run: Run, name: string): void {
  for (let tried = 0; tried < 3; tried++) if (mergeFile(run, name)) return;
  fail(run, name, 'it kept changing while being written; try again');
}

// ---- MCP servers ---------------------------------------------------------------------------------

// The same server however the program writes it down.
function canon(definition: unknown): unknown {
  if (definition === null || typeof definition !== 'object') return definition;
  return Object.fromEntries(
    Object.entries(definition).filter(
      ([key, value]) =>
        !(key === 'type' && value === 'stdio') &&
        !(value !== null && typeof value === 'object' && Object.keys(value).length === 0),
    ),
  );
}

type Listed = Awaited<ReturnType<Mcp['list']>>;

const serverIn = (listed: Listed, name: string): unknown =>
  listed && Object.hasOwn(listed.servers, name) ? canon(listed.servers[name]) : undefined;

const serverOf = async (run: Run, side: Side, name: string): Promise<unknown> =>
  serverIn(await run.mcp.list(folderOf(run, side)), name);

// Whether `current` is the definition as the program kept it: it may drop what it does not know.
const rewriteOf = (current: unknown, definition: unknown): boolean =>
  Object.entries((current ?? {}) as Value).every(([key, value]) =>
    isDeepStrictEqual(value, (definition as Value | undefined)?.[key]),
  );

// `--`: a name may begin with a dash.
async function add(run: Run, side: Side, name: string, definition: unknown): Promise<void> {
  still(run);
  const args = ['mcp', 'add-json', '-s', 'user', '--', name, '-'];
  await run.mcp.run(folderOf(run, side), args, JSON.stringify(definition));
}

// Makes the server `name` of one side `definition` (undefined: takes it out). It is noted as pending
// before the first command; the caller takes the note away once the common copy says what is there.
async function setServer(run: Run, side: Side, name: string, definition: unknown): Promise<void> {
  const before = await serverOf(run, side, name);
  if (before !== undefined) keep(run, side, `mcp-${name}.json`, asJson(before));
  // The other accounts of the first folder are told, with no secret, that it is being changed there.
  if (side === 'first') {
    still(run);
    // The name too: the record of this account may not be readable when another one looks.
    const mark = JSON.stringify({ account: resolve(run.paths.account), name });
    writeFileSync(markOf(run), mark, { mode: 0o600, flush: true });
  }
  run.state.pending = { folder: side, name, definition, before };
  save(run);
  if (before !== undefined) {
    still(run);
    try {
      await run.mcp.run(folderOf(run, side), ['mcp', 'remove', '-s', 'user', '--', name]);
      run.state.pending.removed = true;
      save(run);
    } catch (error) {
      // An error, or no answer in time, after it took effect: it is this that removed it.
      if ((await serverOf(run, side, name)) !== undefined) throw error;
      run.state.pending.removed = true;
      save(run);
      // A plain removal is done all the same; one replaced is now missing, and is added back.
      if (definition !== undefined) throw error;
    }
  }
  if (definition !== undefined) await add(run, side, name, definition);
  else removedNote(run, side, name);
  run.changed.push(`${side}:mcp:${name}`);
}

const removedNote = (run: Run, side: Side, name: string) =>
  note(
    run,
    `mcp:${name}`,
    `removed from the ${side} folder, as in the other (what it held is in the account's backups until the account is removed)`,
  );

const markOf = (run: Run) => join(lockOf(run.paths.first), `pending-${run.tag}`);

function endPending(run: Run): void {
  delete run.state.pending;
  save(run);
  rmSync(markOf(run), { force: true });
}

const markName = (path: string): string | undefined => {
  const read = readWhole(path);
  const name = read.kind === 'file' ? objectIn(read.bytes)?.name : undefined;
  return typeof name === 'string' ? name : undefined;
};

// The servers another account was changing in the first folder when it stopped: their absence there
// is nobody's removal. `lost`: that account's record cannot be read, so its removal ends it, or the
// first folder having that name again.
function changingElsewhere(run: Run, first: Listed): Map<string, { lost: boolean }> {
  const dir = lockOf(run.paths.first);
  const names = new Map<string, { lost: boolean }>();
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (!entry.startsWith('pending-') || path === markOf(run)) continue;
    const read = readWhole(path);
    if (read.kind !== 'file') continue;
    const mark = objectIn(read.bytes);
    const state = typeof mark?.account === 'string' ? readState(mark.account) : undefined;
    if (state === 'bad' || !state) {
      if (typeof mark?.name !== 'string') continue;
      if (serverIn(first, mark.name) === undefined) names.set(mark.name, { lost: true });
      else rmSync(path, { force: true });
    } else if (state.pending?.folder === 'first') names.set(state.pending.name, { lost: false });
    else rmSync(path, { force: true });
  }
  return names;
}

// A change a kill, or a refusal, left half done is settled before anything is read as removed.
// False when it cannot be: it is said, and no other server may be touched.
async function finishPending(run: Run): Promise<boolean> {
  const { pending } = run.state;
  if (!pending) return true;
  const { folder, name, definition, before, removed } = pending;
  const source = other(folder);
  let current = await serverOf(run, folder, name);
  const wanted = await serverOf(run, source, name);
  // Taken out to be replaced, and the new one not in: it goes in as the other side has it now, where
  // the person may have changed or removed it since. Refused, the old one goes back.
  if (current === undefined && before !== undefined && wanted !== undefined) {
    // Not known to be taken out by the program: the person may have removed it.
    if (!removed) {
      fail(
        run,
        `mcp:${name}`,
        `a change of it in the ${folder} folder was cut short and it is not there: not added back, in case you removed it (what it held is in the account's backups)`,
      );
      run.state.servers[name] = { [source]: wanted };
      endPending(run);
      return true;
    }
    // The program's own words may quote a definition, so they are not passed on.
    for (const each of [wanted, before])
      try {
        await add(run, folder, name, each);
        break;
      } catch {}
    current = await serverOf(run, folder, name);
    if (current === undefined) {
      fail(
        run,
        `mcp:${name}`,
        `the program refuses both definitions of the server ${name} in ${folderOf(run, folder)}, which does not have it now: add it there yourself (claude mcp add, user scope), or remove it from ${folderOf(run, source)}, then run this again`,
      );
      return false;
    }
  }
  // A removal that was cut short after it was done: it is said now.
  if (current === undefined && definition === undefined && before !== undefined)
    removedNote(run, folder, name);
  if (current === undefined) delete run.state.servers[name];
  // Untouched, or put back: the common copy stands, and the sync does it again.
  else if (!isDeepStrictEqual(current, before))
    run.state.servers[name] = {
      [source]: definition,
      [folder]: rewriteOf(current, definition) ? current : definition,
    };
  endPending(run);
  return true;
}

// The record of an account is about to go. A server it was replacing in the first folder, and left out
// of it, is put back first: the record is the last thing that says what was there.
async function putBack(run: Run): Promise<Problem[]> {
  const { pending } = run.state;
  if (pending?.folder !== 'first') return [];
  const { name, before, definition, removed } = pending;
  // A change that was a removal is meant to leave the first folder without it.
  if (before === undefined || definition === undefined) return [];
  try {
    if ((await serverOf(run, 'first', name)) === undefined) {
      // Not known to be taken out by the program: the person may have removed it. Said, and the
      // record is held this once.
      if (!removed) {
        endPending(run);
        return [
          {
            item: `mcp:${name}`,
            message:
              "a change of it in the first folder was cut short and it is not there: not added back, in case you removed it (what it held is in the account's backups until the account is removed); run this again to go on",
            fails: true,
          },
        ];
      }
      await add(run, 'first', name, before);
    }
    if ((await serverOf(run, 'first', name)) !== undefined) return [];
  } catch {
    // The program's own words may quote the definition, so they are not passed on.
  }
  return [
    {
      item: `mcp:${name}`,
      message:
        'a change of it in the first folder was cut short and it could not be put back: the record of this account is kept; try again, or add it in the first folder',
      fails: true,
    },
  ];
}

function settle(run: Run, name: string, now: State['servers'][string]): void {
  if (now.first === undefined && now.clone === undefined) delete run.state.servers[name];
  else run.state.servers[name] = now;
}

async function syncServers(run: Run): Promise<void> {
  if (!(await finishPending(run))) return;
  const listed = {
    first: await run.mcp.list(run.paths.first),
    clone: await run.mcp.list(run.clone),
  };
  const kept = run.state.servers;
  // Every server a side had gone at once is more likely its record lost than the person's doing.
  for (const side of SIDES) {
    if (!listed[side]) continue;
    const had = Object.keys(kept).filter((name) => kept[name]?.[side] !== undefined);
    const isIn = (where: Side) => (name: string) => serverIn(listed[where], name) !== undefined;
    if (!had.some(isIn(side)) && had.some(isIn(other(side))))
      return void note(
        run,
        'mcp',
        `the ${side} folder's servers went all at once: not believed, so nothing was removed or changed (to remove them, remove them in the ${other(side)} folder too)`,
      );
  }
  const elsewhere = changingElsewhere(run, listed.first);
  // A side with no record at all removed nothing.
  const both = !!listed.first && !!listed.clone;
  const names = new Set(
    [listed.first?.servers, listed.clone?.servers, kept].flatMap((each) => Object.keys(each ?? {})),
  );
  for (const name of [...names].sort()) {
    const item = `mcp:${name}`;
    const base = both && Object.hasOwn(kept, name) ? kept[name] : undefined;
    const now = { first: serverIn(listed.first, name), clone: serverIn(listed.clone, name) };
    const waits = now.first === undefined ? elsewhere.get(name) : undefined;
    if (waits) {
      note(
        run,
        item,
        waits.lost
          ? 'another account left a change of it half done and its record cannot be read: it waits until that account is removed, or until you add it in the first folder again'
          : 'another account left a change of it half done: it waits for that one to sync',
      );
      continue;
    }
    const moved = {
      first: !isDeepStrictEqual(now.first, base?.first),
      clone: !isDeepStrictEqual(now.clone, base?.clone),
    };
    if (isDeepStrictEqual(now.first, now.clone) || (!moved.first && !moved.clone)) {
      settle(run, name, now);
      continue;
    }
    let from: Side = moved.first ? 'first' : 'clone';
    if (moved.first && moved.clone) {
      // With no common copy the first one wins.
      const later = (listed.first?.writtenMs ?? 0) >= (listed.clone?.writtenMs ?? 0);
      from = !base || later ? 'first' : 'clone';
      run.conflicts.push(item);
    }
    const to = other(from);
    // Never taken out to be replaced: it could not be put back.
    if (!NAME.test(name)) {
      fail(run, item, 'the program does not take this name; nothing was touched');
      continue;
    }
    try {
      // Read again just before: a change made meanwhile is merged at the next sync.
      if (!isDeepStrictEqual(await serverOf(run, to, name), now[to])) {
        fail(run, item, 'it changed while being written; try again');
        continue;
      }
      await setServer(run, to, name, now[from]);
      settle(run, name, { ...now, [to]: await serverOf(run, to, name) });
      endPending(run);
    } catch {
      // The program's own words may quote the definition, so they are not passed on.
      fail(run, item, `the program could not change it in the ${to} folder`);
      // The one it refused is put back now. While it cannot be, no other server is touched: only
      // one half-done change is noted at a time.
      if (!(await finishPending(run))) return;
    }
  }
}

// ---- Sync, create, inspect, remove ---------------------------------------------------------------

// Where a path really is, its links followed; what is not there yet is where the folder above is.
function realOf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    const above = dirname(path);
    return above === path ? resolve(path) : join(realOf(above), basename(path));
  }
}

const real = (path: string) => {
  const found = realOf(path);
  return process.platform === 'win32' ? found.toLowerCase() : found;
};

// Beside the first folder, never in it.
const lockOf = (first: string) => `${realOf(first)}.otea-lock`;

const tagOf = (account: string) =>
  createHash('sha256').update(real(account)).digest('hex').slice(0, 6);

const notClone = (state: State | undefined, paths: Paths): string =>
  state
    ? `it is a clone of ${state.first}, not of the first folder ${paths.first}`
    : `it is not a clone of the first folder ${paths.first}`;

// Not there: deleted or renamed. One that could not be looked at is not said to be gone.
export const isGone = (first: string): boolean => !['folder', 'unknown'].includes(firstIs(first));

// Why the two folders cannot be a first one and its clone.
export function wrongPlaces(paths: Paths): string | undefined {
  // On Windows the way to another drive is an absolute path.
  const within = (a: string, b: string) => {
    const way = relative(a, b);
    return !way.startsWith('..') && !isAbsolute(way);
  };
  const [first, clone] = [real(paths.first), real(cloneOf(paths))];
  if (within(first, clone) || within(clone, first))
    return 'the account is inside the first folder, or the first folder inside the account';
  if (firstIs(paths.first) !== 'folder') return `${paths.first} is not a folder`;
  return undefined;
}

// What a kill left of a file or a folder that was being written aside.
async function sweep(run: Run): Promise<void> {
  // The files a sync that ended half way is still to be settled by.
  const noted = new Set(
    Object.values(run.state.writing ?? {}).map((each) => basename(each.half?.path ?? '')),
  );
  for (const folder of [run.paths.account, run.clone])
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!HALF.test(entry.name) || noted.has(entry.name)) continue;
      const path = join(folder, entry.name);
      still(run);
      if (!entry.isDirectory()) unlinkSync(path);
      else if (
        folder !== run.clone ||
        contained(path, join(run.paths.first, entry.name.replace(HALF, '')))
      )
        await removeTree(path);
      else fail(run, entry.name, 'it holds what the first folder lacks; nothing was touched');
    }
  await sweepShared(run, noted);
}

// The same where other accounts write too: only what carries this one's tag is taken.
async function sweepShared(run: Run, noted = new Set<string>()): Promise<void> {
  const mine = (name: string) => isHalfOf(name, run.tag) && !noted.has(name);
  // In the first folder, a folder is a copy not yet renamed into place: the clone still has it all.
  for (const entry of readdirSync(run.paths.first, { withFileTypes: true })) {
    if (!mine(entry.name)) continue;
    still(run);
    const path = join(run.paths.first, entry.name);
    if (entry.isDirectory()) await removeTree(path);
    else unlinkSync(path);
  }
  // A linked file was written aside beside what it links to.
  for (const folder of [run.paths.first, run.clone])
    for (const name of MERGED) {
      const path = join(folder, name);
      if (!entryOf(path)?.isSymbolicLink() || firstIs(path) !== 'file') continue;
      const target = realpathSync(path);
      for (const each of readdirSync(dirname(target)))
        if (each.replace(HALF, '') === basename(target) && mine(each))
          unlinkSync(join(dirname(target), each));
    }
}

const refused = (item: string, message: string): Synced => ({
  ok: false,
  problems: [{ item, message, fails: true }],
  changed: [],
  conflicts: [],
});

// One sync, create or removal at a time over a first folder, whatever Otea home the accounts are in:
// they all write in it. The lock is beside the folder, never in it.
async function alone<T>(
  paths: Paths,
  deps: Deps,
  busy: (why: string, again?: boolean) => T,
  work: (held: () => boolean) => Promise<T>,
) {
  const wrong = wrongPlaces(paths);
  if (wrong) return busy(wrong);
  return locked(paths.first, deps, busy, work);
}

// `again`: another one holds the lock, which ends by itself.
async function locked<T>(
  over: string,
  deps: Deps,
  busy: (why: string, again?: boolean) => T,
  work: (held: () => boolean) => Promise<T>,
) {
  const env = deps.lock ?? {
    pid: process.pid,
    now: Date.now,
    startOf: processStartAsync,
    alive: processAlive,
    waitMs: 30_000,
  };
  const lock = await takeRepoLock(lockOf(over), env);
  if (lock.kind !== 'held')
    return lock.kind === 'busy'
      ? busy(`another sync runs (process ${lock.pid})`, true)
      : busy(lock.why);
  const beat = setInterval(lock.touch, 60_000);
  try {
    return await work(lock.held);
  } finally {
    clearInterval(beat);
    lock.release();
  }
}

const runOf = (paths: Paths, deps: Deps, held: () => boolean, state: State): Run => ({
  paths,
  clone: cloneOf(paths),
  tag: tagOf(paths.account),
  mcp: deps.mcp,
  held,
  state,
  problems: [],
  changed: [],
  conflicts: [],
});

async function syncNow(paths: Paths, deps: Deps, held: () => boolean): Promise<Synced> {
  const clone = cloneOf(paths);
  const state = readState(paths.account);
  if (state === 'bad') return refused(STATE, 'the record of this account cannot be read');
  if (!state || !samePlace(state.first, paths.first))
    return refused('account', notClone(state, paths));
  if (state.removing) return refused('account', 'it is being removed; remove it again to finish');
  if (!entryOf(clone)?.isDirectory()) return refused('account', `${clone} is not a folder`);
  const run = runOf(paths, deps, held, state);
  const each = async (item: string, work: () => void | Promise<void>) => {
    try {
      still(run);
      await work();
    } catch (error) {
      fail(run, item, `it could not be synced (${codeOf(error)})`);
    }
  };
  await each('account', () => sweep(run));
  await each('folders', async () => {
    for (const name of folderNames(paths, clone)) await each(name, () => syncFolder(run, name));
  });
  await each(TEXT, () => syncText(run));
  for (const name of MERGED) await each(name, () => syncFile(run, name));
  const barred = deps.check?.();
  if (barred === undefined) await each('mcp', () => syncServers(run));
  run.state.synced = true;
  await each(STATE, () => save(run));
  const { problems, changed, conflicts } = run;
  const ok = barred === undefined && !problems.some(({ fails }) => fails);
  return { ok, problems, changed, conflicts, ...(barred === undefined ? {} : { refused: barred }) };
}

// Brings the clone and the first folder to the same frame of work, in both directions.
export function syncClone(paths: Paths, deps: Deps): Promise<Synced> {
  return alone(
    paths,
    deps,
    (why, again) => ({ ...refused('account', why), ...(again ? { again } : {}) }),
    (held) => syncNow(paths, deps, held),
  );
}

// Makes the clone and syncs it. Run again over one a kill left half made, it finishes it.
export function createClone(paths: Paths, deps: Deps): Promise<Synced> {
  return alone(
    paths,
    deps,
    (why) => refused('account', why),
    async (held) => {
      if (deps.wanted && !deps.wanted())
        return refused('account', 'it was removed while being added; add it again');
      const clone = cloneOf(paths);
      const state = readState(paths.account);
      if (state === 'bad') return refused(STATE, 'the record of this account cannot be read');
      if (state && !samePlace(state.first, paths.first))
        return refused('account', notClone(state, paths));
      if (state?.removing)
        return refused('account', 'it is being removed; remove it again to finish');
      // A folder that is there with no record was not made by this.
      if (!state && entryOf(clone)) return refused('account', `${clone} is already there`);
      mkdirSync(paths.account, { recursive: true, mode: 0o700 });
      if (state && !entryOf(clone)) {
        const kept = await putBack(runOf(paths, deps, held, state));
        if (kept.length > 0) return { ok: false, problems: kept, changed: [], conflicts: [] };
      }
      // A clone made anew has nothing in common with the first one yet: what an earlier one had
      // is not read as deleted under this account.
      if (!entryOf(clone)) {
        saveState(paths.account, { first: resolve(paths.first), files: {}, servers: {} });
        mkdirSync(clone, { mode: 0o700 });
      }
      return syncNow(paths, deps, held);
    },
  );
}

// How far the account got: `unfinished`, an addition cut short before its first sync ended, or a
// removal cut short after the clone was gone; `removing`, a removal cut short while taking it.
export function cloneStage(paths: Paths): 'ready' | 'unfinished' | 'removing' {
  const state = readState(paths.account);
  // A record that cannot be read is left to the sync, which says it.
  if (state !== 'bad') {
    if (state?.removing) return 'removing';
    if (!state?.synced) return 'unfinished';
  }
  return entryOf(cloneOf(paths))?.isDirectory() ? 'ready' : 'unfinished';
}

export type Inspection = {
  // Every entry of the clone, and every shared one of the first folder that it lacks.
  folders: Record<string, FolderState>;
  // `merged`: whether the two hold the same.
  files: Record<string, 'same' | 'differs' | 'absent' | 'unreadable'>;
  text: 'imports' | 'edited' | 'absent';
  // Named in the clone and never looked into.
  own: string[];
  // Files of the clone's folder that nothing of the table names: left alone.
  unknown: string[];
  problems: Problem[];
};

// What the clone is now. It writes nothing and reads only the merged files, CLAUDE.md and what a
// shared folder's name holds twice. The MCP servers are not looked at.
export function inspectClone(paths: Paths): Inspection {
  const clone = cloneOf(paths);
  const found: Inspection = {
    folders: {},
    files: {},
    text: 'absent',
    own: [],
    unknown: [],
    problems: [],
  };
  const wrong = (item: string, message: string, fails = true) =>
    found.problems.push({ item, message, fails });
  const places = wrongPlaces(paths);
  if (places || !entryOf(clone)?.isDirectory()) {
    wrong('account', places ?? `${clone} is not a folder`);
    return found;
  }
  for (const name of folderNames(paths, clone)) {
    const state = folderState(paths, clone, name);
    const isFile = !entryOf(join(clone, name)) && firstIs(join(paths.first, name)) !== 'folder';
    if (isFile) continue;
    found.folders[name] = state;
    const message = WRONG[state];
    if (message) wrong(name, message);
  }
  for (const entry of readdirSync(clone, { withFileTypes: true })) {
    if (isOwn(entry.name)) found.own.push(entry.name);
    else if (entry.isFile() && !MERGED.includes(entry.name) && entry.name !== TEXT)
      found.unknown.push(entry.name);
  }
  for (const name of MERGED) {
    const [first, mine] = [fileOf(paths.first, name), fileOf(clone, name)];
    if (first.bad || mine.bad) {
      found.files[name] = 'unreadable';
      wrong(name, 'it cannot be read as JSON');
    } else if (!first.value && !mine.value) found.files[name] = 'absent';
    else found.files[name] = isDeepStrictEqual(first.value, mine.value) ? 'same' : 'differs';
  }
  const text = readWhole(join(clone, TEXT));
  if (text.kind === 'file') {
    const imports = text.bytes.toString('utf8').trim() === importLine(paths.first).trim();
    found.text = imports ? 'imports' : 'edited';
    if (!imports) wrong(TEXT, 'edited in the clone: it is left as it is', false);
  }
  return found;
}

// What the clone holds that is not its own and is nowhere else: a removal would throw it away.
async function madeThere(paths: Paths, state: State, mcp: Mcp): Promise<Problem[]> {
  const clone = cloneOf(paths);
  const made: string[] = [];
  for (const entry of readdirSync(clone, { withFileTypes: true })) {
    const { name } = entry;
    const path = join(clone, name);
    if (isOwn(name) || entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      const source = join(paths.first, name.replace(HALF, ''));
      if (!isEmpty(path) && !contained(path, source)) made.push(name);
    } else if (MERGED.includes(name)) {
      const mine = fileOf(clone, name);
      const known = [state.files[name], fileOf(paths.first, name).value];
      if (mine.bad || !known.some((each) => isDeepStrictEqual(each, mine.value))) made.push(name);
    } else if (name === TEXT && !isOurs(readFileSync(path), paths.first, state)) made.push(name);
  }
  const [mine, theirs] = [await mcp.list(clone), await mcp.list(paths.first)];
  const problems = made.map((item) => ({
    item,
    message: 'made in the account and nowhere else: move it away, then remove again',
    fails: true,
  }));
  for (const name of Object.keys(mine?.servers ?? {})) {
    const item = `mcp:${name}`;
    // What the first folder lacks has its only copy here, however it came to lack it.
    if (serverIn(theirs, name) === undefined)
      problems.push({
        item,
        message:
          'the first folder does not have it, so this account holds the only copy: add it to the first folder (or remove it in this account), then remove again',
        fails: true,
      });
    else if (
      ![state.servers[name]?.clone, serverIn(theirs, name)].some((each) =>
        isDeepStrictEqual(each, serverIn(mine, name)),
      )
    )
      problems.push({
        item,
        message: 'changed in the account and nowhere else: move it away, then remove again',
        fails: true,
      });
  }
  return problems;
}

export type Removed = { removed: boolean; problems: Problem[] };

// Takes the clone away: its links as links, never what they point at. What was changed under this
// account goes to the first folder before; while something would be thrown away (a folder with
// content where a link was, an edited CLAUDE.md, a sync that fails, what was made there while a
// removal was half done) it is said and nothing is removed. The backups go too: they may hold tokens.
export function removeClone(paths: Paths, deps: Deps): Promise<Removed> {
  const busy = (why: string): Removed => ({
    removed: false,
    problems: refused('account', why).problems,
  });
  // Places no clone can be synced between: with none there, or with the first folder gone, the
  // account is still removed.
  const orphan = !!wrongPlaces(paths) && (!entryOf(cloneOf(paths)) || isGone(paths.first));
  const act = async (held: () => boolean) => {
    const done = orphan ? await removeOrphan(paths, deps) : await removeNow(paths, deps, held);
    if (done.removed) await deps.gone?.();
    return done;
  };
  // Then nothing is written beside the first folder, so the lock is the Otea home's own.
  return orphan
    ? locked(join(dirname(dirname(paths.account)), 'accounts'), deps, busy, act)
    : alone(paths, deps, busy, act);
}

const running = (found: boolean | number): Removed => ({
  removed: false,
  problems: refused(
    'account',
    `a program is running in this account${typeof found === 'number' ? ` (process ${found})` : ''}`,
  ).problems,
});

// Takes a clone away that cannot be synced with its first folder: its links as links. What was made
// there since the last sync cannot be brought over, and is said.
async function removeOrphan(paths: Paths, deps: Deps): Promise<Removed> {
  const found = await deps.inUse?.();
  if (found) return running(found);
  const clone = cloneOf(paths);
  const state = readState(paths.account);
  const record = state === 'bad' ? undefined : state;
  const problems: Problem[] = [];
  if (entryOf(clone)) {
    const lost: string[] = [];
    for (const entry of readdirSync(clone, { withFileTypes: true })) {
      const { name } = entry;
      const path = join(clone, name);
      if (isOwn(name) || entry.isSymbolicLink() || HALF.test(name)) continue;
      if (entry.isDirectory()) {
        if (!isEmpty(path)) lost.push(name);
      } else if (MERGED.includes(name)) {
        if (!isDeepStrictEqual(fileOf(clone, name).value, record?.files[name])) lost.push(name);
      } else if (name !== TEXT || !isOurs(readFileSync(path), paths.first, record ?? EMPTY))
        lost.push(name);
    }
    // A record of the program that cannot be read names no server.
    const mine = await deps.mcp.list(clone).catch(() => undefined);
    for (const name of Object.keys(mine?.servers ?? {}))
      if (!isDeepStrictEqual(serverIn(mine, name), record?.servers[name]?.clone))
        lost.push(`mcp:${name}`);
    for (const item of lost)
      problems.push({
        item,
        message: `could not be brought over: the first folder ${paths.first} is not there`,
        fails: false,
      });
  }
  await removeTree(clone);
  await removeTree(join(paths.account, 'backups'));
  rmSync(join(paths.account, STATE), { force: true });
  rmSync(join(lockOf(paths.first), `pending-${tagOf(paths.account)}`), { force: true });
  return { removed: true, problems };
}

const EMPTY: State = { first: '', files: {}, servers: {} };

async function removeNow(paths: Paths, deps: Deps, held: () => boolean): Promise<Removed> {
  const stop = (problems: Problem[]): Removed => ({ removed: false, problems });
  const busy = await deps.inUse?.();
  if (busy) return running(busy);
  const clone = cloneOf(paths);
  const found = readState(paths.account);
  const mark = join(lockOf(paths.first), `pending-${tagOf(paths.account)}`);
  // The record cannot be read, but the note in the shared place says the account was here.
  const lost = found === 'bad' || (found === undefined && !!entryOf(mark));
  const state = lost ? { first: resolve(paths.first), files: {}, servers: {} } : found;
  if (state === undefined && !entryOf(clone)) return { removed: true, problems: [] };
  if (!state || !samePlace(state.first, paths.first))
    return stop(refused('account', notClone(state, paths)).problems);
  const problems: Problem[] = [];
  const name = lost ? markName(mark) : undefined;
  if (name !== undefined && serverIn(await deps.mcp.list(paths.first), name) === undefined)
    problems.push({
      item: `mcp:${name}`,
      message:
        'a change of it in the first folder was cut short and this record cannot be read: it is not added back there',
      fails: false,
    });
  if (entryOf(clone)) {
    // A removal begun is only finished: a half-removed clone must never be synced. Nor one
    // whose record cannot be read: then only what the first folder holds too may go.
    if (!lost && !state.removing) {
      const synced = await syncNow(paths, deps, held);
      const holds = synced.problems.filter((each) => each.fails || each.item === TEXT);
      if (holds.length > 0) return stop(holds);
      problems.push(...synced.problems.filter(({ item }) => item.startsWith('mcp:')));
    }
    const last = lost ? state : (readState(paths.account) as State);
    const made = await madeThere(paths, last, deps.mcp);
    if (made.length > 0) return stop(made);
    if (!held()) return stop(refused('account', 'the lock was lost').problems);
    saveState(paths.account, { ...last, removing: true });
  }
  // What this account left where others write too goes with it. The record as it is now: the sync
  // above may have settled what it held.
  const now = lost ? undefined : readState(paths.account);
  const run = runOf(paths, deps, held, now && now !== 'bad' ? now : state);
  const kept = await putBack(run);
  if (kept.length > 0) return stop(kept);
  await sweepShared(run);
  rmSync(markOf(run), { force: true });
  await removeTree(clone);
  await removeTree(join(paths.account, 'backups'));
  rmSync(join(paths.account, STATE), { force: true });
  return { removed: true, problems };
}
