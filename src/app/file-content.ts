import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmdirSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { putInPlace } from './stored-file.ts';

// The bytes of a file on their way in: in memory, or in a file on disk, which is read in parts and
// whole only where its format has to be parsed (a diff, a diagram, a picture that carries marks).
// What waits on disk before it is stored waits in the project's own data folder, one folder for each
// request or command, under `incoming/`.

export class DiskFile {
  path: string;
  readonly length: number;
  readonly sha256: string;
  // Waiting under incoming/: stored by moving it into place.
  staged: boolean;

  constructor(path: string, length: number, sha256: string, staged: boolean) {
    this.path = path;
    this.length = length;
    this.sha256 = sha256;
    this.staged = staged;
  }

  // Those bytes of it, as Buffer's subarray gives them.
  subarray(start: number, end: number): Buffer {
    const part = Buffer.alloc(Math.max(0, Math.min(end, this.length) - start));
    const fd = openSync(this.path, 'r');
    try {
      return part.subarray(0, readSync(fd, part, 0, part.length, start));
    } finally {
      closeSync(fd);
    }
  }

  read(): Buffer {
    return readFileSync(this.path);
  }

  // False when the target stands on another volume: it is copied there instead.
  moveTo(target: string): boolean {
    const folder = dirname(this.path);
    try {
      putInPlace(this.path, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EXDEV') return false;
      throw error;
    }
    this.path = target;
    this.staged = false;
    try {
      rmdirSync(folder);
    } catch {
      // Others still wait there.
    }
    return true;
  }

  // Takes out what still waits; its folder goes once empty.
  discard(): void {
    if (!this.staged) return;
    try {
      rmSync(this.path, { force: true });
      rmdirSync(dirname(this.path));
    } catch {
      // Held, or not the last one there: what is left goes at a later start.
    }
    this.staged = false;
  }
}

export type FileContent = Buffer | DiskFile;

export const wholeOf = (content: FileContent): Buffer =>
  Buffer.isBuffer(content) ? content : content.read();

export const sha256Of = (content: FileContent): string =>
  Buffer.isBuffer(content) ? createHash('sha256').update(content).digest('hex') : content.sha256;

const INCOMING = 'incoming';

// A new folder for what one request or command brings, named after the process that fills it.
export function stagingFolder(dataDir: string): string {
  const folder = join(dataDir, INCOMING, `${process.pid}-${randomUUID()}`);
  mkdirSync(folder, { recursive: true });
  return folder;
}

export function writeAll(fd: number, bytes: Uint8Array): void {
  for (let at = 0; at < bytes.length; ) at += writeSync(fd, bytes, at);
}

const PART = 1 << 20;

// The file at `path` as it is now, copied in parts to wait in the project: what is stored later is
// what was read here, whatever is written to the original meanwhile.
export function stageCopy(dataDir: string, path: string): DiskFile {
  const folder = stagingFolder(dataDir);
  const copy = join(folder, '0');
  const hash = createHash('sha256');
  const part = Buffer.allocUnsafe(PART);
  let length = 0;
  try {
    const from = openSync(path, 'r');
    try {
      const to = openSync(copy, 'wx');
      try {
        for (let read = readSync(from, part); read > 0; read = readSync(from, part)) {
          hash.update(part.subarray(0, read));
          writeAll(to, part.subarray(0, read));
          length += read;
        }
      } finally {
        closeSync(to);
      }
    } finally {
      closeSync(from);
    }
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
  return new DiskFile(copy, length, hash.digest('hex'), true);
}

// How long a folder of a process that still seems to run is left: its number may be another's now.
const STALE_MS = 24 * 60 * 60_000;

// What requests and commands that died left waiting.
export function clearStaging(
  dataDir: string,
  alive: (pid: number) => boolean,
  now = Date.now(),
): void {
  const incoming = join(dataDir, INCOMING);
  let names: string[];
  try {
    names = readdirSync(incoming);
  } catch {
    return;
  }
  for (const name of names) {
    const folder = join(incoming, name);
    try {
      const pid = Number(name.split('-')[0]);
      if (alive(pid) && now - statSync(folder).mtimeMs < STALE_MS) continue;
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // Held: looked at again at a later start.
    }
  }
}
