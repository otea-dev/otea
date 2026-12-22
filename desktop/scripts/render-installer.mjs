// The picture behind the Windows installer's window (build/installer-look.nsh): Otea's ground and
// dots, and the app's own word «otea» (src/wordmark.ts, the header's), light and dark, at each size
// Windows scales to. The line that says what is happening and the bar are real controls over it.
// Drawn by a headless Chromium with the app's own face; the files are committed. Run after changing
// it: npm run installer-art
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TOKENS } from '../src/installing-page.ts';
import { BRAND_CSS, wordmark } from '../src/wordmark.ts';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(desktop, '..');
const require = createRequire(pathToFileURL(join(repo, 'package.json')));
const { chromium } = require('playwright-core');

// The window at 100 %, in pixels; installer-look.nsh has the same numbers.
const SIZE = { width: 400, height: 212 };
const SCALES = [100, 125, 150, 175, 200];

const font = readFileSync(
  join(
    repo,
    'node_modules/@fontsource-variable/schibsted-grotesk/files',
    'schibsted-grotesk-latin-wght-normal.woff2',
  ),
).toString('base64');

// The window's edge, a little stronger than a rule inside the app: it stands on any desktop.
const page = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: 'Schibsted Grotesk Variable'; font-weight: 400 900; src: url(data:font/woff2;base64,${font}) format('woff2'); }
${TOKENS}
:root { --edge: oklch(0.87 0.009 268); }
@media (prefers-color-scheme: dark) { :root { --edge: oklch(0.34 0.013 266); } }
html, body { margin: 0; width: ${SIZE.width}px; height: ${SIZE.height}px; overflow: hidden; background: var(--ground); }
.dots { position: absolute; inset: 0;
  background-image: radial-gradient(circle, var(--dot) 0.9px, transparent 1.1px);
  background-size: 22px 22px; background-position: 2px 7px;
  -webkit-mask-image: linear-gradient(#000 0 96px, transparent 132px); }
/* Square: Windows rounds the window itself where it rounds windows, and where it does not (10, a
   server) a rounded line would sit inside square corners. */
.edge { position: absolute; inset: 0; border: 1px solid var(--edge); }
.word { position: absolute; left: 0; right: 0; top: 38px; text-align: center; -webkit-font-smoothing: antialiased; }
${BRAND_CSS}
.word .brand { font-size: 60px; }
</style><div class="dots"></div><div class="edge"></div><div class="word">${wordmark()}</div>`;

const out = join(desktop, 'build', 'installer-art');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  for (const colorScheme of ['light', 'dark'])
    for (const scale of SCALES) {
      const tab = await browser.newPage({
        viewport: SIZE,
        deviceScaleFactor: scale / 100,
        colorScheme,
      });
      await tab.setContent(page);
      await tab.evaluate(() => document.fonts.ready);
      writeFileSync(join(out, `${colorScheme}-${scale}.png`), await tab.screenshot());
      await tab.close();
    }
} finally {
  await browser.close();
}
