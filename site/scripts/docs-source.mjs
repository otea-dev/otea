// The docs of the site are the repo's own files: docs/*.md stay the one source, and this module turns
// them into Starlight pages. A page may have a Spanish twin, docs/<page>.es.md, which is then the
// Spanish page's source (its title, links, description and edit link are the twin's own). Nothing is
// copied by hand and nothing is translated here: a page the repo has only in English is written to the
// Spanish folder too, as the same English text marked `untranslated: true`, and src/starlightRoute.ts
// makes Starlight show its fallback notice over it, and every place that lists it says «en inglés».
// (Starlight's own fallback runs only from the default locale, and the default of this site is the
// root one, Spanish.) docs/otea-product-definition.md is an internal draft: it is no page of the site
// (`excluded`), and a link to it goes to the file on GitHub.
//
// What it does to a source, and nothing more:
//   - drops the twin's fingerprint comment (scripts/translations.mjs keeps it);
//   - takes the title from the first heading and drops that heading;
//   - rewrites every relative link to the site's route for it (or to the file on GitHub), and every
//     <picture> into the pair of images the theme switch shows;
//   - stops the build if the page says Otea is sealed (`forbidden`).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, '../..');
export const repoUrl = 'https://github.com/otea-dev/otea';
export const langs = ['es', 'en'];

/** Where each language's pages are written (src/content/docs is Starlight's collection). */
export const contentDirs = {
  es: resolve(here, '../src/content/docs/docs'),
  en: resolve(here, '../src/content/docs/en/docs'),
};
export const imagesFrom = resolve(repoRoot, 'docs/images');
export const imagesTo = resolve(here, '../public/docs-images');
export const imagesRoute = '/docs-images/';

/** The route of the docs, per language. */
export const docsRoute = { es: '/docs/', en: '/en/docs/' };

// The sidebar's groups, in order. A page of docs/ that no group names goes to the last group
// (`groupsFor`), so adding a doc never breaks the site; name it here to place it elsewhere.
export const groups = [
  {
    id: 'start',
    label: { en: 'Start', es: 'Empezar' },
    pages: ['getting-started'],
  },
  {
    id: 'use',
    label: { en: 'Using Otea', es: 'Usar Otea' },
    pages: ['working-with-agents', 'mcp', 'desk', 'phone', 'dictation', 'turns', 'reports'],
  },
  {
    id: 'projects',
    label: { en: 'Projects and boards', es: 'Proyectos y tableros' },
    pages: ['projects', 'boards', 'evidence', 'relations'],
  },
  {
    id: 'reference',
    label: { en: 'Reference', es: 'Referencia' },
    pages: ['security', 'development'],
  },
];
/** Files of docs/ that are not pages of the site: the repo keeps them, the site neither builds nor lists them. */
export const excluded = ['otea-product-definition'];
export const pageSlugs = groups.flatMap((g) => g.pages);

/** The groups with every page of docs/ that none names added to the last one. */
export function groupsFor(root = repoRoot) {
  const extra = docsFiles(root)
    .map((name) => name.replace(/\.md$/, ''))
    .filter((slug) => !pageSlugs.includes(slug));
  return groups.map((g, i) =>
    i === groups.length - 1 ? { ...g, pages: [...g.pages, ...extra] } : g,
  );
}

// The first page's description is its own, in each language; every other page's comes from its list.
const startDescription = {
  en: 'Install Otea, connect your assistant and make your first decision in about two minutes.',
  es: 'Instala Otea, conecta a tu asistente y toma tu primera decisión en unos dos minutos.',
};
/** Whether a page has a Spanish twin, docs/<slug>.es.md. */
export const hasTwin = (slug, root = repoRoot) => existsSync(resolve(root, `docs/${slug}.es.md`));

/** The repo file a page of a language is made from, and the language that file is written in: the
 *  Spanish page is its twin when it has one, else the English file. */
export const sourceOf = (slug, lang, root = repoRoot) =>
  lang === 'es' && hasTwin(slug, root)
    ? { file: `docs/${slug}.es.md`, lang }
    : { file: `docs/${slug}.md`, lang: 'en' };

/** The docs/*.md files of the repo that are pages of the site (docs/internal and docs/images are not,
 *  nor are the `excluded` ones, and a Spanish twin like getting-started.es.md is the same page as its
 *  English file). */
