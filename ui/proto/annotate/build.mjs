// The prototype's page to try it: the real components in one HTML file that opens from disk.
// node ui/proto/annotate/build.mjs <out.html> [folder with the desk's receives-{es,en}* files]
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { hoverOnly } from '../../src/styles/hover-only.ts';
import { phoneByHeight } from '../../src/styles/phone-media.ts';
import { drawSamples } from './samples.mjs';

const [target, receives] = process.argv.slice(2);
if (!target) throw new Error('say where the page goes');
const work = mkdtempSync(join(tmpdir(), 'otea-anotar-page-'));
const samples = join(work, 'samples');
const png = (file) => `data:image/png;base64,${readFileSync(file).toString('base64')}`;

// What the throwaway desk's assistant was told, with this computer's folders taken out of it.
function told(language) {
  const file = receives && join(receives, `receives-${language}.txt`);
  if (!file || !existsSync(file)) return null;
  const text = readFileSync(file, 'utf8').replace(
    /^( *attached: .*?\): ).*?[\\/]files[\\/](.*)$/gm,
    (_, said, rest) => `${said}<otea>/data/<project>/files/${rest.replaceAll('\\', '/')}`,
  );
  const images = readdirSync(receives)
    .filter((name) => name.startsWith(`receives-${language}-`) && name.endsWith('.png'))
    .sort()
    .map((name) => png(join(receives, name)));
  // The last message alone: the talk before it is printed too.
  const talk = text.slice(0, text.indexOf('\nTopics:'));
  return { text: talk.slice(talk.lastIndexOf('\n[') + 1).trimEnd(), images };
}

try {
  await drawSamples(samples);
  // The sample task, as a throwaway desk answered for it.
  const task = receives && join(receives, 'task.json');
  const data = {
    samples: ['checkout.png', 'order-history.png'].map((name) => ({
      name,
      url: png(join(samples, name)),
    })),
    desk: { es: told('es'), en: told('en') },
    task: task && existsSync(task) ? JSON.parse(readFileSync(task, 'utf8')) : null,
  };
  const out = join(work, 'dist');
  await build({
    configFile: false,
    root: import.meta.dirname,
    base: './',
    logLevel: 'warn',
    plugins: [
      react(),
      {
        name: 'anotar-data',
        resolveId: (id) => (id === 'virtual:anotar' ? '\0anotar' : null),
        load: (id) => (id === '\0anotar' ? `export default ${JSON.stringify(data)};` : null),
      },
    ],
    css: { postcss: { plugins: [hoverOnly(), phoneByHeight()] } },
    build: {
      outDir: out,
      emptyOutDir: true,
      modulePreload: false,
      assetsInlineLimit: 100_000_000,
      chunkSizeWarningLimit: 100_000,
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  // One file: its script and its styles written into the page.
  const assets = join(out, 'assets');
  const read = (name) => readFileSync(join(assets, name.split('/').at(-1)), 'utf8');
  let html = readFileSync(join(out, 'index.html'), 'utf8');
  const styles = [];
  const scripts = [];
  html = html.replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_, href) => {
    styles.push(read(href));
    return '';
  });
  html = html.replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g, (_, src) => {
    scripts.push(read(src));
    return '';
  });
  html = html.replace('</head>', () => `<style>${styles.join('\n')}</style></head>`);
  html = html.replace(
    '</body>',
    () =>
      `${scripts.map((code) => `<script type="module">${code.replace(/<\/script/gi, '<\\/script')}</script>`).join('')}</body>`,
  );
  writeFileSync(resolve(target), html);
  console.log(`page written: ${Math.round(html.length / 1024)} KB`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
