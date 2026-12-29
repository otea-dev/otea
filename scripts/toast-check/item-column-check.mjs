// Where the item's page stands on a wide window, on the real page, measured by its boxes: from 1300
// px the column, the bar over it, the decision buttons and the line of what was seen share their two
// edges, the column is no wider than 1100 px and stands in the middle of the sheet, beside the list
// and in Ampliar; the title has the column's width. Under 1300 px and on the phone the page is as it
// was. A double click on the divider gives the list its default over a dragged width.
// One line per check, the boxes only when one fails.
//   node scripts/toast-check/item-column-check.mjs [a folder for captures]
// Starts its own Vite dev server on a free port and stops it by its process id.
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const shots = process.argv[2];
const { child, url } = await startVite();
const browser = await chromium.launch({ headless: true });
let failed = 0;
const say = (name, ok, detail) => {
  if (!ok) failed++;
  console.log(`${name} ${ok ? 'ok' : `FAIL ${JSON.stringify(detail)}`}`);
};
const near = (a, b) => Math.abs(a - b) <= 2;

const open = async (width, stored) => {
  const phone = width < 500;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 1000 },
    locale: 'es',
    reducedMotion: 'reduce',
    hasTouch: phone,
    isMobile: phone,
  });
  await context.addInitScript((listw) => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.language', 'es');
    if (listw) localStorage.setItem('otea.listWidth', listw);
  }, stored);
  const page = await context.newPage();
  // a review with files not opened yet and nothing that holds the approval back, so the decision
  // bar draws the line of what was seen
  await page.goto(`${url}?scene=item-v2-ready&off=1${phone ? '&phone=1' : ''}`);
  await page.waitForSelector('.sheet .headline, .p-item, .p-ihead', { timeout: 20000 });
  await page.waitForTimeout(1200);
  return { page, context };
};

// Every edge as the reader sees it: a box without its padding.
const boxes = (page) =>
  page.evaluate(() => {
    const inner = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return {
        left: r.left + Number.parseFloat(s.paddingLeft),
        right: r.right - Number.parseFloat(s.paddingRight),
      };
    };
    const q = (s) => document.querySelector(s);
    const sheet = q('.sheet');
    const at = sheet.getBoundingClientRect();
    const column = inner(q('.d-grid.iv2'));
    const pair = q('.d-decide .iv2-bar-btns')?.getBoundingClientRect();
    const seen = q('.d-decide :is(.iv2-b-segs, .iv2-b-bar)')?.getBoundingClientRect();
    return {
      sheet: { left: at.left, right: at.left + sheet.clientWidth },
      column,
      bar: inner(q('.sheet-bar')),
      crumb: q('.sheet-bar > .crumb').getBoundingClientRect().left,
      close: q('.sheet-bar .closeb').getBoundingClientRect().right,
      decision: inner(q('.d-decide .iv2-bar-in')),
      seen: seen ? { left: seen.left, right: seen.right } : null,
      pair: pair ? { left: pair.left, right: pair.right } : null,
      title: q('.sheet .headline').getBoundingClientRect().width,
      list: Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--listw'),
      ),
    };
  });

try {
  for (const width of [1300, 1500, 1900, 2048, 2560]) {
    const { page, context } = await open(width);
    for (const view of ['side', 'full']) {
      if (view === 'full') {
        await page.locator('.sheet .ampliar').click();
        await page.waitForTimeout(1200);
      }
      const b = await boxes(page);
      const name = `item column ${width} ${view}`;
      const { column, sheet } = b;
      const wide = column.right - column.left;
      say(
        `${name} shares its edges`,
        [b.bar, b.decision, b.seen].every(
          (e) => e && near(e.left, column.left) && near(e.right, column.right),
        ) &&
          near(b.crumb, column.left) &&
          b.close <= column.right + 2 &&
          b.close >= column.right - 16 &&
          b.pair &&
          near(b.pair.left - column.left, column.right - b.pair.right),
        b,
      );
      say(`${name} no wider than 1100`, wide <= 1102, { wide });
      if (view === 'side') {
        const list = await page.evaluate(() => document.querySelector('.view.narrow').offsetWidth);
        say(`${name} a list over 520 leaves the page its 1100`, list <= 521 || wide >= 1098, {
          list,
          wide,
        });
      }
      say(`${name} is centred`, near(column.left - sheet.left, sheet.right - column.right), b);
      say(`${name} title has the column`, near(b.title, wide), { title: b.title, wide });
      if (shots) await page.screenshot({ path: join(shots, `column-${width}-${view}.png`) });
    }
    await context.close();
  }

  // Under 1300 the page is as it was: 40 px from the sheet's edge, the decision bar on the old column.
  {
    const { page, context } = await open(1266);
    await page.locator('.sheet .ampliar').click();
    await page.waitForTimeout(1200);
    const b = await boxes(page);
    say('item column 1266 as it was', near(b.column.left - b.sheet.left, 40), b);
    await context.close();
  }
  {
    const { page, context } = await open(390);
    const desk = await page.locator('.d-grid.iv2, .sheet-bar').count();
    say('item column phone has its own page', desk === 0, { desk });
    await context.close();
  }

  // A dragged width is kept; a double click on the divider gives the default.
  {
    const { page, context } = await open(2560, '345');
    const dragged = (await boxes(page)).list;
    await page.locator('.divider').dblclick({ position: { x: 4, y: 300 } });
    await page.waitForTimeout(800);
    const home = (await boxes(page)).list;
    say('item column dragged width kept', dragged === 345, { dragged });
    say('item column double click gives the default', home === 640, { home });
    await context.close();
  }
} finally {
  await browser.close();
  child.kill();
}
process.exit(failed ? 1 : 0);
