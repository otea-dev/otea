// Pictures of the assistant's connection (the floating button, the phone's bar, the line over the
// conversation and its steps, the empty project) over the real page, in both themes, es.
//
//   node scripts/toast-check/connect-shots.mjs --out <dir> --tag before|after
//
// Writes <tag>-<case>-<theme>.png in <dir>. Starts its own Vite dev server (serve.mjs) and stops it by
// its process id.
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const out = resolve(opt('out', '.'));
const tag = opt('tag', 'after');
mkdirSync(out, { recursive: true });

const DESK = { width: 1366, height: 800, phone: false };
const PHONE = { width: 390, height: 844, phone: true };

// What each picture is: the scene and query, then what to do before the shot.
const CASES = {
  'desk-button-away': {
    size: DESK,
    query: 'scene=toca&away=1',
    clip: { x: 1000, y: 640, width: 366, height: 160 },
  },
  'desk-button-listening': {
    size: DESK,
    query: 'scene=toca',
    clip: { x: 1000, y: 640, width: 366, height: 160 },
  },
  'desk-panel-away': {
    size: DESK,
    query: 'scene=toca&away=1',
    act: async (page) => {
      await page.click('.ask-btn');
      await page.waitForTimeout(900);
    },
  },
  'desk-hablar-away': {
    size: DESK,
    query: 'scene=hablar&away=1',
    act: async (page) => {
      await page.click('.hb-away-toggle');
      await page.waitForTimeout(500);
    },
  },
  'desk-hablar-none': { size: DESK, query: 'scene=hablar-none' },
  'phone-hablar-away': {
    size: PHONE,
    query: 'scene=hablar&away=1',
  },
  'phone-hablar-away-open': {
    size: PHONE,
    query: 'scene=hablar&away=1',
    act: async (page) => {
      await page.click('.hb-away-toggle');
      await page.waitForTimeout(500);
    },
  },
  'phone-bar-away': {
    size: PHONE,
    query: 'scene=toca&away=1',
    clip: { x: 0, y: 744, width: 390, height: 100 },
  },
  'phone-hablar-none': { size: PHONE, query: 'scene=hablar-none' },
};

const only = opt('only');
const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const browser = await chromium.launch({ headless: true });
try {
  for (const [name, spec] of Object.entries(CASES)) {
    if (only && !only.split(',').includes(name)) continue;
    for (const theme of ['light', 'dark']) {
      const ctx = await browser.newContext({
        viewport: { width: spec.size.width, height: spec.size.height },
        deviceScaleFactor: 2,
        colorScheme: theme,
        reducedMotion: 'reduce',
        isMobile: spec.size.phone,
        hasTouch: spec.size.phone,
        locale: 'es',
      });
      await ctx.addInitScript(() => {
        localStorage.setItem('otea.languageNote', 'seen');
        localStorage.setItem('otea.lanes', 'apart');
      });
      const page = await ctx.newPage();
      await page.goto(`${url}?${spec.query}${spec.size.phone ? '&phone=1' : ''}`);
      await page.waitForSelector('.app', { timeout: 15000 });
      await page.waitForTimeout(1500);
      // the guide's first box lies over the page: «Entendido» puts it away
      const gotIt = page.getByRole('button', { name: /^(Entendido|Got it)$/ });
      if (
        await gotIt.waitFor({ state: 'visible', timeout: 5000 }).then(
          () => true,
          () => false,
        )
      ) {
        await gotIt.click();
        await page.waitForTimeout(1000);
      }
      if (spec.act) await spec.act(page);
      const file = join(out, `${tag}-${name}-${theme}.png`);
      await page.screenshot({ path: file, ...(spec.clip ? { clip: spec.clip } : {}) });
      console.log(file);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  child.kill();
}
