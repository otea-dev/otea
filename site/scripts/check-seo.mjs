// What a search engine reads of the built site: node scripts/check-seo.mjs <dist>
// Every page a sitemap names has a title and a description of its own, one main heading, its own canonical address, both
// languages and the picture of a shared link; every page that may be found is in the sitemap, with its other language;
// robots.txt names the sitemap, and the page of an address that does not exist asks not to be found.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const SITE = 'https://otea.lartweib.com';
const dist = resolve(process.argv[2] ?? 'dist');
const problems = [];
const say = (path, what) => problems.push(`${path}: ${what}`);
const read = (file) => readFileSync(join(dist, file), 'utf8');

const sitemap = new Map(
  [...read('sitemap-0.xml').matchAll(/<url><loc>(.*?)<\/loc>(.*?)<\/url>/g)].map(
    ([, url, rest]) => [
      url.replace(SITE, ''),
      [...rest.matchAll(/hreflang="(.*?)" href="(.*?)"/g)].map(([, lang, to]) => `${lang} ${to}`),
    ],
  ),
);
const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const seen = { title: new Map(), description: new Map() };

const pages = readdirSync(dist, { recursive: true })
  .map((f) => relative('.', f).replaceAll('\\', '/'))
  .filter((f) => f.endsWith('.html'));
for (const file of pages) {
  const path = `/${file.replace(/index\.html$/, '')}`;
  const html = read(file);
  const head = html.slice(0, html.indexOf('</head>'));
  const tags = head.match(/<(meta|link)\s[^>]*>/g) ?? [];
  const meta = (key) => {
    const tag = tags.find((t) => attr(t, 'name') === key || attr(t, 'property') === key);
    return tag && attr(tag, 'content');
  };
  const links = (rel) => tags.filter((t) => attr(t, 'rel') === rel);
  if (/404(\.html|\/)$/.test(path)) {
    if (meta('robots') !== 'noindex') say(path, 'does not say noindex');
    if (links('canonical').length) say(path, 'has a canonical address');
    if (sitemap.has(path)) say(path, 'is in the sitemap');
    continue;
  }
  const canonical = links('canonical').map((t) => attr(t, 'href').replace(SITE, ''));
  if (canonical.length !== 1) say(path, `${canonical.length} canonical addresses`);
  // a page that says another one is the page to find: that one is in the sitemap, and this one is not
  if (canonical[0] !== path) {
    if (sitemap.has(path)) say(path, 'is in the sitemap and names another as canonical');
    if (!sitemap.has(canonical[0]))
      say(path, `its canonical ${canonical[0]} is not in the sitemap`);
    continue;
  }
  if (!sitemap.has(path)) say(path, 'is not in the sitemap');
  const title = /<title>([^<]*)<\/title>/.exec(head)?.[1];
  const description = meta('description');
  for (const [name, value, least, most] of [
    ['title', title, 10, 70],
    ['description', description, 40, 170],
  ]) {
    if (!value || value.length < least || value.length > most)
      say(path, `${name} of ${value?.length ?? 0} characters: ${value}`);
    else if (seen[name].has(value)) say(path, `the ${name} of ${seen[name].get(value)}`);
    seen[name].set(value, path);
  }
  const headings = html.replace(/<noscript>[\s\S]*?<\/noscript>/g, '').match(/<h1[\s>]/g) ?? [];
  if (headings.length !== 1) say(path, `${headings.length} main headings`);
  const alternates = links('alternate').map((t) => `${attr(t, 'hreflang')} ${attr(t, 'href')}`);
  const inMap = sitemap.get(path) ?? [];
  const alone = !inMap.length && alternates.length < 2;
  if (!alone && inMap.join() !== alternates.join())
    say(path, `its languages are ${alternates.join(', ')} and the sitemap's ${inMap.join(', ')}`);
  for (const alternate of alternates) {
    const to = alternate.split(' ')[1].replace(SITE, '');
    if (!sitemap.has(to)) say(path, `its other language ${to} is no page to find`);
  }
  const picture = meta('og:image')?.replace(SITE, '');
  if (!picture || !existsSync(join(dist, picture))) say(path, `no picture when shared: ${picture}`);
  for (const icon of [...links('icon'), ...links('apple-touch-icon')])
    if (!existsSync(join(dist, attr(icon, 'href')))) say(path, `no icon ${attr(icon, 'href')}`);
}
for (const path of sitemap.keys())
  if (!existsSync(join(dist, path, 'index.html'))) say(path, 'is in the sitemap and is no page');
if (
  !existsSync(join(dist, 'robots.txt')) ||
  !read('robots.txt').includes(`Sitemap: ${SITE}/sitemap-index.xml`)
)
  say('/robots.txt', 'does not name the sitemap');

for (const p of problems) console.error(p);
console.log(`check-seo: ${sitemap.size} pages to find, ${problems.length} problems`);
process.exit(problems.length ? 1 : 0);
