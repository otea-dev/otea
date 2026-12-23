import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, unlinkSync } from 'node:fs';
import { uptime as osUptime } from 'node:os';
import { join, resolve } from 'node:path';
import {
  type DiskView,
  FREE_AFTER_DAYS,
  type FreeAfter,
  type FreeAfterDays,
  type FreePlan,
  isHeavy,
  type TrashedItem,
  trashDaysLeft,
} from '../core/disk.ts';
import { OteaError } from '../core/errors.ts';
import { pathKey } from '../core/path-key.ts';
import { turnOf } from '../core/workflow.ts';
import { transaction } from '../store/database.ts';
import {
  addCleared,
  ageFreed,
  cancelFacts,
  deleteAge,
  deleteCleared,
  deleteFreed,
  type EntryFile,
  insertFreed,
  insertKept,
  isCleared,
  markPurged,
  markTrashed,
  remakeFacts,
  selectAge,
  selectAges,
  selectAttachmentCopies,
  selectCleared,
  selectClock,
  selectEntriesOfFile,
  selectEntryFiles,
  selectFreeAfter,
  selectFreed,
  selectFreedRow,
  selectHeldElsewhere,
  selectKept,
  selectUnsettled,
  TRASH_MS,
  upsertAge,
  upsertClock,
  upsertFreeAfter,
} from '../store/disk.ts';
import { findItem, selectItems, selectStateEntries } from '../store/queries.ts';
import { typeOfItem } from './collections.ts';
import { sizeOf } from './disk-size.ts';
import { evidenceDir, evidenceFile } from './evidence.ts';
import { oteaHome } from './home.ts';
import { systemClock } from './items.ts';
import type { Env, Project } from './project.ts';
import { crashPoint, livedSince, ownFolder, pausePoint, purgeTree } from './trash.ts';

// Freeing disk space (L23), and nothing else.
//
// THE RULES. Nothing is freed unless the person chose a time. What goes is a heavy file
// (core/disk.ts) whose every entry is of an item closed that long ago: a file an open item, the
// conversation or the Bandeja also holds stays, by its bytes, and so does one the person brought
// back. Days are counted as lived (app/trash.ts `livedSince`), for how long an item has been closed
// and for the days in the trash, never read off a date: a clock that jumps frees nothing. Only this
// project's own folder inside the Otea home is touched, and no link is followed.
//
// A file goes to the project's trash (trash/<sha256> in its data folder) and is deleted
// TRASH_DAYS later. Everything is judged again in the write that moves it and in the write that
// deletes it: the choice now, the age, that every item is closed, that nothing else holds it; what
// is no longer due comes back. It is recorded before it is moved, and each state on the disk says
// which step was reached, so a kill at any step is finished by the next look. It is said freed only
// once it is in the trash, and gone only once nothing of it is left. Previews are made again from
// the file, so they go at once, with no trash. The entries are never changed.

const DAY_MS = 86_400_000;
const SHA = /^[0-9a-f]{64}$/;
const STORES = ['evidence', 'previews', 'files', 'trash'];

export const trashDir = (dataDir: string): string => join(dataDir, 'trash');
export const trashFile = (dataDir: string, sha256: string): string =>
  join(dataDir, 'trash', sha256);

type Uptime = () => number;

// For tests: stands in for a reader that acts in the gap just before a file moves or is deleted,
// and, by throwing, for a program that holds what is about to be taken away or brought back.
type Step = 'moving' | 'deleting' | 'purging' | 'restoring';
let hook: (step: Step, path?: string) => void = () => undefined;
export function useDiskHook(fake: typeof hook | undefined): void {
  hook = fake ?? (() => undefined);
}

const isLink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

// Anything at all at a path, a link to nothing included.
const there = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

const sameFolder = (a: string, b: string) =>
  pathKey(resolve(a), process.platform) === pathKey(resolve(b), process.platform);

// Whether Otea frees anything of this project: its data is in the Otea home, not in its repository.
// Throws when the folder is not certainly the project's own, or a folder of files is a link.
function freeable(project: Project, env: Env): boolean {
  if (project.storage !== 'common') return false;
  const own = ownFolder(env, 'data', project.identity.id);
  if (!sameFolder(own, project.dataDir)) {
    throw new OteaError('forbidden', `${project.dataDir} is not this project's folder in ${own}`);
  }
  for (const store of STORES) {
    const folder = join(project.dataDir, store);
    if (isLink(folder)) {
      throw new OteaError('forbidden', `${folder} is a link: Otea never deletes through one`);
    }
  }
  return true;
}

