// The send-back as the person meets it, on a desk started by sendback-desk.mjs --items 8: for each theme
// (light, dark) and form (desk, phone), two items in review. On the first: a comment on the picture in
// the reader, then Devolver in the reader (the picture of the reader, and of what stands after). On the
// second: the same comment, then Devolver… on the item's page (the picture of its box).
//
//   node scripts/toast-check/sendback-shots.mjs <link> '<ids json>' <out dir> <prefix>
//
// Pictures are <prefix>-<theme>-<form>-<reader|after-reader|box>.png. Prints the requests it made to the
// server that are not reads, so a Devolver that sent nothing shows.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const [link, idsJson, out, prefix] = process.argv.slice(2);
const ids = JSON.parse(idsJson);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
let next = 0;

async function open(scheme, form) {
  const phone = form === 'phone';
  const ctx = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 1000 },
    ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
    locale: 'es-ES',
    colorScheme: scheme,
    reducedMotion: 'reduce',
  });
  await ctx.addInitScript(
    "try { localStorage.setItem('otea.languageNote', 'seen'); localStorage.setItem('otea.homeScreenHint', 'dismissed'); } catch {}",
  );
  const page = await ctx.newPage();
  page.on('request', (r) => {
    if (r.method() !== 'GET') console.log('  >>', r.method(), r.url().replace(/^.*\/api/, '/api'));
  });
  await page.goto(link);
  await page.locator('.app, .tabbar').first().waitFor();
  await page.waitForTimeout(1200);
  return { ctx, page, phone };
}

// The item's row, then the reader on its picture with a comment left on it.
async function comment({ page, phone }, title) {
  // (`phone` tells the lane of the reader: the phone's opens on the picture it was tapped on.)
  await page
    .locator('.row .tt', {
      hasText: new RegExp(`${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
    })
    .first()
    .click();
  await page.waitForTimeout(1200);
  // The page is still settling when the button is pressed, now and then: pressed again until the reader is up.
  const reader = phone ? '.p-read' : '.rd-dialog';
  for (let tries = 0; tries < 4 && !(await page.locator(reader).count()); tries++) {
    if (phone) await page.locator('.p-shot').first().click();
    else await page.locator('.ev-read-all').first().click();
    await page.waitForTimeout(1500);
  }
  // The reader opens at the newest file (the diff here): the picture is one step along.
  if (!phone && !(await page.locator('.ev-reader img').count()))
    await page
      .locator('.rd-dialog')
      .getByText('pic.png')
      .first()
      .click({ timeout: 8000 })
      .catch(async (error) => {
        await page.screenshot({ path: join(out, 'failed.png') });
        throw error;
      });
  await page.waitForTimeout(800);
  await page
    .locator('.ev-reader img')
    .first()
    .click({ position: { x: 60, y: 40 } });
  await page
    .locator('.ev-reader-note textarea')
    .fill('Aquí no existe enter ni párrafos separados.');
  await page.locator('.ev-reader-note button.primary').click();
  await page.waitForTimeout(1200);
}

for (const scheme of ['light', 'dark']) {
  for (const form of ['desk', 'phone']) {
    const tag = `${prefix}-${scheme}-${form}`;
    const shot = (page, name) => page.screenshot({ path: join(out, `${tag}-${name}.png`) });
    console.log(tag, 'reader flow');
    {
      const o = await open(scheme, form);
      await comment(o, ids[next++].title);
      await shot(o.page, 'reader');
      await o.page.locator('.ev-reader-decide button.quiet').click();
      await o.page.waitForTimeout(2500);
      await shot(o.page, 'after-reader');
      await o.ctx.close();
    }
    console.log(tag, 'page flow');
    {
      const o = await open(scheme, form);
      await comment(o, ids[next++].title);
      await o.page.keyboard.press('Escape');
      await o.page.waitForTimeout(800);
      const back = o.phone
        ? o.page.locator('.p-dock button', { hasText: /^Devolver/ }).first()
        : o.page
            .locator('article.sheet .d-decide .iv2-bar-btns button', { hasText: /^Devolver…$/ })
            .first();
      await back.click();
      await o.page.waitForTimeout(1500);
      await shot(o.page, 'box');
      await o.ctx.close();
    }
  }
}
await browser.close();
