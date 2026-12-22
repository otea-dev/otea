import { SURFACE_HEADER } from '../../../src/core/surface.ts';
import { apiUrl } from '../base.ts';
import { readUpdateView, type UpdateBridge } from './view.ts';

// The update bridge of a browser served by the npm package: the same calls the app's preload gives,
// over the server's own routes (src/server/npm-update.ts). The server is the one that knows: it reads
// the command's daily answer, keeps what was told (so it is the same for every tab and window) and
// fetches the words from the release. Nothing is asked of any other address, so the page's content
// security policy is unchanged. A server that tells nothing (the desktop app's, a checkout) answers
// `none`, which is no view.
const POLL_MS = 60_000;
const SOON_MS = 3_000;

const json = async (response: Response): Promise<unknown> =>
  response.ok ? await response.json().catch(() => undefined) : undefined;

async function read(path: string, method: 'GET' | 'POST', body?: unknown): Promise<unknown> {
  try {
    const response = await fetch(apiUrl(path), {
      method,
      headers:
        method === 'GET'
          ? { accept: 'application/json' }
          : {
              accept: 'application/json',
              'content-type': 'application/json',
              [SURFACE_HEADER]: '1',
            },
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    return await json(response);
  } catch {
    return undefined;
  }
}

export function npmBridge(): UpdateBridge {
  let last: { next?: string; current?: string } = {};
  const note = (raw: unknown): unknown => {
    const view = readUpdateView(raw);
    if (view) last = { current: view.current, ...(view.next ? { next: view.next } : {}) };
    return raw;
  };
  return {
    claimsTold: true,
    state: async () => note(await read('/api/update', 'GET')),
    // Looked at again every minute, and when the tab comes back: a server open for days is not stale.
    onChange: (listener) => {
      const ask = () => {
        void read('/api/update', 'GET').then((raw) => listener(note(raw)));
      };
      const timer = setInterval(ask, POLL_MS);
      // The server answers at once with what it knows and looks behind it: asked again soon.
      const soon = setTimeout(ask, SOON_MS);
      const visible = () => {
        if (document.visibilityState === 'visible') ask();
      };
      document.addEventListener('visibilitychange', visible);
      return () => {
        clearInterval(timer);
        clearTimeout(soon);
        document.removeEventListener('visibilitychange', visible);
      };
    },
    told: async (version) => note(await read('/api/update/told', 'POST', { version })),
    confirmed: async () => note(await read('/api/update/confirmed', 'POST')),
    wantWords: async () => note(await read('/api/update/words', 'POST')),
    // «Buscar actualizaciones»: the server asks the registry now (the signed-in desk's route alone).
    look: async () => note(await read('/api/update/look', 'POST')),
    // Nothing to restart: npm is run by the person.
    restart: async () => {},
    // An address built here from a version the server gave and this page validated, never taken as given.
    openRelease: async (which) => {
      if (which === 'all') {
        window.open('https://github.com/otea-dev/otea/releases', '_blank', 'noopener,noreferrer');
        return;
      }
      const version = which === 'current' ? last.current : last.next;
      const url = version
        ? `https://github.com/otea-dev/otea/releases/tag/v${version}`
        : 'https://github.com/otea-dev/otea/releases/latest';
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    // The terminal is the app's business; a browser has none to bring along.
    terminalVersion: async () => undefined,
    terminalSync: async () => undefined,
    setTerminalAuto: async () => undefined,
  };
}
