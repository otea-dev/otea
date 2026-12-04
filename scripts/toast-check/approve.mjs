// Measures whether the decision stays in reach on the desk's review while the person looks at the
// pictures (D-fbb310, D-ec1c15): the item's sheet scrolls, its Aprobar / Devolver stand at its head,
// and the pictures stand below the fields. Per window size it scrolls the sheet until the first
// picture of the evidence is whole on screen (or its bottom edge is, when it is taller than the
// window) and reports whether Aprobar and Devolver are on screen then. Exit code 1 when either is not.
//
//   node scripts/toast-check/approve.mjs [--out <dir>]
//
// Starts its own Vite dev server (serve.mjs) on a free port and stops it by its process id.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const out = resolve(opt('out', join(tmpdir(), 'otea-approve-check')));
mkdirSync(out, { recursive: true });

const SIZES = [
  { name: '1280x900', w: 1280, h: 900 },
  { name: '1366x768', w: 1366, h: 768 },
  { name: '1024x700', w: 1024, h: 700 },
];

// Scrolls the sheet to the first picture: whole on screen, or its upper part when it is taller than
// the sheet. (These run in the page: each one carries its own selector.)
function scrollToPicture() {
  const sheet = document.querySelector('article.sheet');
  const picture = sheet?.querySelector('.evidence img, .evidence .ev-thumb, .evidence canvas');
  if (!sheet || !picture) return;
  const p = picture.getBoundingClientRect();
  const s = sheet.getBoundingClientRect();
  sheet.scrollTop += Math.max(0, Math.min(p.bottom - s.bottom + 12, p.top - s.top - 12));
}

// Reads where the decision and the first picture stand, once the sheet is scrolled to the picture.
// The moves are wherever the sheet shows them: at its head, or kept at its foot.
function measure() {
  const sheet = document.querySelector('article.sheet');
  if (!sheet) return { found: false };
  const picture = sheet.querySelector('.evidence img, .evidence .ev-thumb, .evidence canvas');
  const visible = (name) =>
    [...sheet.querySelectorAll('.acts button, .d-decide button')]
      .filter((b) => (b.textContent || '').trim().startsWith(name))
      .some((b) => {
        const r = b.getBoundingClientRect();
        const s = sheet.getBoundingClientRect();
        return r.width > 0 && r.top >= s.top - 1 && r.bottom <= s.bottom + 1;
      });
  const p = picture?.getBoundingClientRect();
  const s = sheet.getBoundingClientRect();
  return {
    found: true,
    picture: !!picture,
    pictureShown: picture ? p.top >= s.top - 1 && p.top < s.bottom - 40 : null,
    scrolled: Math.round(sheet.scrollTop),
    sheetHeight: Math.round(s.height),
    aprobar: visible('Aprobar'),
    devolver: visible('Devolver'),
  };
}

const { child, url } = await startVite();
const browser = await chromium.launch({ channel: 'chromium' }).catch((e) => {
  child.kill();
  throw new Error(
    `no Chromium (npx playwright-core install chromium): ${e.message.split('\n')[0]}`,
  );
});
const rows = [];
let failed = false;
try {
  for (const size of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
    const page = await ctx.newPage();
    try {
      await page.goto(`${url}?scene=item-advice`);
      await page.waitForSelector('article.sheet .acts', { timeout: 15_000 });
      const gotIt = page.getByRole('button', { name: 'Entendido' });
      if (await gotIt.isVisible({ timeout: 1000 }).catch(() => false)) await gotIt.click();
      await page.waitForTimeout(1500);
      await page.evaluate(scrollToPicture);
      await page.waitForTimeout(700);
      const row = { size: size.name, ...(await page.evaluate(measure)) };
      await page.screenshot({ path: join(out, `approve__${size.name}.png`) });
      rows.push(row);
      const bad = !row.found || !row.picture || !row.aprobar || !row.devolver;
      if (bad) failed = true;
      console.log(
        `${size.name}: sheet ${row.sheetHeight}px, scrolled ${row.scrolled}px to the first picture (${row.picture ? (row.pictureShown ? 'shown' : 'NOT shown') : 'NONE'}), Aprobar ${row.aprobar ? 'on' : 'OFF'} screen, Devolver ${row.devolver ? 'on' : 'OFF'} screen${bad ? '  <- FAILS' : ''}`,
      );
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  child.kill();
}
writeFileSync(join(out, 'approve-check.json'), JSON.stringify(rows, null, 2));
console.log(`\n${rows.length} sizes, screenshots in ${out}`);
process.exit(failed ? 1 : 0);
