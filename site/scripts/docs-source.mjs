// The docs of the site are the repo's own files: README.md, README.es.md and docs/*.md stay the one
// source, and this module turns them into Starlight pages. Nothing is copied by hand and nothing is
// translated: a page the repo has only in English is written to the Spanish folder too, as the
// same English text marked `untranslated: true`, and src/starlightRoute.ts makes Starlight show
// its fallback notice over it. (Starlight's own fallback runs only from the default locale, and
// the default of this site is the root one, Spanish.)
//
// What it does to a source, and nothing more:
//   - takes the title from the first heading (the READMEs have a logo block there, so their title
//     is named below) and drops that heading and the READMEs' badge block;
//   - rewrites every relative link to the site's route for it (or to the file on GitHub), and every
//     <picture> into the pair of images the theme switch shows;
//   - replaces the one sentence that is not true (`truthFixes`); the build stops if it survives.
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
    pages: ['working-with-agents', 'mcp', 'desk', 'phone'],
  },
  {
    id: 'projects',
    label: { en: 'Projects and boards', es: 'Proyectos y tableros' },
    pages: ['projects', 'boards', 'evidence', 'relations', 'topics'],
  },
  {
    id: 'reference',
    label: { en: 'Reference', es: 'Referencia' },
    pages: ['security', 'development', 'otea-product-definition'],
  },
];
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

// The README is the first page. Its two languages are two files; every other page is one English file.
const readme = {
  en: 'README.md',
  es: 'README.es.md',
  title: { en: 'Getting started', es: 'Inicio rápido' },
  description: {
    en: 'Install Otea, connect your assistant and make your first decision in about two minutes.',
    es: 'Instala Otea, conecta a tu asistente y toma tu primera decisión en unos dos minutos.',
  },
};
/** The repo file a page of a language is made from, and the language that file is written in. */
export const sourceOf = (slug, lang) =>
  slug === 'getting-started'
    ? { file: readme[lang], lang }
    : { file: `docs/${slug}.md`, lang: 'en' };

/** The docs/*.md files of the repo (the pages; docs/internal and docs/images are not). */
export function docsFiles(root = repoRoot) {
  return readdirSync(resolve(root, 'docs'), { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => e.name)
    .sort();
}

const read = (file, root = repoRoot) => readFileSync(resolve(root, file), 'utf8');

// The READMEs end with the list of the docs and a line about each: «- [Label](docs/x.md): text».
// Those are the sidebar's labels and the pages' descriptions, in each language's own words.
const listHeading = { en: '## Docs', es: '## Más información' };
export function docsList(lang, root = repoRoot) {
  const text = read(readme[lang], root);
  const at = text.indexOf(`\n${listHeading[lang]}\n`);
  const out = new Map();
  if (at < 0) return out;
  for (const m of text.slice(at).matchAll(/^- \[([^\]]+)\]\(docs\/([^)#]+)\.md\):\s*(.+)$/gm)) {
    out.set(m[2], { label: m[1], description: m[3].trim() });
  }
  return out;
}

// A page the READMEs' list of docs does not name is labelled with its own title.
export const pageLabel = (slug, lang, lists, root = repoRoot) =>
  slug === 'getting-started'
    ? readme.title[lang]
    : (lists[lang].get(slug)?.label ??
      /^# (.+)$/m.exec(read(`docs/${slug}.md`, root))?.[1] ??
      slug);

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
export function routeOf(repoPath, lang, fromReadme = false, root = repoRoot) {
  const file = repoPath.replace(/^\.\//, '');
  // A README names the other one on purpose («the English README»); a doc means «the README» of its own language.
  if (file === 'README.md') return `${docsRoute[fromReadme ? 'en' : lang]}getting-started/`;
  if (file === 'README.es.md') return `${docsRoute.es}getting-started/`;
  const m = /^docs\/([^/]+)\.md$/.exec(file);
  if (m && docsFiles(root).includes(`${m[1]}.md`)) return `${docsRoute[lang]}${m[1]}/`;
  // A file or a folder of the repo with no page: its place on GitHub.
  const kind = /\/$/.test(repoPath) || !/\.[a-z0-9]+$/i.test(file) ? 'tree' : 'blob';
  return `${repoUrl}/${kind}/main/${file}`;
}

const external = /^([a-z][a-z0-9+.-]*:|\/\/|\/)/i;

// A page's first heading becomes its title, not a heading of the page, so a link to that heading's
// anchor (GitHub gives it one) goes to the top of the page instead.
const slugify = (heading) =>
  heading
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
      docsFiles(root).map((name) => {
        const h1 = /^# (.+)$/m.exec(read(`docs/${name}`, root));
        return [`docs/${name}`, h1 ? slugify(h1[1]) : null];
      }),
    ),
);

// The docs link to the English README's sections («README.md#install»). Shown in Spanish they go
// to the Spanish README, whose headings are the same sections in Spanish words. The two headings
// share no word, so they are paired by position, and the pairing is accepted only when each pair
// also has the same shape (heading level, the links it makes, its code blocks, pictures and table
// rows). A section moved, added or dropped in one README makes its link go to the top of the page.
function sectionsOf(text) {
  const sections = [];
  let fenced = false;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const fence = /^\s*(```|~~~)/.test(line);
    const h = !fenced && !fence && /^(#{2,3}) (.+)$/.exec(line);
    if (h) {
      sections.push({ level: h[1].length, anchor: slugify(h[2]), heading: h[2], lines: [] });
      continue;
    }
    if (fence) {
      fenced = !fenced;
      sections.at(-1)?.lines.push(line);
      continue;
    }
    sections.at(-1)?.lines.push(fenced ? `\u0000${line}` : line);
  }
  return sections;
}
function shape(section) {
  const body = section.lines.filter((l) => !l.startsWith('\u0000'));
  const text = body.join('\n');
  const targets = [...text.matchAll(/\]\(([^)\s#][^)\s]*)\)/g)].map((m) => m[1]).sort();
  return JSON.stringify({
    level: section.level,
    targets,
    fences: section.lines.filter((l) => /^\s*(```|~~~)/.test(l)).length,
    pictures: (text.match(/<picture>/g) ?? []).length,
    rows: body.filter((l) => l.startsWith('|')).length,
  });
}
// An anchor the two READMEs do not pair (a section only one has, or one that differs in shape) goes to the top
// of the page: a link that lands a little high is better than a site that does not build.
const spanishAnchors = perRoot((root) => {
  const en = sectionsOf(read(readme.en, root));
  const es = sectionsOf(read(readme.es, root));
  const same = en.length === es.length;
  return new Map(
    en.map((a, i) => [`#${a.anchor}`, same && shape(a) === shape(es[i]) ? `#${es[i].anchor}` : '']),
  );
});

