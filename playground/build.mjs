// Builds the playground into one HTML file that opens from disk, with its script, styles and faces
// inside.
//
//   node playground/build.mjs <out.html>
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { bundle } from './bundle.mjs';

const [target] = process.argv.slice(2);
if (!target) throw new Error('usage: build.mjs <out.html>');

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

const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<title>Probar diagramas · Otea</title>
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script>${js}</script>
</body>
</html>
`;
mkdirSync(dirname(resolve(target)), { recursive: true });
writeFileSync(resolve(target), html);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(
  `${resolve(target)} ${kb(Buffer.byteLength(html))}, gzip ${kb(gzipSync(html).length)} (script ${kb(js.length)}, styles and faces ${kb(css.length)})`,
);
console.log(`Of Otea: ${ofOtea.join(', ')}`);
