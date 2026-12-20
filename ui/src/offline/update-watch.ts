import { fetchServerVersion } from '../api.ts';
import { isStale, PAGE_VERSION } from '../version.ts';
import type { Updater } from './updater.ts';

// A phone keeps the app in memory for days and an open page never asks the browser whether the
// server moved on: the page asks the server which Otea it runs, as it opens and as it comes back to
// the front, and when it is not this page's, the app looks for the new version at once (it does
// not wait for the next hour or the next opening). It never reloads in front of the person.
const LOOK_EVERY_MS = 5 * 60_000;

export function watchServerVersion(updater: Updater, page: string = PAGE_VERSION): void {
  let looked = 0;
  const look = () => {
    looked = Date.now();
    fetchServerVersion(new AbortController().signal).then(
      (server) => {
        if (isStale(page, server)) updater.chase(server.version);
      },
      () => undefined,
    );
  };
  look();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - looked >= LOOK_EVERY_MS) look();
  });
}