// What is made from a stored file and can be made again: its previews, and the copies agents read
// under its name (files/<entry>/), which take room of their own.
const madeFrom = (
  project: Project,
  sha256: string,
  entries: readonly EntryFile[],
): { previews: string; copies: string[] } => ({
  previews: join(project.dataDir, 'previews', sha256),
  copies: entries.map(({ id }) => join(project.dataDir, 'files', String(id))),
});

// Whether an item is closed now. One whose board cannot be read counts as open.
function isClosedNow(project: Project, item: { collection: string; type: string; state: string }) {
  try {
    return turnOf(typeOfItem(project, item).workflow, item.state) === 'none';
  } catch {
    return false;
  }
}

// Whether the time since the last look counts: a minute passed, the clock went back, or none yet.
function counts(project: Project, at: number): boolean {
  const clock = selectClock(project.db);
  return !clock || at < clock.seen || at - clock.seen >= 60_000;
}

// The look at the clock, inside a transaction: how long each closed item has been closed and how
// long each file has waited in the trash, by what passed since the last look. The first look ever
// takes the items' history as it reads; after it, an item found closed has been closed at most as
// long as the span since the last look.
function tick(project: Project, now: string, uptime: number): void {
  const at = Date.parse(now);
  const clock = selectClock(project.db);
  const counted = counts(project, at);
  const step = clock && counted ? livedSince(clock.seen, clock.uptime, at, uptime) : 0;
  const ages = selectAges(project.db);
  const entered = selectStateEntries(project.db);
  for (const item of selectItems(project.db, {})) {
    if (!isClosedNow(project, item)) continue;
    const closedAt = entered.get(item.id) ?? '';
    const had = ages.get(item.id);
    ages.delete(item.id);
    const wall = Math.max(0, at - Date.parse(closedAt)) || 0;
    let lived: number;
    if (had?.closedAt === closedAt) lived = Math.max(0, had.lived + step);
    else lived = clock ? Math.min(wall, Math.max(0, step)) : wall;
    if (had?.closedAt !== closedAt || had.lived !== lived) {
      upsertAge(project.db, item.id, { closedAt, lived });
    }
  }
  // Opened again (or gone): its next closing counts from nothing.
  for (const id of ages.keys()) deleteAge(project.db, id);
  if (!counted) return;
  ageFreed(project.db, step);
  upsertClock(project.db, { seen: at, uptime });
}

// How long an item has been closed as lived, or undefined while it is open.
function closedFor(project: Project, id: string, entered: Map<string, string>): number | undefined {
  const item = findItem(project.db, id);
  if (!item || !isClosedNow(project, item)) return undefined;
  const age = selectAge(project.db, id);
  return age && age.closedAt === (entered.get(id) ?? '') ? age.lived : 0;
}

// Whether a file may be freed now, judged whole: the choice, every item that holds it closed that
// long, and nothing else holding it.
function dueNow(project: Project, sha256: string): boolean {
  const days = selectFreeAfter(project.db);
  if (days === 'never') return false;
  if (selectHeldElsewhere(project.db).has(sha256) || selectKept(project.db).has(sha256)) {
    return false;
  }
  const entered = selectStateEntries(project.db);
  return selectEntriesOfFile(project.db, sha256).every(
    ({ itemId, kind, size }) =>
      isHeavy(kind, size) && (closedFor(project, itemId, entered) ?? -1) >= days * DAY_MS,
  );
}

// A file every item of which is closed: how long the last of them has been, and whether it may go
// (heavy, and held by nothing else).
type Closed = { sha256: string; entries: EntryFile[]; lived: number; may: boolean };

