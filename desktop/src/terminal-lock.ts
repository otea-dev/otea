// One install of the terminal's otea at a time per prefix, across every copy of the app on this
// computer (two apps with different user data folders can share one npm prefix).
//
// Where: `locks/` inside the person's Otea home (~/.otea, or $OTEA_HOME) when that home exists: a
// folder of their own, per user, shared by every copy of the app, and never a temp folder another user
// could plant a file in. The home is never made for this. With no home (nobody ran `otea init` here
// yet) the app's own data folder is used instead, passed in: it is the person's own too, and it exists;
// the one limit is that two copies of the app with different data folders, no Otea home and the same
// npm prefix would not see each other's lock.
//
// How it never stands without its holder: the lock is a file written whole under another name and then
// linked into place (a hard link fails if the name is taken), so a kill at any moment leaves either no
// lock or a complete one; a temp file left by a kill is no lock.
//
// How a holder is known: by pid AND start time (a pid handed out again is another program), and
// whatever the holder is, a lock older than the longest an install can last is dead.
//
// How a dead lock is taken over: it is renamed away (only one copy's rename can win) and what was moved
// is checked to be the very lock that was judged dead (by its token); if it was another's live lock, it
// is put back and this copy is told it is busy. It never throws: what cannot be done is `failed`.
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Longer than the longest install: npm's 5 minute limit, the patient asks after it (4 × 20 s), a way
// back and its asks. A lock past this is dead whoever it names.
export const LOCK_MAX_AGE_MS = 20 * 60_000;

export type LockEnv = {
  dir: string;
  pid: number;
  now(): number;
  // Asked without freezing the app's window: asynchronous.
  startOf(pid: number): Promise<number | undefined>;
  alive(pid: number): boolean;
};

export type Taken =
  | { kind: 'held'; release(): void }
  // Another install holds it.
  | { kind: 'busy' }
  // The lock could not be made or a dead one not taken over: nothing says no one else installs.
  | { kind: 'failed' };

// The folder the locks go in: the Otea home's `locks/` when the home is there, else `fallback/locks`.
export function lockDir(env: NodeJS.ProcessEnv, fallback: string): string {
  const home = env.OTEA_HOME && env.OTEA_HOME !== '' ? env.OTEA_HOME : join(homedir(), '.otea');
  return join(existsSync(home) ? home : fallback, 'locks');
}

export const lockFileName = (prefix: string): string =>
  `${createHash('sha256').update(prefix.toLowerCase()).digest('hex').slice(0, 16)}.lock`;

type Held = { pid: number; start: number | null; at: number; token?: string };

function readHolder(file: string): Held | undefined {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (raw === null || typeof raw !== 'object') return undefined;
    const { pid, start, at, token } = raw as Record<string, unknown>;
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return undefined;
    if (typeof at !== 'number' || !Number.isFinite(at)) return undefined;
    return {
      pid,
      start: typeof start === 'number' ? start : null,
      at,
      ...(typeof token === 'string' ? { token } : {}),
    };
  } catch {
    return undefined;
  }
}

// Whether the one that wrote the lock is still running, and the lock is still young.
async function live(held: Held | undefined, env: LockEnv): Promise<boolean> {
  if (held === undefined) return false;
  if (Math.abs(env.now() - held.at) > LOCK_MAX_AGE_MS) return false;
  if (!env.alive(held.pid)) return false;
  if (held.start === null) return true;
  const now = await env.startOf(held.pid);
  // Both starts known: the same program only if they agree. One unknown: it stands until it is old.
  return now === undefined ? true : now === held.start;
}

export async function takeLock(prefix: string, env: LockEnv): Promise<Taken> {
  try {
    // Only `locks/` itself, inside a folder that is there: never its parents (not the Otea home).
    try {
      mkdirSync(env.dir, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return { kind: 'failed' };
    }
    // A folder that is a link, or (on unix) another user's, is not ours to keep a lock in.
    const dir = lstatSync(env.dir);
    if (!dir.isDirectory()) return { kind: 'failed' };
    if (typeof process.getuid === 'function' && dir.uid !== process.getuid())
      return { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
  const name = lockFileName(prefix);
  const lock = join(env.dir, name);
  const token = randomBytes(8).toString('hex');
  const temp = join(env.dir, `${name.slice(0, 16)}.${env.pid}.${token}.tmp`);
  const body: Held = {
    pid: env.pid,
    start: (await env.startOf(env.pid)) ?? null,
    at: env.now(),
    token,
  };
  try {
    const fd = openSync(temp, 'wx', 0o600);
    try {
      writeSync(fd, JSON.stringify(body));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    rmSync(temp, { force: true });
    return { kind: 'failed' };
  }
  const release = (): void => {
    try {
      // Only its own: another's lock, taken meanwhile, stays.
      if (readHolder(lock)?.token === token) unlinkSync(lock);
    } catch {
      // Nothing to do: it ends by its age.
    }
  };
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        linkSync(temp, lock);
        return { kind: 'held', release };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return { kind: 'failed' };
      }
      const judged = readHolder(lock);
      if (await live(judged, env)) return { kind: 'busy' };
      // Dead, planted or unreadable. Moved away, not deleted: of two copies that judged it dead only
      // one rename finds it; the other's finds a lock that is not there (or a new one, below).
      const away = join(
        env.dir,
        `${name.slice(0, 16)}.${env.pid}.${randomBytes(4).toString('hex')}.dead`,
      );
      try {
        renameSync(lock, away);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        return { kind: 'failed' };
      }
      const moved = readHolder(away);
      const same =
        judged?.token === moved?.token && judged?.pid === moved?.pid && judged?.at === moved?.at;
      if (!same) {
        // What was moved is not the lock that was judged: a live lock another copy had just made.
        // Put it back; this copy is told it is busy.
        try {
          linkSync(away, lock);
        } catch {
          // Another took its place meanwhile: nothing more can be undone here.
        }
        rmSync(away, { force: true });
        return { kind: 'busy' };
      }
      try {
        unlinkSync(away);
      } catch {
        // A moved-away dead lock that stays is no lock.
      }
    }
    return { kind: 'failed' };
  } finally {
    try {
      unlinkSync(temp);
    } catch {
      // Already gone.
    }
  }
}
