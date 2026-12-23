// Builds the page into one HTML file that opens from disk, with its script, styles and faces inside.
// It fails if anything of Otea's beyond the canvas got into it.
//
//   node playground/build.mjs <out.html>
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { hoverOnly } from '../ui/src/styles/hover-only.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const [target] = process.argv.slice(2);
if (!target) throw new Error('usage: build.mjs <out.html>');

// Where the canvas asks Otea's app for something, this page gives its own.
const SEAMS = {
  'ui/src/i18n/i18n.ts': 'seams/words.ts',
  'ui/src/motion/reduced.ts': 'seams/reduced.ts',
  'ui/src/kit/Button.tsx': 'seams/controls.tsx',
  'ui/src/kit/Icon.tsx': 'seams/controls.tsx',
  'ui/src/kit/Seg.tsx': 'seams/controls.tsx',
  'src/core/note-place.ts': 'seams/note-place.ts',
};
// All of Otea that the page may hold.
const ALLOWED = [
  /^ui\/src\/diagram-live\//,
  /^ui\/src\/motion\/(curves|anim)\.ts$/,
  /^ui\/src\/styles\/tokens\.css$/,
  /^src\/core\/diagram-look\.ts$/,
];

const held = new Set();
const inRepo = (id) => relative(root, id).replaceAll('\\', '/');

const seams = {
  name: 'seams',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!importer || !source.startsWith('.')) return null;
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    if (!found) return null;
    const stand = SEAMS[inRepo(found.id)];
    return stand ? join(here, stand).replaceAll('\\', '/') : found;
  },
};

const out = mkdtempSync(join(tmpdir(), 'otea-playground-'));
await build({
  configFile: false,
  root,
  publicDir: false,
  logLevel: 'warn',
  plugins: [
    seams,
    react(),
    {
      name: 'held',
      generateBundle(_, bundle) {
        for (const chunk of Object.values(bundle))
          for (const id of Object.keys(chunk.modules ?? {})) held.add(id.split('?')[0]);
      },
    },
  ],
  css: { postcss: { plugins: [hoverOnly()] } },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: out,
    emptyOutDir: true,
    lib: {
      entry: join(here, 'app/main.tsx'),
      formats: ['iife'],
      name: 'playground',
      fileName: () => 'app.js',
    },
    cssCodeSplit: false,
    reportCompressedSize: false,
  },
});

const stray = [...held]
  .filter((id) => !id.startsWith('\0'))
  .map(inRepo)
  .filter((id) => !id.startsWith('node_modules/') && !id.startsWith('playground/'))
  .filter((id) => !ALLOWED.some((ok) => ok.test(id)));
if (stray.length)
  throw new Error(`The page holds more of Otea than the canvas:\n${stray.join('\n')}`);

// An HTML parser turns a raw NUL inside a script into another character, and the minifier writes
// them raw: they go back to their escape, which a string, a template and a pattern all read.
const js = readFileSync(join(out, 'app.js'), 'utf8')
  .replaceAll('</script', '<\\/script')
  .replaceAll('\0', '\\x00');
const sheet = readdirSync(out).find((f) => f.endsWith('.css'));
const css = readFileSync(join(out, sheet), 'utf8');
rmSync(out, { recursive: true, force: true });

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
<title>Diagramas · Otea</title>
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
console.log(
  `Of Otea: ${[...held]
    .filter((id) => !id.startsWith('\0'))
    .map(inRepo)
    .filter((id) => ALLOWED.some((ok) => ok.test(id)))
    .sort()
    .join(', ')}`,
);
