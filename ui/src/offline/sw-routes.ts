// What the service worker does with each request (the installed app over HTTPS, see sw.ts). It is
// pure, so the routing is tested without a browser:
//
// - shell: a page load of a project (/p/<id>/…) or of the pairing screen. The app's page, from the
//   cache first: it opens with the PC off, and a new version, installed in the background, applies
//   on the next open. Never the sign-in link (/auth), which must reach the PC to set its cookie
//   (P3C-1), nor `/`, which the PC answers by opening the last project.
// - static: the page's own files, listed when it was built (precached). Cache first.
// - runtime: dictation's speech engine, listed when it was built but not downloaded at install:
//   cache first, kept the first time it is asked for.
// - data: what the read views show. The network first; when the PC does not answer, the last
//   answer that came back, marked as such (see offline headers below).
// - home: `/`, the home-screen shortcut's. The PC first (it opens the last project); without the
//   PC, the cached page, which opens the last project itself (ui/src/main.tsx).
// - network: everything else, untouched: writes, the live stream, evidence files, pairing and the
//   phone settings, the notification settings, other origins.

export type SwRoute = 'shell' | 'home' | 'static' | 'runtime' | 'data' | 'network';

const PROJECT_PREFIX = /^\/p\/[^/]+(?=\/)/;

export type SwRequest = { method: string; url: string; mode: string };

// Read live or not at all: the stream, the files, and what belongs to this computer's browser.
const LIVE_ONLY = [
  '/api/stream',
  '/api/evidence/',
  '/api/pair',
  '/api/lan',
  '/api/phone',
  '/api/notify',
  '/api/version',
  // Dictation on the computer: what it has and what it heard are never answered from a copy.
  '/api/voice',
  // The accounts of Claude Code, with the person's address: never written to the browser's disk,
  // and never an older answer said as the account now.
  '/api/assistant/account',
  // The words the assistant is writing: a stream that never ends.
  '/api/assistant/live',
  // Who works and what the computer is doing now: a kept answer would be said as now.
  '/api/computer',
  // A report's preview is what would be sent now, never an older copy kept on the device.
  '/api/report-data',
  // The invitation as it stands now, and a draft whose pictures no device is to keep.
  '/api/reports',
];

export function swRoute(
  request: SwRequest,
  origin: string,
  precached: ReadonlySet<string>,
  runtime: ReadonlySet<string> = new Set(),
): SwRoute {
  if (request.method !== 'GET') return 'network';
  const url = new URL(request.url);
  if (url.origin !== origin) return 'network';
  // A project's API is under its page's path: /p/<id>/api/….
  const path = url.pathname.replace(PROJECT_PREFIX, '');
  if (path === '/api' || path.startsWith('/api/')) {
    return LIVE_ONLY.some((live) => path === live || path.startsWith(live)) ? 'network' : 'data';
  }
  if (request.mode === 'navigate') {
    if (url.pathname === '/') return 'home';
    const page = url.pathname.startsWith('/p/') || url.pathname === '/pair';
    return page ? 'shell' : 'network';
  }
  if (runtime.has(url.pathname)) return 'runtime';
  return precached.has(url.pathname) ? 'static' : 'network';
}

// The page itself, as the cache keeps it: every page load opens it (every project's page is the
// same app; its path says which project it shows).
export const SHELL_KEY = '/index.html';

// Set on a data answer the cache kept: when it came from the PC (ms since the epoch)…
export const SAVED_AT = 'x-otea-saved-at';
// …and on one served from the cache because the PC did not answer: '1' when it cannot be reached at
// all, CLOSED when its door (Tailscale serve) answered 502 with nothing behind it, Otea not open.
export const FROM_CACHE = 'x-otea-offline';
export const CLOSED = 'closed';
// Set by the PC on every answer of a project's API: the project that answered. The cache keeps an
// answer only under the project that gave it (sw-strategies.ts networkFirst).
export const PROJECT = 'x-otea-project';
