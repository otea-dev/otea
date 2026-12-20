// The desk's scroll bar on the other vertical views: for each scene, every box that carries the bar
// and can scroll gets a turn of the wheel, and the bar must show over that box (and not for a scroll the
// page makes). It also says which boxes of the scene scroll and do not carry the bar.
//   node scripts/toast-check/lanes-bar-views.mjs [--scenes toca,board,item] [--out <dir>] [--shots]
// Exit code 1 when a box that carries the bar does not show it. Starts its own Vite dev server.
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const scenes = opt('scenes', 'toca,board,item,triage,prefs,hablar-sides,hablar-sides-topic').split(
  ',',
);
const out = resolve(opt('out', join(tmpdir(), 'otea-bar-views')));
mkdirSync(out, { recursive: true });
let failed = 0;
const { child, url } = await startVite();
const browser = await chromium.launch({ headless: true });
try {
  for (const scene of scenes) {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 768 },
      locale: 'es',
    });
    await context.addInitScript(() => localStorage.setItem('otea.languageNote', 'seen'));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${url}?scene=${scene}&n=40`);
    await page.waitForTimeout(2500);
    const boxes = await page.evaluate(() => {
      const label = (el) =>
        `${el.tagName.toLowerCase()}.${typeof el.className === 'string' ? el.className.split(' ')[0] : ''}`;
      const list = [];
      for (const el of document.querySelectorAll('*')) {
        if (!/(auto|scroll)/.test(getComputedStyle(el).overflowY)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 60 || r.height < 60 || el.scrollHeight - el.clientHeight < 40) continue;
        // the width the box has with the bar and without it (the native one drawn): the same, but for
        // the thread, which keeps its bar's room in its padding
        const withBar = el.clientWidth;
        const had = el.hasAttribute('data-dotbar');
        el.removeAttribute('data-dotbar');
        const native = el.clientWidth;
        if (had) el.setAttribute('data-dotbar', '');
        list.push({
          name: label(el),
          width:
            had && withBar !== native && !el.matches('.hb-chat') ? `${withBar} not ${native}` : '',
          has: el.hasAttribute('data-dotbar'),
          end: el.scrollTop + el.clientHeight >= el.scrollHeight - 2,
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
          right: r.right,
        });
      }
      return list;
    });
    for (const box of boxes) {
      if (!box.has) {
        console.log(`note ${scene}: ${box.name} scrolls and carries no bar`);
        continue;
      }
      if (box.width) failed++;
      if (box.width)
        console.log(`FAIL ${scene}: ${box.name} is another width with the bar: ${box.width}`);
      await page.mouse.move(box.x, box.y);
      await page.mouse.wheel(0, box.end ? -120 : 120);
      await page.waitForTimeout(300);
      const shown = await page.evaluate(
        (right) =>
          [...document.querySelectorAll('.dotbar.on')].some(
            (bar) => Math.abs(bar.getBoundingClientRect().left + 11 - (right - 5)) < 3,
          ),
        box.right,
      );
      const ok = shown && errors.length === 0;
      if (!ok) failed++;
      console.log(`${ok ? 'ok  ' : 'FAIL'} ${scene}: the bar shows over ${box.name}`);
      if (opt('shots'))
        await page.screenshot({
          path: join(out, `${scene}-${box.name.replace(/[^a-z]/g, '')}.png`),
        });
      await page.waitForTimeout(1700);
    }
    if (boxes.length === 0)
      console.log(`note ${scene}: nothing scrolls${errors.length ? ` (error: ${errors[0]})` : ''}`);
    await context.close();
  }
} finally {
  await browser.close();
  child.kill();
}
process.exit(failed > 0 ? 1 : 0);
