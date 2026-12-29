// One landing at a time per repository, across every process on this computer (the desk's server, a
// terminal's `otea land`), the way the desktop app keeps one install at a time per prefix
// (desktop/src/terminal-lock.ts).
//
// How it never stands without its holder: the lock is a file written whole under another name and then
// linked into place (a hard link fails if the name is taken), so a kill at any moment leaves either no
// lock or a complete one; a temp file left by a kill is no lock.
//
// How a holder is known: by pid AND start time (a pid handed out again is another program, and the
// desk's own process may be the one that has it now), and by its beat: the holder touches the file
// while it works, and a lock untouched for `staleMs` is dead whatever it names (a process that hangs
// holds nothing for ever).
//
// How a dead lock is taken over: it is renamed away (only one process's rename can win) and what was
// moved is checked to be the very lock that was judged dead (its token); if it was another's live lock
// it is put back and this process is told it is busy. It never throws: what cannot be done is `failed`.
//
// A lock whose content cannot be read is judged by its beat alone: its holder renews it even then
// (`touch`), so one nobody touched for `staleMs` is dead; a newer one is refused, naming the file.
//
// Waiting for a busy lock has an end: `waitMs`, and then the answer is `busy` with who holds it and
// since when, for the person to read.
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  type Stats,
  statSync,
  unlinkSync,
  utimesSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { identityOf } from './process-start.ts';

// A lock nobody touched for this long is dead, whoever it names: a landing beats every minute.
export const LOCK_STALE_MS = 10 * 60_000;

// What a file system says while another process deletes or reads the lock (Windows): contention.
const TRANSIENT = new Set(['EPERM', 'EACCES', 'EBUSY']);
// How many times in a row a lock may change under one taker before it says it cannot tell.
const SPINS = 200;

export type LockEnv = {
  pid: number;
  now(): number;
  startOf(pid: number): Promise<number | undefined>;
  alive(pid: number): boolean;
  waitMs?: number;
  staleMs?: number;
  pollMs?: number;
};

export type Taken =
  // `held`: whether the lock is still this process's own (it is looked at before each push).
  | { kind: 'held'; release(): void; touch(): void; held(): boolean }
  // Another process holds it: who, and since when.
  | { kind: 'busy'; pid: number; since: number }
  // The lock could not be made, or a dead one not taken over: nothing says nobody else lands.
  | { kind: 'failed'; why: string };

type Held = { pid: number; start: number | null; at: number; token: string };

// The system would not say what the lock is (another process has it open, too many files): it is
// not known to be dead, so nobody takes it. «It does not exist» is the one failure that says so.
class Unknown extends Error {}

const unlessGone = (error: unknown): void => {
  const code = (error as NodeJS.ErrnoException).code;
  // A folder under the name is no lock, and the system did say what it is.
  if (code !== 'ENOENT' && code !== 'EISDIR') throw new Unknown((error as Error).message);
};

// The lock's own entry, which may answer when its content does not; none when even that does not.
function entryOf(file: string): Stats | undefined {
  try {
    return lstatSync(file);
  } catch {
    return undefined;
  }
}

// Who the lock names; none when there is no lock or what is there says nothing.
function readHolder(file: string): Held | undefined {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    unlessGone(error);
    return undefined;
  }
  try {
    const raw: unknown = JSON.parse(text);
    if (raw === null || typeof raw !== 'object') return undefined;
    const { pid, start, at, token } = raw as Record<string, unknown>;
    if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return undefined;
    if (typeof at !== 'number' || !Number.isFinite(at)) return undefined;
    if (typeof token !== 'string') return undefined;
    return { pid, start: typeof start === 'number' ? start : null, at, token };
  } catch {
    return undefined;
  }
}

// Whether the one that wrote the lock still runs (that very process) and beats.
async function live(file: string, held: Held | undefined, env: LockEnv): Promise<boolean> {
  if (held === undefined) return false;
  let touched = held.at;
  try {
    touched = Math.max(touched, statSync(file).mtimeMs);
  } catch (error) {
    unlessGone(error);
    return false;
  }
  if (env.now() - touched > (env.staleMs ?? LOCK_STALE_MS)) return false;
  if (!env.alive(held.pid)) return false;
  // Noted with no start (the system would not say): it stands while it beats.
  if (held.start === null) return true;
  const now = await env.startOf(held.pid);
  // The one judgement of start times (app/process-start.ts): the same program, or none can be told: it
  // stands while it beats. Another program under the same id, or one that is not the one noted, does not.
  const who = identityOf(now, held.start);
  return who === 'same' || who === 'unknown';
}

