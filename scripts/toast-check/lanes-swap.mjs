// The last picture of the move and the first of the real thread that replaces it must be the same
// picture. The page's frames are stepped by hand (a queue of animation frames, 16 ms each) so the
// moment before the swap can be photographed.
//   node scripts/toast-check/lanes-swap.mjs <outDir> [--from together] [--scroll end|mid] [--n 0] [--size desk1366|phone]
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const [outArg = '.', ...rest] = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : fallback;
};
const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const from = opt('from', 'together');
const scroll = opt('scroll', 'end');
const n = opt('n', '0');
const sizes = { desk1366: [1366, 768], phone: [390, 844] };
const size = sizes[opt('size', 'desk1366')];
const phone = opt('size') === 'phone';

const { child, url } = await startVite();
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: size[0], height: size[1] },
    deviceScaleFactor: phone ? 2 : 1,
    isMobile: phone,
    hasTouch: phone,
    locale: 'es',
  });
  await context.addInitScript((look) => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.lanes', look);
  }, from);
  const page = await context.newPage();
  await page.goto(`${url}?scene=hablar-sides&n=${n}${phone ? '&phone=1' : ''}`);
  await page.waitForSelector('.hb-turn', { timeout: 15000 });
  await page.waitForTimeout(2000);
  if (scroll === 'mid') {
    await page.mouse.move(size[0] / 2.4, size[1] / 2);
    await page.mouse.wheel(0, -1800);
    await page.waitForTimeout(500);
  }
  await page.evaluate(() => {
    const real = window.requestAnimationFrame.bind(window);
    window.__q = [];
    window.__hold = true;
    window.requestAnimationFrame = (cb) => {
      if (!window.__hold) return real(cb);
      window.__q.push(cb);
      return window.__q.length;
    };
    window.__t = performance.now();
    document.querySelector('.sd-switch').click();
  });
  let last = null;
  for (let i = 0; i < 200; i++) {
    const layer = await page.evaluate(() => {
      const had = document.querySelector('.sd-layer') !== null;
      window.__t += 16.7;
      const q = window.__q.splice(0);
      for (const cb of q) cb(window.__t);
      return had;
    });
    if (!layer) break;
    const stillThere = await page.evaluate(() => document.querySelector('.sd-layer') !== null);
    if (stillThere) last = i;
    else break;
    await page.screenshot({ path: join(out, `swap-${from}-${scroll}-before.png`) });
  }
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(out, `swap-${from}-${scroll}-after.png`) });
  console.log('frames', last);
} finally {
  await browser.close();
  child.kill();
}
