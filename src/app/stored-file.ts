import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  unlinkSync,
  utimesSync,
} from 'node:fs';
import { join } from 'node:path';

// A stored file is named by the hash of its bytes, and what is handed out to read is a copy of it,
// never a link: editing the copy changes nothing handed in. A stored file that no longer has the
// bytes of its name (a link of an older version, edited) is never given as the file handed in.

const CHUNK = 1 << 20;

// The hash of a file, read in pieces.
function hashOf(path: string): string {
  const hash = createHash('sha256');
  const chunk = Buffer.allocUnsafe(CHUNK);
  const fd = openSync(path, 'r');
  try {
    for (let read = readSync(fd, chunk); read > 0; read = readSync(fd, chunk)) {
      hash.update(chunk.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

// What was last read of a file, kept while its number, size and times are the ones read: an edit
// changes at least its change time.
const seen = new Map<string, { stat: string; sha256: string }>();

// Whether a stored file is there and no longer has the bytes of its name. A file that is missing, or
// cannot be read now, is not said changed.
export function storedChanged(path: string, sha256: string): boolean {
  try {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!stat?.isFile()) return false;
    const signature = `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    let known = seen.get(path);
    if (known?.stat !== signature) {
      known = { stat: signature, sha256: hashOf(path) };
      seen.set(path, known);
    }
    return known.sha256 !== sha256;
  } catch {
    return false;
  }
}

export type ReadCopy = { path: string } | { problem: 'missing' | 'changed' | 'blocked' };

// Whether what stands at `path` is still the copy made: a plain file of its own with the stored
// size. The copy carries the stored file's time in whole seconds, which any write moves; only when
// the time differs is it read whole.
function isCopy(path: string, sha256: string, size: bigint, second: bigint): boolean {
  try {
    const copy = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    // More than one name: a hard link, as older versions gave, shares its bytes with the stored file.
    if (!copy?.isFile() || copy.nlink > 1n || copy.size !== size) return false;
    if (copy.mtimeNs === second * 1_000_000_000n) return true;
    if (hashOf(path) !== sha256) return false;
    utimesSync(path, Number(second), Number(second));
    return true;
  } catch {
    return false;
  }
}

// Renames the finished copy into its place, over what stands there: a link is replaced as a name,
// never followed, and a folder stays.
function putInPlace(partial: string, path: string): void {
  try {
    renameSync(partial, path);
  } catch (error) {
    // Windows refuses to rename over a file made read-only.
    const there = lstatSync(path, { throwIfNoEntry: false });
    if (!there || there.isDirectory()) throw error;
    unlinkSync(path);
    renameSync(partial, path);
  }
}

// The copy of the stored file at `stored` to be read as <files>/<folder>/<name>: the one there while
// it still is the file handed in, else one made again, written whole aside and renamed into place (a
// clone where the disk can, so it takes no room). Nothing is written through a link.
export function readCopy(
  stored: string,
  sha256: string,
  files: string,
  folder: string,
  name: string,
): ReadCopy {
  const source = lstatSync(stored, { bigint: true, throwIfNoEntry: false });
  if (!source?.isFile()) return { problem: 'missing' };
  const dir = join(files, folder);
  for (const each of [files, dir]) {
    const stat = lstatSync(each, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) return { problem: 'blocked' };
  }
  const path = join(dir, name);
  const second = source.mtimeNs / 1_000_000_000n;
  if (isCopy(path, sha256, source.size, second)) return { path };
  const partial = join(dir, `.${randomUUID()}.partial`);
  try {
    mkdirSync(dir, { recursive: true });
    copyFileSync(stored, partial, constants.COPYFILE_FICLONE);
    if (hashOf(partial) !== sha256) return { problem: 'changed' };
    utimesSync(partial, Number(second), Number(second));
    putInPlace(partial, path);
    return { path };
  } catch {
    // Another command may have made it meanwhile.
    if (isCopy(path, sha256, source.size, second)) return { path };
    // Gone meanwhile (app/disk.ts took it to the trash), or the disk refused.
    return { problem: existsSync(stored) ? 'blocked' : 'missing' };
  } finally {
    try {
      rmSync(partial, { force: true });
    } catch {
      // Held: it goes with the item's files.
    }
  }
}
