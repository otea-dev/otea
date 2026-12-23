// One script and one stylesheet out of an entry of the prototype: Otea's canvas, with the places where
// it asks the app for something given by the prototype's own. It fails if anything of Otea's beyond
// the canvas got in.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { hoverOnly } from '../ui/src/styles/hover-only.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');

// Where the canvas asks Otea's app for something, the prototype gives its own.
const SEAMS = {
  'ui/src/i18n/i18n.ts': 'seams/words.ts',
  'ui/src/motion/reduced.ts': 'seams/reduced.ts',
  'ui/src/kit/Button.tsx': 'seams/controls.tsx',
  'ui/src/kit/Icon.tsx': 'seams/controls.tsx',
  'ui/src/kit/Seg.tsx': 'seams/controls.tsx',
  'src/core/note-place.ts': 'seams/note-place.ts',
};
// All of Otea that the prototype may hold.
const ALLOWED = [
  /^ui\/src\/diagram-live\//,
  /^ui\/src\/motion\/(curves|anim)\.ts$/,
  /^ui\/src\/styles\/tokens\.css$/,
  /^src\/core\/diagram-look\.ts$/,
];

const inRepo = (id) => relative(root, id).replaceAll('\\', '/');

export async function bundle(entry) {
  const held = new Set();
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
        generateBundle(_, chunks) {
          for (const chunk of Object.values(chunks))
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
        entry: join(here, entry),
        formats: ['iife'],
        name: 'playground',
        fileName: () => 'app.js',
      },
      cssCodeSplit: false,
      reportCompressedSize: false,
    },
  });

  const inside = [...held].filter((id) => !id.startsWith('\0')).map(inRepo);
  const stray = inside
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
  const css = sheet ? readFileSync(join(out, sheet), 'utf8') : '';
  rmSync(out, { recursive: true, force: true });

  return { js, css, ofOtea: inside.filter((id) => ALLOWED.some((ok) => ok.test(id))).sort() };
}
