// The files put in a box and not sent yet (the assistant's, a quick note, the new item page, the
// phone's capture), kept on this device with their marks, per project and place, as the box's words
// are: a reload or a closed tab brings them back. They leave it when they are sent or taken off, and
// nothing of them reaches the server before the person sends. IndexedDB holds bytes (a File picked
// lives only in the open page); one record a file, so two tabs never write over each other's. What a
// box has no room for (two tabs filled it, two boxes joined) waits on the device and comes in when
// there is room.

import { useEffect, useRef, useState } from 'react';
import type { Marking } from './components/mark/marks.ts';
import { t } from './i18n/i18n.ts';
import { type FileDraft, MAX_FILES, tooLarge } from './intake-files.ts';
import type { EvidenceRole } from './types.ts';

export type Surface = 'talk' | 'note' | 'new' | 'capture';
// Why a file would be lost with a reload: the box's room is taken, or the device would not keep it.
export type Unkept = 'room' | 'device';

export const KEPT_MAX_MB = 100;
export const KEPT_MS = 30 * 24 * 60 * 60 * 1000;

// The name is the one it had when it held only the quick note's files.
const DB = 'otea-note-draft';
const STORE = 'unsent';
const NOTE_ONLY = 'files';
const CHANNEL = 'otea-unsent-files';

type Kept = {
  id: string;
  set: string;
  // When it was last put or changed there (the month counts from then), when it came to the box
  // (its place among the others; records from before have only `at`) and, within one instant, `n`.
  at: number;
  added?: number;
  n: number;
  name: string;
  type: string;
  lastModified: number;
  bytes: ArrayBuffer;
  role: EvidenceRole;
  module?: string;
  marking?: Marking;
};

const setOf = (project: string, surface: Surface, place: string) =>
  `${project}|${surface}|${place}`;

let made = 0;
// A file's key in the page and on the device: never the same after a reload, nor in another tab.
export const keptKey = (): string => {
  made += 1;
  const random = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return `f-${Date.now().toString(36)}-${made}-${random}`;
};

// The note's files as they were kept before, one record a project.
function takeNoteFiles(db: IDBDatabase, from: IDBObjectStore, to: IDBObjectStore): void {
  const request = from.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) {
      db.deleteObjectStore(NOTE_ONLY);
      return;
    }
    const { id, files } = cursor.value as { id: string; files: Partial<Kept>[] };
    for (const [n, file] of files.entries())
      to.put({
        ...file,
        id: keptKey(),
        set: setOf(id, 'note', ''),
        at: Date.now(),
        n,
        role: 'single',
      });
    cursor.continue();
  };
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      const store = db.createObjectStore(STORE, { keyPath: 'id' });
      store.createIndex('set', 'set');
      store.createIndex('at', 'at');
      const tx = request.transaction;
      if (tx && db.objectStoreNames.contains(NOTE_ONLY))
        takeNoteFiles(db, tx.objectStore(NOTE_ONLY), store);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(mode: IDBTransactionMode, act: (store: IDBObjectStore) => void): Promise<void> {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      act(tx.objectStore(STORE));
    });
  } finally {
    db.close();
  }
}

// One thing at a time, in the order asked: a file taken off never lands before it was put. Never
// throws: a device that cannot (no IndexedDB, no room) answers `failed`.
let tail: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>, failed: T): Promise<T> {
  const done = tail.then(work).catch(() => failed);
  tail = done;
  return done;
}
export const filesKept = async (): Promise<void> => {
  await tail;
};

// What a box of this page has shown since it opened, by key: what closing it takes with it.
const seenHere = new Map<string, Surface>();

// Puts a file on the device; `again`: only if it is still there (one sent meanwhile, by another tab,
// never comes back for a mark made here). False when the device would not take it.
function put(set: string, draft: Slotted, again: boolean): Promise<boolean> {
  made += 1;
  const n = made;
  return inTurn(async () => {
    try {
      const { file, marking, module } = draft;
      const at = Date.now();
      const kept: Kept = {
        id: draft.key,
        set,
        at,
        added: at,
        n,
        name: file.name,
        type: file.type,
        lastModified: file.lastModified,
        bytes: await file.arrayBuffer(),
        role: draft.role,
        ...(module === undefined ? {} : { module }),
        ...(marking ? { marking } : {}),
      };
      await run('readwrite', (store) => {
        if (!again) {
          store.put(kept);
          return;
        }
        const request = store.get(kept.id);
        request.onsuccess = () => {
          const was = request.result as Kept | undefined;
          if (!was) return;
          // A change keeps its place; one moved to another box comes after that box's own.
          const added = was.set === kept.set ? (was.added ?? was.at) : kept.added;
          store.put({ ...kept, added, n: was.n });
        };
      });
      return true;
    } catch (error) {
      // What could not be written over must not come back as it was.
      if (again) await run('readwrite', (store) => store.delete(draft.key)).catch(() => undefined);
      throw error;
    }
  }, false);
}

export type Slotted = FileDraft & { module?: string | undefined };

