// Builds the live diagram prototype as one HTML file that opens from disk, and says what the lazy
// canvas would add to the app.
// usage: node scripts/proto-live-diagram.mjs [out.html]

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] ?? resolve(root, 'dist-proto/live-diagram.html'));

const common = {
  bundle: true,
  minify: true,
  write: false,
  jsx: 'automatic',
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.woff2': 'dataurl' },
  outdir: resolve(root, 'dist-proto'),
  absWorkingDir: root,
};

const page = await build({
  ...common,
  entryPoints: ['ui/src/diagram-live/proto/main.tsx'],
  format: 'iife',
});
const js = page.outputFiles.find((f) => f.path.endsWith('.js')).text;
const css = page.outputFiles.find((f) => f.path.endsWith('.css')).text;
const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Diagrama vivo · prototipo</title>
<style>${css.replaceAll('</style', '<\\/style')}</style>
</head>
<body>
<div id="root"></div>
<script>${js.replaceAll('</script', '<\\/script')}</script>
</body>
</html>
`;
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, html);
console.log(`page ${out} ${(html.length / 1024).toFixed(0)} KB`);

// The canvas, dagre and their styles, with React and the kit the app already has left out.
const chunk = await build({
  ...common,
  entryPoints: ['ui/src/diagram-live/LiveDiagram.tsx'],
  format: 'esm',
  external: ['react', 'react-dom', 'react/jsx-runtime'],
  plugins: [
    {
      name: 'app-has-them',
      setup(b) {
        b.onResolve({ filter: /\/(kit|motion)\// }, (a) => ({ path: a.path, external: true }));
      },
    },
  ],
});
for (const f of chunk.outputFiles) {
  const kind = f.path.endsWith('.css') ? 'css' : 'js';
  const gz = gzipSync(f.contents, { level: 9 }).length;
  console.log(
    `lazy ${kind} ${(f.contents.length / 1024).toFixed(1)} KB, ${(gz / 1024).toFixed(1)} KB gzip`,
  );
}
