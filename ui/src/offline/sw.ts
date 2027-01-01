import { flush, sendWith } from './capture-queue.ts';
import { idbQueue } from './idb-queue.ts';
import { SYNC_TAG } from './register.ts';
import {
  abandoned,
  carriedFirst,
  carryOver,
  fillShell,
  type Held,
  installShell,
  olderThan,
  pageKept,
  readMark,
} from './sw-install.ts';
import {
  clickTarget,
  closeShown,
  closeTag,
  openFromClick,
  pushNotification,
  type WindowLike,
} from './sw-push.ts';
import { SHELL_KEY, swRoute } from './sw-routes.ts';
import {
  type Background,
  CARRY_CACHE,
  type CacheLike,
  cacheFirst,
  DATA_CACHE,
  dataCacheFor,
  forgetLiveOnly,
  homeFirst,
  networkFirst,
  newLink,
  RUNTIME_CACHE,
  rememberProject,
  renewRuntime,
  SHELL_CACHE,
  shellCache,
  shellNames,
} from './sw-strategies.ts';

// The installed app's service worker, built on its own into /sw.js (sw-build.ts puts the version
// and the files to keep in place of these two). Registered over HTTPS only (register.ts).

declare const __OTEA_VERSION__: string;
declare const __OTEA_PRECACHE__: string[];
declare const __OTEA_RUNTIME__: string[];

// The few service-worker calls this file makes: the DOM's types do not describe a worker's scope.
type ExtendableEvent = Event & { waitUntil(promise: Promise<unknown>): void };
type FetchEvent = ExtendableEvent & { request: Request; respondWith(r: Promise<Response>): void };
type SyncEvent = ExtendableEvent & { tag: string };
type MessageEvt = ExtendableEvent & {
  data: unknown;
  source: { postMessage(message: unknown): void } | null;
};
type PushEvt = ExtendableEvent & { data: { json(): unknown } | null };
type ClickEvt = ExtendableEvent & { notification: { data: unknown; close(): void } };
type Scope = {
  location: Location;
  skipWaiting(): Promise<void>;
  registration: {
    showNotification(title: string, options: NotificationOptions): Promise<void>;
    getNotifications(filter: { tag: string }): Promise<readonly { close(): void }[]>;
  };
  clients: {
    claim(): Promise<void>;
    matchAll(options?: { type: 'window'; includeUncontrolled: boolean }): Promise<WindowLike[]>;
    openWindow(url: string): Promise<unknown>;
  };
  addEventListener(type: 'install' | 'activate', fn: (e: ExtendableEvent) => void): void;
  addEventListener(type: 'fetch', fn: (e: FetchEvent) => void): void;
  addEventListener(type: 'sync', fn: (e: SyncEvent) => void): void;
  addEventListener(type: 'message', fn: (e: MessageEvt) => void): void;
  addEventListener(type: 'push', fn: (e: PushEvt) => void): void;
  addEventListener(type: 'notificationclick', fn: (e: ClickEvt) => void): void;
};

const sw = self as unknown as Scope;
const VERSION = __OTEA_VERSION__;
const PRECACHE = __OTEA_PRECACHE__;
const PRECACHED = new Set(PRECACHE);
const RUNTIME = new Set(__OTEA_RUNTIME__);
const origin = sw.location.origin;

const opened = (name: string): Promise<CacheLike> =>
  caches.open(name).then((cache) => ({
    match: (key) => cache.match(key),
    put: (key, response) => cache.put(key, response),
    keys: () => cache.keys().then((requests) => requests.map((request) => request.url)),
    delete: (key) => cache.delete(key),
  }));

const net = (request: Request | string) => fetch(request);

// What this worker knows of the PC while it runs: found down once, the next reads answer from the
// cache at once (TS-33).
const link = newLink();

// Answers with `answer`, keeping the worker alive for what goes on after it (a late answer kept, a
// check on the PC).
function respond(event: FetchEvent, answer: (background: Background) => Promise<Response>): void {
  const tasks: Promise<unknown>[] = [];
  const response = answer((task) => void tasks.push(task));
  event.respondWith(response);
  event.waitUntil(response.then(() => Promise.allSettled(tasks)).catch(() => undefined));
}

// What this version keeps, and what the older versions kept (sw-install.ts).
async function shellInstall() {
  const names = await caches.keys();
  const before = names.filter(
    (name) => name.startsWith(SHELL_CACHE) && name !== shellCache(VERSION),
  );
  return {
    list: PRECACHE,
    cache: await opened(shellCache(VERSION)),
    older: await Promise.all(before.map(opened)),
    net: (path: string) => fetch(path),
  };
}

// A new version fills its own cache, a file at a time and resuming where an earlier try stopped
// (sw-install.ts), and the old one stays whole until it is. Then it takes over by itself: a page
// that was kept from long ago cannot be asked to apply it, and it has nothing to lose, since what
// opens the app is in the cache. The pages that are open reload into it when they are out of the
// person's way (register.ts).
sw.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      // The partial caches of releases that never finished installing go first: one release per
      // cut install would otherwise pile up until something activates.
      const gone = abandoned(shellCache(VERSION), await heldShells());
      await Promise.all(gone.map((name) => caches.delete(name)));
      await installShell(await shellInstall());
      await sw.skipWaiting();
    })(),
  );
});

