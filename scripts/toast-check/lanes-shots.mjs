// Pictures of the views the lanes' switch and the bar touch, over the harness's fixture conversation
// (scenes.ts, `hablar-sides*`), for each size and theme: the desk's real shell and CSS.
//   node scripts/toast-check/lanes-shots.mjs <label> <outDir> [--views talk,topic,panel]
//        [--sizes desk1366,desk2560,phone] [--theme light|dark] [--look apart|together] [--n 0]
// Starts its own Vite dev server on a free port and stops it by its process id.
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const [label = 'v0', outArg = '.', ...rest] = process.argv.slice(2);
const opt = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const SIZES = {
  desk1366: { width: 1366, height: 768, phone: false },
  desk2560: { width: 2560, height: 1440, phone: false },
  phone: { width: 390, height: 844, phone: true },
};
const VIEWS = {
  talk: { scene: 'hablar-sides' },
  topic: { scene: 'hablar-sides-topic' },
  panel: { scene: 'hablar-sides-panel', panel: true },
};
const views = (opt('views') ?? 'talk').split(',');
const sizes = (opt('sizes') ?? 'desk1366,desk2560,phone').split(',');
const themes = opt('theme') ? [opt('theme')] : ['light', 'dark'];
const look = opt('look');
const n = opt('n') ?? '0';

const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const browser = await chromium.launch({ headless: true });
try {
  for (const view of views) {
    for (const name of sizes) {
      const size = SIZES[name];
      for (const theme of themes) {
        const context = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          deviceScaleFactor: size.phone ? 2 : 1,
          colorScheme: theme,
          reducedMotion: 'reduce',
          isMobile: size.phone,
          hasTouch: size.phone,
          locale: 'es',
        });
        await context.addInitScript((choice) => {
          localStorage.setItem('otea.languageNote', 'seen');
          if (choice) localStorage.setItem('otea.lanes', choice);
        }, look ?? null);
        const page = await context.newPage();
        const spec = VIEWS[view];
        await page.goto(`${url}?scene=${spec.scene}&n=${n}${size.phone ? '&phone=1' : ''}`);
        await page.waitForSelector('.hb-turn', { timeout: 15000 }).catch(() => undefined);
        if (spec.panel) await page.evaluate(() => window.openPanel());
        await page.waitForTimeout(2200);
        const file = join(out, `${label}-${view}-${name}-${theme}${look ? `-${look}` : ''}.png`);
        await page.screenshot({ path: file });
        console.log(file);
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  child.kill();
}