function closedFiles(project: Project): Closed[] {
  const ages = selectAges(project.db);
  const elsewhere = selectHeldElsewhere(project.db);
  const kept = selectKept(project.db);
  const files = new Map<string, EntryFile[]>();
  for (const entry of selectEntryFiles(project.db)) {
    const same = files.get(entry.sha256);
    if (same) same.push(entry);
    else files.set(entry.sha256, [entry]);
  }
  const found: Closed[] = [];
  for (const [sha256, entries] of files) {
    if (!SHA.test(sha256) || !entries.every(({ itemId }) => ages.has(itemId))) continue;
    found.push({
      sha256,
      entries,
      lived: Math.min(...entries.map(({ itemId }) => ages.get(itemId)?.lived ?? 0)),
      may:
        !elsewhere.has(sha256) &&
        !kept.has(sha256) &&
        entries.every(({ kind, size }) => isHeavy(kind, size)),
    });
  }
  return found;
}

const isFile = (path: string): boolean =>
  lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;

// The files a time would move to the trash now, not already on their way.
function toTrash(project: Project, found: readonly Closed[], days: number): Closed[] {
  const recorded = new Set(selectFreed(project.db).map(({ sha256 }) => sha256));
  return found.filter(
    ({ sha256, lived, may }) =>
      may &&
      lived >= days * DAY_MS &&
      !recorded.has(sha256) &&
      isFile(evidenceFile(project.dataDir, sha256)),
  );
}

// The copies read of what was attached to the conversation or a note longer ago than the time. The
// file itself stays (it is held); only its copy goes, made again when it is read.
function oldAttached(project: Project, days: number, now: string) {
  return selectAttachmentCopies(project.db)
    .filter(({ at }) => Date.parse(now) - Date.parse(at) >= days * DAY_MS)
    .map(({ folder, sha256 }) => ({ sha256, path: join(project.dataDir, 'files', folder) }))
    .filter(({ sha256, path }) => SHA.test(sha256) && there(path));
}

// What clearing what was made from a file would take off the disk. A link of the file itself (an
// older version's copy) counts as the file.
function bytesBeside(project: Project, sha256: string, made: readonly string[]): number {
  const blob = evidenceFile(project.dataDir, sha256);
  return sizeOf([blob, ...made]).bytes - sizeOf(blob).bytes;
}

function madeBytes(project: Project, sha256: string, entries: readonly EntryFile[]): number {
  const { previews, copies } = madeFrom(project, sha256, entries);
  return bytesBeside(project, sha256, [previews, ...copies]);
}

function planOf(project: Project, found: readonly Closed[], days: number, now: string): FreePlan {
  const files = toTrash(project, found, days);
  return {
    items: new Set(files.flatMap(({ entries }) => entries.map(({ itemId }) => itemId))).size,
    files: files.length,
    bytes: files.reduce(
      (sum, { sha256 }) => sum + sizeOf(evidenceFile(project.dataDir, sha256)).bytes,
      0,
    ),
    previews:
      found
        .filter(({ lived }) => lived >= days * DAY_MS)
        .reduce((sum, { sha256, entries }) => sum + madeBytes(project, sha256, entries), 0) +
      oldAttached(project, days, now).reduce(
        (sum, { sha256, path }) => sum + bytesBeside(project, sha256, [path]),
        0,
      ),
  };
}

function trashOf(project: Project): DiskView['trash'] {
  const waiting = selectFreed(project.db).filter((row) => row.done !== null && row.purged === null);
  const items = new Map<string, TrashedItem>();
  for (const { sha256, bytes, lived } of waiting) {
    const daysLeft = trashDaysLeft(lived);
    for (const id of new Set(selectEntriesOfFile(project.db, sha256).map(({ itemId }) => itemId))) {
      const had = items.get(id) ?? {
        id,
        title: findItem(project.db, id)?.title ?? id,
        files: 0,
        bytes: 0,
        daysLeft,
      };
      had.files += 1;
      had.bytes += bytes;
      had.daysLeft = Math.min(had.daysLeft, daysLeft);
      items.set(id, had);
    }
  }
  return {
    files: waiting.length,
    bytes: waiting.reduce((sum, row) => sum + row.bytes, 0),
    items: [...items.values()].sort((a, b) => a.daysLeft - b.daysLeft),
  };
}

