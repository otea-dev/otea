// The site side of the prototype, as HTML files that open from disk: the first screen of Otea's
// landing with «Diagramas» in its bar, the «Diagramas» page and the guide for agents to read, in
// Spanish and English. It is a mock: the bar, the hero, their styles, faces and scripts are the
// build's own; the rest of the landing is not there, and the links it cannot follow do nothing.
//
//   npm --prefix site run build     (in a checkout of the site)
//   node playground/build.mjs <dir>/probar.html
//   node playground/mock.mjs <site/dist> <dir>
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { bundle } from './bundle.mjs';
import { guidePage, pageScript, sectionPage } from './section/pages.mjs';
import { PAGES, WORDS } from './section/words.mjs';

const [dist, target] = process.argv.slice(2);
if (!dist || !target) throw new Error('usage: mock.mjs <site/dist> <out dir>');
const site = resolve(dist);
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(target);

// Each language's landing, its guide and what is said where the mock ends.
const LANGS = {
  es: {
    landing: 'index.html',
    end: 'Maqueta: aquí termina la parte copiada de la portada. De sus enlaces, solo «Diagramas» y los idiomas llevan a otra página.',
    title: 'Otea (maqueta de la portada)',
  },
  en: {
    landing: 'en/index.html',
    end: 'Mock: the copied part of the home page ends here. Of its links, only “Diagrams” and the languages lead to another page.',
    title: 'Otea (mock of the home page)',
  },
};

// One piece of a landing, from its first text to the first one that closes it.
const piece = (landing, from, to) => {
  const start = landing.indexOf(from);
  const end = start < 0 ? -1 : landing.indexOf(to, start);
  if (end < 0) throw new Error(`The landing no longer has ${from}`);
  return landing.slice(start, end + to.length);
};
const swap = (text, pattern, value) => {
  if (!pattern.test(text)) throw new Error(`The bar no longer has ${pattern}`);
  return text.replace(pattern, value);
};

const read = (lang) => {
  const landing = readFileSync(join(site, LANGS[lang].landing), 'utf8');
  const head = landing.slice(0, landing.indexOf('</head>'));
  const themeFirst = /<script>[\s\S]*?<\/script>/.exec(head)?.[0];
  const sheets = [...head.matchAll(/<link rel="stylesheet" href="\/([^"]+)">/g)].map((m) => m[1]);
  const scripts = [...landing.matchAll(/<script type="module" src="\/([^"]+)">/g)]
    .map((m) => m[1])
    // the bar's and the hero's: the rest draw the blocks that are not here
    .filter((src) => /^_astro\/(SiteHeader|HeaderTools|Intro)\./.test(src));
  if (!themeFirst || !sheets.length || scripts.length !== 3)
    throw new Error('The landing is not built the way this expects.');
  return {
    themeFirst,
    sheets,
    scripts,
    // (the build's own script tags stay out: their code travels inside the files)
    bar: piece(landing, '<header class="bar">', '</header>').replace(
      /<script type="module" src="[^"]*"><\/script>/g,
      '',
    ),
    light: piece(landing, '<svg width="0" height="0"', '</svg>'),
    hero: piece(landing, '<section class="hero"', '</section>'),
    words: piece(landing, '<script>(function(){const key = "intro"', '</script>'),
  };
};

// The bar of one page of the mock: «Diagramas» before the documentation, the mark leading to the
// mock's home and the two languages to the same page in each.
const barOf = (bar, lang, page) => {
  const current = page === 'section' || page === 'guide' ? ' aria-current="page"' : '';
  let out = swap(bar, /(<a class="brand yours" href=")[^"]*(")/, `$1${PAGES[lang].home}$2`);
  out = swap(
    out,
    /<a class="out" href="[^"]*docs\/">/,
    (docs) =>
      `<a class="out" href="${PAGES[lang].section}"${current}>${WORDS[lang].name}</a>${docs}`,
  );
  out = swap(out, /<nav class="langs"[^>]*>[\s\S]*?<\/nav>/, (nav) =>
    nav.replace(
      /href="[^"]*"( lang="(es|en)")/g,
      (_, rest, to) => `href="${PAGES[to][page].split('?')[0]}"${rest}`,
    ),
  );
  // Away from the home, the links to its blocks lead back to it.
  if (page !== 'home') out = out.replaceAll('href="#', `href="${PAGES[lang].home}#`);
  return out;
};

// With one link more, the bar's links no longer fit from 1100 (they run into the right group under
// about 1140): the bar turns into the menu a little sooner. The site makes the same change in
// styles/landing.css, styles/quiet.css and scripts/header.ts.
const MENU = '1179px';
const sooner = (text) =>
  text
    .replaceAll('(width<=1099px)', `(width<=${MENU})`)
    .replaceAll('(max-width: 1099px)', `(max-width: ${MENU})`);

