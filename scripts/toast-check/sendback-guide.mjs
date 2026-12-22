// A press that does nothing while the on-screen guide's box is up over the review: the first press
// outside what the box lights only closes it (ui/src/guide/GuideLayer.tsx), whatever the person meant.
// On a desk started by sendback-desk.mjs: the guide is re-armed (POST /api/guide/rearm) before each
// scenario, the item is opened by its address (so no earlier moment of the list takes its place), and
// one press is made with the real mouse, after the box is up. Exit code 1 when a box never came up.
//
//   node scripts/toast-check/sendback-guide.mjs <link> <out dir> [item id, TAR-1]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const [link, out, item = 'TAR-1'] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();

async function scenario(name, press, worked) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 1000 },
    locale: 'es-ES',
    reducedMotion: 'reduce',
  });
  await ctx.addInitScript(
    "try { localStorage.setItem('otea.languageNote', 'seen'); localStorage.setItem('otea.homeScreenHint', 'dismissed'); } catch {}",
  );
  const page = await ctx.newPage();
  await page.goto(link);
  await page.locator('.app').waitFor();
  const rearmed = await page.evaluate(async () => {
    const r = await fetch('api/guide/rearm', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    return r.status;
  });
  await page.goto(new URL(`#/i/${item}`, page.url()).href);
  await page.reload();
  await page.locator('.app').waitFor();
  // The project's first note stands over Te toca on a new project, and the guide waits for it.
  const first = page.locator('.paperwork-card button', { hasText: 'Entendido' });
  await first.click({ timeout: 5000 }).catch(() => undefined);
  await page
    .locator('.gd-box')
    .waitFor({ timeout: 8000 })
    .catch(() => undefined);
  const box = await page.locator('.gd-box').count();
  if (box === 0) process.exitCode = 1;
  await page.screenshot({ path: join(out, `${name}-1-box.png`) });
  await press(page);
  await page.waitForTimeout(1200);
  const acted = await worked(page);
  const boxAfter = await page.locator('.gd-box').count();
  await page.screenshot({ path: join(out, `${name}-2-after.png`) });
  console.log(
    JSON.stringify({ name, rearmed, boxUp: box, pressActed: acted, boxStillUp: boxAfter }),
  );
  await ctx.close();
}

const at = async (page, selector) => {
  const b = page.locator(selector).first();
  await b.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  const r = await b.boundingBox();
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
};

await scenario(
  'lit-devolver',
  (p) => at(p, 'article.sheet .d-decide .iv2-bar-btns button.quiet'),
  async (p) => (await p.locator('.notes textarea').count()) > 0,
);
await scenario(
  'outside-leer',
  (p) => at(p, 'article.sheet .ev-read-all'),
  async (p) => (await p.locator('.rd-dialog').count()) > 0,
);
await scenario(
  'outside-leer-twice',
  async (p) => {
    await at(p, 'article.sheet .ev-read-all');
    await p.waitForTimeout(900);
    await at(p, 'article.sheet .ev-read-all');
  },
  async (p) => (await p.locator('.rd-dialog').count()) > 0,
);
await browser.close();