export function diskView(
  project: Project,
  env: Env,
  now = systemClock,
  uptime: Uptime = osUptime,
): DiskView {
  const available = freeable(project, env);
  if (available) transaction(project.db, () => tick(project, now(), uptime()));
  const found = available ? closedFiles(project) : [];
  const rows = selectFreed(project.db);
  const purged = rows.filter((row) => row.purged !== null);
  const cleared = selectCleared(project.db);
  return {
    available,
    bytes: sizeOf(project.dataDir).bytes,
    total: sizeOf(oteaHome(env)).bytes,
    after: selectFreeAfter(project.db),
    plans: Object.fromEntries(
      FREE_AFTER_DAYS.map((days) => [days, planOf(project, found, days, now())]),
    ) as Record<FreeAfterDays, FreePlan>,
    freed: {
      files: purged.length,
      bytes: [...purged, ...cleared].reduce((sum, row) => sum + row.bytes, 0),
      at:
        [...purged.map((row) => row.purged as string), ...cleared.map((row) => row.at)]
          .sort()
          .at(-1) ?? null,
    },
    trash: trashOf(project),
    finishing: rows.filter((row) => row.done === null).length,
  };
}

// The record of what is due, before anything moves.
export function recordFreeing(
  project: Project,
  env: Env,
  now = systemClock,
  uptime: Uptime = osUptime,
): void {
  if (!freeable(project, env)) return;
  transaction(project.db, () => {
    const at = now();
    tick(project, at, uptime());
    const days = selectFreeAfter(project.db);
    if (days === 'never') return;
    for (const { sha256 } of toTrash(project, closedFiles(project), days)) {
      insertFreed(project.db, sha256, sizeOf(evidenceFile(project.dataDir, sha256)).bytes, at);
    }
  });
  crashPoint('freeing-recorded');
}

export type FreedNow = {
  // What went to the trash.
  trashed: { files: number; bytes: number };
  // Bytes that really left the disk.
  gone: number;
  // Files that came back from the trash.
  back: number;
};

const nothing = (): FreedNow => ({ trashed: { files: 0, bytes: 0 }, gone: 0, back: 0 });

// Takes away what was made from a file (previews and copies), counting what left the disk. True
// when nothing of it stays. `held` is the file itself, whose links count as it.
function clearMade(
  project: Project,
  sha256: string,
  entries: readonly EntryFile[],
  held: string | undefined,
  at: string,
  freed: FreedNow,
): boolean {
  const { previews, copies } = madeFrom(project, sha256, entries);
  return clearPaths(project, sha256, [previews, ...copies], held, at, freed);
}

function clearPaths(
  project: Project,
  sha256: string,
  paths: readonly string[],
  held: string | undefined,
  at: string,
  freed: FreedNow,
): boolean {
  const made = paths.filter(there);
  if (made.length === 0) return true;
  const base = held === undefined ? [] : [held];
  const before = sizeOf([...base, ...made]).bytes;
  for (const path of made) {
    try {
      hook('purging', path);
      purgeTree(path);
    } catch {
      // Held: it stays, and the file is not said freed until it goes.
    }
  }
  const left = paths.filter(there);
  const bytes = before - sizeOf([...base, ...left]).bytes;
  if (bytes > 0) {
    addCleared(project.db, sha256, bytes, at);
    freed.gone += bytes;
  }
  return left.length === 0;
}

// The previews and read copies of files whose items have all been closed past the chosen time, and
// the read copies of what was attached to the conversation or a note longer ago than it: they are
// made again from the file when somebody opens it (app/facts.ts `remakePreviews`,
// app/stored-file.ts), so they need no trash.
function clearDuePreviews(project: Project, at: string, freed: FreedNow): void {
  transaction(project.db, () => {
    const days = selectFreeAfter(project.db);
    if (days === 'never') return;
    for (const { sha256, lived, entries } of closedFiles(project)) {
      // Made again since (somebody opened the file): cleared again, as any that are there.
      if (lived < days * DAY_MS) continue;
      const blob = evidenceFile(project.dataDir, sha256);
      clearMade(project, sha256, entries, there(blob) ? blob : undefined, at, freed);
    }
    for (const { sha256, path } of oldAttached(project, days, at)) {
      const blob = evidenceFile(project.dataDir, sha256);
      clearPaths(project, sha256, [path], there(blob) ? blob : undefined, at, freed);
    }
  });
}

// The record dropped: the file is where it was, and its previews are made again.
function drop(project: Project, sha256: string, at: string): void {
  deleteFreed(project.db, sha256);
  if (isCleared(project.db, sha256)) {
    deleteCleared(project.db, sha256);
    remakeFacts(project.db, sha256, at);
  }
}

