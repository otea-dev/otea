// The installed app's service worker (sw.ts): registered only where it can work and is wanted.
// A browser refuses one on plain HTTP (the local network): there the app works while the PC is on
// and promises nothing more. The desktop app (Electron) is the PC itself: it never needs one.
//
// Updates apply by themselves: the browser checks sw.js on every open; a new version installs in
// the background, a file at a time (sw-install.ts), and takes over by itself once whole; the page
// reloads into it out of sight (in the background, or in the first moments of an opening). A page
// kept from before that, which waits to be asked, is asked here. The first look at a version the
// app has not run before says, quietly, "Otea se actualizó". «Update now» (updater.ts) does it at
// the person's word, and the app looks for a new version at once when the server runs another one.

import { clickTarget, launchNotice } from './sw-push.ts';
import { createUpdater, mayReloadByItself, provideUpdater } from './updater.ts';

export type Where = { secure: boolean; hasWorker: boolean; userAgent: string };

export function offlineCapable({ secure, hasWorker, userAgent }: Where): boolean {
  return secure && hasWorker && !/\bElectron\//.test(userAgent);
}

export function here(): Where {
  return {
    secure: typeof window !== 'undefined' && window.isSecureContext,
    hasWorker: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
    userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
  };
}

export const VERSION_KEY = 'otea.version';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

// The version running now, against the last one this browser ran: true once, on the first look at
// a new one. Never on the first version it ever runs (an install is not an update).
export function noteVersion(store: Store | undefined, version: string): boolean {
  try {
    const before = store?.getItem(VERSION_KEY) ?? null;
    if (before === version) return false;
    store?.setItem(VERSION_KEY, version);
    return before !== null;
  } catch {
    return false;
  }
}

const SKIP_WAITING = { type: 'skip-waiting' };
const ASK_VERSION = { type: 'version' };
const FILL = { type: 'fill' };
const FILL_AFTER_MS = 10_000;
// How often a long-lived app (a phone keeps it in memory for days) asks for a new version.
const CHECK_EVERY_MS = 60 * 60 * 1000;
// The first moments after opening count as the opening: a reload then goes unnoticed.
const BOOT_MS = 4000;

function storage(): Store | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

// Android offers its own install prompt: kept for Otea's banner and Preferencias' line instead of
// Chrome's own, and told to whoever waits for it (it fires a while after the page opens).
type InstallPrompt = Event & { prompt(): Promise<unknown> };
let installPrompt: InstallPrompt | null = null;
const promptListeners = new Set<() => void>();

export const canPromptInstall = (): boolean => installPrompt !== null;

export function onInstallPrompt(listener: () => void): () => void {
  promptListeners.add(listener);
  return () => promptListeners.delete(listener);
}

export function keepInstallPrompt(event: InstallPrompt | null): void {
  installPrompt = event;
  for (const listener of promptListeners) listener();
}

// True when the browser's own prompt opened; false when it has none (or it failed to open), so
// the caller can say how to install by hand instead of doing nothing.
export async function promptInstall(): Promise<boolean> {
  const event = installPrompt;
  if (!event) return false;
  // The prompt stays kept while the browser's dialog is open, so the banner does not flick to the
  // manual steps behind it; a prompt is used once, and goes as it settles.
  try {
    await event.prompt();
    return true;
  } catch {
    return false;
  } finally {
    if (installPrompt === event) keepInstallPrompt(null);
  }
}

// How the page reaches a place in the app: a hash on this project's page moves without reloading;
// another project's page loads (a notice about another project); another site is never opened.
export function moveTo(
  url: string,
  current: string,
): { hash: string } | { page: string } | undefined {
  try {
    const target = new URL(url, current);
    const here = new URL(current);
    if (target.origin !== here.origin) return undefined;
    if (target.pathname === here.pathname) return { hash: target.hash };
    return { page: target.href };
  } catch {
    return undefined;
  }
}

// When to look at what waits for the person: as the app opens, as it comes back to the front, and
// as its window gets the focus back while it stays in front. With the app open, a tap on Android's
// bundle of notices only pulls the shade away and back: no visibilitychange, a blur and a focus.
export function whenInFront(
  look: () => void,
  doc: EventTarget & { visibilityState: string },
  win: EventTarget,
): void {
  look();
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'visible') look();
  });
  let away = false;
  win.addEventListener('blur', () => {
    away = true;
  });
  win.addEventListener('focus', () => {
    if (!away) return;
    away = false;
    if (doc.visibilityState === 'visible') look();
  });
}

