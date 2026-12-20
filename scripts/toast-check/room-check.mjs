// The conversation's room on a phone's page, checked on the real page (L7): over the harness's
// fixture project (scenes.ts, `hablar-sides-room`), headless, at the heights a browser (560 to 730 px)
// and an installed app (844, 915) really have.
//   at rest        the thread keeps half of the height
//   keyboard up    it keeps a third, or what is left when only the box and one line stand
//   the count      of what waits, and the assistant's state, are in sight (or, folded, one move away)
//   the fold       moves nothing that is read: a line of the thread stays where it is, and what is typed
//                  and where the focus is are as they were
//   the strip      opens over the thread and pushes nothing
//   touch          every control that was drawn or moved is 44 px
//   reduced motion the top fades, it never travels
//   a reader       meets the title, the state, the tabs, the strip, the thread and the box in that order
// Exit code 1 when one of them fails; the numbers of 130 % text are told, never asserted (a phone's
// text size is a stand-in here: every font size of the sheets times 1.3).
//
//   node scripts/toast-check/room-check.mjs [--sizes 360x560,...]
// Starts its own Vite dev server on a free port and stops it by its process id.
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const SIZES = arg('sizes', '360x560,360x640,390x664,412x730,412x690,390x844,412x915')
  .split(',')
  .map((s) => {
    const [w, h] = s.split('x').map(Number);
    return { w, h, name: s };
  });
const KEYBOARD = 290;
// A line of the thread and the box that stand when the keyboard is up (their own 44 px, and the box).
const ONE_LINE = 44;

function fakeViewport() {
  const listeners = {};
  const fake = {
    height: window.innerHeight,
    width: window.innerWidth,
    offsetTop: 0,
    offsetLeft: 0,
    pageTop: 0,
    pageLeft: 0,
    scale: 1,
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = new Set();
      listeners[type].add(fn);
    },
    removeEventListener(type, fn) {
      listeners[type]?.delete(fn);
    },
  };
  Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true });
  window.__keys = (px) => {
    fake.height = window.innerHeight - px;
    for (const fn of listeners.resize ?? []) fn(new Event('resize'));
  };
}

const fails = [];
const told = [];
const check = (ok, what) => {
  if (!ok) fails.push(what);
};

async function open(browser, url, size, { reduced = false, n = 0 } = {}) {
  const context = await browser.newContext({
    viewport: { width: size.w, height: size.h },
    deviceScaleFactor: 1,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
    isMobile: true,
    hasTouch: true,
    locale: 'es',
  });
  await context.addInitScript(fakeViewport);
  await context.addInitScript(() => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.lanes', 'apart');
    localStorage.setItem('otea.homeScreenHint', 'dismissed');
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => fails.push(`page error: ${e.message}`));
  await page.goto(`${url}?scene=hablar-sides-room&n=${n}&phone=1`);
  await page.waitForSelector('.hb-turn', { timeout: 15000 });
  await page.waitForTimeout(1800);
  return { context, page };
}

// What the page measures of itself.
const read = () => {
  const H = window.innerHeight;
  const seen = document.documentElement.style.getPropertyValue('--seen-h');
  const chat = document.querySelector('.hb-chat');
  const box = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return null;
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, w: r.width, h: r.height };
  };
  return {
    H,
    seenH: seen ? Number.parseFloat(seen) : H,
    thread:
      chat.getBoundingClientRect().height - Number.parseFloat(getComputedStyle(chat).paddingTop),
    composer: box('.hb-composer')?.h ?? 0,
    count: document.querySelector('.hb-te-n')?.textContent ?? null,
    countBox: box('.hb-te-n'),
    status: box('.hb-status'),
    badge: document.querySelector('.tbadge')?.textContent ?? null,
    badgeBox: box('.tbadge'),
  };
};

const sizeOf = (sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { w: r.width, h: r.height };
};

