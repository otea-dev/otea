// Builds the playground into one HTML file a language, each opening from disk with its script,
// styles and faces inside. The page reads its language from its own `<html lang>`.
//
//   node playground/build.mjs <dir>/probar.html     (writes try.en.html beside it)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { bundle } from './bundle.mjs';
import { PAGES } from './section/words.mjs';

const [target] = process.argv.slice(2);
if (!target) throw new Error('usage: build.mjs <dir>/probar.html');

const { js, css, ofOtea } = await bundle('app/main.tsx');

// Nothing is fetched and nothing is sent: the page says so to the browser too.
const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  'media-src blob:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const page = (lang, title) => `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<title>${title}</title>
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script>${js}</script>
</body>
</html>
`;
const dir = dirname(resolve(target));
mkdirSync(dir, { recursive: true });
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
for (const [file, lang, title] of [
  [resolve(target), 'es', 'Probar diagramas · Otea'],
  [join(dir, PAGES.en.play), 'en', 'Try diagrams · Otea'],
]) {
  const html = page(lang, title);
  writeFileSync(file, html);
  console.log(
    `${file} ${kb(Buffer.byteLength(html))}, gzip ${kb(gzipSync(html).length)} (script ${kb(js.length)}, styles and faces ${kb(css.length)})`,
  );
}
console.log(`Of Otea: ${ofOtea.join(', ')}`);