export async function takeRepoLock(dir: string, env: LockEnv): Promise<Taken> {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) return { kind: 'failed', why: `${dir} is not a folder` };
  } catch (error) {
    return { kind: 'failed', why: `${dir} cannot be made: ${(error as Error).message}` };
  }
  const lock = join(dir, 'lock');
  const token = randomBytes(8).toString('hex');
  const temp = join(dir, `${env.pid}.${token}.tmp`);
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
  } catch (error) {
    rmSync(temp, { force: true });
    return { kind: 'failed', why: `the lock could not be written: ${(error as Error).message}` };
  }
  // The file that was linked into place, to know it by when it cannot be read.
  let linked: number | undefined;
  // Not known is not «ours»: a push waits for a look that says so.
  const mine = () => {
    try {
      return readHolder(lock)?.token === token;
    } catch {
      return false;
    }
  };
  const release = (): void => {
    try {
      // Only its own: another's lock, taken meanwhile, stays.
      if (mine()) unlinkSync(lock);
    } catch {
      // Nothing to do: it ends by its beat.
    }
  };
  // Its beat goes on while it cannot be read: a holder that lives is never taken for a dead one.
  const beats = () => {
    try {
      return readHolder(lock)?.token === token;
    } catch {
      return !!linked && entryOf(lock)?.ino === linked;
    }
  };
  const touch = (): void => {
    try {
      if (beats()) {
        const at = new Date();
        utimesSync(lock, at, at);
      }
    } catch {
      // The next beat.
    }
  };
  const until = Date.now() + (env.waitMs ?? 0);
  let retaken = 0;
  try {
    for (;;) {
      let busy: Taken = { kind: 'failed', why: 'the lock could not be taken' };
      try {
        linkSync(temp, lock);
        linked = entryOf(lock)?.ino;
        return { kind: 'held', release, touch, held: mine };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code ?? '';
        // Windows says it is busy, not that the name is taken, while another process deletes or
        // reads the file: the same contention, tried again in a moment.
        if (TRANSIENT.has(code)) {
          if (++retaken > SPINS) return { kind: 'failed', why: 'the lock kept changing under it' };
          await new Promise((resume) => setTimeout(resume, 5));
          continue;
        }
        if (code !== 'EEXIST')
          return {
            kind: 'failed',
            why: `the lock could not be linked: ${(error as Error).message}`,
          };
      }
      let judged: Held | undefined;
      let stands: boolean | string;
      // A lock that cannot be read and that nobody has touched for long.
      let abandoned: Stats | undefined;
      try {
        judged = readHolder(lock);
        stands = await live(lock, judged, env);
      } catch (error) {
        if (!(error instanceof Unknown)) throw error;
        const seen = entryOf(lock);
        const touched = Math.max(judged?.at ?? 0, seen?.mtimeMs ?? 0);
        if (seen && env.now() - touched > (env.staleMs ?? LOCK_STALE_MS)) {
          abandoned = seen;
          stands = false;
        } else {
          stands = `${lock} (${error.message}). If no landing or check of this repository is running, delete that file and run the command again`;
        }
      }
      if (typeof stands === 'string') {
        busy = { kind: 'failed', why: `the lock could not be looked at: ${stands}` };
      } else if (stands) {
        busy = { kind: 'busy', pid: judged?.pid ?? 0, since: judged?.at ?? 0 };
      } else {
        // Dead, planted or unreadable. Moved away, not deleted: of two processes that judged it dead
        // only one rename finds it; the other's finds no lock (or a new one, below).
        const away = join(dir, `${env.pid}.${randomBytes(4).toString('hex')}.dead`);
        let moved = false;
        try {
          renameSync(lock, away);
          moved = true;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code ?? '';
          if (TRANSIENT.has(code)) {
            if (++retaken > SPINS)
              return { kind: 'failed', why: 'the lock kept changing under it' };
            await new Promise((resume) => setTimeout(resume, 5));
            continue;
          }
          if (code !== 'ENOENT')
            return {
              kind: 'failed',
              why: `a dead lock could not be moved: ${(error as Error).message}`,
            };
        }
        if (moved) {
          let taken: Held | undefined;
          let looked = true;
          try {
            taken = readHolder(away);
          } catch {
            looked = false;
          }
          const gone = abandoned && entryOf(away);
          const same = abandoned
            ? gone?.ino === abandoned.ino && gone?.mtimeMs === abandoned.mtimeMs
            : looked &&
              judged?.token === taken?.token &&
              judged?.pid === taken?.pid &&
              judged?.at === taken?.at;
          if (!same) {
            // What was moved is not the lock that was judged: a live lock another process had just
            // made. Put it back; this process is told it is busy.
            try {
              linkSync(away, lock);
            } catch {
              // Another took its place meanwhile: nothing more can be undone here.
            }
            busy = { kind: 'busy', pid: taken?.pid ?? 0, since: taken?.at ?? 0 };
          }
          try {
            rmSync(away, { force: true });
          } catch {
            // Left beside the lock under its own name: it is no lock.
          }
          if (same && ++retaken > SPINS)
            return { kind: 'failed', why: 'a dead lock was taken over again and again' };
          if (same) continue;
        } else {
          // The lock was there a moment ago and is not now (its holder let go): take it, in a moment.
          if (++retaken > SPINS) return { kind: 'failed', why: 'the lock kept changing under it' };
          await new Promise((resume) => setTimeout(resume, 2));
          continue;
        }
      }
      if (Date.now() >= until) return busy;
      await new Promise((resume) => setTimeout(resume, env.pollMs ?? 250));
    }
  } finally {
    rmSync(temp, { force: true });
  }
}
