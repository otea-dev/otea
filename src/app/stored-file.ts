import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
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

export type ReadCopy = { path: string } | { problem: 'missing' | 'changed' | 'blocked' | 'full' };

// No room left, or none left for this person.
const FULL = new Set(['ENOSPC', 'EDQUOT']);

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

// Takes out `path` if it is a link of an older version: a plain file with more than one name. Only
// that name goes and nothing is written. False when it is there and cannot be taken out now.
function takeOutLink(path: string, unlink: (path: string) => void = unlinkSync): boolean {
  try {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (stat?.isFile() && stat.nlink > 1n) unlink(path);
    return true;
  } catch (error) {
    // Another process took it out first.
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

// The links older versions gave are taken out the first time a project is opened, not only as each
// file is asked for again: an edit of one still changes what was handed in. A few folders at a time,
// behind whatever else runs, so nothing waits to open. files/.copies says it was done; it is written
// only after a whole pass, so what is held open, or a pass cut short, is tried at the next open. No
// folder that is a link is entered.
const DONE = '.copies';
const AT_A_TIME = 50;
const passes = new Map<string, Promise<boolean>>();

export function takeOutOldLinks(
  dataDir: string,
  unlink: (path: string) => void = unlinkSync,
): Promise<boolean> {
  const files = join(dataDir, 'files');
  let pass = passes.get(files);
  if (!pass) {
    pass = passOver(files, unlink).finally(() => passes.delete(files));
    passes.set(files, pass);
  }
  return pass;
}

async function passOver(files: string, unlink: (path: string) => void): Promise<boolean> {
  // Not even looked for while the project opens.
  await new Promise<void>((next) => setImmediate(next));
  try {
    if (!lstatSync(files, { throwIfNoEntry: false })?.isDirectory()) return true;
    const done = join(files, DONE);
    if (lstatSync(done, { throwIfNoEntry: false })) return true;
    const found = readdirSync(files, { withFileTypes: true });
    const folders = found.filter((each) => each.isDirectory());
    let whole = true;
    for (let at = 0; at < folders.length; at += AT_A_TIME) {
      await new Promise<void>((next) => setImmediate(next));
      for (const folder of folders.slice(at, at + AT_A_TIME)) {
        const dir = join(files, folder.name);
        try {
          for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isFile()) whole = takeOutLink(join(dir, entry.name), unlink) && whole;
          }
        } catch (error) {
          whole &&= (error as NodeJS.ErrnoException).code === 'ENOENT';
        }
      }
    }
    if (whole) writeFileSync(done, '');
    return whole;
  } catch {
    // The project went meanwhile, or the disk refused: the next open tries again.
    return false;
  }
}

// Renames the finished copy into its place, over what stands there: a link is replaced as a name,
// never followed, and a folder stays.
export function putInPlace(partial: string, path: string): void {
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
  // Asked first: a copy made before the change would else be given with no word of it.
  if (storedChanged(stored, sha256)) {
    // A link of an older version left here would go on changing what is stored.
    takeOutLink(path);
    return { problem: 'changed' };
  }
  const second = source.mtimeNs / 1_000_000_000n;
  if (isCopy(path, sha256, source.size, second)) return { path };
  const partial = join(dir, `.${randomUUID()}.partial`);
  try {
    mkdirSync(dir, { recursive: true });
    copyFileSync(stored, partial, constants.COPYFILE_FICLONE);
    // Changed while it was copied.
    if (hashOf(partial) !== sha256) return { problem: 'changed' };
    utimesSync(partial, Number(second), Number(second));
    putInPlace(partial, path);
    return { path };
  } catch (error) {
    // Another command may have made it meanwhile.
    if (isCopy(path, sha256, source.size, second)) return { path };
    // Gone meanwhile (app/disk.ts took it to the trash), or the disk refused.
    if (!existsSync(stored)) return { problem: 'missing' };
    return { problem: FULL.has((error as NodeJS.ErrnoException).code ?? '') ? 'full' : 'blocked' };
  } finally {
    try {
      rmSync(partial, { force: true });
    } catch {
      // Held: it goes with the item's files.
    }
  }
}
