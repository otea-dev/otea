// The sitemap's entries (@astrojs/sitemap, astro.config.mjs): each page with its versions in the site's two languages.
// The integration pairs only the pages whose addresses differ by /en/; the others are named here. A docs page the repo
// has only in English stands once, at its English address (the Spanish one says so in its canonical).
import { englishOnlySlugs } from './docs-source.mjs';

const SITE = 'https://otea.lartweib.com';
const NAMED = [
  ['/diagramas/', '/en/diagrams/'],
  ['/diagramas/guia/', '/en/diagrams/guide/'],
  ['/diagramas/probar/', '/en/diagrams/try/'],
  ['/privacidad/', '/en/privacy/'],
];
const onlyEnglish = () => englishOnlySlugs().map((slug) => `/docs/${slug}/`);

/** The Spanish and the English address of a page. */
export function pairOf(path) {
  return (
    NAMED.find((pair) => pair.includes(path)) ??
    (path.startsWith('/en/') ? [path.slice(3), path] : [path, `/en${path}`])
  );
}

export const sitemapOptions = {
  filter(url) {
    const { pathname } = new URL(url);
    return !pathname.endsWith('/404/') && !onlyEnglish().includes(pathname);
  },
  serialize(item) {
    const [es, en] = pairOf(new URL(item.url).pathname);
    if (onlyEnglish().includes(es)) return { url: item.url };
    const link = (lang, path) => ({ lang, url: SITE + path });
    return { url: item.url, links: [link('es', es), link('en', en), link('x-default', es)] };
  },
};
