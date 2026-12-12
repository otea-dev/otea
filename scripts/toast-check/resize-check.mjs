// Drives the side handles (kit/Resizer) in a real browser over the harness page: drags the
// «Historial» and rail handles, samples whether the assistant's column stays centred in its pane at
// every step, double-clicks home, folds and unfolds the rail, and reloads to see the width return.
//   node scripts/toast-check/resize-check.mjs
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const { child, url } = await startVite();
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'chromium' });
let failed = false;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};
try {
  const ctx = await browser.newContext({ viewport: { width: 2550, height: 1370 } });
  const page = await ctx.newPage();
  await page.goto(`${url}?scene=hablar-full`);
  await page.waitForSelector('.sizer[data-at="side"]');
  const gotIt = page.getByRole('button', { name: 'Entendido' });
  if (await gotIt.isVisible({ timeout: 800 }).catch(() => false)) await gotIt.click();
  const read = () =>
    page.evaluate(() => {
      const r = (s) => document.querySelector(s)?.getBoundingClientRect();
      const strip = r('.hb-te, .hb-away');
      const main = r('.hb-main');
      return {
        rail: Math.round(r('.rail').width),
        railCol: Math.round(r('.sizer[data-at="rail"]').left),
        side: Math.round(r('.hb-side').width),
        col: Math.round((strip.left - 72 + strip.right) / 2),
        pane: Math.round(main.left + main.width / 2),
        mainL: Math.round(main.left),
      };
    });
  const grab = async (sel) => {
    const b = await page.locator(sel).boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const before = await read();
  check(
    before.side === 340 && before.rail === 228,
    `default: history ${before.side}, rail ${before.rail}`,
  );

  // Historial: drag its left edge 120px to the left while sampling the column's centre
  let p = await grab('.sizer[data-at="side"]');
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  let worst = 0;
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(p.x - i * 10, p.y);
    await page.waitForTimeout(40);
    const s = await read();
    worst = Math.max(worst, Math.abs(s.col - s.pane));
  }
  await page.mouse.up();
  const after = await read();
  check(after.side === 460, `history dragged to ${after.side} (460 expected)`);
  check(
    worst <= 1,
    `the column stayed centred in its pane while dragging (worst off-centre ${worst}px)`,
  );
  check(
    (await page.evaluate(() => localStorage.getItem('otea.historyWidth'))) === '460',
    'history width kept',
  );

  // The far end: dragging past the bounds stops at the most
  p = await grab('.sizer[data-at="side"]');
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x - 900, p.y, { steps: 6 });
  await page.mouse.up();
  check((await read()).side === 560, `history stops at its most, 560`);

  // The rail: drag 60px right, fold, unfold
  p = await grab('.sizer[data-at="rail"]');
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 60, p.y, { steps: 6 });
  await page.mouse.up();
  const wide = await read();
  check(wide.rail === 288, `rail dragged to ${wide.rail} (288 expected)`);
  await page.locator('.rhead button').first().click();
  await page.waitForTimeout(900);
  const folded = await page.evaluate(() =>
    Math.round(document.querySelector('.main').getBoundingClientRect().left),
  );
  check(folded < 100, `folded: the main pane starts at ${folded}`);
  await page.locator('.rhead button').first().click();
  await page.waitForTimeout(900);
  check((await read()).rail === 288, 'unfolded: the width set returns');

  // Double click: back to the defaults
  for (const at of ['side', 'rail']) {
    p = await grab(`.sizer[data-at="${at}"]`);
    await page.mouse.dblclick(p.x, p.y);
  }
  await page.waitForTimeout(500);
  const home = await read();
  check(
    home.side === 340 && home.rail === 228,
    `double click: history ${home.side}, rail ${home.rail}`,
  );
  check(
    (await page.evaluate(() => localStorage.getItem('otea.historyWidth'))) === null,
    'the stored width is forgotten',
  );

  // Keyboard on the focused handle
  await page.locator('.sizer[data-at="side"]').focus();
  await page.keyboard.press('ArrowLeft');
  check((await read()).side === 356, 'ArrowLeft on History grows it by 16');
  await page.reload();
  await page.waitForSelector('.sizer[data-at="side"]');
  check((await read()).side === 356, 'and a reload keeps it');
  await ctx.close();
} finally {
  await browser.close();
  child.kill();
}
process.exit(failed ? 1 : 0);