const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const browser = await chromium.launch({ headless: true });
try {
  for (const size of SIZES) {
    const tag = size.name;
    // ── at rest ──
    {
      const { context, page } = await open(browser, url, size);
      const rest = await page.evaluate(read);
      const share = rest.thread / rest.H;
      told.push(`${tag} rest ${Math.round(rest.thread)} px = ${(share * 100).toFixed(0)}%`);
      check(share >= 0.5, `${tag}: at rest the thread keeps ${(share * 100).toFixed(1)}% (< 50%)`);
      check(rest.count === '11', `${tag}: the strip's count is ${rest.count}, not 11`);
      check(rest.countBox !== null, `${tag}: the count is not in sight at rest`);
      check(rest.status !== null, `${tag}: the assistant's state is not in sight at rest`);
      // touch targets, all of what was drawn or moved
      for (const sel of [
        '.hb-more',
        '.hb-attach',
        '.hb-send',
        '.hb-tabs button',
        '.hb-te-head',
        '.sd-switch',
      ]) {
        const s = await page.evaluate(sizeOf, sel);
        check(s !== null && s.w >= 43.5 && s.h >= 43.5, `${tag}: ${sel} is ${s?.w}x${s?.h} (< 44)`);
      }
      // a reader's order
      const order = await page.evaluate(() => {
        const at = (sel) => {
          const el = document.querySelector(sel);
          return el ? [...document.querySelectorAll('*')].indexOf(el) : -1;
        };
        return [
          '.hb-top .display',
          '.hb-status',
          '.hb-tabs',
          '.hb-te-head',
          '.hb-chat',
          '.hb-composer textarea',
        ].map(at);
      });
      check(
        order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])),
        `${tag}: the reader's order is not title, state, tabs, strip, thread, box (${order})`,
      );
      // the strip opens over the thread and pushes nothing
      const before = await page.evaluate(
        () => document.querySelector('.hb-turn:last-child')?.getBoundingClientRect().top,
      );
      await page.click('.hb-te-head');
      await page.waitForTimeout(500);
      const rows = await page.evaluate(() => ({
        top: document.querySelector('.hb-turn:last-child')?.getBoundingClientRect().top,
        list: !!document.querySelector('.hb-te-list'),
        threadH: document.querySelector('.hb-chat').getBoundingClientRect().height,
      }));
      check(rows.list, `${tag}: the strip did not open`);
      check(
        Math.abs(rows.top - before) < 1,
        `${tag}: opening the strip moved the thread by ${rows.top - before}`,
      );
      await page.click('.hb-te-head');
      // the fold moves nothing that is read, and keeps what is typed and the focus
      await page.focus('.hb-composer textarea');
      await page.keyboard.type('algo a medio escribir');
      const was = await page.evaluate(
        () => document.querySelector('.hb-turn:last-child')?.getBoundingClientRect().top,
      );
      await page.evaluate(() => {
        document.documentElement.dataset.reading = 'down';
      });
      await page.waitForTimeout(700);
      const folded = await page.evaluate(() => ({
        top: document.querySelector('.hb-turn:last-child')?.getBoundingClientRect().top,
        bar: document.querySelector('.app > .topbar').getBoundingClientRect().bottom,
        topBottom: document.querySelector('.hb-top').getBoundingClientRect().bottom,
        typed: document.querySelector('.hb-composer textarea').value,
        focus: document.activeElement?.tagName,
        badge: document.querySelector('.tbadge')?.textContent ?? null,
        tabbar: document.querySelector('.tabbar').getBoundingClientRect().height,
      }));
      check(
        Math.abs(folded.top - was) < 1,
        `${tag}: folding moved the line being read by ${folded.top - was}`,
      );
      check(
        folded.bar <= 0 && folded.topBottom <= 0,
        `${tag}: the top did not leave (${folded.bar}, ${folded.topBottom})`,
      );
      check(folded.typed === 'algo a medio escribir', `${tag}: folding cost what was typed`);
      check(folded.focus === 'TEXTAREA', `${tag}: folding took the focus (${folded.focus})`);
      check(
        folded.badge === '11' && folded.tabbar > 0,
        `${tag}: folded, the count is not one glance away in the bottom bar`,
      );
      await page.evaluate(() => {
        delete document.documentElement.dataset.reading;
      });
      await page.waitForTimeout(700);
      const back = await page.evaluate(
        () => document.querySelector('.hb-turn:last-child')?.getBoundingClientRect().top,
      );
      check(
        Math.abs(back - was) < 1,
        `${tag}: coming back moved the line being read by ${back - was}`,
      );
      await context.close();
    }
    // ── keyboard up ──
    {
      const { context, page } = await open(browser, url, size);
      await page.focus('.hb-composer textarea');
      await page.keyboard.type('hola');
      await page.evaluate((px) => window.__keys(px), KEYBOARD);
      await page.waitForTimeout(600);
      const kb = await page.evaluate(read);
      const floor = Math.min(kb.H / 3, kb.seenH - kb.composer - ONE_LINE);
      told.push(
        `${tag} keyboard ${Math.round(kb.thread)} px = ${((kb.thread / kb.H) * 100).toFixed(0)}% (floor ${Math.round(floor)})`,
      );
      check(
        kb.thread >= floor - 1,
        `${tag}: with the keyboard up the thread keeps ${Math.round(kb.thread)} px (< ${Math.round(floor)})`,
      );
      check(
        kb.count === '11' && kb.countBox !== null,
        `${tag}: with the keyboard up the count is not in sight`,
      );
      check(
        kb.status !== null,
        `${tag}: with the keyboard up the assistant's state is not in sight`,
      );
      const gone = await page.evaluate(() => ({
        bar: getComputedStyle(document.querySelector('.tabbar')).display,
        top: getComputedStyle(document.querySelector('.app > .topbar')).display,
        typed: document.querySelector('.hb-composer textarea').value,
        focus: document.activeElement?.tagName,
      }));
      check(
        gone.bar === 'none' && gone.top === 'none',
        `${tag}: with the keyboard up the bars stay (${gone.bar}, ${gone.top})`,
      );
      check(
        gone.typed === 'hola' && gone.focus === 'TEXTAREA',
        `${tag}: the keyboard cost the words or the focus`,
      );
      // and it all comes back when the keyboard goes
      await page.evaluate(() => window.__keys(0));
      await page.waitForTimeout(500);
      const after = await page.evaluate(read);
      check(
        after.thread / after.H >= 0.5,
        `${tag}: the page did not come back after the keyboard (${after.thread})`,
      );
      await context.close();
    }
    // ── 130 % text, told ──
    {
      const { context, page } = await open(browser, url, size);
      await page.evaluate((k) => {
        const times = (css) =>
          css
            .replace(/(font-size:\s*)([\d.]+)px/g, (_, a, n) => `${a}${(n * k).toFixed(2)}px`)
            .replace(/(line-height:\s*)([\d.]+)px/g, (_, a, n) => `${a}${(n * k).toFixed(2)}px`)
            .replace(
              /(\bfont:\s*)([^;}{]*)/g,
              (_, a, v) => a + v.replace(/([\d.]+)px/g, (__, n) => `${(n * k).toFixed(2)}px`),
            );
        for (const style of document.querySelectorAll('style'))
          style.textContent = times(style.textContent ?? '');
      }, 1.3);
      await page.waitForTimeout(800);
      const big = await page.evaluate(read);
      told.push(
        `${tag} 130% text rest ${Math.round(big.thread)} px = ${((big.thread / big.H) * 100).toFixed(0)}%`,
      );
      await context.close();
    }
  }
  // ── reduced motion: the top fades in place, it never travels ──
  {
    const { context, page } = await open(
      browser,
      url,
      { w: 390, h: 664, name: '390x664' },
      { reduced: true },
    );
    await page.evaluate(() => {
      document.documentElement.dataset.reading = 'down';
    });
    await page.waitForTimeout(600);
    const calm = await page.evaluate(() => {
      const top = getComputedStyle(document.querySelector('.hb-top'));
      const bar = getComputedStyle(document.querySelector('.app > .topbar'));
      return { top: [top.transform, top.opacity], bar: [bar.transform, bar.opacity] };
    });
    check(
      calm.top[0] === 'none' && calm.top[1] === '0',
      `reduced motion: the block travels or stays (${calm.top})`,
    );
    check(
      calm.bar[0] === 'none' && calm.bar[1] === '0',
      `reduced motion: the bar travels or stays (${calm.bar})`,
    );
    await context.close();
  }
  // ── a tall page, over 960 px, is as it was ──
  {
    const { context, page } = await open(browser, url, { w: 412, h: 1000, name: '412x1000' });
    const tall = await page.evaluate(() => ({
      more: getComputedStyle(document.querySelector('.hb-more')).display,
      topPos: getComputedStyle(document.querySelector('.hb-top')).display,
      sugg: getComputedStyle(document.querySelector('.hb-suggs')).display,
    }));
    check(
      tall.more === 'none' && tall.topPos === 'contents' && tall.sugg !== 'none',
      `a page of 1000 px changed (${JSON.stringify(tall)})`,
    );
    await context.close();
  }
} finally {
  await browser.close();
  child.kill();
}
for (const line of told) console.log(line);
if (fails.length > 0) {
  console.log(`\n${fails.length} failed:`);
  for (const f of fails) console.log(`  ${f}`);
  process.exit(1);
}
console.log('\nroom ok');
