// The lanes' move on the desk's real page, over the harness's fixture conversation: frames of the move
// (pictures at set moments) and its cost (the gap between frames, and the first one, with n messages).
//   node scripts/toast-check/lanes-frames.mjs <outDir> [--n 60] [--size desk1366|phone] [--theme light|dark]
//        [--from together|apart] [--shots 0,150,300,450,600,900,1400] [--scene hablar-sides]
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
const n = opt('n', '0');
const size = { desk1366: [1366, 768], desk2560: [2560, 1440], phone: [390, 844] }[
  opt('size', 'desk1366')
];
const phone = opt('size') === 'phone';
const theme = opt('theme', 'light');
const from = opt('from', 'together');
const shots = opt('shots', '').split(',').filter(Boolean).map(Number);
const scene = opt('scene', 'hablar-sides');
const scroll = opt('scroll', 'end');

const { child, url } = await startVite();
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({
    viewport: { width: size[0], height: size[1] },
    deviceScaleFactor: phone ? 2 : 1,
    colorScheme: theme,
    isMobile: phone,
    hasTouch: phone,
    locale: 'es',
  });
  await context.addInitScript((look) => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.lanes', look);
  }, from);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${url}?scene=${scene}&n=${n}${phone ? '&phone=1' : ''}`);
  await page.waitForSelector('.hb-turn', { timeout: 15000 });
  await page.waitForTimeout(2200);
  if (scroll === 'mid')
    await page.evaluate(() => {
      const c = document.querySelector('.hb-chat');
      c.scrollTop = (c.scrollHeight - c.clientHeight) / 2;
    });
  await page.waitForTimeout(400);
  // the frames' timestamps, from just before the press
  await page.evaluate(() => {
    window.__t = [];
    window.__press = performance.now();
    const tick = (now) => {
      window.__t.push(now);
      if (now - window.__press < 2500) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const t0 = Date.now();
  const taken = [];
  await page.evaluate(() => {
    window.__press = performance.now();
    document.querySelector('.sd-switch').click();
  });
  for (const at of shots) {
    const wait = at - (Date.now() - t0);
    if (wait > 0) await page.waitForTimeout(wait);
    const file = join(
      out,
      `frame-${opt('size', 'desk1366')}-${n}-${from}-${theme}-${String(at).padStart(4, '0')}.png`,
    );
    await page.screenshot({ path: file });
    taken.push(file);
  }
  await page.waitForTimeout(2600);
  const cost = await page.evaluate(() => {
    const t = window.__t;
    const gaps = t.slice(1).map((x, i) => x - t[i]);
    const during = gaps.slice(0, 120);
    return {
      first: Math.round(t[0] - window.__press),
      maxGap: Math.round(Math.max(...during)),
      gaps: during.slice(0, 12).map(Math.round),
      frames: t.length,
      running: document.querySelector('.sd-layer') !== null,
      look: document.querySelector('.hb').dataset.sides,
    };
  });
  console.log(JSON.stringify({ n, from, ...cost }));
  for (const f of taken) console.log(f);
} finally {
  await browser.close();
  child.kill();
}
