import { apiUrl } from '../base.ts';
import { dropDeleted } from '../kept-device.ts';
import { readOf } from '../offline/sync-state.ts';
import { serverMessage, unreachable } from '../remote.ts';

// What adding and deleting a project ask of the server. Every call is the desk's own (the computer's
// signed-in browser): a phone is refused by the server, and never offered the buttons.

// A number the server could not read is null: it is said as not known, never as zero.
export type Facts = {
  items: number | null;
  open: number | null;
  messages: number | null;
  notes: number | null;
  files: number | null;
  bytes: number | null;
  boards: number | null;
  agents: { name: string; holding: number }[] | null;
  phones: number | null;
  hooks: string[];
};

export type RemovalView =
  | { id: string; name: string; canDelete: false; reason: 'local' }
  | {
      id: string;
      name: string;
      canDelete: true;
      facts: Facts;
      paths: string[];
      olderCopy: string | null;
    };

export type Removed = {
  id: string;
  name: string;
  status: 'kept' | 'deleted' | 'finishing';
  // Kept, and its folder moves into the trash when the program that holds it lets go.
  held: boolean;
  nothingKept?: true;
  conflict?: { home: string; trash: string };
  paths: string[];
  next: string | null;
};

export type Kept = {
  id: string;
  name: string;
  deletedAt: string;
  // At least this many days are left: the days are counted as lived, never read off a date.
  daysLeft: number;
  folderHeld: boolean;
  conflict?: { home: string; trash: string };
  // A project with this id is registered and a parked copy stays; neither folder holds its data; or the
  // folder of the trash has no manifest Otea can read.
  alsoLive?: boolean;
  dataMissing?: boolean;
  unreadable?: boolean;
  // Deleted for good, its folder still to go.
  finishing?: boolean;
  linked?: boolean;
  kept: boolean;
  paths: { path: string; kind: 'folder' | 'repo'; missing: boolean }[];
  facts: Facts;
};

export type Restored = {
  id: string;
  name: string;
  paths: { path: string; result: 'linked' | 'gone' | 'taken'; takenBy?: string }[];
  sameName: string[];
};

export type FolderCheck =
  | { state: 'invalid'; reason: 'empty' | 'relative' | 'long' }
  | { state: 'missing' | 'not_folder' | 'unwritable' | 'network' | 'slow' }
  | { state: 'has_project' | 'inside_project'; id: string; name: string; root: string }
  | { state: 'local'; root: string }
  | { state: 'new'; root: string; name: string; git: boolean; inRepo: boolean };

export type Added = { id: string; name: string; created: boolean };

// `root`: the computer's own API (/api/...), which answers whether or not this page's project stands.
async function call<T>(
  path: string,
  init: { method: string; body?: unknown },
  root = false,
  answered?: (body: T, headers: Headers) => void,
) {
  const response = await fetch(root ? path : apiUrl(path), {
    method: init.method,
    headers: {
      accept: 'application/json',
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  }).catch(() => {
    throw new Error(unreachable());
  });
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(serverMessage(body, response.status));
  answered?.(body as T, response.headers);
  return body as T;
}

export const readRemoval = () => call<RemovalView>('/api/project/removal', { method: 'GET' });

export const deleteProject = (body: {
  mode: 'keep' | 'now';
  name?: string;
  withAgents?: boolean;
}) => call<Removed>('/api/project/removal', { method: 'POST', body });

// The computer's own answer (never a copy kept for when it is away) says what the person deleted:
// this device drops what it held unsent of it.
export const readKept = () =>
  call<Kept[]>('/api/projects/kept', { method: 'GET' }, true, (listed, headers) => {
    if (readOf(headers).kind === 'fresh') void dropDeleted(listed);
  });

export const restoreKept = (id: string) =>
  call<Restored>(
    `/api/projects/kept/${encodeURIComponent(id)}/restore`,
    { method: 'POST', body: {} },
    true,
  );

export const purgeKept = (id: string, name: string) =>
  call<Removed>(
    `/api/projects/kept/${encodeURIComponent(id)}/purge`,
    { method: 'POST', body: { name } },
    true,
  );

export const checkFolder = (path: string, network = false) =>
  call<FolderCheck>('/api/projects/check', { method: 'POST', body: { path, network } });

export const addProject = (path: string, here = false, network = false) =>
  call<Added>('/api/projects', { method: 'POST', body: { path, here, network } });
