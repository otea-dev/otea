// The page's side of updating the installed app: the person's «Update now», and the app looking for
// a new version by itself when the server says it runs another one than this page. The new version
// downloads and takes over on its own (sw.ts); this only asks for it sooner, waits for it, and
// reloads into it. A page kept from long ago has none of this and is rescued by the worker alone.

type Store = Pick<Storage, 'getItem' | 'setItem'>;

type WorkerLike = EventTarget & { state: string; postMessage(message: unknown): void };

export type UpdaterDeps = {
  registration: EventTarget & {
    installing: WorkerLike | null;
    waiting: WorkerLike | null;
    update(): Promise<unknown>;
  };
  container: EventTarget;
  reload(): void;
  store?: Store | undefined;
  // How long «Update now» waits for a version to download before it says it did not work.
  patienceMs?: number;
  // How long a version told to take over has to do it.
  takeoverMs?: number;
  now?: () => number;
};

// `ready`: a new version is ready under this page, which is the old one.
export type UpdateView = { state: 'idle' | 'working' | 'failed' | 'ready' };

export type Updater = {
  view(): UpdateView;
  subscribe(listener: () => void): () => void;
  now(): Promise<void>;
  chase(server: string): void;
  // A new version waits whole under this page (it is told quietly, never applied in front of the person).
  ready(): void;
};

const TRIES_KEY = 'otea.update-tries';
const RELOADS_KEY = 'otea.update-reloads';
// A server version is looked for this many times, then left: one that never comes must not make
// every opening ask again.
const TRIES = 2;
// The page reloads by itself at most this many times in this long: versions that keep changing
// (two servers answering on one address) must not leave it reloading for ever.
const RELOADS = 2;
const RELOADS_WITHIN_MS = 10 * 60_000;
// A version of ~3 MB over a slow link: minutes, not seconds.
const PATIENCE_MS = 3 * 60_000;
// A worker told to take over answers within moments.
const TAKEOVER_MS = 10_000;

function readJson<T>(store: Store | undefined, key: string): T | undefined {
  try {
    const text = store?.getItem(key);
    return text ? (JSON.parse(text) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeJson(store: Store | undefined, key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {
    // Without storage the caps start again with the page: still bounded by what one page does.
  }
}

// True when the page may reload by itself now (a new version took over): counted, so a loop ends.
export function mayReloadByItself(store: Store | undefined, now: number): boolean {
  const recent = (readJson<number[]>(store, RELOADS_KEY) ?? []).filter(
    (at) => now - at < RELOADS_WITHIN_MS,
  );
  if (recent.length >= RELOADS) return false;
  writeJson(store, RELOADS_KEY, [...recent, now]);
  return true;
}

// The updater of this page, once the worker is registered (register.ts): what the screens read.
let provided: Updater | undefined;
const watchers = new Set<() => void>();

export function provideUpdater(updater: Updater | undefined): void {
  provided = updater;
  for (const watcher of watchers) watcher();
}

export const providedUpdater = (): Updater | undefined => provided;

export function watchUpdater(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}

export function createUpdater(deps: UpdaterDeps): Updater {
  const { registration, container, reload, store } = deps;
  const patience = deps.patienceMs ?? PATIENCE_MS;
  const takeover = deps.takeoverMs ?? TAKEOVER_MS;
  const now = deps.now ?? Date.now;
  const listeners = new Set<() => void>();
  let view: UpdateView = { state: 'idle' };
  let tookOver = false;
  let reloading = false;
  // Whether this page began under a worker: only then does a worker taking over mean a new version
  // is ready under it (the first install changes nothing on screen).
  const began = (container as { controller?: unknown }).controller != null;
  container.addEventListener('controllerchange', () => {
    tookOver = true;
    if (began) ready();
  });
  const set = (state: UpdateView['state']) => {
    view = { state };
    for (const listener of listeners) listener();
  };
  // A new version is ready and this page is the old one: said quietly, applied on a tap or when the
  // app goes hidden (register.ts), never by itself in front of the person. It never takes the place
  // of a look or an update that is under way.
  function ready() {
    if (view.state === 'working' || view.state === 'ready') return;
    set('ready');
  }
  // Resolves true when `event` fires on `target` within `ms`, else false.
  const happens = (target: EventTarget, event: string, ms: number, already: () => boolean) =>
    new Promise<boolean>((resolve) => {
      if (already()) return resolve(true);
      const done = (value: boolean) => {
        clearTimeout(timer);
        target.removeEventListener(event, check);
        resolve(value);
      };
      const check = () => already() && done(true);
      const timer = setTimeout(() => done(false), ms);
      target.addEventListener(event, check);
    });
  // A worker downloading ends installed (waiting, or already taking over) or redundant (it failed).
  const downloaded = (worker: WorkerLike) =>
    new Promise<boolean>((resolve) => {
      const settled = () => ['installed', 'activating', 'activated'].includes(worker.state);
      if (settled()) return resolve(true);
      const done = (value: boolean) => {
        clearTimeout(timer);
        worker.removeEventListener('statechange', check);
        resolve(value);
      };
      const check = () => {
        if (settled()) done(true);
        else if (worker.state === 'redundant') done(false);
      };
      const timer = setTimeout(() => done(false), patience);
      worker.addEventListener('statechange', check);
    });
  const goReload = () => {
    if (reloading) return;
    reloading = true;
    reload();
  };
  return {
    view: () => view,
    ready,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async now() {
      if (view.state === 'working') return;
      set('working');
      if (!tookOver) {
        try {
          await registration.update();
        } catch {
          return set('failed');
        }
        const worker = registration.waiting ?? registration.installing;
        if (worker && !tookOver) {
          if (!(await downloaded(worker))) return set('failed');
          if (worker.state === 'installed') worker.postMessage({ type: 'skip-waiting' });
          // A version that does not take over would only bring the page back to the same version.
          if (!(await happens(container, 'controllerchange', takeover, () => tookOver)))
            return set('failed');
        }
      }
      // A newer worker took over, or none is newer: the worker is the server's already and only this
      // page is old, so a reload is the update, within the cap of every reload a page makes by itself.
      if (!mayReloadByItself(store, now())) return set('failed');
      goReload();
    },
    chase(server) {
      const before = readJson<{ server: string; n: number }>(store, TRIES_KEY);
      const n = before?.server === server ? before.n : 0;
      if (n >= TRIES) return;
      writeJson(store, TRIES_KEY, { server, n: n + 1 });
      registration.update().catch(() => undefined);
    },
  };
}