// Brings the file in the trash back over nothing: a file already where it was stays as it is (the
// same bytes), and the copy in the trash goes.
function bringBack(project: Project, sha256: string): boolean {
  const blob = evidenceFile(project.dataDir, sha256);
  const bin = trashFile(project.dataDir, sha256);
  if (there(blob)) {
    try {
      if (there(bin)) unlinkSync(bin);
    } catch {
      // The copy in the trash stays: the file itself is where it was.
    }
    return true;
  }
  try {
    hook('restoring');
    renameSync(bin, blob);
    return true;
  } catch {
    return false;
  }
}

// One file's next step, in the write files are stored in: what is on the disk says how far it got.
function settle(project: Project, sha256: string, at: string, freed: FreedNow): void {
  const row = selectFreedRow(project.db, sha256);
  if (!row || row.purged !== null || !SHA.test(sha256)) return;
  // With no folder of files to look in (a project moved away), nothing is said or done.
  if (!existsSync(evidenceDir(project.dataDir))) return;
  const blob = evidenceFile(project.dataDir, sha256);
  const bin = trashFile(project.dataDir, sha256);
  const entries = selectEntriesOfFile(project.db, sha256);
  // Already gone, whatever its item does now: said freed, never left unsaid.
  if (!there(blob) && !there(bin)) {
    if (clearMade(project, sha256, entries, undefined, at, freed)) {
      cancelFacts(project.db, sha256);
      markPurged(project.db, sha256, at);
    }
    return;
  }
  // Waiting in the trash, and the file is where it was: it came back (or was stored again).
  if (row.done !== null && there(blob)) {
    if (bringBack(project, sha256)) drop(project, sha256, at);
    return;
  }
  if (!dueNow(project, sha256)) {
    if (bringBack(project, sha256)) {
      freed.back += 1;
      drop(project, sha256, at);
    }
    return;
  }
  if (row.done === null) {
    clearMade(project, sha256, entries, there(blob) ? blob : bin, at, freed);
    cancelFacts(project.db, sha256);
    if (there(blob)) {
      hook('moving');
      try {
        mkdirSync(trashDir(project.dataDir), { recursive: true });
        renameSync(blob, bin);
      } catch {
        return;
      }
      crashPoint('freeing-moved');
    }
    // Again: a reader may have remade one while the file was still there. One that is held stays for
    // the next looks (the file is in the trash all the same).
    clearMade(project, sha256, entries, bin, at, freed);
    if (there(blob)) return;
    markTrashed(project.db, sha256, at);
    freed.trashed.files += 1;
    freed.trashed.bytes += row.bytes;
    return;
  }
  const cleared = clearMade(project, sha256, entries, bin, at, freed);
  if (row.lived < TRASH_MS || !cleared) return;
  hook('deleting');
  try {
    unlinkSync(bin);
  } catch {
    return;
  }
  crashPoint('freeing-deleted');
  freed.gone += row.bytes;
  if (!clearMade(project, sha256, entries, undefined, at, freed) || there(bin)) return;
  markPurged(project.db, sha256, at);
}

// A file in the trash that no record names, while the same file is where it was: the copy goes.
// One with no other copy stays.
function sweepStrays(project: Project): void {
  let names: string[];
  try {
    names = readdirSync(trashDir(project.dataDir));
  } catch {
    return;
  }
  for (const sha256 of names) {
    if (!SHA.test(sha256) || !there(evidenceFile(project.dataDir, sha256))) continue;
    transaction(project.db, () => {
      if (selectFreedRow(project.db, sha256)) return;
      if (there(evidenceFile(project.dataDir, sha256))) bringBack(project, sha256);
    });
  }
}

// Takes every file on its way one step further, one write each, judged again: what a kill or a held
// file left is finished, what is no longer due comes back, what lived its days in the trash is
// deleted.
export function finishFreeing(
  project: Project,
  env: Env,
  now = systemClock,
  uptime: Uptime = osUptime,
): FreedNow {
  const freed = nothing();
  if (!freeable(project, env)) return freed;
  if (counts(project, Date.parse(now()))) {
    transaction(project.db, () => tick(project, now(), uptime()));
  }
  const unsettled = selectUnsettled(project.db);
  pausePoint('freeing-listed');
  for (const sha256 of unsettled) {
    transaction(project.db, () => settle(project, sha256, now(), freed));
  }
  sweepStrays(project);
  return freed;
}

