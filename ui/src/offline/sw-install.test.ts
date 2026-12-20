import { describe, expect, it } from 'vitest';
import { fillShell, installShell, tierOf } from './sw-install.ts';
import type { CacheLike } from './sw-strategies.ts';

const LIST = [
  '/index.html',
  '/assets/index-new.js',
  '/assets/index-new.css',
  '/assets/dm-mono-latin-400-normal-a.woff2',
  '/assets/newsreader-vietnamese-opsz-normal-v.woff2',
  '/assets/pdf-a.js',
  '/assets/pdf.worker.min-a.mjs',
  '/icons/otea-192.png',
  '/manifest.webmanifest',
];

function memoryCache(entries: string[] = []) {
  const map = new Map(entries.map((key) => [key, new Response(`kept ${key}`)]));
  const cache: CacheLike = {
    match: async (key) => map.get(key)?.clone(),
    put: async (key, response) => {
      map.set(key, response);
    },
    keys: async () => [...map.keys()],
    delete: async (key) => map.delete(key),
  };
  return { cache, map };
}

// A network that answers every path with its own name, and counts what was asked.
function network(refuse: (path: string) => Response | Error | undefined = () => undefined) {
  const asked: string[] = [];
  const net = async (path: string) => {
    asked.push(path);
    const refused = refuse(path);
    if (refused instanceof Error) throw refused;
    return refused ?? new Response(`from the network ${path}`);
  };
  return { net, asked };
}

describe('what the app needs to open, and what can come later', () => {
  it('puts the page and its scripts first, the big optional files last', () => {
    expect(tierOf('/index.html')).toBe('page');
    expect(tierOf('/assets/index-new.js')).toBe('page');
    expect(tierOf('/assets/index-new.css')).toBe('page');
    expect(tierOf('/assets/dm-mono-latin-400-normal-a.woff2')).toBe('near');
    expect(tierOf('/icons/otea-192.png')).toBe('near');
    expect(tierOf('/assets/pdf-a.js')).toBe('later');
    expect(tierOf('/assets/pdf.worker.min-a.mjs')).toBe('later');
    expect(tierOf('/assets/newsreader-vietnamese-opsz-normal-v.woff2')).toBe('later');
  });
});

describe('installing a version of the app', () => {
  it('keeps what opens the app, and leaves the big optional files for later', async () => {
    const { cache, map } = memoryCache();
    const { net, asked } = network();

    await installShell({ list: LIST, cache, older: [], net });

    expect([...map.keys()].sort()).toEqual(
      [
        '/index.html',
        '/assets/index-new.js',
        '/assets/index-new.css',
        '/assets/dm-mono-latin-400-normal-a.woff2',
        '/icons/otea-192.png',
        '/manifest.webmanifest',
      ].sort(),
    );
    expect(asked).not.toContain('/assets/pdf-a.js');
  });

  // A phone that opens the app for half a minute at a time must still get there: what one try
  // kept, the next does not download again.
  it('continues where a try that did not finish stopped', async () => {
    const { cache } = memoryCache();
    const cut = network((path) =>
      path === '/assets/index-new.js' ? new TypeError('cut') : undefined,
    );
    await expect(installShell({ list: LIST, cache, older: [], net: cut.net })).rejects.toThrow();

    const again = network();
    await installShell({ list: LIST, cache, older: [], net: again.net });

    expect(again.asked).toContain('/assets/index-new.js');
    expect(again.asked).not.toContain('/index.html');
    expect(again.asked).not.toContain('/assets/index-new.css');
  });

  it('takes the files that did not change from the version it replaces, without downloading them', async () => {
    const { cache, map } = memoryCache();
    const old = memoryCache([
      '/assets/dm-mono-latin-400-normal-a.woff2',
      '/assets/index-new.css',
      '/assets/index-old.js',
      // Not named by its content: it may have changed, so it is always asked again.
      '/index.html',
      '/icons/otea-192.png',
    ]);
    const { net, asked } = network();

    await installShell({ list: LIST, cache, older: [old.cache], net });

    expect(asked).not.toContain('/assets/dm-mono-latin-400-normal-a.woff2');
    expect(asked).not.toContain('/assets/index-new.css');
    expect(await (await cache.match('/assets/index-new.css'))?.text()).toBe(
      'kept /assets/index-new.css',
    );
    expect(asked).toEqual(
      expect.arrayContaining(['/index.html', '/icons/otea-192.png', '/assets/index-new.js']),
    );
    expect(map.has('/assets/index-old.js')).toBe(false);
  });

  it('fails when a file the page cannot open without is missing, and keeps the rest it got', async () => {
    const { cache, map } = memoryCache();
    const { net } = network((path) =>
      path === '/assets/index-new.js' ? new Response('', { status: 404 }) : undefined,
    );

    await expect(installShell({ list: LIST, cache, older: [], net })).rejects.toThrow(
      '/assets/index-new.js',
    );
    expect(map.has('/index.html')).toBe(true);
  });

  // A file the server does not serve (a packaging that left one out, a door in the way) must not
  // keep the app from ever updating: it is fetched when it is asked for, like any other.
  it('installs without an optional file that does not come', async () => {
    const { cache, map } = memoryCache();
    const { net } = network((path) =>
      path === '/icons/otea-192.png' ? new Response('', { status: 404 }) : undefined,
    );

    await expect(installShell({ list: LIST, cache, older: [], net })).resolves.toBeUndefined();
    expect(map.has('/icons/otea-192.png')).toBe(false);
    expect(map.has('/assets/index-new.js')).toBe(true);
  });

  it('never keeps an answer that went through a redirect (a door sending to the pairing screen)', async () => {
    const { cache, map } = memoryCache();
    const redirected = new Response('<html>pair</html>');
    Object.defineProperty(redirected, 'redirected', { value: true });
    const { net } = network((path) => (path === '/manifest.webmanifest' ? redirected : undefined));

    await installShell({ list: LIST, cache, older: [], net });

    expect(map.has('/manifest.webmanifest')).toBe(false);
  });
});

describe('filling in the rest once the app is installed', () => {
  it('fetches what install left for later, and what it could not get, and never twice', async () => {
    const { cache, map } = memoryCache();
    await installShell({ list: LIST, cache, older: [], net: network().net });
    const later = network();

    await fillShell({ list: LIST, cache, older: [], net: later.net });

    expect(later.asked.sort()).toEqual(
      [
        '/assets/newsreader-vietnamese-opsz-normal-v.woff2',
        '/assets/pdf-a.js',
        '/assets/pdf.worker.min-a.mjs',
      ].sort(),
    );
    expect(map.size).toBe(LIST.length);
    const third = network();
    await fillShell({ list: LIST, cache, older: [], net: third.net });
    expect(third.asked).toEqual([]);
  });

  it('gives up quietly on a file it cannot get: the app is already whole', async () => {
    const { cache } = memoryCache();
    const { net } = network(() => new TypeError('offline'));

    await expect(fillShell({ list: LIST, cache, older: [], net })).resolves.toBeUndefined();
  });
});
