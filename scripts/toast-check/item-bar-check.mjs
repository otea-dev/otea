// The item page's decision bar on the real page, measured (SPEC M3): it is anchored at the pane's foot,
// also for a short page on a tall window; the assistant's button stands above its top edge and is hidden
// while the notices are open; the phone's buttons are 44 px or more and its notices stand in a sheet
// flush with the foot, its scrim over the header too. The bar over the page ends at the column's edge,
// a folded line keeps its chevron beside its words at 480, the phone's branch is one fold with its
// fields inside and says who closed it under the route, and no picture's caption is cut or covered.
// One line per check (`bar foot 2560x1440 ok`), the numbers only when one fails.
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
const open = async (scene, width, height, phone = false, scale = 1) => {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: scale,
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
  // Nothing hangs under the window: one pixel of it and any scrollIntoView leaves the whole desk a
  // pixel up, with what scrolls beneath showing under the bar.
  {
    const { page, context } = await open('review', 1440, 900);
    const box = await page.evaluate(() => {
      const over = document.documentElement.scrollHeight - innerHeight;
      document.querySelector('.sheet-in h2, .sheet-in h3')?.scrollIntoView({ block: 'start' });
      const sheet = document.querySelector('.sheet')?.getBoundingClientRect();
      return { over, scrollY, sheetBottom: sheet?.bottom, h: innerHeight };
    });
    say(
      'bar foot after a scrollIntoView 1440x900',
      box.over === 0 && box.sheetBottom === box.h,
      box,
    );
    await context.close();
  }
  // What scrolls beneath never shows under the bar. The browser paints a stuck bar on whole pixels
  // over contents of fractional heights, so the foot is read from the picture, over several heights,
  // after a change of theme has the page painted again.
  for (const phone of [false, true]) {
    const reader = await browser.newPage();
    for (const scale of [1, 1.25, 3]) {
      const size = phone ? [390, 844] : [1440, 900];
      const { page, context } = await open('review', ...size, phone, scale);
      // all that scrolls is painted, so that a row of it under the bar is seen whatever lies there
      await page.addStyleTag({ content: '.d-grid, .p-item { background: #f0f !important }' });
      const seams = [];
      for (const fraction of [0, 0.2, 0.39, 0.5, 0.7]) {
        const foot = await page.evaluate((fraction) => {
          const bar = document.querySelector('.d-decide, .p-dock');
          const space = document.querySelector('#space') ?? document.createElement('div');
          space.id = 'space';
          space.style.cssText = `height:${1 + fraction}px;flex:none`;
          bar.before(space);
          const box = bar.getBoundingClientRect();
          return { left: box.left, width: box.width, bottom: box.bottom };
        }, fraction);
        for (const colorScheme of ['dark', 'light']) {
          await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
          await page.waitForTimeout(250);
        }
        const picture = (await page.screenshot()).toString('base64');
        const rows = await reader.evaluate(
          async ({ picture, foot, scale }) => {
            const img = new Image();
            img.src = `data:image/png;base64,${picture}`;
            await img.decode();
            const canvas = new OffscreenCanvas(img.width, img.height);
            const paint = canvas.getContext('2d');
            paint.drawImage(img, 0, 0);
            const left = Math.ceil(foot.left * scale) + 2;
            const width = Math.floor((foot.width - 24) * scale);
            const bottom = Math.min(img.height, Math.round(foot.bottom * scale));
            const ground = paint.getImageData(left, bottom - Math.ceil(7 * scale), 1, 1).data;
            const height = Math.ceil(3 * scale);
            const data = paint.getImageData(left, bottom - height, width, height).data;
            const other = (i) => [0, 1, 2].some((k) => Math.abs(data[i + k] - ground[k]) > 3);
            return Array.from({ length: height }, (_, y) => y).filter((y) =>
              Array.from({ length: width }, (_, x) => (y * width + x) * 4).some(other),
            ).length;
          },
          { picture, foot, scale },
        );
        if (rows) seams.push({ fraction, rows });
      }
      say(
        `nothing shows under the ${phone ? "phone's" : "desk's"} bar at scale ${scale}`,
        seams.length === 0,
        seams,
      );
      await context.close();
    }
    await reader.close();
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
        ? {
            left: el.left,
            right: innerWidth - el.right,
            bottom: innerHeight - el.bottom,
            top: document.elementFromPoint(40, 20)?.className ?? '',
          }
        : null;
    });
    say(
      'phone notices flush with the foot',
      !!pop && Math.abs(pop.left) < 1 && Math.abs(pop.right) < 1 && Math.abs(pop.bottom) < 1,
      pop,
    );
    say('phone scrim over the header', pop?.top === 'iv2-b-scrim', pop);
    await context.close();
  }
  // Captions of the phone's pictures: whole, and nothing over the picture.
  {
    const { page, context } = await open('review', 390, 844, true);
    await page.locator('.p-shot').first().waitFor();
    const caps = await page.evaluate(() =>
      [...document.querySelectorAll('.p-shot')].map((shot) => {
        const name = shot.querySelector('.cap .nm');
        const img = shot.querySelector('img')?.getBoundingClientRect();
        const over = [...shot.querySelectorAll('.mk')].some(
          (mk) => img && mk.getBoundingClientRect().top < img.bottom - 1,
        );
        return { cut: !name || name.scrollWidth > name.clientWidth + 1, over };
      }),
    );
    say(
      'phone captions whole, chips off the pictures',
      caps.length > 0 && caps.every((c) => !c.cut && !c.over),
      caps,
    );
    await context.close();
  }
  // A stuck item's buttons at a thumb's size.
  {
    const { page, context } = await open('stuck', 390, 844, true);
    const sizes = await page.evaluate(() =>
      [...document.querySelectorAll('.p-item .acts .btn')].map((b) =>
        Math.round(b.getBoundingClientRect().height),
      ),
    );
    say('stuck buttons 44 px or more', sizes.length > 0 && sizes.every((s) => s >= 44), sizes);
    await context.close();
  }
  // A closed item on the phone: who closed it under the route, the branch one fold with its fields.
  {
    const { page, context } = await open('done', 390, 844, true);
    await page.locator('.p-item .p-rseg').waitFor();
    const fold = page.locator('.p-item details.p-branch > summary');
    if ((await fold.count()) > 0) await fold.click();
    const found = await page.evaluate(() => {
      const top = (sel) => document.querySelector(sel)?.getBoundingClientRect().top ?? null;
      const labels = (root) =>
        [...root.querySelectorAll('.margin-label')].map((l) => l.textContent?.trim() ?? '');
      const branch = document.querySelector('.p-item details.p-branch');
      const all = labels(document.querySelector('.p-item'));
      return {
        receipt: top('.p-item .receipt'),
        request: top('.p-item .p-fold-sec'),
        inside: branch ? labels(branch) : [],
        outside: all.length - (branch ? labels(branch).length : 0),
        like: branch?.matches('.p-fold-sec') ?? false,
      };
    });
    say(
      'phone says who closed it under the route',
      found.receipt !== null && found.request !== null && found.receipt < found.request,
      found,
    );
    say(
      'phone branch is one fold with its fields inside',
      found.like && found.inside.length >= 2,
      found,
    );
    await context.close();
  }
  // A closed fold never hides a problem: the branch's count is whole beside a long branch name.
  {
    const { page, context } = await open('review', 390, 844, true);
    const count = await page.evaluate(() => {
      const el = document.querySelector('.p-item details.p-branch > summary .n');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { cut: el.scrollWidth > el.clientWidth + 1, right: innerWidth - r.right };
    });
    say('phone branch count whole', !!count && !count.cut && count.right >= 0, count);
    await context.close();
  }
  // The bar over the page ends at the column's edge, on a wide window.
  for (const [w, h] of [
    [2560, 1440],
    [1366, 900],
  ]) {
    const { page, context } = await open('small', w, h);
    const edges = await page.evaluate(() => {
      const last = document.querySelector('.sheet-bar .bar-r > :last-child');
      const col = document.querySelector('.d-grid.iv2');
      return last && col
        ? { actions: last.getBoundingClientRect().right, column: col.getBoundingClientRect().right }
        : null;
    });
    say(
      `header actions on the column's edge ${w}x${h}`,
      !!edges && Math.abs(edges.actions - edges.column) <= 2,
      edges,
    );
    await context.close();
  }
  // At 480 a folded line keeps its chevron beside its words.
  {
    const { page, context } = await open('review', 480, 900);
    const line = await page.evaluate(() => {
      const summary = document.querySelector('.iv2-earlier > summary');
      const words = summary?.querySelector('span');
      if (!summary || !words) return null;
      const s = summary.getBoundingClientRect();
      const t = words.getBoundingClientRect();
      return {
        indent: t.left - s.left,
        drop: t.top - s.top,
        display: getComputedStyle(summary).display,
      };
    });
    say(
      'fold chevron beside its words at 480',
      !!line && line.indent >= 10 && line.drop < 24,
      line,
    );
    await context.close();
  }
} finally {
  await browser.close();
  child.kill();
}
process.exit(failed ? 1 : 0);
