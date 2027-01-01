import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';

// Reading a JSON file and writing a file whole: aside, then renamed into place.

// What a kill can leave beside a file that was being written.
export const HALF = /\.[0-9a-f]{12}\.otea-tmp$/;

// A name to write aside at. `tag` (hex) says whose it is, where more than one account writes.
export const halfOf = (path: string, tag = ''): string =>
  `${path}.${tag}${randomBytes(6 - tag.length / 2).toString('hex')}.otea-tmp`;
export const isHalfOf = (name: string, tag: string): boolean =>
  HALF.test(name) && name.slice(-'.otea-tmp'.length - 12).startsWith(tag);

export type ReadFile =
  // Not there.
  | { kind: 'none' }
  | { kind: 'file'; bytes: Buffer; writtenMs: number }
  // There, and it cannot be read.
  | { kind: 'bad' };

export function readWhole(path: string): ReadFile {
  try {
    const bytes = readFileSync(path);
    return { kind: 'file', bytes, writtenMs: statSync(path).mtimeMs };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return { kind: 'bad' };
    // A link to nothing is something the person keeps there: nothing is written over it.
    return lstatSync(path, { throwIfNoEntry: false }) ? { kind: 'bad' } : { kind: 'none' };
  }
}

// The object a JSON file holds; undefined when it holds no whole object. The parser's own message
// quotes the file, which may hold a secret, so it goes nowhere.
export function objectIn(bytes: Buffer): Record<string, unknown> | undefined {
  try {
    // An editor may have written a byte order mark before it.
    const value: unknown = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
    return value as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

export const asJson = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

// Windows says so while another process has the file open.
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);

function renameOver(from: string, to: string): void {
  for (let tried = 0; ; tried++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (tried >= 20 || !BUSY.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

// Writes `text` at `path`, only while what is there is still what was read (`before`; none: nothing).
// False when it is not: nothing was written. A link keeps being one: its file is what is written.
//
// `noted` is told the file written aside before it is renamed into place, and told none before that
// file is taken away unrenamed: while it is named and not there, the write was done.
export function writeWhole(
  path: string,
  text: string,
  before: ReadFile,
  noted?: (half: string | undefined) => void,
  tag = '',
): boolean {
  const target = before.kind === 'file' ? realpathSync(path) : path;
  const half = halfOf(target, tag);
  const mode = before.kind === 'file' ? statSync(target).mode & 0o777 : 0o600;
  writeFileSync(half, text, { flag: 'wx', mode, flush: true });
  const drop = () => {
    noted?.(undefined);
    unlinkSync(half);
  };
  try {
    chmodSync(half, mode);
    noted?.(half);
    const same = unchanged(path, before);
    if (same) renameOver(half, target);
    else drop();
    return same;
  } catch (error) {
    try {
      drop();
    } catch {
      // The next sync takes it out.
    }
    throw error;
  }
}

function unchanged(path: string, before: ReadFile): boolean {
  const now = readWhole(path);
  return before.kind === 'file'
    ? now.kind === 'file' && now.bytes.equals(before.bytes)
    : now.kind === 'none';
}

// Takes the file at `path` away (a link: the link), only while it is still what was read.
export function removeWhole(path: string, before: ReadFile): boolean {
  const same = unchanged(path, before);
  if (same && before.kind === 'file') unlinkSync(path);
  return same;
}
