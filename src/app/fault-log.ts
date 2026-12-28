// Otea's own recent faults, kept on this computer in `<home>/errors/`: one small file for each
// distinct fault, so the server and the desktop app write at once with no lock and no database, a
// fault that repeats is counted in its file instead of adding one, and deleting the folder empties
// it. Nothing here throws, waits or makes the Otea home. It imports little on purpose: the desktop
// app's main process bundles it.
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FAULT_PLACES,
  type Fault,
  type FaultPlace,
  faultLine,
  KEPT_MS,
  KEPT_PER_PLACE,
  type KeptFault,
  REPORT_ERRORS,
  scrubFault,
} from '../core/fault.ts';

export const faultsDir = (home: string): string => join(home, 'errors');

export type Keeping = {
  home: string;
  where: FaultPlace;
  version: string;
  // What was thrown, scrubbed here; or a fault Otea words itself, with nothing to scrub.
  fault: { error: unknown } | { own: Pick<Fault, 'name' | 'message'> };
  // The folder of Otea's code the frames are kept from: this package, unless the caller is a bundle.
  root?: string;
  // For a page's fault: whether the desk was built with this file. Without it no frame is kept.
  built?: (file: string) => boolean;
  route?: string | undefined;
};

// The same fault again within a second is only counted, and each place writes at most 30 times a
// minute: a loop costs no disk and adds no file.
const AGAIN_MS = 1_000;
const WRITES_A_MINUTE = 30;
const held = new Map<string, { at: number; pending: number }>();
const spent = new Map<string, { since: number; writes: number }>();

function scrubbed({ fault, where, root, built }: Keeping): Fault {
  if ('own' in fault) return { ...fault.own, frames: [] };
  if (where === 'page') return scrubFault(fault.error, built ?? (() => false));
  return scrubFault(fault.error, root ?? fileURLToPath(new URL('../../', import.meta.url)));
}

export function keepFault(keeping: Keeping, now: number = Date.now()): void {
  try {
    const { home, where, version, route } = keeping;
    if (!existsSync(home)) return;
    const fault: Fault = { ...scrubbed(keeping), ...(route ? { route } : {}) };
    const mark = createHash('sha256')
      .update(
        JSON.stringify([
          version,
          fault.name,
          fault.code,
          fault.message,
          fault.route,
          fault.frames.slice(0, 3),
        ]),
      )
      .digest('hex')
      .slice(0, 16);
    const dir = faultsDir(home);
    const path = join(dir, `${where}-${mark}.json`);
    const again = held.get(path);
    if (again && now >= again.at && now - again.at < AGAIN_MS) {
      again.pending++;
      return;
    }
    const share = `${home}|${where}`;
    let budget = spent.get(share);
    if (!budget || now - budget.since >= 60_000 || now < budget.since) {
      budget = { since: now, writes: 0 };
      spent.set(share, budget);
    }
    if (budget.writes >= WRITES_A_MINUTE) {
      if (again) again.pending++;
      return;
    }
    budget.writes++;
    const before = readFault(path, now);
    const time = new Date(now).toISOString();
    const kept: KeptFault = {
      ...fault,
      where,
      version,
      first: before?.first ?? time,
      last: time,
      count: (before?.count ?? 0) + 1 + (again?.pending ?? 0),
    };
    mkdirSync(dir, { recursive: true });
    // A link leads to a folder that is not Otea's: nothing is written nor swept there.
    if (lstatSync(dir).isSymbolicLink()) return;
    // Written whole and moved into place, so a reader never sees half a file.
    const half = `${path}.${process.pid}.tmp`;
    writeFileSync(half, JSON.stringify(kept), { mode: 0o600 });
    // The file's date is the fault's last time, so sweeping reads dates and opens nothing.
    utimesSync(half, now / 1000, now / 1000);
    try {
      renameSync(half, path);
    } catch {
      // Windows refuses while another process reads it: this count is lost, nothing else
      rmSync(half, { force: true });
    }
    if (held.size > 500) held.clear();
    held.set(path, { at: now, pending: 0 });
    if (!before) prune(dir, where, now);
  } catch {
    // a fault that cannot be kept is never a second fault
  }
}

// What a file holds, when it is a fault no older than the log keeps.
function readFault(path: string, now: number): KeptFault | undefined {
  try {
    const read = JSON.parse(readFileSync(path, 'utf8')) as KeptFault;
    const whole =
      FAULT_PLACES.includes(read.where) &&
      typeof read.name === 'string' &&
      typeof read.version === 'string' &&
      typeof read.count === 'number' &&
      Array.isArray(read.frames);
    return whole && now - Date.parse(read.last) <= KEPT_MS ? read : undefined;
  } catch {
    return undefined;
  }
}

const OURS = /^(server|page|desktop)-[0-9a-f]{16}\.json(\.\d+\.tmp)?$/;

const faultFiles = (dir: string): string[] => {
  try {
    return readdirSync(dir).filter((file) => OURS.test(file));
  } catch {
    return [];
  }
};

// Run when a new file appears: what ran out of time (a half-written one of a killed process too)
// and what is past its place's share.
function prune(dir: string, where: FaultPlace, now: number): void {
  const mine: { path: string; last: number }[] = [];
  for (const file of faultFiles(dir)) {
    const path = join(dir, file);
    try {
      const last = statSync(path).mtimeMs;
      if (now - last > KEPT_MS) rmSync(path, { force: true });
      else if (file.startsWith(`${where}-`) && file.endsWith('.json')) mine.push({ path, last });
    } catch {
      // gone or held by another process: the next new fault looks again
    }
  }
  mine.sort((a, b) => b.last - a.last);
  for (const { path } of mine.slice(KEPT_PER_PLACE[where])) rmSync(path, { force: true });
}

// Newest first, by the files' dates: only those asked for are opened.
export function recentFaults(
  home: string,
  now: number = Date.now(),
  most: number = Number.POSITIVE_INFINITY,
): KeptFault[] {
  const dir = faultsDir(home);
  const dated = faultFiles(dir)
    .filter((file) => file.endsWith('.json'))
    .flatMap((file) => {
      const path = join(dir, file);
      try {
        return [{ path, at: statSync(path).mtimeMs }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.at - a.at);
  const read: KeptFault[] = [];
  for (const { path } of dated) {
    if (read.length >= most) break;
    const fault = readFault(path, now);
    if (fault) read.push(fault);
  }
  return read;
}

// The lines a report carries as `data.errors`: what the preview shows is what would be sent.
export function errorLines(home: string, most: number = REPORT_ERRORS, now?: number): string[] {
  const n = Math.max(0, Math.min(REPORT_ERRORS, Math.trunc(most) || 0));
  return recentFaults(home, now, n).map(faultLine);
}

// Keeps what is about to end this process, and changes nothing of how it ends: Node calls the
// monitor before its own handling, for an uncaught error and for a rejection nothing handled.
export function watchCrashes(home: string, version: string): () => void {
  const seen = (error: Error) => keepFault({ home, where: 'server', version, fault: { error } });
  process.on('uncaughtExceptionMonitor', seen);
  return () => {
    process.off('uncaughtExceptionMonitor', seen);
  };
}
