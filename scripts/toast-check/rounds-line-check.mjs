// The line of the rounds on the desk, on the real page, measured by its boxes: nothing of it covers
// anything else or leaves it, at any width of its own (the item's side panel is narrow in a window
// that is not), at 3, 12 and 101 rounds, sent back, comparing, in both languages. It takes the
// phone's shape only where one line does not fit, and keeps one line where it does.
// One line per check (`rounds line es 101 rounds ok`), the boxes only when one fails.
//   node scripts/toast-check/rounds-line-check.mjs [a folder for captures]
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

const WORDS = {
  es: {
    round: (n) => `Ronda ${n}`,
    sent: 'devuelta',
    compare: (n) => `Comparar con la ${n}`,
    comparing: (a, b) => `Comparando ${a} → ${b}`,
  },
  en: {
    round: (n) => `Round ${n}`,
    sent: 'sent back',
    compare: (n) => `Compare with ${n}`,
    comparing: (a, b) => `Comparing ${a} → ${b}`,
  },
};

const open = async (lang, width) => {
  const context = await browser.newContext({
    viewport: { width, height: 800 },
    locale: lang,
    reducedMotion: 'reduce',
  });
  await context.addInitScript((language) => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.language', language);
  }, lang);
  const page = await context.newPage();
  await page.goto(`${url}?scene=item-v2-review&off=1`);
  await page.waitForSelector('.rbar', { timeout: 20000 });
  await page.waitForTimeout(800);
  return { page, context };
};

// What the line says at `n` rounds, written over the words it drew.
const write = async (page, lang, n, sent, comparing) => {
  const button = page.locator('.rbar > .btn').first();
  if (((await button.getAttribute('aria-pressed')) === 'true') !== comparing) await button.click();
  const words = WORDS[lang];
  const line = {
    round: words.round(n),
    word: sent ? words.sent : null,
    button: comparing ? words.comparing(n - 1, n) : words.compare(n - 1),
  };
  await page.evaluate((said) => {
    const bar = document.querySelector('.rbar');
    bar.querySelector('.rbar-now b').textContent = said.round;
    if (said.word) bar.querySelector('.rbar-now small').textContent = said.word;
    bar.querySelector('.btn').textContent = said.button;
  }, line);
};

const boxes = (page) =>
  page.evaluate(() => {
    const bar = document.querySelector('.rbar');
    const drawn = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect();
    };
    const box = (el, rect = el.getBoundingClientRect()) => ({
      what: el.textContent || el.dataset.short,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
    });
    const parts = [
      ...[...bar.querySelectorAll('.rbar-now b, .rbar-now small')].map((el) => box(el, drawn(el))),
      ...[...bar.querySelectorAll('.btn')].map((el) => box(el)),
    ];
    const all = bar.getBoundingClientRect();
    const meet = (a, b) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const bad = [];
    parts.forEach((a, i) => {
      if (a.left < all.left - 0.5 || a.right > all.right + 0.5) bad.push(['out', a.what]);
      for (const b of parts.slice(i + 1)) if (meet(a, b)) bad.push(['over', a.what, b.what]);
    });
    // Words cut by their own box are covered too.
    for (const el of bar.querySelectorAll('.rbar-now, .rbar-now b, .rbar-now small, .btn'))
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 1)
        bad.push(['cut', el.textContent, el.scrollWidth, el.clientWidth]);
    return { bad, tight: bar.hasAttribute('data-tight'), width: all.width };
  });

try {
  for (const lang of ['es', 'en']) {
    const { page, context } = await open(lang, 1360);
    const wide = await boxes(page);
    say(`rounds line ${lang} one line at 1360`, !wide.tight && wide.bad.length === 0, wide);
    for (const n of [3, 12, 101]) {
      const found = [];
      for (const sent of [false, true])
        for (const comparing of [false, true]) {
          await write(page, lang, n, sent, comparing);
          for (const width of [300, 344, 380, 420, 480]) {
            await page.evaluate((width) => {
              document.querySelector('.iv2-rounds').style.width = `${width}px`;
            }, width);
            await page.waitForTimeout(80);
            const at = await boxes(page);
            if (at.bad.length) found.push({ sent, comparing, width, bad: at.bad });
          }
        }
      say(`rounds line ${lang} ${n} rounds, 300 to 480 px`, found.length === 0, found.slice(0, 4));
    }
    await context.close();
    for (const width of [1000, 1150, 1266, 1360]) {
      const { page: at, context: own } = await open(lang, width);
      for (const comparing of [false, true]) {
        if (comparing) await at.locator('.rbar > .btn').first().click();
        await at.waitForTimeout(300);
        const found = await boxes(at);
        const name = `${lang}-${width}${comparing ? '-comparing' : ''}`;
        say(`rounds line ${name} (${Math.round(found.width)} px)`, found.bad.length === 0, found);
        if (shots) {
          await at.locator('.iv2-rounds').scrollIntoViewIfNeeded();
          await at.screenshot({ path: join(shots, `rounds-line-${name}.png`) });
        }
      }
      await own.close();
    }
  }
} finally {
  await browser.close();
  child.kill();
}
process.exit(failed ? 1 : 0);
