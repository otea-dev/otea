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
  // When this version began to install (a resumed install keeps the first time it was marked).
  at?: number;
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
      // A copy the browser refuses (a full disk) is only a file to download after all.
      try {
        const found = await before.match(path);
        if (found) {
          await cache.put(path, found);
          return true;
        }
      } catch {
        break;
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

// When a version began to install, and whether its page tier is all kept. It is what orders the
// versions (their names are hashes) and tells a partial cache from a whole one.
export const MARK = '/__otea/install.json';
export type Mark = { at: number; whole: boolean };

export async function readMark(cache: CacheLike): Promise<Mark | undefined> {
  try {
    const found: unknown = await (await cache.match(MARK))?.json();
    const { at, whole } = (found ?? {}) as Partial<Mark>;
    return typeof at === 'number' && typeof whole === 'boolean' ? { at, whole } : undefined;
  } catch {
    return undefined;
  }
}

async function writeMark(cache: CacheLike, mark: Mark): Promise<void> {
  await cache.put(MARK, Response.json(mark));
}

// Whether the page and its scripts are in the cache: the version can open the app from it.
export async function pageKept(list: readonly string[], cache: CacheLike): Promise<boolean> {
  for (const path of inTier(list, 'page')) if (!(await cache.match(path))) return false;
  return true;
}

// Throws, naming the files, when the page cannot open from what is kept.
export async function installShell(install: Install): Promise<void> {
  const began = (await readMark(install.cache))?.at ?? install.at ?? Date.now();
  await writeMark(install.cache, { at: began, whole: false });
  const missing = await keepAll(inTier(install.list, 'page'), install);
  if (missing.length > 0) {
    throw new Error(`The app could not be kept: ${missing.join(', ')} did not come`);
  }
  await writeMark(install.cache, { at: began, whole: true });
  await keepAll(inTier(install.list, 'near'), install);
}

export type Held = { name: string; mark: Mark | undefined };

// At install: the caches of versions that began and never got whole, other than this one. Nobody will
// finish them (one version installs at a time), and each release left one more.
export function abandoned(own: string, held: readonly Held[]): string[] {
  return held.filter((h) => h.name !== own && h.mark?.whole === false).map((h) => h.name);
}

// At activation: the caches of versions older than this one, by when they began. A cache with no
// mark is from before marks, so older. A newer version still installing keeps its cache: it may be
// the one that activates next. A version that does not know its own mark deletes nothing.
export function olderThan(own: string, held: readonly Held[]): string[] {
  const mine = held.find((h) => h.name === own)?.mark;
  if (mine === undefined) return [];
  return held
    .filter((h) => h.name !== own && (h.mark === undefined || h.mark.at < mine.at))
    .map((h) => h.name);
}

const pathOf = (key: string) => new URL(key, 'https://otea.invalid').pathname;

// The hashed files of the versions about to go that the new one no longer lists stay for a while,
// for the pages still open on the old version (a PDF reader, a font), in one cache that the next
// version replaces: one generation, never a growing pile.
export async function carryOver(o: {
  older: readonly CacheLike[];
  list: readonly string[];
  carry: CacheLike;
}): Promise<void> {
  const listed = new Set(o.list);
  for (const key of await o.carry.keys()) await o.carry.delete(key);
  for (const before of o.older) {
    for (const key of await before.keys()) {
      const path = pathOf(key);
      if (!named(path) || listed.has(path)) continue;
      try {
        const found = await before.match(key);
        if (found) await o.carry.put(path, found);
      } catch {
        // A file that cannot be carried is only one the old page asks the network for.
      }
    }
  }
}

// A file under /assets/ this version does not list: what was carried from the version before, else
// the network.
export async function carriedFirst(
  path: string,
  o: { cache: CacheLike; net: (path: string) => Promise<Response> },
): Promise<Response> {
  return (await o.cache.match(path)) ?? o.net(path);
}

// What install left: the optional files that did not come and the ones kept for later. Never throws:
// the app is whole without them.
export async function fillShell(install: Install): Promise<void> {
  await keepAll(inTier(install.list, 'near', 'later'), install);
}
