// The item page's decision bar on the real page, measured (SPEC M3): it is anchored at the pane's foot,
// also for a short page on a tall window; the assistant's button stands above its top edge and is hidden
// while the notices are open; the phone's buttons are 44 px or more and its notices stand in a sheet with
// room round it. One line per check (`bar foot 2560x1440 ok`), the numbers only when one fails.
//   node scripts/toast-check/item-bar-check.mjs
// Starts its own Vite dev server on a free port and stops it by its process id.
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const { child, url } = await startVite();
const browser = await chromium.launch({ headless: true });
let failed = 0;
const say = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${name} ${ok ? 'ok' : `FAIL ${JSON.stringify(detail)}`}`);
};
const open = async (scene, width, height, phone = false) => {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: 'reduce',
    locale: 'es',
    hasTouch: phone,
    isMobile: phone,
  });
  await context.addInitScript(() => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.language', 'es');
  });
  const page = await context.newPage();
  await page.goto(`${url}?scene=item-v2-${scene}${phone ? '&phone=1' : ''}&off=1`);
  await page
    .waitForSelector('.d-decide .iv2-bar, .p-dock', { timeout: 20000 })
    .catch(() => undefined);
  await page.waitForTimeout(1200);
  return { page, context };
};
try {
  // A short page on a tall window: the band's foot is the window's foot.
  for (const [w, h] of [
    [2560, 1440],
    [1366, 900],
  ]) {
    const { page, context } = await open('small', w, h);
    const box = await page.evaluate(() => {
      const bar = document.querySelector('.d-decide .iv2-bar')?.getBoundingClientRect();
      const sheet = document.querySelector('.sheet')?.getBoundingClientRect();
      return bar && sheet
        ? { barBottom: bar.bottom, sheetBottom: sheet.bottom, h: innerHeight }
        : null;
    });
    say(
      `bar foot ${w}x${h}`,
      !!box &&
        Math.abs(box.barBottom - box.sheetBottom) <= 1 &&
        Math.abs(box.sheetBottom - box.h) <= 1,
      box,
    );
    await context.close();
  }
  // A long page scrolled to its end: the band is still at the foot, nothing is left under it.
  {
    const { page, context } = await open('review', 1366, 700);
    await page.evaluate(() => {
      const sheet = document.querySelector('.sheet');
      if (sheet) sheet.scrollTop = sheet.scrollHeight;
    });
    await page.waitForTimeout(300);
    const box = await page.evaluate(() => {
      const bar = document.querySelector('.d-decide .iv2-bar')?.getBoundingClientRect();
      const sheet = document.querySelector('.sheet')?.getBoundingClientRect();
      const ask = document.querySelector('.ask-btn')?.getBoundingClientRect();
      return bar && sheet
        ? {
            barBottom: bar.bottom,
            sheetBottom: sheet.bottom,
            barTop: bar.top,
            askBottom: ask?.bottom ?? null,
          }
        : null;
    });
    say(
      'bar foot long page, scrolled to its end 1366x700',
      !!box && Math.abs(box.barBottom - box.sheetBottom) <= 1,
      box,
    );
    say(
      'assistant button above the bar',
      !!box && (box.askBottom === null || box.askBottom <= box.barTop + 1),
      box,
    );
    // The notices open: the assistant's button gives way.
    await page.locator('.iv2-b-count').first().click();
    await page.waitForTimeout(300);
    const hidden = await page.evaluate(() => {
      const ask = document.querySelector('.ask-btn');
      return ask ? getComputedStyle(ask).visibility : 'none';
    });
    say(
      'assistant button hidden while the notices are open',
      hidden === 'hidden' || hidden === 'none',
      {
        hidden,
      },
    );
    await context.close();
  }
  // One decision row on the desk: Aprobar and Devolver stand once.
  {
    const { page, context } = await open('small', 1366, 900);
    const found = await page.evaluate(() => ({
      approve: document.querySelectorAll('[data-move="sint"], [data-move="sdo__review"]').length,
      primary: [...document.querySelectorAll('.sheet .btn.primary')].filter((b) =>
        /Aprobar/.test(b.textContent ?? ''),
      ).length,
    }));
    say('one Aprobar on the desk', found.primary === 1, found);
    await context.close();
  }
  // The phone: buttons of 44 px at least, the notices in a sheet with room round it above the home bar.
  {
    const { page, context } = await open('review', 390, 844, true);
    const sizes = await page.evaluate(() =>
      [...document.querySelectorAll('.p-dock .btn')].map((b) =>
        Math.round(b.getBoundingClientRect().height),
      ),
    );
    say('phone buttons 44 px or more', sizes.length > 0 && sizes.every((s) => s >= 44), sizes);
    await page.locator('.iv2-b-count').first().click();
    await page.waitForTimeout(300);
    const pop = await page.evaluate(() => {
      const el = document.querySelector('.iv2-b-pop')?.getBoundingClientRect();
      return el
        ? { left: el.left, right: innerWidth - el.right, bottom: innerHeight - el.bottom }
        : null;
    });
    say(
      'phone notices in a sheet with room round it',
      !!pop && pop.left >= 8 && pop.right >= 8 && pop.bottom >= 8,
      pop,
    );
    await context.close();
  }
} finally {
  await browser.close();
  child.kill();
}
process.exit(failed ? 1 : 0);
