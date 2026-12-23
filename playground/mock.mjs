// The site side of the prototype: the first screen of Otea's landing, taken from a build of site/,
// with «Diagramas» in its bar, as one HTML file that opens from disk beside the page. It is a mock:
// the bar, the hero, their styles, faces and scripts are the build's own; the rest of the landing is
// not there, and the links it cannot follow do nothing.
//
//   npm --prefix site run build     (in a checkout of the site)
//   node playground/mock.mjs <site/dist> <out.html>
//
// The page it links to is written by build.mjs, as diagramas.html in the same folder.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const [dist, target] = process.argv.slice(2);
if (!dist || !target) throw new Error('usage: mock.mjs <site/dist> <out.html>');
const site = resolve(dist);
const PAGE = 'diagramas.html';

const landing = readFileSync(join(site, 'index.html'), 'utf8');
// One piece of the landing, from its first text to the first one that closes it.
const piece = (from, to) => {
  const start = landing.indexOf(from);
  const end = start < 0 ? -1 : landing.indexOf(to, start);
  if (end < 0) throw new Error(`The landing no longer has ${from}`);
  return landing.slice(start, end + to.length);
};
const head = landing.slice(0, landing.indexOf('</head>'));
const themeFirst = /<script>[\s\S]*?<\/script>/.exec(head)?.[0];
const sheets = [...head.matchAll(/<link rel="stylesheet" href="\/([^"]+)">/g)].map((m) => m[1]);
const scripts = [...landing.matchAll(/<script type="module" src="\/([^"]+)">/g)]
  .map((m) => m[1])
  // the bar's and the hero's: the rest draw the blocks that are not here
  .filter((src) => /^_astro\/(SiteHeader|HeaderTools|Intro)\./.test(src));
if (!themeFirst || !sheets.length || scripts.length !== 3)
  throw new Error('The landing is not built the way this expects.');

const docs = '<a class="out" href="/docs/">Documentación</a>';
const bar = piece('<header class="bar">', '</header>');
if (!bar.includes(docs)) throw new Error('The bar no longer has «Documentación».');
// (the build's own script tags stay out: their code travels inside this file)
const header = bar
  .replace(docs, `<a class="out" href="${PAGE}">Diagramas</a>${docs}`)
  .replace(/<script type="module" src="[^"]*"><\/script>/g, '');
const light = piece('<svg width="0" height="0"', '</svg>');
const hero = piece('<section class="hero"', '</section>');
const words = piece('<script>(function(){const key = "intro"', '</script>');

// With one link more, the bar's links no longer fit from 1100 (they run into the right group under
// about 1140): the bar turns into the menu a little sooner. The site makes the same change in
// styles/landing.css, styles/quiet.css and scripts/header.ts.
const MENU = '1179px';
const sooner = (text) =>
  text
    .replaceAll('(width<=1099px)', `(width<=${MENU})`)
    .replaceAll('(max-width: 1099px)', `(max-width: ${MENU})`);

// The faces of the other alphabets stay out, and the old format of the ones that stay.
const style = sooner(sheets.map((sheet) => readFileSync(join(site, sheet), 'utf8')).join('\n'))
  .replace(/@font-face\s*\{[^}]*\}/g, (face) =>
    /-(cyrillic|greek|vietnamese)(-ext)?-/.test(face) ? '' : face,
  )
  .replace(/,\s*url\(\/_astro\/[^)]+\.woff\)\s*format\((["'])woff\1\)/g, '')
  .replace(/url\((["']?)\/_astro\/([^)"']+\.woff2)\1\)/g, (_, __, file) => {
    const data = readFileSync(join(site, '_astro', file)).toString('base64');
    return `url(data:font/woff2;base64,${data})`;
  });
if (/url\((["']?)\//.test(style)) throw new Error('A style still asks the site for a file.');

const out = mkdtempSync(join(tmpdir(), 'otea-mock-'));
const entry = join(out, 'entry.js');
writeFileSync(
  entry,
  scripts.map((src) => `import ${JSON.stringify(join(site, src).replaceAll('\\', '/'))};`).join(''),
);
await build({
  configFile: false,
  root: out,
  publicDir: false,
  logLevel: 'warn',
  build: {
    outDir: join(out, 'js'),
    lib: { entry, formats: ['iife'], name: 'mock', fileName: () => 'mock.js' },
    reportCompressedSize: false,
  },
});
const js = readdirSync(join(out, 'js')).filter((f) => f.endsWith('.js'));
const code = sooner(readFileSync(join(out, 'js', js[0]), 'utf8')).replaceAll(
  '</script',
  '<\\/script',
);
rmSync(out, { recursive: true, force: true });

// Only the mock's own: links that lead nowhere here stay still, and a theme chosen on the other
// page is read again when the browser brings this one back as it was.
const own = `
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href]');
  if (link && link.getAttribute('href') !== ${JSON.stringify(PAGE)}) e.preventDefault();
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

const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Otea (maqueta de la portada)</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${icon}">
${themeFirst}
<style>${style}</style>
<style>
#main { min-height: 100vh; }
.mock-end { margin: 0; padding: 28px 20px 40px; border-top: 1px dashed #8888; font: 13px/1.5 system-ui, sans-serif; opacity: 0.7; text-align: center; }
</style>
</head>
<body>
${header}
<main id="main">
${light}
${hero}
</main>
<p class="mock-end">Maqueta: aquí termina la parte copiada de la portada. De sus enlaces, solo «Diagramas» lleva a otra página.</p>
${words}
<script>${code}</script>
<script>${own}</script>
</body>
</html>
`;
mkdirSync(dirname(resolve(target)), { recursive: true });
writeFileSync(resolve(target), html);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(
  `${resolve(target)} ${kb(Buffer.byteLength(html))}, gzip ${kb(gzipSync(html).length)} (script ${kb(code.length)}, styles and faces ${kb(style.length)})`,
);
