// Measures whether Hablar's box and its Enviar can be reached on a phone in a project with no
// assistant yet (rc18 t05 F1: the intro card is tall, and the composer and Enviar stayed under the
// bottom bar, even with the page scrolled all the way down). It types a message, scrolls every
// scrollable ancestor of the box to its end, and reports how far Enviar is from the bottom bar and
// whether the element on top at Enviar's centre is Enviar itself. Exit code 1 when Enviar is hidden.
//
//   node scripts/toast-check/composer.mjs [--out <dir>]
//
// Starts its own Vite dev server (serve.mjs) on a free port and stops it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const i = args.indexOf('--out');
const out = resolve(i >= 0 ? (args[i + 1] ?? '') : join(tmpdir(), 'otea-composer-check'));
mkdirSync(out, { recursive: true });

const SIZES = [
  { w: 390, h: 844 },
  { w: 360, h: 640 },
];

// Scrolls each scrollable ancestor of the box to its end, then measures.
function measure() {
  const box = document.querySelector('.hb-composer textarea');
  const send = document.querySelector('.hb-composer .hb-send');
  for (let el = box; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
  }
  const bar = document.querySelector('.tabbar');
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) };
  };
  const s = rect(send);
  const centre = send
    ? document.elementFromPoint(
        send.getBoundingClientRect().left + send.getBoundingClientRect().width / 2,
        send.getBoundingClientRect().top + send.getBoundingClientRect().height / 2,
      )
    : null;
  return {
    viewport: { w: innerWidth, h: innerHeight },
    box: rect(box),
    send: s,
    bar: rect(bar),
    // Pixels between Enviar's foot and the bar's top: negative when the bar lies over it.
    clearance: s && bar ? rect(bar).top - s.bottom : null,
    reachable: !!send && !!centre && (centre === send || send.contains(centre)),
    coveredBy: centre && !(centre === send || send.contains(centre)) ? centre.className : null,
  };
}

const { child, url } = await startVite();
// CHANNEL=msedge (or chrome) uses an installed browser where Playwright's Chromium is not.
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
      await page.goto(`${url}?scene=hablar-none&phone=1`);
      await page.waitForSelector('.hb-composer textarea', { timeout: 15_000 });
      const gotIt = page.getByRole('button', { name: 'Entendido' });
      if (await gotIt.isVisible({ timeout: 1000 }).catch(() => false)) await gotIt.click();
      await page.waitForTimeout(1000);
      await page.locator('.hb-composer textarea').fill('Hola, ¿qué hay en este proyecto?');
      await page.waitForTimeout(500);
      const row = { size: `${size.w}x${size.h}`, ...(await page.evaluate(measure)) };
      await page.screenshot({ path: join(out, `composer__${row.size}.png`) });
      rows.push(row);
      const bad = !row.reachable;
      if (bad) failed = true;
      console.log(
        `${row.size}: Enviar ${row.send ? `${row.send.top}-${row.send.bottom}` : 'missing'}, bar from ${row.bar?.top}, clearance ${row.clearance}px, ${row.reachable ? 'reachable' : `COVERED by .${row.coveredBy}`}${bad ? '  <- FAILS' : ''}`,
      );
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  child.kill();
}
writeFileSync(join(out, 'composer-check.json'), JSON.stringify(rows, null, 2));
console.log(`\n${rows.length} sizes, screenshots in ${out}`);
process.exit(failed ? 1 : 0);
