import { mayReloadByItself } from './updater.ts';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

// Vite says `vite:preloadError` when a lazy file of the page cannot be loaded. For an installed app
// that means the page is not the version the server runs (an old page whose files went, or a file
// that was never kept and the server dropped): the page reloads into the one that runs, within the
// same cap as every reload the page makes by itself, and past it the error shows as it is. A page
// that holds words not sent (`holds`) is never reloaded: the error shows, and nothing is lost.
export function reloadOnPreloadError(
  win: EventTarget & { location: { reload(): void } },
  store: Store | undefined,
  now: () => number = Date.now,
  holds: () => boolean = () => false,
): void {
  win.addEventListener('vite:preloadError', (event) => {
    if (holds() || !mayReloadByItself(store, now())) return;
    event.preventDefault();
    win.location.reload();
  });
}
