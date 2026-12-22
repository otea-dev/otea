// Builds the prototype of the looks into one HTML file that opens from disk: one script, one sheet
// and the fonts inside it (a page opened as a file cannot load modules).
//
//   node scripts/diagram-styles/build.mjs <out.html> [--shots <dir of the pictures it shows>]
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { hoverOnly } from '../../ui/src/styles/hover-only.ts';
import { phoneByHeight } from '../../ui/src/styles/phone-media.ts';

const here = dirname(fileURLToPath(import.meta.url));
const [target, , shots] = process.argv.slice(2);
if (!target) throw new Error('usage: build.mjs <out.html> [--shots <dir>]');

const dist = mkdtempSync(join(tmpdir(), 'otea-diagram-styles-'));
await build({
  configFile: false,
  root: here,
  logLevel: 'warn',
  plugins: [react()],
  css: { postcss: { plugins: [hoverOnly(), phoneByHeight()] } },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: dist,
    emptyOutDir: true,
    lib: {
      entry: join(here, 'main.tsx'),
      formats: ['iife'],
      name: 'proto',
      fileName: () => 'app.js',
    },
    cssCodeSplit: false,
    reportCompressedSize: false,
  },
});

const files = readdirSync(dist);
const js = readFileSync(join(dist, 'app.js'), 'utf8').replaceAll('</script', '<\\/script');
const css = readFileSync(
  join(
    dist,
    files.find((f) => f.endsWith('.css')),
  ),
  'utf8',
);

// The pictures of the check, shown under the prototype.
const PICTURES = [
  ['pregunta', 'La pregunta, una sola vez'],
  ['preferencias', 'En Preferencias'],
  ['movil', 'En el teléfono'],
  ['movil-estilo', 'El «Estilo» en el teléfono'],
];
const figures =
  shots && existsSync(shots)
    ? PICTURES.filter(([name]) => existsSync(join(shots, `${name}.jpg`))).map(
        ([name, said]) =>
          `<figure data-shot="${name}"><img alt="${said}" src="data:image/jpeg;base64,${readFileSync(
            join(shots, `${name}.jpg`),
          ).toString('base64')}"><figcaption>${said}</figcaption></figure>`,
      )
    : [];

const gallery = figures.length
  ? `<section id="fotos" aria-label="Fotos"><h2>Fotos</h2><div>${figures.join('')}</div></section>`
  : '';

const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Otea, estilos de diagrama</title>
<style>${css}
#fotos { padding: 36px 24px 60px; background: var(--ground); color: var(--ink); border-top: 1px solid var(--rule); }
#fotos h2 { font: 500 22px/1.3 var(--serif); margin: 0 0 18px; }
#fotos div { display: flex; flex-wrap: wrap; gap: 28px; align-items: flex-start; }
#fotos figure { margin: 0; max-width: min(100%, 760px); }
#fotos figure[data-shot^="movil"] { max-width: 300px; }
#fotos img { display: block; width: 100%; border: 1px solid var(--rule); border-radius: 12px; }
#fotos figcaption { margin-top: 8px; font: 400 12px/1.5 var(--mono); color: var(--ink-3); }
</style>
</head>
<body>
<div id="root"></div>
${gallery}
<script>${js}</script>
</body>
</html>
`;
mkdirSync(dirname(resolve(target)), { recursive: true });
writeFileSync(resolve(target), html);
console.log(`${resolve(target)} ${(html.length / 1024).toFixed(0)} KB`);
