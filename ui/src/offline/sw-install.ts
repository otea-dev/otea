import type { CacheLike } from './sw-strategies.ts';

// How a version of the app is put in the cache, light and resumable. A phone gets there over a
// link that may be slow, in openings that may last half a minute, and a browser ends an install
// that does not finish: so what is kept stays kept, whatever one try did not reach is left for the
// next, and only what the page cannot open without can make the install fail.
//
// - page: the page and its scripts and styles. The version is installed only when all of them are in.
// - near: fonts, icons, the manifest. Kept in the same install, but one that does not come never
//   fails it: it is fetched when it is asked for (sw-strategies.ts `cacheFirst`).
// - later: the big files only some views need (the PDF reader) and the fonts of languages Otea
//   does not ship. Filled in once the app is installed (`fillShell`), never in the way of an install.

export type Tier = 'page' | 'near' | 'later';

export function tierOf(path: string): Tier {
  if (path === '/index.html' || /^\/assets\/index-[^/]+\.(js|css)$/.test(path)) return 'page';
  if (/^\/assets\/pdf/.test(path) || /^\/assets\/[^/]*(latin-ext|vietnamese)/.test(path)) {
    return 'later';
  }
  return 'near';
}

export type Install = {
  list: readonly string[];
  // The cache of the version being installed: what is in it already is not fetched again.
  cache: CacheLike;
  // The caches of earlier versions: a file named by its content is the same file in any of them.
  older: readonly CacheLike[];
  net: (path: string) => Promise<Response>;
};

// How many files travel at once: enough to fill a good link, few enough that a slow one does not
// spread over all of them and finish none.
const AT_ONCE = 4;

// Hashed by content: `/assets/index-Bp4_g4Cx.js` is the same bytes wherever it is found. The page,
// the manifest and the icons keep their names whatever they hold, so they are always asked again.
const named = (path: string) => path.startsWith('/assets/');

// True when `path` is in the cache once this returns.
async function keep(path: string, { cache, older, net }: Install): Promise<boolean> {
  if (await cache.match(path)) return true;
  if (named(path)) {
    for (const before of older) {
      const found = await before.match(path);
      if (found) {
        await cache.put(path, found);
        return true;
      }
    }
  }
  try {
    const response = await net(path);
    // A redirect followed is a door sending to the pairing screen: its page is not this file.
    if (!response.ok || response.redirected) return false;
    await cache.put(path, response);
    return true;
  } catch {
    return false;
  }
}

async function keepAll(paths: readonly string[], install: Install): Promise<string[]> {
  const missing: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < paths.length) {
      const path = paths[next++];
      if (path !== undefined && !(await keep(path, install))) missing.push(path);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, paths.length) }, worker));
  return missing;
}

const inTier = (list: readonly string[], ...tiers: Tier[]) =>
  list.filter((path) => tiers.includes(tierOf(path)));

// Throws, naming the files, when the page cannot open from what is kept.
export async function installShell(install: Install): Promise<void> {
  const missing = await keepAll(inTier(install.list, 'page'), install);
  if (missing.length > 0) {
    throw new Error(`The app could not be kept: ${missing.join(', ')} did not come`);
  }
  await keepAll(inTier(install.list, 'near'), install);
}

// What install left: the optional files that did not come and the ones kept for later. Never throws:
// the app is whole without them.
export async function fillShell(install: Install): Promise<void> {
  await keepAll(inTier(install.list, 'near', 'later'), install);
}