// A launch with the app open comes back to the open window (the manifest's launch_handler, TS-34):
// the page goes where the launch names, unless that is only the app's start (`/`, the home-screen
// icon, Android's bundle of notices) or the page already open.
export function launchGoesTo(target: string, current: string): string | undefined {
  try {
    const url = new URL(target, current);
    if (url.pathname === '/' || url.href === new URL(current).href) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

type LaunchQueue = { setConsumer(consume: (params: { targetURL?: string }) => void): void };

export function goTo(url: string): void {
  const move = moveTo(url, window.location.href);
  if (move === undefined) return;
  if ('hash' in move) window.location.hash = move.hash;
  else window.location.assign(move.page);
}

// A new version loads by itself only where nothing the person wrote would be lost with the page.
export function reloadIntoNew(
  holds: () => boolean,
  store: Parameters<typeof mayReloadByItself>[0],
  now: number,
  reload: () => void,
): void {
  if (!holds() && mayReloadByItself(store, now)) reload();
}

export async function startShell(
  onUpdated: () => void,
  holds: () => boolean = () => false,
): Promise<ServiceWorkerRegistration | undefined> {
  if (!offlineCapable(here())) return undefined;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    keepInstallPrompt(event as InstallPrompt);
  });
  const sw = navigator.serviceWorker;
  let registration: ServiceWorkerRegistration;
  try {
    registration = await sw.register('/sw.js', { updateViaCache: 'none' });
  } catch {
    return undefined;
  }
  const apply = (worker: ServiceWorker) => worker.postMessage(SKIP_WAITING);
  // Out of sight (in the background, or, with `opening`, a moment after opening), now; otherwise
  // once it is.
  const whenQuiet = (act: () => void, opening = false) => {
    const quiet = document.visibilityState === 'hidden' || (opening && performance.now() < BOOT_MS);
    if (quiet) return act();
    const off = () => {
      if (document.visibilityState !== 'hidden') return;
      document.removeEventListener('visibilitychange', off);
      act();
    };
    document.addEventListener('visibilitychange', off);
  };
  // A new version took over (it does by itself once it is downloaded, or this page asked): the page
  // reloads into it, out of sight, and the next look says so. Never on the first install, which
  // changes nothing on screen, and never in a loop (updater.ts `mayReloadByItself`).
  const updating = !!sw.controller;
  const updater = createUpdater({
    registration,
    container: sw,
    reload: () => window.location.reload(),
    store: storage(),
  });
  provideUpdater(updater);
  sw.addEventListener('controllerchange', () => {
    if (!updating) return;
    whenQuiet(
      () => reloadIntoNew(holds, storage(), Date.now(), () => window.location.reload()),
      true,
    );
  });
  // The version this page runs on: the one that controls it says. A tapped notification asks the
  // open app to go to its item (sw-push.ts).
  sw.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { type?: unknown; version?: unknown; url?: unknown } | null;
    if (data?.type === 'version' && typeof data.version === 'string') {
      if (noteVersion(storage(), data.version)) onUpdated();
    }
    if (data?.type === 'open' && typeof data.url === 'string') goTo(data.url);
  });
  sw.controller?.postMessage(ASK_VERSION);
  // One already waiting as the app opens: this open is the next open.
  if (registration.waiting && sw.controller) apply(registration.waiting);
  // A version that downloads: watched from the moment it starts, including the one the opening's
  // own navigation started before this page was there to listen (`updatefound` already went by).
  // It takes over by itself when whole (sw.ts); this only covers a worker that does not.
  const watch = (worker: ServiceWorker | null) => {
    worker?.addEventListener('statechange', () => {
      if (worker.state !== 'installed' || !sw.controller) return;
      // Whole and waiting under a page that stays in front: said quietly, applied when it is out of
      // the person's way.
      updater.ready();
      whenQuiet(() => apply(worker));
    });
  };
  watch(registration.installing);
  registration.addEventListener('updatefound', () => watch(registration.installing));
  // The files install left for later: once the app is up and idle, with a connection.
  setTimeout(() => {
    if (navigator.onLine) sw.controller?.postMessage(FILL);
  }, FILL_AFTER_MS);
  // A tap on Android's bundle of notices opens the app, or brings it back, with no
  // notificationclick (TS-17): the one item notice still shown leads to its item, and goes from the
  // shade.
  const openShownNotice = () => {
    registration.getNotifications?.().then(
      (shown) => {
        const url = launchNotice(shown, window.location.href);
        if (url === undefined) return;
        for (const each of shown)
          if (clickTarget(each.data, window.location.origin) === url) each.close();
        goTo(url);
      },
      () => undefined,
    );
  };
  whenInFront(openShownNotice, document, window);
  // A launch brought the open window back instead of opening a second one (TS-34).
  (window as { launchQueue?: LaunchQueue }).launchQueue?.setConsumer(({ targetURL }) => {
    const to = targetURL ? launchGoesTo(targetURL, window.location.href) : undefined;
    if (to === undefined) openShownNotice();
    else goTo(to);
  });
  let checked = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - checked < CHECK_EVERY_MS) return;
    checked = Date.now();
    registration.update().catch(() => undefined);
  });
  return registration;
}

// Android sends the queue from the background too (Background Sync); iOS has none, and the page
// sends it as it opens, comes back or goes online (queue-store.ts).
export const SYNC_TAG = 'otea-captures';

export async function askBackgroundSync(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.ready;
    const sync = (registration as { sync?: { register(tag: string): Promise<void> } } | undefined)
      ?.sync;
    await sync?.register(SYNC_TAG);
  } catch {
    // No Background Sync here: the page sends the queue itself.
  }
}