function rewriteTarget(target, source, lang, root) {
  if (target.startsWith('#') || external.test(target)) return target;
  const hash = target.indexOf('#');
  const path = hash < 0 ? target : target.slice(0, hash);
  let frag = hash < 0 ? '' : target.slice(hash);
  const repoPath = posix.normalize(posix.join(posix.dirname(source), path));
  if (repoPath.startsWith('..'))
    throw new Error(`docs: ${source} links outside the repo: ${target}`);
  if (frag === `#${titleAnchors(root).get(repoPath)}`) frag = '';
  const fromReadme = /^README(\.es)?\.md$/.test(source);
  if (repoPath === 'README.md' && lang === 'es' && !fromReadme) {
    frag = spanishAnchors(root).get(frag) ?? frag;
  }
  return routeOf(repoPath, lang, fromReadme, root) + frag;
}

// --- the conversion -----------------------------------------------------------------------------

// The sentences that are not true, with what the site says instead. Otea has no cloud and no
// accounts, and keeps its data on the computer; but it checks for updates (the `otea` command asks
// the npm registry at most once a day, the desktop app asks GitHub Releases at start and every four
// hours), Tailscale and push use the network, and the agents talk to their own model providers.
// The source is not edited here: when it is fixed the pattern stops matching and the entry can go.
// `forbidden` stops the build if a claim of that kind survives, in any of these wordings.
export const truthFixes = {
  en: [
    {
      // docs/security.md, «In short»: the CLI's daily version check is a call to the npm registry.
      from: /The CLI and the MCP server read and write local files and talk to no server\./,
      to: () =>
        "The CLI and the MCP server read and write local files and talk to no server of Otea's. The few network calls Otea makes (the `otea` command's version check is one, by default) are listed in [What leaves the machine](#what-leaves-the-machine).",
    },
    {
      // docs/security.md: true of Otea's own traffic, but it reads as if the whole computer were sealed,
      // and two of the checks below run by default, tied to nothing you did.
      from: /Nothing leaves the computer on its own, with these exceptions, each tied to something you did:/,
      to: () =>
        "Otea sends nothing out beyond what is listed here. Most of it is tied to something you did; the desktop app's update check and the `otea` command's version check run by default. What your agents send to their own model providers is theirs, not Otea's, and is not listed here:",
    },
    {
      from: /You only review and decide, on the desk or on your phone, and nothing leaves your computer\./,
      to: (route) =>
        `You only review and decide, on the desk or on your phone. Otea has no cloud and no accounts, and keeps its data on your computer. It does check for updates (the \`otea\` command asks the npm registry at most once a day, and the desktop app asks GitHub Releases), Tailscale and phone notifications use the network if you turn them on, and your agents still talk to their own model providers; [what leaves the machine](${docsRoute[route]}security/#what-leaves-the-machine) lists what Otea itself sends.`,
    },
  ],
  es: [
    {
      from: /Tú solo revisas y decides, en el escritorio o en el teléfono, y nada sale de tu computadora\./,
      to: (route) =>
        `Tú solo revisas y decides, en el escritorio o en el teléfono. Otea no tiene nube ni cuentas, y guarda sus datos en tu computadora. Sí busca actualizaciones (el comando \`otea\` consulta el registro de npm como máximo una vez al día, y la app de escritorio consulta las versiones en GitHub), Tailscale y los avisos al teléfono usan la red si los activas, y tus agentes siguen hablando con sus propios proveedores de modelos; [qué sale de la computadora](${docsRoute[route]}security/#what-leaves-the-machine) lista lo que Otea envía por su cuenta.`,
    },
  ],
};
// The stems of the claim, not its exact words: «nothing (ever) leaves», «never leaves», «nada
// (nunca) sale», «nunca sale/n», and the same with «abandona», for any computer/machine/equipo.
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

