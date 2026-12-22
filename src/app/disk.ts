import { existsSync, lstatSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  type DiskView,
  FREE_AFTER_DAYS,
  type FreeAfter,
  type FreeAfterDays,
  type FreePlan,
  isHeavy,
} from '../core/disk.ts';
import { OteaError } from '../core/errors.ts';
import { pathKey } from '../core/path-key.ts';
import { turnOf } from '../core/workflow.ts';
import { transaction } from '../store/database.ts';
import {
  deleteFreed,
  type EntryFile,
  finishFreed,
  insertFreed,
  selectEntriesOfFile,
  selectEntryFiles,
  selectFreeAfter,
  selectFreed,
  selectHeldElsewhere,
  selectPending,
  upsertFreeAfter,
} from '../store/disk.ts';
import { findItem, selectStateEntries } from '../store/queries.ts';
import { typeOfItem } from './collections.ts';
import { sizeOf } from './disk-size.ts';
import { evidenceDir, evidenceFile } from './evidence.ts';
import { oteaHome } from './home.ts';
import { systemClock } from './items.ts';
import type { Env, Project } from './project.ts';
import { ownFolder, purgeTree } from './trash.ts';

// Freeing disk space (L23), and nothing else.
//
// THE RULES. Nothing is freed unless the person chose a time. What goes is a heavy file
// (core/disk.ts) whose every entry is of an item closed that long ago: a file an open item, the
// conversation or the Bandeja also holds stays, by its bytes. Only this project's own folder inside
// the Otea home is touched, and no link is followed. What is freed is recorded first
// (freed_files), deleted after, each in the write that stores files too (so the same bytes attached
// meanwhile are never taken), and only then said; a kill in between is finished by the next look.
// The entries themselves are never changed: their names, sizes and dates stay.

const DAY_MS = 86_400_000;
const SHA = /^[0-9a-f]{64}$/;
const STORES = ['evidence', 'previews', 'files'];

const isLink = (path: string): boolean => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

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

// What holds a freed file on the disk, the stored file last: its previews and the copies agents
// open under its name (files/<entry>/).
function pathsOf(project: Project, sha256: string, entries: readonly EntryFile[]): string[] {
  return [
    join(project.dataDir, 'previews', sha256),
    ...entries.map(({ id }) => join(project.dataDir, 'files', String(id))),
    evidenceFile(project.dataDir, sha256),
  ];
}

// An item that is closed now. One whose board cannot be read counts as open.
function isClosedItem(project: Project, id: string): boolean {
  const item = findItem(project.db, id);
  if (!item) return false;
  try {
    return turnOf(typeOfItem(project, item).workflow, item.state) === 'none';
  } catch {
    return false;
  }
}

// A heavy file that only closed items hold, and when the last of them was closed.
type Candidate = { sha256: string; entries: EntryFile[]; closedAt: number };

function candidates(project: Project): Candidate[] {
  const entered = selectStateEntries(project.db);
  const elsewhere = selectHeldElsewhere(project.db);
  const recorded = new Set(selectPending(project.db).map(({ sha256 }) => sha256));
  const closed = new Map<string, number>();
  const closedAt = (id: string): number => {
    let at = closed.get(id);
    if (at === undefined) {
      at = isClosedItem(project, id) ? Date.parse(entered.get(id) ?? '') : Number.NaN;
      closed.set(id, at);
    }
    return at;
  };
  const files = new Map<string, EntryFile[]>();
  for (const entry of selectEntryFiles(project.db)) {
    const same = files.get(entry.sha256);
    if (same) same.push(entry);
    else files.set(entry.sha256, [entry]);
  }
  const found: Candidate[] = [];
  for (const [sha256, entries] of files) {
    if (!SHA.test(sha256) || elsewhere.has(sha256) || recorded.has(sha256)) continue;
    if (!entries.every(({ kind, size }) => isHeavy(kind, size))) continue;
    // NaN for an item that is open: no time chosen ever reaches it.
    const last = Math.max(...entries.map(({ itemId }) => closedAt(itemId)));
    if (Number.isNaN(last)) continue;
    const blob = evidenceFile(project.dataDir, sha256);
    if (!lstatSync(blob, { throwIfNoEntry: false })?.isFile()) continue;
    found.push({ sha256, entries, closedAt: last });
  }
  return found;
}

const due = (found: readonly Candidate[], days: number, now: string): Candidate[] =>
  found.filter(({ closedAt }) => closedAt <= Date.parse(now) - days * DAY_MS);

const bytesOf = (project: Project, { sha256, entries }: Candidate): number =>
  sizeOf(pathsOf(project, sha256, entries)).bytes;

function planOf(project: Project, found: readonly Candidate[]): FreePlan {
  return {
    items: new Set(found.flatMap(({ entries }) => entries.map(({ itemId }) => itemId))).size,
    files: found.length,
    bytes: found.reduce((sum, file) => sum + bytesOf(project, file), 0),
  };
}

