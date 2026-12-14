// Docs check over a built site: every page of the repo's docs/ must be reachable from the sidebar
// of the docs, in each language, and its page must be built.
// The expected pages come from the repo's docs/ folder, not from the sidebar's own list, so a page
// the sidebar leaves out fails here (a docs/*.md no group names is added to the last group).
// Usage: node scripts/check-docs.mjs <dist>
// Exit codes: 0 clean, 1 problems, 2 no build folder.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  docsFiles,
  docsRoute,
  englishOnlySlugs,
  excluded,
  langs,
  repoRoot,
} from './docs-source.mjs';
import { spanishFrames } from './english-frames.mjs';

/** The slugs of the pages the repo has: each docs/*.md. */
export const expectedSlugs = (root = repoRoot) =>
  docsFiles(root).map((name) => name.replace(/\.md$/, ''));

/** The hrefs of the sidebar in a built docs page. */
export function sidebarLinks(html) {
  const start = html.indexOf('<nav class="sidebar');
  if (start < 0) return null;
  const end = html.indexOf('</nav>', start);
  const nav = html.slice(start, end < 0 ? undefined : end);
  return [...nav.matchAll(/<a\s[^>]*?href="([^"]+)"/g)].map((m) => m[1]);
}

export function checkSidebar(dist, { root = repoRoot } = {}) {
  const problems = [];
  for (const lang of langs) {
    const base = docsRoute[lang];
    const index = join(dist, base, 'index.html');
    if (!existsSync(index)) {
      problems.push(`no docs index at ${base}`);
      continue;
    }
    const links = sidebarLinks(readFileSync(index, 'utf8'));
    if (!links) {
      problems.push(`${base}: no sidebar in the page`);
      continue;
    }
    for (const slug of expectedSlugs(root)) {
      const href = `${base}${slug}/`;
      if (!links.includes(href)) problems.push(`${base}: the sidebar does not link ${href}`);
      if (!existsSync(join(dist, base, slug, 'index.html'))) {
        problems.push(`${base}: ${href} was not built`);
      }
    }
  }
  return problems;
}

/** What the reader is told about language, over a built site: the Spanish sidebar marks exactly the pages with no twin
 *  (`hreflang="en"` on their link, the «en inglés» badge), the English pages have no Spanish code-block text, and the
 *  internal drafts are no page at all. */
export function checkLanguage(dist, { root = repoRoot } = {}) {
  const problems = [];
  const index = join(dist, docsRoute.es, 'index.html');
  if (existsSync(index)) {
    const html = readFileSync(index, 'utf8');
    const start = html.indexOf('<nav class="sidebar');
    const nav = html.slice(start, html.indexOf('</nav>', start));
    const only = englishOnlySlugs(root);
    for (const slug of expectedSlugs(root)) {
      const tag = new RegExp(`<a\\s[^>]*href="${docsRoute.es}${slug}/"[^>]*>`).exec(nav)?.[0] ?? '';
      const marked = /hreflang="en"/.test(tag);
      if (only.includes(slug) && !marked)
        problems.push(`${docsRoute.es}: the sidebar does not say ${slug} is in English`);
      if (!only.includes(slug) && marked)
        problems.push(`${docsRoute.es}: the sidebar says ${slug} is in English, and it has a twin`);
    }
  }
  for (const file of spanishFrames(dist)) {
    problems.push(
      `${file.slice(dist.length + 1)}: an English page with the code blocks' texts in Spanish`,
    );
  }
  for (const slug of excluded) {
    for (const base of Object.values(docsRoute)) {
      if (existsSync(join(dist, base, slug)))
        problems.push(`${base}${slug}/ is built, and it is no page of the site`);
    }
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = resolve(process.argv[2] ?? 'dist');
  if (!existsSync(dist) || !statSync(dist).isDirectory()) {
    console.error(`check-docs: no build at ${dist}`);
    process.exit(2);
  }
  const problems = [...checkSidebar(dist), ...checkLanguage(dist)];
  for (const p of problems) console.error(`  ${p}`);
  console.log(
    `check-docs: ${expectedSlugs().length} pages in ${langs.length} languages, ${problems.length} problems`,
  );
  process.exit(problems.length ? 1 : 0);
}
