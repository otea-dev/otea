// Does the first press of Devolver… take while the on-screen guide's box is up over the review? On a
// desk started by sendback-desk.mjs: node sendback-guide.mjs <link> <out dir> [wait ms]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const [link, out, wait = '3000'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 1000 },
  locale: 'es-ES',
  colorScheme: 'dark',
  reducedMotion: 'reduce',
});
// The guide is left ON (only the language and home-screen notes are put away).
await ctx.addInitScript(
  "try { localStorage.setItem('otea.languageNote', 'seen'); localStorage.setItem('otea.homeScreenHint', 'dismissed'); } catch {}",
);
const page = await ctx.newPage();
page.on('request', (r) => {
  if (r.method() !== 'GET') console.log('>>', r.method(), r.url().replace(/^.*\/api/, '/api'));
});
await page.goto(link);
await page.locator('.app').waitFor();
await page.waitForTimeout(1500);
await page.locator('.row .tt').last().click();
await page.waitForTimeout(Number(wait));
await page.screenshot({ path: join(out, 'guide-1-open.png') });
console.log('guide box up:', await page.locator('.dg-box, [data-guide-box], .guide-box').count());
const back = page.locator('article.sheet .acts .actions button', { hasText: /^Devolver…$/ });
await back.click();
await page.waitForTimeout(1500);
await page.screenshot({ path: join(out, 'guide-2-pressed.png') });
console.log('box of notes after one press:', await page.locator('.notes textarea').count());
await browser.close();