export function diskView(project: Project, env: Env, now = systemClock): DiskView {
  const available = freeable(project, env);
  const at = now();
  const found = available ? candidates(project) : [];
  const rows = selectFreed(project.db);
  const done = rows.filter((row) => row.done !== null);
  return {
    available,
    bytes: sizeOf(project.dataDir).bytes,
    total: sizeOf(oteaHome(env)).bytes,
    after: selectFreeAfter(project.db),
    plans: Object.fromEntries(
      FREE_AFTER_DAYS.map((days) => [days, planOf(project, due(found, days, at))]),
    ) as Record<FreeAfterDays, FreePlan>,
    freed: {
      files: done.length,
      bytes: done.reduce((sum, row) => sum + row.bytes, 0),
      at:
        done
          .map((row) => row.done as string)
          .sort()
          .at(-1) ?? null,
    },
    finishing: rows.length - done.length,
  };
}

// The record of what is due, before anything is deleted.
export function recordFreeing(project: Project, env: Env, now = systemClock): void {
  if (!freeable(project, env)) return;
  transaction(project.db, () => {
    const days = selectFreeAfter(project.db);
    if (days === 'never') return;
    const at = now();
    for (const file of due(candidates(project), days, at)) {
      insertFreed(project.db, file.sha256, bytesOf(project, file), at);
    }
  });
}

export type FreedNow = { files: number; bytes: number };

// Deletes what was recorded and is not gone yet, one file in each write. A file an item opened again
// uses is kept and its record dropped; one that another program holds waits for the next look.
export function finishFreeing(project: Project, env: Env, now = systemClock): FreedNow {
  const freed = { files: 0, bytes: 0 };
  const pending = selectPending(project.db);
  if (pending.length === 0 || !freeable(project, env)) return freed;
  for (const { sha256, bytes } of pending) {
    transaction(project.db, () => {
      // Read again under the lock: another look may have finished it, or its bytes been stored again.
      const still = selectPending(project.db).some((row) => row.sha256 === sha256);
      if (!still || !SHA.test(sha256)) return;
      const entries = selectEntriesOfFile(project.db, sha256);
      if (
        selectHeldElsewhere(project.db).has(sha256) ||
        !entries.every(({ itemId }) => isClosedItem(project, itemId))
      ) {
        deleteFreed(project.db, sha256);
        return;
      }
      const blob = evidenceFile(project.dataDir, sha256);
      try {
        for (const path of pathsOf(project, sha256, entries).slice(0, -1)) purgeTree(path);
        if (lstatSync(blob, { throwIfNoEntry: false })) unlinkSync(blob);
      } catch {
        return;
      }
      // With no folder of files to look in (a project moved away), nothing is said to be freed.
      if (!existsSync(evidenceDir(project.dataDir)) || existsSync(blob)) return;
      finishFreed(project.db, sha256, now());
      freed.files += 1;
      freed.bytes += bytes;
    });
  }
  return freed;
}

// Records and frees what the person's choice makes due now.
export function freeDue(project: Project, env: Env, now = systemClock): FreedNow {
  recordFreeing(project, env, now);
  return finishFreeing(project, env, now);
}

// The person's choice (the desk and the person's terminal only: the callers check it), and what is
// due under it freed at once.
export function setFreeAfter(
  project: Project,
  env: Env,
  after: FreeAfter,
  now = systemClock,
): FreedNow {
  if (!freeable(project, env)) {
    throw new OteaError(
      'forbidden',
      `${project.identity.name} keeps its data inside its repository (.otea/), and Otea only frees files in its own folder`,
    );
  }
  transaction(project.db, () => {
    upsertFreeAfter(project.db, after, now());
    if (after !== 'never') return;
    // Never, again: what was recorded and is still whole is kept.
    for (const { sha256 } of selectPending(project.db)) {
      if (existsSync(evidenceFile(project.dataDir, sha256))) {
        deleteFreed(project.db, sha256);
      }
    }
  });
  return freeDue(project, env, now);
}

const EVERY_MS = 60 * 60_000;

// The desk server's look at one project: it finishes what was recorded and not yet deleted, and once
// an hour frees what came due. It never throws: a busy database or a held file waits for the next.
export function diskLooker(project: Project, env: Env, freed: () => void): () => void {
  let dueAt = 0;
  return () => {
    try {
      const due = Date.now() >= dueAt;
      if (due) dueAt = Date.now() + EVERY_MS;
      const done = (due ? freeDue : finishFreeing)(project, env);
      if (done.files > 0) freed();
    } catch {
      // closed, busy or not this project's folder: looked at again
    }
  };
}

// Whether the Otea home is past a size, read at most once every half hour: a walk of all it holds.
let measured: { home: string; at: number; bytes: number } | undefined;

export function oteaBytes(env: Env, now = Date.now()): number {
  const home = oteaHome(env);
  if (!measured || measured.home !== home || now - measured.at > 30 * 60_000) {
    measured = { home, at: now, bytes: sizeOf(home).bytes };
  }
  return measured.bytes;
}