// Records what the person's choice makes due now, takes it to the trash and clears the previews.
export function freeDue(
  project: Project,
  env: Env,
  now = systemClock,
  uptime: Uptime = osUptime,
): FreedNow {
  if (!freeable(project, env)) return nothing();
  recordFreeing(project, env, now, uptime);
  const freed = finishFreeing(project, env, now, uptime);
  clearDuePreviews(project, now(), freed);
  return freed;
}

// The person's choice (the desk and the person's terminal only: the callers check it), and what is
// due under it done at once. «Never», or a longer time, brings back what is no longer due.
export function setFreeAfter(
  project: Project,
  env: Env,
  after: FreeAfter,
  now = systemClock,
  uptime: Uptime = osUptime,
): FreedNow {
  if (!freeable(project, env)) {
    throw new OteaError(
      'forbidden',
      `${project.identity.name} keeps its data inside its repository (.otea/), and Otea only frees files in its own folder`,
    );
  }
  transaction(project.db, () => {
    tick(project, now(), uptime());
    upsertFreeAfter(project.db, after, now());
  });
  return freeDue(project, env, now, uptime);
}

// The person brings files back, of one item or one file of it: they are kept, never freed again.
export function restoreFiles(
  project: Project,
  env: Env,
  what: { item: string } | { evidence: number },
  now = systemClock,
): { files: number; bytes: number; held: number } {
  // `held`: files another program has open, which come back on their own once it lets go (they are
  // kept, so no longer due, and every look tries again).
  const restored = { files: 0, bytes: 0, held: 0 };
  const named = 'item' in what ? what.item : `file #${what.evidence}`;
  const wanted = freeable(project, env)
    ? selectEntryFiles(project.db).filter((entry) =>
        'item' in what ? entry.itemId === what.item : entry.id === what.evidence,
      )
    : [];
  const shas = [...new Set(wanted.map(({ sha256 }) => sha256))].filter((sha256) => {
    const row = selectFreedRow(project.db, sha256);
    return row !== undefined && row.purged === null && SHA.test(sha256);
  });
  // Recorded first: a kill after the file moved leaves it kept, and the next look drops the record.
  transaction(project.db, () => {
    for (const sha256 of shas) insertKept(project.db, sha256, now());
  });
  for (const sha256 of shas) {
    transaction(project.db, () => {
      const row = selectFreedRow(project.db, sha256);
      if (!row || row.purged !== null) return;
      if (!bringBack(project, sha256)) {
        restored.held += 1;
        return;
      }
      crashPoint('freeing-restored');
      drop(project, sha256, now());
      restored.files += 1;
      restored.bytes += row.bytes;
    });
  }
  if (restored.files === 0 && restored.held === 0) {
    throw new OteaError('not_found', `Nothing of ${named} waits in the trash`);
  }
  return restored;
}

const EVERY_MS = 60 * 60_000;

// The desk server's look at one project: every time it takes what is on its way a step further, and
// once an hour it frees what came due. It never throws: a busy database or a held file waits for
// the next.
export function diskLooker(
  project: Project,
  env: Env,
  changed: () => void,
  clock: { now: () => number; uptime: Uptime } = { now: Date.now, uptime: osUptime },
): () => void {
  let dueAt = 0;
  return () => {
    try {
      const at = clock.now();
      const due = at >= dueAt;
      if (due) dueAt = at + EVERY_MS;
      const now = () => new Date(at).toISOString();
      const done = (due ? freeDue : finishFreeing)(project, env, now, clock.uptime);
      if (done.trashed.files > 0 || done.gone > 0 || done.back > 0) changed();
    } catch {
      // closed, busy or not this project's folder: looked at again
    }
  };
}

// Whether a project's own data is past a size, read at most once every half hour: a walk of all it
// holds. A project whose data is in its repository frees nothing, so it is never big.
const measured = new Map<string, { at: number; bytes: number }>();

export function projectBytes(project: Project, now = Date.now()): number {
  if (project.storage !== 'common') return 0;
  let had = measured.get(project.dataDir);
  if (!had || now - had.at > 30 * 60_000) {
    had = { at: now, bytes: sizeOf(project.dataDir).bytes };
    measured.set(project.dataDir, had);
  }
  return had.bytes;
}