function pictures(text, source) {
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
    (_all, dark, img) => {
      const alt = attr(img, 'alt') ?? '';
      const width = attr(img, 'width');
      const w = width ? ` width="${width}"` : '';
      const light = image(attr(img, 'src'));
      return `<img class="only-light" src="${light}" alt="${alt}"${w}> <img class="only-dark" src="${image(dark)}" alt="${alt}"${w}>`;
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
 *  `lang` is the language of the page (its links go to that language's routes); `textLang` the
 *  language the file is written in (it picks the sentences to fix). `root` is the repo being built. */
export function convert(text, source, lang, textLang = lang, root = repoRoot) {
  let body = text.replace(/\r\n/g, '\n');
  let title = null;
  // The READMEs open with a logo and badges inside an <h1>; a doc opens with its own «# Title».
  body = body.replace(/^<h1[\s\S]*?<\/h1>\s*/, '');
  const h1 = /^# (.+)\n+/.exec(body);
  if (h1) {
    title = h1[1].trim();
    body = body.slice(h1[0].length);
  }
  for (const fix of truthFixes[textLang] ?? []) body = body.replace(fix.from, () => fix.to(lang));
  body = pictures(body, source);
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
const notice = {
  en: '',
  es: 'Salvo el inicio rápido, estas páginas están en inglés, y cada una lo avisa.\n\n',
};
const indexTitle = { en: 'Docs', es: 'Documentación' };

function indexPage(lang, lists, root) {
  const lines = groupsFor(root).map((g) => {
    const items = g.pages.map((slug) => {
      const label = pageLabel(slug, lang, lists, root);
      const text =
        slug === 'getting-started' ? readme.description[lang] : lists[lang].get(slug)?.description;
      return `- [${label}](${docsRoute[lang]}${slug}/)${text ? `: ${text}` : ''}`;
    });
    return `## ${g.label[lang]}\n\n${items.join('\n')}`;
  });
  return (
    front({ title: indexTitle[lang], description: intro[lang], editUrl: false }) +
    `${intro[lang]}\n\n${notice[lang]}${lines.join('\n\n')}\n`
  );
}

/** Every page to write: a Map from the file name inside the language's folder to its text. */
export function buildPages(root = repoRoot) {
  const lists = { en: docsList('en', root), es: docsList('es', root) };
  const pages = { es: new Map(), en: new Map() };
  for (const lang of langs) pages[lang].set('index.md', indexPage(lang, lists, root));
  for (const slug of groupsFor(root).flatMap((g) => g.pages)) {
    for (const lang of langs) {
      const { file, lang: textLang } = sourceOf(slug, lang);
      if (!existsSync(resolve(root, file))) throw new Error(`docs: ${file} is missing`);
      const { title, body } = convert(read(file, root), file, lang, textLang, root);
      const name = slug === 'getting-started' ? readme.title[lang] : title;
      const description =
        slug === 'getting-started' ? readme.description[lang] : lists[lang].get(slug)?.description;
      pages[lang].set(
        `${slug}.md`,
        front({
          title: name,
          description,
          editUrl: `${repoUrl}/edit/main/${file}`,
          untranslated: textLang === lang ? undefined : true,
        }) + body,
      );
    }
  }
  return pages;
}
