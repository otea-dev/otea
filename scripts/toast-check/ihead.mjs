// Measures the phone item page's header row (Volver, the item's id and the step's pill) and the
// line under the dock that says whether an agent works (rc18 t05 F7: at 360 px «Te toca» broke into
// two lines, «CAM-3» broke at its hyphen, and the step read «Hacerlo · en tu revisi…»). Exit code 1
// when the back label or the id wraps, or the step's words are cut or broken, at any size.
//
//   node scripts/toast-check/ihead.mjs [--out <dir>]
//
// Starts its own Vite dev server (serve.mjs) on a free port and stops it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const i = args.indexOf('--out');
const out = resolve(i >= 0 ? (args[i + 1] ?? '') : join(tmpdir(), 'otea-ihead-check'));
mkdirSync(out, { recursive: true });

const SIZES = [
  { w: 320, h: 640 },
  // 360 px less the 15 px bar of a scroller that draws one (a desk browser narrowed, a tablet).
  { w: 345, h: 640 },
  { w: 360, h: 640 },
  { w: 390, h: 844 },
];

function measure() {
  const head = document.querySelector('.p-ihead');
  const back = head?.querySelector('.p-back');
  const id = head?.querySelector('.id');
  const pill = head?.querySelector('.stp-pill');
  // The words the phone meets in a board's review opened from Te toca: the longest ones.
  if (back) back.lastChild.textContent = 'Te toca';
  if (id) id.textContent = 'CAM-3';
  if (pill) pill.textContent = 'Hacerlo · en tu revisión';
  // Lines of text only (the back arrow is an icon of its own).
  const lines = (el) => {
    if (!el) return null;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const tops = new Set();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) tops.add(Math.round(r.top));
    }
    return tops.size;
  };
  const cut = (el) => (el ? el.scrollWidth > el.clientWidth + 1 : null);
  const foot = document.querySelector('.p-dock .says, .p-dock-note, .p-dock small');
  return {
    head: head ? Math.round(head.getBoundingClientRect().height) : null,
    back: { lines: lines(back), text: back?.textContent?.trim() },
    id: { lines: lines(id), text: id?.textContent?.trim() },
    pill: {
      cut: cut(pill),
      lines: lines(pill),
      text: pill?.textContent?.trim(),
      w: pill ? Math.round(pill.getBoundingClientRect().width) : null,
    },
    foot: { cut: cut(foot), text: foot?.textContent?.trim() },
  };
}

const { child, url } = await startVite();
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'chromium' }).catch((e) => {
  child.kill();
  throw new Error(
    `no Chromium (npx playwright-core install chromium): ${e.message.split('\n')[0]}`,
  );
});
const rows = [];
let failed = false;
try {
  for (const size of SIZES) {
    const ctx = await browser.newContext({
      viewport: { width: size.w, height: size.h },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    });
    const page = await ctx.newPage();
    try {
      await page.goto(`${url}?scene=item-advice&phone=1`);
      await page.waitForSelector('.p-ihead', { timeout: 15_000 });
      const gotIt = page.getByRole('button', { name: 'Entendido' });
      if (await gotIt.isVisible({ timeout: 1000 }).catch(() => false)) await gotIt.click();
      await page.waitForTimeout(1200);
      const row = { size: `${size.w}x${size.h}`, ...(await page.evaluate(measure)) };
      await page.screenshot({
        path: join(out, `ihead__${row.size}.png`),
        clip: { x: 0, y: 0, width: size.w, height: 80 },
      });
      rows.push(row);
      const bad = row.back.lines > 1 || row.id.lines > 1 || row.pill.cut || row.pill.lines > 1;
      if (bad) failed = true;
      console.log(
        `${row.size}: head ${row.head}px, back ${row.back.lines} line(s) «${row.back.text}», id ${row.id.lines} line(s) «${row.id.text}», step ${row.pill.w}px «${row.pill.text}» ${row.pill.cut ? 'CUT' : 'whole'}${bad ? '  <- FAILS' : ''}`,
      );
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  child.kill();
}
writeFileSync(join(out, 'ihead-check.json'), JSON.stringify(rows, null, 2));
console.log(`\n${rows.length} sizes, screenshots in ${out}`);
process.exit(failed ? 1 : 0);
