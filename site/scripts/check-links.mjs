// Link check over a built site: every internal href/src/srcset in every page must land on a file
// (or a directory's index.html) of the build, and a #fragment must name an id in that page.
// Usage: node scripts/check-links.mjs <dist> [--route /path/ ...]
// With --route the named routes must also exist (the milestone's required pages).
// Exit codes: 0 clean, 1 problems (or no HTML page at all), 2 no build folder.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ORIGIN = 'https://otea.lartweib.com';

// A quoted or an unquoted attribute value: "x", 'x' or x (which ends at a space or a >).
const VALUE = `(?:"([^"]*)"|'([^']*)'|([^\\s"'<>\`]+))`;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

// Where a URL path serves from, the way Cloudflare's static assets find it: names are compared
// as they are, upper and lower case apart, even on a file system (Windows, macOS) that does not.
// So each name is looked for in the folder's own entries, never asked of existsSync.
function resolver(root) {
  const listing = new Map();
  const entriesOf = (dir) => {
    if (!listing.has(dir)) {
      listing.set(dir, existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []);
    }
    return listing.get(dir);
  };
  const child = (dir, name) => entriesOf(dir).find((e) => e.name === name);

  return (pathname) => {
    let segments;
    try {
      segments = decodeURIComponent(pathname).split('/').filter(Boolean);
    } catch {
      return null;
    }
    if (segments.some((s) => s === '.' || s === '..')) return null;
    const asFolder = pathname.endsWith('/') || segments.length === 0;
    let dir = resolve(root);
    const last = asFolder ? undefined : segments.pop();
    for (const name of segments) {
      const entry = child(dir, name);
      if (!entry?.isDirectory()) return null;
      dir = join(dir, name);
    }
    const index = (d) => (child(d, 'index.html')?.isFile() ? join(d, 'index.html') : null);
    if (last === undefined) return index(dir);
    const entry = child(dir, last);
    if (entry?.isFile()) return join(dir, last);
    if (entry?.isDirectory()) return index(join(dir, last));
    return child(dir, `${last}.html`)?.isFile() ? join(dir, `${last}.html`) : null;
  };
}

function refsOf(html) {
  const refs = [];
  const attr = new RegExp(`\\s(?:href|src|poster|data-src)\\s*=\\s*${VALUE}`, 'gi');
  for (const m of html.matchAll(attr)) refs.push(m[1] ?? m[2] ?? m[3]);
  const srcset = new RegExp(`\\ssrcset\\s*=\\s*${VALUE}`, 'gi');
  for (const m of html.matchAll(srcset)) {
    for (const part of (m[1] ?? m[2] ?? m[3]).split(',')) {
      const url = part.trim().split(/\s+/)[0];
      if (url) refs.push(url);
    }
  }
  return refs;
}

function idsOf(html) {
  const ids = new Set();
  for (const m of html.matchAll(new RegExp(`\\s(?:id|name)\\s*=\\s*${VALUE}`, 'gi'))) {
    ids.add(m[1] ?? m[2] ?? m[3]);
  }
  return ids;
}

export function checkLinks(root, { routes = [] } = {}) {
  const problems = [];
  const pages = walk(root).filter((f) => f.endsWith('.html'));
  // A build with no page is a broken build, not a clean one.
  if (pages.length === 0) problems.push(`no HTML pages in ${root}`);
  const fileOf = resolver(root);
  const idCache = new Map();
  const idsIn = (file) => {
    if (!idCache.has(file)) idCache.set(file, idsOf(readFileSync(file, 'utf8')));
    return idCache.get(file);
  };

  for (const route of routes) {
    if (!fileOf(route)) problems.push(`missing route ${route}`);
  }

  for (const page of pages) {
    const html = readFileSync(page, 'utf8');
    const here = `/${relative(root, dirname(page)).split('\\').join('/')}/`.replace('//', '/');
    const base = new URL(here, ORIGIN);
    for (const ref of new Set(refsOf(html))) {
      if (/^(mailto:|tel:|data:|javascript:)/i.test(ref)) continue;
      let url;
      try {
        url = new URL(ref, base);
      } catch {
        problems.push(`${relative(root, page)}: unreadable link ${ref}`);
        continue;
      }
      if (url.origin !== ORIGIN) continue;
      // A 404 page is served at any path, so its own canonical (/404/) names no file.
      if (
        /(^|[\\/])404(\.html|[\\/]index\.html)$/.test(relative(root, page)) &&
        url.pathname === '/404/'
      ) {
        continue;
      }
      // «#id» alone is this document's, wherever it is served from.
      const target = ref.startsWith('#') ? page : fileOf(url.pathname);
      if (!target) {
        problems.push(`${relative(root, page)}: ${ref} -> no file for ${url.pathname}`);
        continue;
      }
      const frag = decodeURIComponent(url.hash.slice(1));
      if (frag && target.endsWith('.html') && !idsIn(target).has(frag)) {
        problems.push(
          `${relative(root, page)}: ${ref} -> no #${frag} in ${relative(root, target)}`,
        );
      }
    }
  }
  return { pages: pages.length, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const routes = [];
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--route') routes.push(args[++i]);
    else rest.push(args[i]);
  }
  const root = resolve(rest[0] ?? 'dist');
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    console.error(`check-links: no build at ${root}`);
    process.exit(2);
  }
  const { pages, problems } = checkLinks(root, { routes });
  for (const p of problems) console.error(`  ${p}`);
  console.log(`check-links: ${pages} pages, ${problems.length} problems`);
  process.exit(problems.length ? 1 : 0);
}