// The faces of the other alphabets stay out, and the old format of the ones that stay.
const styleOf = (sheets) => {
  const style = sooner(sheets.map((s) => readFileSync(join(site, s), 'utf8')).join('\n'))
    .replace(/@font-face\s*\{[^}]*\}/g, (face) =>
      /-(cyrillic|greek|vietnamese)(-ext)?-/.test(face) ? '' : face,
    )
    .replace(/,\s*url\(\/_astro\/[^)]+\.woff\)\s*format\((["'])woff\1\)/g, '')
    .replace(/url\((["']?)\/_astro\/([^)"']+\.woff2)\1\)/g, (_, __, file) => {
      const data = readFileSync(join(site, '_astro', file)).toString('base64');
      return `url(data:font/woff2;base64,${data})`;
    });
  if (/url\((["']?)\//.test(style)) throw new Error('A style still asks the site for a file.');
  return style;
};

const safe = (code) => code.replaceAll('</script', '<\\/script');

// Some of the landing's own scripts, as one.
const scriptOf = async (files) => {
  const work = mkdtempSync(join(tmpdir(), 'otea-mock-'));
  const entry = join(work, 'entry.js');
  writeFileSync(
    entry,
    files.map((src) => `import ${JSON.stringify(join(site, src).replaceAll('\\', '/'))};`).join(''),
  );
  await build({
    configFile: false,
    root: work,
    publicDir: false,
    logLevel: 'warn',
    build: {
      outDir: join(work, 'js'),
      lib: { entry, formats: ['iife'], name: 'mock', fileName: () => 'mock.js' },
      reportCompressedSize: false,
    },
  });
  const js = readdirSync(join(work, 'js')).filter((f) => f.endsWith('.js'));
  const code = safe(sooner(readFileSync(join(work, 'js', js[0]), 'utf8')));
  rmSync(work, { recursive: true, force: true });
  return code;
};

// Only the mock's own: links that lead nowhere here stay still, and a theme chosen on the other
// page is read again when the browser brings this one back as it was.
const HERE = Object.values(PAGES).flatMap((p) => Object.values(p));
const own = `
const HERE = ${JSON.stringify([...HERE, ...HERE.map((h) => h.split('?')[0])])};
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href]');
  if (!link) return;
  const href = link.getAttribute('href');
  const [file, anchor] = href.split('#');
  if (file ? HERE.includes(file) : document.getElementById(anchor)) return;
  e.preventDefault();
}, true);
addEventListener('pageshow', () => {
  let said = null;
  try { said = localStorage.getItem('starlight-theme'); } catch {}
  if ((said === 'light' || said === 'dark') && said !== document.documentElement.dataset.theme)
    location.reload();
});
`;

const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  'font-src data:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
const icon = readFileSync(join(site, 'otea.svg')).toString('base64');

const write = (file, { lang, title, themeFirst, styles, body, scripts }) => {
  const html = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title}</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${icon}">
${themeFirst}
${styles.map((s) => `<style>${s}</style>`).join('\n')}
</head>
<body>
${body}
${scripts.map((s) => `<script>${s}</script>`).join('\n')}
<script>${own}</script>
</body>
</html>
`;
  writeFileSync(join(out, file), html);
  const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
  console.log(
    `${join(out, file)} ${kb(Buffer.byteLength(html))}, gzip ${kb(gzipSync(html).length)}`,
  );
};

mkdirSync(out, { recursive: true });
const figure = await bundle('section/figure.tsx');
console.log(`The figure holds of Otea: ${figure.ofOtea.join(', ')}`);
const figureScript = figure.js;
const section = readFileSync(join(here, 'section/section.css'), 'utf8');
const mockEnd =
  '.mock-end { margin: 0; padding: 28px 20px 40px; border-top: 1px dashed #8888; font: 13px/1.5 system-ui, sans-serif; opacity: 0.7; text-align: center; }';

for (const lang of Object.keys(LANGS)) {
  const { themeFirst, sheets, scripts, bar, light, hero, words } = read(lang);
  const style = styleOf(sheets);
  const guide = readFileSync(join(here, `guide/guide.${lang}.md`), 'utf8').replace(/\r\n?/g, '\n');
  const chrome = await scriptOf(scripts.filter((s) => !s.includes('/Intro.')));
  const at = PAGES[lang];

  write(at.home, {
    lang,
    title: LANGS[lang].title,
    themeFirst,
    styles: [style, `#main { min-height: 100vh; }\n${mockEnd}`],
    body: `${barOf(bar, lang, 'home')}
<main id="main">
${light}
${hero}
</main>
<p class="mock-end">${LANGS[lang].end}</p>
${words}`,
    scripts: [await scriptOf(scripts)],
  });

  const end = `<p class="mock-end">${WORDS[lang].mock} <a href="${at.home}">${WORDS[lang].home}</a></p>`;
  write(at.section, {
    lang,
    title: `${WORDS[lang].name} · Otea`,
    themeFirst,
    styles: [style, figure.css, `${section}\n${mockEnd}`],
    body: `${barOf(bar, lang, 'section')}
<main id="main">
${sectionPage(lang, guide)}
</main>
${end}`,
    scripts: [chrome, figureScript, safe(pageScript(lang, guide))],
  });

  write(at.guide, {
    lang,
    title: `${WORDS[lang].guide} · Otea`,
    themeFirst,
    styles: [style, `${section}\n${mockEnd}`],
    body: `${barOf(bar, lang, 'guide')}
<main id="main">
${guidePage(lang, guide)}
</main>
${end}`,
    scripts: [chrome, safe(pageScript(lang, guide))],
  });
}