export function docsFiles(root = repoRoot) {
  return readdirSync(resolve(root, 'docs'), { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md') && !e.name.endsWith('.es.md'))
    .map((e) => e.name)
    .filter((name) => !excluded.includes(name.replace(/\.md$/, '')))
    .sort();
}

/** The pages that exist in English only: the Spanish site shows them marked «en inglés». */
export const englishOnlySlugs = (root = repoRoot) =>
  groupsFor(root)
    .flatMap((g) => g.pages)
    .filter((slug) => !hasTwin(slug, root));

/** What the twin's first line carries (scripts/translations.mjs): not part of the page. */
export const stampLine = /^<!--\s*otea-es\b[\s\S]*?-->[ \t]*\n?/;

const read = (file, root = repoRoot) => readFileSync(resolve(root, file), 'utf8');

// The first page ends with the list of the docs and a line about each: «- [Label](x.md): text».
// Those are the sidebar's labels and the pages' descriptions, in each language's own words.
const listHeading = { en: '## Docs', es: '## Más información' };
export function docsList(lang, root = repoRoot) {
  const text = read(sourceOf('getting-started', lang, root).file, root);
  const at = text.indexOf(`\n${listHeading[lang]}\n`);
  const out = new Map();
  if (at < 0) return out;
  for (const m of text.slice(at).matchAll(/^- \[([^\]]+)\]\(([^)#/]+)\.md\):\s*(.+)$/gm)) {
    out.set(m[2], { label: m[1], description: m[3].trim() });
  }
  return out;
}

// A page the list of docs does not name is labelled with its own title.
export const pageLabel = (slug, lang, lists, root = repoRoot) =>
  lists[lang].get(slug)?.label ??
  /^# (.+)$/m.exec(read(sourceOf(slug, lang, root).file, root))?.[1] ??
  slug;

// --- the sidebar --------------------------------------------------------------------------------

/** Starlight's `sidebar` option, from the groups: one explicit entry per page, with the Spanish
 *  label the README gives it. A page that is missing from `groups` is missing from the sidebar. */
export function sidebar(root = repoRoot) {
  const lists = { en: docsList('en', root), es: docsList('es', root) };
  return [
    { slug: 'docs', label: 'Overview', translations: { es: 'Resumen' } },
    ...groupsFor(root).map((g) => ({
      label: g.label.en,
      translations: { es: g.label.es },
      items: g.pages.map((slug) => {
        const en = pageLabel(slug, 'en', lists, root);
        const es = pageLabel(slug, 'es', lists, root);
        return { slug: `docs/${slug}`, label: en, translations: { es } };
      }),
    })),
  ];
}

/** Every slug a sidebar names, in any depth. */
export function sidebarSlugs(items) {
  return items.flatMap((i) => [...(i.slug ? [i.slug] : []), ...sidebarSlugs(i.items ?? [])]);
}

// --- links --------------------------------------------------------------------------------------

/** The route a repo file has on the site, or its place on GitHub when the site has no page for it. */
export function routeOf(repoPath, lang, root = repoRoot) {
  const file = repoPath.replace(/^\.\//, '');
  const m = /^docs\/([^/]+)\.md$/.exec(file);
  if (m && docsFiles(root).includes(`${m[1]}.md`)) return `${docsRoute[lang]}${m[1]}/`;
  // A file or a folder of the repo with no page: its place on GitHub.
  const kind = /\/$/.test(repoPath) || !/\.[a-z0-9]+$/i.test(file) ? 'tree' : 'blob';
  return `${repoUrl}/${kind}/main/${file}`;
}

const external = /^([a-z][a-z0-9+.-]*:|\/\/|\/)/i;

// A page's first heading becomes its title, not a heading of the page, so a link to that heading's
// anchor (GitHub gives it one) goes to the top of the page instead.
export const slugify = (heading) =>
  heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
// Each lookup is made for the repo root being built (a test builds a fixture root), never cached
// across roots.
const perRoot = (make) => {
  const cache = new Map();
  return (root) => {
    if (!cache.has(root)) cache.set(root, make(root));
    return cache.get(root);
  };
};
const titleAnchors = perRoot(
  (root) =>
    new Map(
      langs.flatMap((lang) =>
        docsFiles(root).map((name) => {
          const slug = name.replace(/\.md$/, '');
          const h1 = /^# (.+)$/m.exec(read(sourceOf(slug, lang, root).file, root));
          return [`${lang}|docs/${name}`, h1 ? slugify(h1[1]) : null];
        }),
      ),
    ),
);

function rewriteTarget(target, source, lang, root) {
  if (target.startsWith('#') || external.test(target)) return target;
  const hash = target.indexOf('#');
  const path = hash < 0 ? target : target.slice(0, hash);
  let frag = hash < 0 ? '' : target.slice(hash);
  const repoPath = posix.normalize(posix.join(posix.dirname(source), path));
  if (repoPath.startsWith('..'))
    throw new Error(`docs: ${source} links outside the repo: ${target}`);
  if (frag === `#${titleAnchors(root).get(`${lang}|${repoPath}`)}`) frag = '';
  return routeOf(repoPath, lang, root) + frag;
}

// --- the conversion -----------------------------------------------------------------------------

// Otea is not sealed: it checks for updates, Tailscale and push use the network, and the agents talk to
// their own model providers (docs/security.md, «What leaves the machine»). `forbidden` stops the build
// if a page claims that nothing leaves the computer. The patterns are the stems of the claim, not its
// exact words: «nothing (ever) leaves», «never leaves», «nada (nunca) sale», «nunca sale/n», and the
// same with «abandona», for any computer/machine/equipo.
export const forbidden = new RegExp(
  [
    String.raw`\b(nothing|no data|none of (it|your data)) (ever )?(leaves|goes out|gets out)\b`,
    // «never leaves» alone is also said of an item leaving a review (docs/otea-product-definition.md),
    // so it counts when the subject is the data or the object is the computer.
    String.raw`\b(data|everything|it|them) (never|ever) leaves?\b`,
    String.raw`\b(never|ever) leaves? (your|the|this|our) (computer|machine|laptop|device|pc|network|disk)\b`,
    String.raw`\bnada (nunca )?(sale|salen|abandona|se va)\b`,
    String.raw`\b(nunca|jamás) (sale|salen|abandona|abandonan)\b`,
  ].join('|'),
  'i',
);

/** The size of a PNG or a GIF, from its first bytes. */
function sizeOf(file) {
  const b = readFileSync(file);
  return file.endsWith('.gif')
    ? [b.readUInt16LE(6), b.readUInt16LE(8)]
    : [b.readUInt32BE(16), b.readUInt32BE(20)];
}

// Each image says its size, so the page does not jump. The ones under the first heading load when they come near, and
// there the one of the other theme (display: none) is never fetched; one above it is seen at once and does not wait.
function pictures(text, source, root) {
  const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  const image = (file) => {
    const repoPath = posix.normalize(posix.join(posix.dirname(source), file));
    if (!repoPath.startsWith('docs/images/')) {
      throw new Error(`docs: ${source} has an image outside docs/images: ${file}`);
    }
    return imagesRoute + repoPath.slice('docs/images/'.length);
  };
  return text.replace(
    /<picture>\s*<source[^>]*\ssrcset="([^"]+)"[^>]*>\s*(<img[^>]*>)\s*<\/picture>/g,
    (_all, dark, img, at) => {
      const alt = attr(img, 'alt') ?? '';
      const [w, h] = sizeOf(resolve(root, posix.dirname(source), attr(img, 'src')));
      const width = Number(attr(img, 'width') ?? w);
      const box = ` width="${width}" height="${Math.round((h * width) / w)}"${/^## /m.test(text.slice(0, at)) ? ' loading="lazy"' : ''}`;
      const light = image(attr(img, 'src'));
      return `<img class="only-light" src="${light}" alt="${alt}"${box}> <img class="only-dark" src="${image(dark)}" alt="${alt}"${box}>`;
    },
  );
}

/** Rewrites the links outside code. A fenced block and an inline code span are left as they are. */
function links(text, source, lang, root) {
  let fenced = false;
  return text
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        return line;
      }
      if (fenced) return line;
      const spans = [];
      const masked = line.replace(/`[^`]*`/g, (s) => `${spans.push(s) - 1}`);
      const done = masked.replace(
        /\]\(([^)\s]+)((?:\s+"[^"]*")?)\)/g,
        (_m, target, title) => `](${rewriteTarget(target, source, lang, root)}${title})`,
      );
      return done.replace(/(\d+)/g, (_m, i) => spans[Number(i)]);
    })
    .join('\n');
}

/** One source file as the body of a page (no front matter) and the title its first heading gives.
 *  `lang` is the language of the page (its links go to that language's routes); `root` is the repo
 *  being built. */
export function convert(text, source, lang, root = repoRoot) {
  let body = text.replace(/\r\n/g, '\n').replace(stampLine, '');
  let title = null;
  const h1 = /^# (.+)\n+/.exec(body);
  if (h1) {
    title = h1[1].trim();
    body = body.slice(h1[0].length);
  }
  body = pictures(body, source, root);
  body = links(body, source, lang, root);
  const lie = forbidden.exec(body);
  if (lie) throw new Error(`docs: ${source} still says «${lie[0]}», which is not true`);
  return { title, body: `${body.trimEnd()}\n` };
}

const front = (fields) =>
  `---\n${Object.entries(fields)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
    .join('\n')}\n---\n\n`;

// --- the pages ----------------------------------------------------------------------------------

const intro = {
  en: 'Otea is a local board where your AI agents hand you their work, and you hand back decisions, without keeping their sessions open. Start with the first page; the rest go into each part.',
  es: 'Otea es un tablero local donde tus agentes de IA te entregan su trabajo y tú les devuelves decisiones, sin mantener abiertas sus sesiones. Empieza por la primera página; las demás entran en cada parte.',
};
// The badge that marks a page the Spanish site has only in English (the sidebar, the pagination and the list below
// say the same, from here and src/starlightRoute.ts).
export const onlyEnglish = 'en inglés';
const notice = {
  en: () => '',
  es: (only) =>
    only ? `Las páginas marcadas «${onlyEnglish}» no están traducidas; cada una lo avisa.\n\n` : '',
};
const indexTitle = { en: 'Docs', es: 'Documentación' };
const descriptionOf = (slug, lang, lists) =>
  slug === 'getting-started' ? startDescription[lang] : lists[lang].get(slug)?.description;

/** A line of the list of docs as a search result shows it: a sentence, with no code marks and at most 160 characters. */
export function described(text) {
  if (!text) return undefined;
  let plain = text.replaceAll('`', '');
  if (plain.length > 160) {
    const comma = plain.lastIndexOf(', ', 158);
    plain =
      comma > 80 ? `${plain.slice(0, comma)}.` : `${plain.slice(0, plain.lastIndexOf(' ', 158))}…`;
  }
  // a command keeps its own letters
  return text.startsWith('`') ? plain : plain[0].toUpperCase() + plain.slice(1);
}

/** The docs' pages of a language in the sidebar's order, each with its label and its line. */
export function listed(lang, root = repoRoot) {
  const lists = { en: docsList('en', root), es: docsList('es', root) };
  return groupsFor(root)
    .flatMap((g) => g.pages)
    .map((slug) => ({
      slug,
      label: pageLabel(slug, lang, lists, root),
      text: described(descriptionOf(slug, lang, lists)),
    }));
}

function indexPage(lang, lists, root) {
  const only = lang === 'es' ? englishOnlySlugs(root) : [];
  const lines = groupsFor(root).map((g) => {
    const items = g.pages.map((slug) => {
      const label = pageLabel(slug, lang, lists, root);
      const text = descriptionOf(slug, lang, lists);
      const href = `${docsRoute[lang]}${slug}/`;
      // A page in English is said before the reader enters it, and its link says where it leads.
      const link = only.includes(slug)
        ? `<a href="${href}" hreflang="en">${label}</a> <span class="en-badge">${onlyEnglish}</span>`
        : `[${label}](${href})`;
      return `- ${link}${text ? `: ${text}` : ''}`;
    });
    return `## ${g.label[lang]}\n\n${items.join('\n')}`;
  });
  return (
    front({
      title: indexTitle[lang],
      description: `${intro[lang].split('. ')[0]}.`,
      editUrl: false,
    }) + `${intro[lang]}\n\n${notice[lang](only.length > 0)}${lines.join('\n\n')}\n`
  );
}

/** Every page to write: a Map from the file name inside the language's folder to its text. */
export function buildPages(root = repoRoot) {
  const lists = { en: docsList('en', root), es: docsList('es', root) };
  const pages = { es: new Map(), en: new Map() };
  for (const lang of langs) pages[lang].set('index.md', indexPage(lang, lists, root));
  for (const slug of groupsFor(root).flatMap((g) => g.pages)) {
    for (const lang of langs) {
      const { file, lang: textLang } = sourceOf(slug, lang, root);
      if (!existsSync(resolve(root, file))) throw new Error(`docs: ${file} is missing`);
      const { title, body } = convert(read(file, root), file, lang, root);
      pages[lang].set(
        `${slug}.md`,
        front({
          title,
          description: described(descriptionOf(slug, lang, lists)),
          editUrl: `${repoUrl}/edit/main/${file}`,
          untranslated: textLang === lang ? undefined : true,
        }) + body,
      );
    }
  }
  return pages;
}