export async function keepFiles(
  project: string,
  surface: Surface,
  place: string,
  drafts: readonly Slotted[],
): Promise<void> {
  const set = setOf(project, surface, place);
  await Promise.all(
    drafts.filter(({ file }) => !tooLarge(file)).map((draft) => put(set, draft, false)),
  );
}

// What has been there a month, of every project.
const sweep = () =>
  run('readwrite', (store) => {
    const request = store.index('at').openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || (cursor.value as Kept).at > Date.now() - KEPT_MS) return;
      cursor.delete();
      cursor.continue();
    };
  });
export const sweepFiles = (): Promise<void> => inTurn(sweep, undefined);

// Takes off the device every file of the projects `goes` picks, whatever box it is in.
export function dropFiles(goes: (project: string) => boolean): Promise<void> {
  return inTurn(
    () =>
      run('readwrite', (store) => {
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          if (goes((cursor.value as Kept).set.split('|')[0] ?? '')) cursor.delete();
          cursor.continue();
        };
      }),
    undefined,
  );
}

// What was left in a box, oldest first. What has been there a month goes first.
export function readFiles(project: string, surface: Surface, place: string): Promise<Slotted[]> {
  return inTurn(async () => {
    await sweep();
    let kept: Kept[] = [];
    await run('readonly', (store) => {
      const request = store.index('set').getAll(setOf(project, surface, place));
      request.onsuccess = () => {
        kept = request.result as Kept[];
      };
    });
    return kept
      .sort((a, b) => (a.added ?? a.at) - (b.added ?? b.at) || a.n - b.n)
      .map(({ id, name, type, lastModified, bytes, role, module, marking }) => ({
        key: id,
        file: new File([bytes], name, { type, lastModified }),
        role,
        ...(module === undefined ? {} : { module }),
        ...(marking ? { marking } : {}),
      }));
  }, []);
}

function forget(keys: readonly string[]): void {
  if (keys.length === 0) return;
  for (const key of keys) seenHere.delete(key);
  void inTurn(
    () =>
      run('readwrite', (store) => {
        for (const key of keys) store.delete(key);
      }),
    undefined,
  );
}

const listeners = new Set<(keys: ReadonlySet<string>) => void>();
const told = (keys: readonly string[]) => {
  const set = new Set(keys);
  for (const on of listeners) on(set);
};

let channel: BroadcastChannel | null | undefined;
function otherTabs(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  try {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event: MessageEvent<{ sent: string[] }>) => told(event.data.sent);
    // Node's keeps a process alive (the tests).
    (channel as { unref?: () => void }).unref?.();
  } catch {
    channel = null;
  }
  return channel;
}

// The other tabs are told of what left the device for good ("sent", taken off or closed).
function tellOthers(keys: readonly string[]): void {
  if (keys.length > 0) otherTabs()?.postMessage({ sent: [...keys] });
}

// These went: off the device, and off every box that shows them, in this tab and the others.
export function sentFiles(keys: readonly string[]): void {
  if (keys.length === 0) return;
  forget(keys);
  told(keys);
  tellOthers(keys);
}

const shownBy = (surface: Surface) =>
  [...seenHere].filter(([, each]) => each === surface).map(([key]) => key);

// A box opens: what it showed before has nothing to do with this time.
export function openedBox(surface: Surface): void {
  for (const key of shownBy(surface)) seenHere.delete(key);
}

// The person closed a box that lets go of what it showed.
export function closedFiles(surface: Surface): void {
  const keys = shownBy(surface);
  forget(keys);
  tellOthers(keys);
}

// Which of the waiting files a box has room for, by count and by size.
function fitting(waiting: readonly Slotted[], here: readonly Slotted[], max: number): Slotted[] {
  const has = new Set(here.map(({ key }) => key));
  let slots = max - here.length;
  let room = here.reduce((left, { file }) => left - file.size, KEPT_MAX_MB * 1024 * 1024);
  return waiting.filter(({ key, file }) => {
    if (has.has(key) || slots <= 0 || file.size > room) return false;
    slots -= 1;
    room -= file.size;
    return true;
  });
}

type Put = { set: string; draft: Slotted };
type Waiting = Put & { at: string };

