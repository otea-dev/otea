import { useSyncExternalStore } from 'react';
import { apiUrl, currentProjectId, LAST_PROJECT_KEY } from '../base.ts';
import { projectOf } from '../kept-device.ts';
import { dropFiles } from '../kept-files.ts';

// A project the person deleted (here, on another desk, or in a terminal) while this page stands on
// it: every page of that project says so, with the way to another one, never an empty screen.
export type Gone = {
  id: string;
  // Known when this page deleted it; read from the server's kept list otherwise.
  name?: string;
  // Where the page goes to instead (another project served), when the server said.
  next?: string | null;
  // What the delete answered, kept as it came: the page says only what is true of it.
  status?: 'kept' | 'deleted' | 'finishing';
  held?: boolean;
  nothingKept?: boolean;
  conflict?: { home: string; trash: string } | undefined;
};

let gone: Gone | undefined;
const listeners = new Set<() => void>();

export function projectGone(): Gone | undefined {
  return gone;
}

export function markProjectGone(next: Gone): void {
  if (gone?.id === next.id && next.name === undefined) return;
  gone = { ...gone, ...next };
  for (const listener of listeners) listener();
}

export function clearProjectGone(): void {
  gone = undefined;
  for (const listener of listeners) listener();
}

export function useProjectGone(): Gone | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    projectGone,
    projectGone,
  );
}

type Memory = Pick<Storage, 'length' | 'key' | 'getItem' | 'removeItem'>;

// What the browser kept of one project: every entry named for it (kept-device.ts), the last project
// opened when it was this one, and the files it had not sent, so nothing of a deleted project stays
// behind.
export function forgetProjectMemory(id: string, storage?: Memory): number {
  void dropFiles((project) => project === id);
  let kept: Memory | undefined = storage;
  try {
    kept ??= window.localStorage;
  } catch {
    return 0;
  }
  if (!kept) return 0;
  const doomed: string[] = [];
  for (let at = 0; at < kept.length; at += 1) {
    const key = kept.key(at);
    if (key === null) continue;
    if (projectOf(key) === id || (key === LAST_PROJECT_KEY && kept.getItem(key) === id))
      doomed.push(key);
  }
  for (const key of doomed) kept.removeItem(key);
  return doomed.length;
}

// A stream that dropped may have been closed because the project was deleted: one read of the
// project tells (the server answers 410), and the page then says it.
export function probeGone(): void {
  const id = currentProjectId();
  if (id === undefined) return;
  void fetch(apiUrl('/api/project'), { headers: { accept: 'application/json' } })
    .then(async (response) => {
      if (response.status !== 410) return;
      markProjectGone({ id });
    })
    .catch(() => undefined);
}
