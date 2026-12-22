// The picture behind the Windows installer's window (build/installer-look.nsh): Otea's ground and
// dots, the mark and the name in the serif, light and dark, at each size Windows scales to. The line
// that says what is happening and the bar are real controls over it. Drawn by a headless Chromium
// with the app's own faces; the files are committed. Run after changing it: npm run installer-art
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(desktop, '..');
const require = createRequire(pathToFileURL(join(repo, 'package.json')));
const { chromium } = require('playwright-core');

// The window at 100 %, in pixels; installer-look.nsh has the same numbers.
const SIZE = { width: 400, height: 212 };
const SCALES = [100, 125, 150, 175, 200];

const face = (family, file) =>
  `@font-face { font-family: ${family}; font-weight: 200 800; src: url(data:font/woff2;base64,${readFileSync(
    join(repo, 'node_modules', '@fontsource-variable', file),
  ).toString('base64')}) format('woff2'); }`;

const THEMES = {
  light: {
    ground: 'oklch(0.98 0.005 268)',
    dot: 'oklch(0.885 0.009 268)',
    ink: 'oklch(0.215 0.022 266)',
    rule: 'oklch(0.87 0.009 268)',
    you: 'oklch(0.6 0.21 266)',
  },
  dark: {
    ground: 'oklch(0.2 0.013 266)',
    dot: 'oklch(0.3 0.013 266)',
    ink: 'oklch(0.945 0.006 266)',
    rule: 'oklch(0.34 0.013 266)',
    you: 'oklch(0.6 0.21 266)',
  },
};

// The header's «o» (desktop/src/wordmark.ts): a ring at the weight of the letters, the blue dot on it.
const mark = (t) =>
  `<svg width="42" height="42" viewBox="0 -572 611 611">
    <circle cx="305.5" cy="-265.6" r="206" fill="none" stroke="${t.ink}" stroke-width="120"/>
    <circle cx="451.2" cy="-411.3" r="92" fill="${t.you}" stroke="${t.ground}" stroke-width="44" paint-order="stroke"/>
  </svg>`;

const page = (t) => `<!doctype html><meta charset="utf-8"><style>
${face('Serif', 'newsreader/files/newsreader-latin-opsz-normal.woff2')}
html, body { margin: 0; width: ${SIZE.width}px; height: ${SIZE.height}px; overflow: hidden; background: ${t.ground}; }
.dots { position: absolute; inset: 0;
  background-image: radial-gradient(circle, ${t.dot} 0.9px, transparent 1.1px);
  background-size: 22px 22px; background-position: 2px 7px;
  -webkit-mask-image: linear-gradient(#000 0 96px, transparent 132px); }
.edge { position: absolute; inset: 0; border: 1px solid ${t.rule}; border-radius: 8px; }
.mark { position: absolute; left: 0; right: 0; top: 30px; display: flex; justify-content: center; }
.name { position: absolute; left: 0; right: 0; top: 82px; text-align: center;
  font: 500 38px/1.1 Serif; font-variation-settings: 'opsz' 72; letter-spacing: -0.01em; color: ${t.ink};
  -webkit-font-smoothing: antialiased; }
</style><div class="dots"></div><div class="edge"></div><div class="mark">${mark(t)}</div><div class="name">Otea</div>`;

const out = join(desktop, 'build', 'installer-art');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  for (const [theme, colors] of Object.entries(THEMES))
    for (const scale of SCALES) {
      const tab = await browser.newPage({ viewport: SIZE, deviceScaleFactor: scale / 100 });
      await tab.setContent(page(colors));
      await tab.evaluate(() => document.fonts.ready);
      writeFileSync(join(out, `${theme}-${scale}.png`), await tab.screenshot());
      await tab.close();
    }
} finally {
  await browser.close();
}
