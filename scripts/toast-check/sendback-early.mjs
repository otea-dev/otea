// A press made shortly after an item opens: does it act, or is the page visibly not ready? On a desk
// started by sendback-desk.mjs. Each trial loads the desk, opens the item, waits <delay> ms, scrolls the
// button into view as a hand would, then clicks where it stands with the real mouse (no waiting for it to
// settle) and reports what the click landed on (a capture listener on the document) and whether the
// press did its work. Moves are held at the network so nothing is consumed.
//
//   node scripts/toast-check/sendback-early.mjs <link> <out dir> [--phone] [--tries N]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const [link, out, ...flags] = process.argv.slice(2);
const phone = flags.includes('--phone');
const tries = Number(flags[flags.indexOf('--tries') + 1] || 1);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();

const BUTTONS = phone
  ? [
      // With files unseen the first press asks («¿Aprobar igual?»): that is the press acting.
      ['Aprobar', '.p-dock button.primary', (s) => s.moves > 0 || s.asking > 0],
      ['Devolver', '.p-dock button:not(.primary)', (s) => s.sheet > 0],
      ['abrir un archivo', '.p-shot', (s) => s.reader > 0],
    ]
  : [
      [
        'Aprobar',
        'article.sheet .d-decide .iv2-bar-btns button.primary',
        (s) => s.moves > 0 || s.asking > 0,
      ],
      ['Devolver…', 'article.sheet .d-decide .iv2-bar-btns button.quiet', (s) => s.notes > 0],
      ['Leer uno a uno', 'article.sheet .ev-read-all', (s) => s.reader > 0],
      ['Descartar…', 'article.sheet .acts .actions button.text', (s) => s.dialog > 0],
    ];

const DELAYS = [0, 300, 1200];
const rows = [];
for (const [name, selector, acted] of BUTTONS) {
  for (const delay of DELAYS) {
    for (let n = 0; n < tries; n++) {
      const ctx = await browser.newContext({
        viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 1000 },
        ...(phone ? { isMobile: true, hasTouch: true } : {}),
        locale: 'es-ES',
        reducedMotion: 'no-preference',
      });
      await ctx.addInitScript(() => {
        try {
          localStorage.setItem('otea.languageNote', 'seen');
          localStorage.setItem('otea.homeScreenHint', 'dismissed');
        } catch {}
        window.__clicks = [];
        const note = (e) => {
          const t = e.target;
          window.__clicks.push(
            `${e.type}:${t?.tagName?.toLowerCase()}.${String(t?.className).slice(0, 30)}`,
          );
        };
        document.addEventListener('click', note, true);
      });
      const page = await ctx.newPage();
      const state = { moves: 0 };
      await page.route('**/api/items/*/move', (route) => {
        state.moves++;
        route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"held"}' });
      });
      await page.goto(link);
      await page.locator('.app, .tabbar').first().waitFor();
      await page.waitForTimeout(1500);
      await page.locator('.row .tt').first().click();
      await page.waitForTimeout(delay);
      const button = page.locator(selector).first();
      if (!(await button.count())) {
        rows.push({ name, delay, result: 'not there yet (nothing drawn to press)' });
        await ctx.close();
        continue;
      }
      await button.evaluate((b) => b.scrollIntoView({ block: 'center' }));
      const box = await button.boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const under = await page.evaluate(
        ([px, py]) => {
          const el = document.elementFromPoint(px, py);
          return el
            ? `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`
            : 'nothing';
        },
        [x, y],
      );
      if (phone) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await page.waitForTimeout(1500);
      const seen = {
        moves: state.moves,
        asking: await page.locator('.iv2-approve[data-asking]').count(),
        notes: await page.locator('.notes textarea').count(),
        sheet: await page.locator('.p-sb-area').count(),
        reader: await page.locator('.rd-dialog, .p-read').count(),
        dialog: await page.locator('[role="dialog"]:not(.rd-dialog), dialog').count(),
      };
      const did = acted(seen);
      const clicks = await page.evaluate(() => window.__clicks.join(' | '));
      rows.push({ name, delay, result: did ? 'acted' : 'IGNORED', under, clicks });
      if (!did) await page.screenshot({ path: join(out, `ignored-${name}-${delay}-${n}.png`) });
      await ctx.close();
    }
  }
}
for (const r of rows) console.log(JSON.stringify(r));
await browser.close();