// The shell caches there are, each with what its install left: when it began and whether it got whole.
async function heldShells(): Promise<Held[]> {
  const names = shellNames(await caches.keys());
  return Promise.all(
    names.map(async (name) => ({ name, mark: await readMark(await opened(name)) })),
  );
}

// Activating drops only the versions older than this one, and only once this one can open the app:
// a newer version may still be installing and its cache is not ours to delete, and a version whose
// page is not all kept (a cache the browser evicted) leaves the old one where it is. What the old
// version had that this one does not list stays for the pages still open on it (sw-install.ts).
sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const own = await opened(shellCache(VERSION));
      if (!(await pageKept(PRECACHE, own))) {
        await installShell(await shellInstall()).catch(() => undefined);
      }
      if (await pageKept(PRECACHE, own)) {
        const held = await heldShells();
        const older = olderThan(shellCache(VERSION), held);
        await carryOver({
          older: await Promise.all(older.map(opened)),
          list: PRECACHE,
          carry: await opened(CARRY_CACHE),
        });
        await Promise.all(older.map((name) => caches.delete(name)));
      }
      // What this version reads live, an earlier one may have kept.
      for (const name of await caches.keys())
        if (name.startsWith(DATA_CACHE)) await forgetLiveOnly(await opened(name), origin);
      await sw.clients.claim();
      await renewRuntime(__OTEA_RUNTIME__, await opened(RUNTIME_CACHE), net).catch(() => undefined);
    })(),
  );
});

sw.addEventListener('message', (event) => {
  const type = (event.data as { type?: unknown } | null)?.type;
  if (type === 'skip-waiting') event.waitUntil(sw.skipWaiting());
  // The page is up and idle: the files install left for later come now, or never if they cannot.
  if (type === 'fill') event.waitUntil(shellInstall().then(fillShell));
  if (type === 'version') event.source?.postMessage({ type: 'version', version: VERSION });
});

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  const route = swRoute(request, origin, PRECACHED, RUNTIME);
  if (route === 'runtime') {
    const path = new URL(request.url).pathname;
    event.respondWith(
      opened(RUNTIME_CACHE).then((cache) => cacheFirst(path, request, { net, cache })),
    );
    return;
  }
  if (route === 'network') {
    // A built file this version does not list, asked by a page still open on the version before:
    // what was carried from it, else the network.
    const url = new URL(request.url);
    if (request.method === 'GET' && url.origin === origin && url.pathname.startsWith('/assets/')) {
      event.respondWith(
        opened(CARRY_CACHE).then((cache) =>
          carriedFirst(url.pathname, { cache, net: () => fetch(request) }),
        ),
      );
    }
    return;
  }
  if (route === 'home') {
    respond(event, (background) =>
      Promise.all([opened(shellCache(VERSION)), opened(DATA_CACHE)]).then(([shell, data]) =>
        homeFirst(request, { net, shell, data, link, background }),
      ),
    );
    return;
  }
  if (route === 'data') {
    respond(event, (background) =>
      opened(dataCacheFor(request.url)).then((cache) =>
        networkFirst(request, { net, cache, now: Date.now, link, background }),
      ),
    );
    return;
  }
  // A project's page opened: `/` opens it next time the PC does not answer.
  if (route === 'shell') {
    event.waitUntil(opened(DATA_CACHE).then((data) => rememberProject(request.url, data)));
  }
  const key = route === 'shell' ? SHELL_KEY : new URL(request.url).pathname;
  event.respondWith(
    opened(shellCache(VERSION)).then((cache) =>
      cacheFirst(key, route === 'shell' ? SHELL_KEY : request, { net, cache }),
    ),
  );
});

// Android: the captures queued offline go as soon as the network is back, even with the app shut.
sw.addEventListener('sync', (event) => {
  if (event.tag !== SYNC_TAG) return;
  event.waitUntil(
    flush(idbQueue, sendWith(fetch.bind(self))).then(async (out) => {
      for (const client of await sw.clients.matchAll())
        client.postMessage({ type: 'queue-changed' });
      // Still unheard: rejecting asks the browser to try the sync again later.
      if (out.unheard) throw new Error('PC not reachable');
    }),
  );
});

// A notice from the PC (Preferencias › Avisos): always shown, as browsers require of a push.
sw.addEventListener('push', (event) => {
  let payload: unknown;
  try {
    payload = event.data?.json();
  } catch {
    payload = undefined;
  }
  // What it told stopped being true: the notice is closed, none is shown.
  const closing = closeTag(payload);
  if (closing !== undefined) {
    event.waitUntil(closeShown(closing, sw.registration));
    return;
  }
  const { title, options } = pushNotification(payload);
  event.waitUntil(sw.registration.showNotification(title, options));
});

// A tap opens the app on the item it is about (or Te toca, for a burst).
sw.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = clickTarget(event.notification.data, origin);
  event.waitUntil(
    openFromClick(target, {
      matchAll: () => sw.clients.matchAll({ type: 'window', includeUncontrolled: true }),
      openWindow: (url) => sw.clients.openWindow(url),
    }),
  );
});