// Keeps a surface's boxes on the device as they change, and brings back what was left in the one on
// screen. Says, by key, why a file it holds would be lost with a reload.
export function useKeptFiles({
  project,
  surface,
  boxes,
  place = '',
  change,
  opening = 0,
  max = MAX_FILES,
  shows = true,
}: {
  // Undefined while the page does not know it yet: nothing is read or written then.
  project: string | undefined;
  surface: Surface;
  // What the page holds, by place.
  boxes: Readonly<Record<string, readonly Slotted[]>>;
  place?: string;
  change: (place: string, to: (now: Slotted[]) => Slotted[]) => void;
  // Another one starts the box over: what the page held is let go of, not forgotten.
  opening?: number;
  // How many files a box takes.
  max?: number;
  // False while the box takes nothing in: it is not on screen, or what it held has been sent.
  shows?: boolean;
}): (key: string) => Unkept | undefined {
  const latest = useRef({ boxes, change });
  latest.current = { boxes, change };
  const put_ = useRef(new Map<string, Put>());
  // On the device and not in a box: what was read and what a box has no room for, by key.
  const back = useRef(new Map<string, Waiting>());
  const read = useRef(new Set<string>());
  const started = useRef(opening);
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());
  // Draws again when a read brought something, so it comes into its box.
  const [, setArrived] = useState(0);

  if (started.current !== opening) {
    started.current = opening;
    put_.current = new Map();
    back.current = new Map();
    read.current = new Set();
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new opening reads again
  useEffect(() => {
    if (project === undefined) return;
    const set = setOf(project, surface, place);
    if (read.current.has(set)) return;
    let current = true;
    void readFiles(project, surface, place).then((kept) => {
      if (!current) return;
      read.current.add(set);
      if (kept.length === 0) return;
      for (const draft of kept) back.current.set(draft.key, { at: place, set, draft });
      setArrived((times) => times + 1);
    });
    return () => {
      current = false;
    };
  }, [project, surface, place, opening]);

  useEffect(() => {
    const gone = (keys: ReadonlySet<string>) => {
      for (const key of keys) {
        put_.current.delete(key);
        back.current.delete(key);
      }
      for (const [at, drafts] of Object.entries(latest.current.boxes))
        if (drafts.some(({ key }) => keys.has(key)))
          latest.current.change(at, (now) => now.filter(({ key }) => !keys.has(key)));
    };
    listeners.add(gone);
    otherTabs();
    return () => {
      listeners.delete(gone);
    };
  }, []);

  // What each box holds against what it has room for, the first put first.
  const over = new Set<string>();
  const wanted = new Map<string, { set: string; draft: Slotted }>();
  for (const [at, drafts] of Object.entries(boxes)) {
    let room = KEPT_MAX_MB * 1024 * 1024;
    for (const draft of drafts) {
      // One too big to be sent is not kept: it would come back as a file that cannot go.
      if (tooLarge(draft.file)) continue;
      if (draft.file.size > room) over.add(draft.key);
      else {
        room -= draft.file.size;
        wanted.set(draft.key, { set: setOf(project ?? '', surface, at), draft });
      }
    }
  }

  // Writes a file of a box to the device when it is not there as it is now.
  const keep = (key: string, now: Put) => {
    const was = put_.current.get(key);
    if (
      was &&
      was.set === now.set &&
      was.draft.marking === now.draft.marking &&
      was.draft.role === now.draft.role &&
      was.draft.module === now.draft.module
    )
      return;
    put_.current.set(key, now);
    void put(now.set, now.draft, was !== undefined).then((took) => {
      if (!took) setRefused((before) => new Set(before).add(key));
    });
  };

  useEffect(() => {
    if (project === undefined) return;
    const held = new Set<string>();
    for (const drafts of Object.values(boxes))
      for (const { key } of drafts) {
        held.add(key);
        seenHere.set(key, surface);
        // One that waited and is now in a box is this page's to keep.
        const waited = back.current.get(key);
        if (!waited) continue;
        if (!put_.current.has(key)) put_.current.set(key, waited);
        back.current.delete(key);
      }
    // A box with more than it takes (two joined, an undo): the rest waits on the device.
    for (const [at, drafts] of Object.entries(boxes)) {
      const extra = drafts.slice(max).filter(({ file }) => !tooLarge(file));
      if (extra.length === 0) continue;
      const set = setOf(project, surface, at);
      for (const draft of extra) {
        keep(draft.key, { set, draft });
        back.current.set(draft.key, { at, set, draft });
        put_.current.delete(draft.key);
        wanted.delete(draft.key);
        seenHere.delete(draft.key);
      }
      const keys = new Set(extra.map(({ key }) => key));
      latest.current.change(at, (now) => now.filter(({ key }) => !keys.has(key)));
    }
    for (const [key, now] of wanted) keep(key, now);
    const off = [...put_.current.keys()].filter((key) => !wanted.has(key));
    for (const key of off) put_.current.delete(key);
    forget(off);
    // Another tab shows what the person took off here: not what only stopped being kept.
    tellOthers(off.filter((key) => !held.has(key)));
    // What waits comes in where there is room.
    if (!shows) return;
    for (const at of new Set([...back.current.values()].map((each) => each.at))) {
      const waiting = [...back.current.values()]
        .filter((each) => each.at === at)
        .map(({ draft }) => draft);
      if (fitting(waiting, boxes[at] ?? [], max).length === 0) continue;
      latest.current.change(at, (now) => {
        const more = fitting(waiting, now, max);
        return more.length > 0 ? [...more, ...now] : now;
      });
    }
  });

  return (key) => (over.has(key) ? 'room' : refused.has(key) ? 'device' : undefined);
}

export const lostWords = (why: Unkept): string =>
  why === 'room' ? t('files.lost.room', { mb: KEPT_MAX_MB }) : t('files.lost.device');
