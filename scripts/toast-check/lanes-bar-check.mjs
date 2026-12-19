// What the desk's scroll bar (the dots) must do, on the real page over the harness's long sample
// conversation (and, with --views, on the other views that carry it):
//   quiet    it does not show by itself: not at load, not for a scroll the page makes
//   shows    it shows for the wheel, for the scroll keys and with the pointer at the edge, and goes about
//            1.4 s after the last sign
//   drag     dragging it scrolls the box in proportion, and says the day
//   native   the box scrolls with the keys and the wheel as ever; the native bar is off and its room stays
//   phone    the phone has none
//   forced   with forced colours the dots go and the native bar is back
//   node scripts/toast-check/lanes-bar-check.mjs [--only quiet,shows] [--out <dir>]
// Exit code 1 when a check fails. Starts its own Vite dev server and stops it by its process id.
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
const only = opt('only', '').split(',').filter(Boolean);
const out = resolve(opt('out', join(tmpdir(), 'otea-bar-check')));
mkdirSync(out, { recursive: true });
const wants = (name) => only.length === 0 || only.includes(name);
let failed = 0;
const say = (ok, what, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? ` ${extra}` : ''}`);
};

const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const browser = await chromium.launch({ headless: true });

async function open({
  phone = false,
  forced = false,
  theme = 'light',
  look = 'together',
  width = 1366,
  height = 768,
  scale = 1,
} = {}) {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width, height },
    deviceScaleFactor: phone ? 2 : scale,
    isMobile: phone,
    hasTouch: phone,
    colorScheme: theme,
    forcedColors: forced ? 'active' : 'none',
    locale: 'es',
  });
  await context.addInitScript((choice) => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.lanes', choice);
  }, look);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${url}?scene=hablar-sides&n=60${phone ? '&phone=1' : ''}`);
  await page.waitForSelector('.hb-turn', { timeout: 15000 });
  await page.waitForTimeout(2200);
  return { context, page, errors };
}
const state = (page) =>
  page.evaluate(() => {
    const bar = document.querySelector('.dotbar');
    const box = document.querySelector('.hb-chat');
    return {
      exists: bar !== null,
      on: bar?.classList.contains('on') ?? false,
      near: bar?.classList.contains('near') ?? false,
      held: bar?.classList.contains('held') ?? false,
      scroll: box.scrollTop,
      max: box.scrollHeight - box.clientHeight,
      lit: bar
        ? [...bar.querySelectorAll('i')].map((i) => Number(i.style.getPropertyValue('--lit')))
        : [],
      label: bar?.querySelector('em')?.textContent ?? '',
      barTop: bar ? bar.getBoundingClientRect().top : 0,
      native: getComputedStyle(box).scrollbarWidth,
      attr: box.hasAttribute('data-dotbar'),
      padRight: getComputedStyle(box).paddingRight,
    };
  });

try {
  if (wants('quiet')) {
    const { context, page, errors } = await open();
    say(!(await state(page)).on, 'quiet: not at load');
    // the page scrolls itself (a link to a turn, a message that arrives)
    await page.evaluate(() => {
      document.querySelector('.hb-chat').scrollTop = 500;
    });
    await page.waitForTimeout(300);
    say(!(await state(page)).on, 'quiet: not for a scroll the page makes');
    await page.evaluate(() =>
      document.querySelector('.hb-chat').scrollBy({ top: -400, behavior: 'smooth' }),
    );
    await page.waitForTimeout(600);
    say(
      !(await state(page)).on && errors.length === 0,
      'quiet: not for a smooth scroll the page makes',
    );
    await context.close();
  }

  if (wants('shows')) {
    const { context, page } = await open();
    await page.mouse.move(600, 400);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(250);
    const a = await state(page);
    say(a.on, 'shows: for the wheel');
    await page.waitForTimeout(1900);
    say(!(await state(page)).on, 'shows: gone after the last sign');
    await page.keyboard.press('Tab');
    await page.focus('.hb-chat');
    await page.keyboard.press('PageUp');
    await page.waitForTimeout(250);
    say((await state(page)).on, 'shows: for the keys that scroll');
    await page.waitForTimeout(1900);
    // the pointer at the box's right edge
    const edge = await page.evaluate(() => {
      const r = document.querySelector('.hb-chat').getBoundingClientRect();
      return { x: r.right - 6, y: r.top + r.height / 2 };
    });
    await page.mouse.move(edge.x, edge.y);
    await page.waitForTimeout(250);
    const s = await state(page);
    say(
      s.on && s.near,
      'shows: with the pointer at the edge',
      JSON.stringify({ on: s.on, near: s.near }),
    );
    await page.waitForTimeout(1800);
    say((await state(page)).on, 'shows: stays while the pointer stays at the edge');
    await page.mouse.move(edge.x - 300, edge.y);
    await page.waitForTimeout(2000);
    say(!(await state(page)).on, 'shows: goes when the pointer leaves');
    await context.close();
  }

  if (wants('drag')) {
    const { context, page, errors } = await open();
    await page.mouse.move(600, 400);
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(250);
    const before = await state(page);
    const bar = await page.evaluate(() => {
      const r = document.querySelector('.dotbar').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.move(bar.x, bar.y);
    await page.mouse.down();
    await page.mouse.move(bar.x, bar.y - 120, { steps: 6 });
    await page.waitForTimeout(100);
    const mid = await state(page);
    await page.screenshot({ path: join(out, 'bar-dragging.png') });
    await page.mouse.up();
    // the bar moved 120 px up of a travel of (box - 22 - 56): the box moved by that share of its length
    const travel = await page.evaluate(
      () => document.querySelector('.hb-chat').getBoundingClientRect().height - 22 - 56,
    );
    const want = before.scroll - (120 / travel) * before.max;
    say(
      mid.held && Math.abs(mid.scroll - want) < Math.max(40, before.max * 0.03),
      'drag: moves the box in proportion',
      `(${Math.round(before.scroll)} -> ${Math.round(mid.scroll)}, wanted ${Math.round(want)})`,
    );
    say(mid.label !== '' && errors.length === 0, 'drag: says the day', JSON.stringify(mid.label));
    await page.waitForTimeout(100);
    say(!(await state(page)).held, 'drag: lets go');
    await context.close();
  }

  if (wants('native')) {
    const { context, page } = await open();
    const s = await state(page);
    say(
      s.attr && s.native === 'none',
      'native: the native bar is off on the box',
      JSON.stringify({ native: s.native }),
    );
    say(s.padRight === '20px', 'native: its room stays (12 px and the 8 of the bar)', s.padRight);
    await page.focus('.hb-chat');
    const before = (await state(page)).scroll;
    await page.keyboard.press('PageUp');
    await page.waitForTimeout(400);
    say((await state(page)).scroll < before, 'native: the keys scroll the box');
    // the dots at the ends: the first is the clear one at the top, the last at the end
    await page.evaluate(() => {
      document.querySelector('.hb-chat').scrollTop = 0;
    });
    await page.mouse.move(600, 400);
    await page.mouse.wheel(0, -50);
    await page.waitForTimeout(250);
    const top = await state(page);
    say(
      top.lit[0] > 0.99 && top.lit[6] < 0.01,
      'native: at the top the first dot is the clear one',
      top.lit.map((x) => x.toFixed(2)).join(' '),
    );
    await page.mouse.wheel(0, 100000);
    await page.waitForTimeout(1200);
    const end = await state(page);
    say(
      end.lit[6] > 0.99 && end.lit[0] < 0.01,
      'native: at the end the last dot is the clear one',
      end.lit.map((x) => x.toFixed(2)).join(' '),
    );
    await context.close();
  }

  if (wants('phone')) {
    const { context, page } = await open({ phone: true });
    const s = await state(page);
    say(
      !s.exists && !s.attr && s.native !== 'none',
      'phone: no dots, the system bar stays',
      JSON.stringify({ exists: s.exists, native: s.native }),
    );
    await context.close();
  }

  if (wants('forced')) {
    const { context, page } = await open({ forced: true });
    await page.mouse.move(600, 400);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(250);
    const s = await page.evaluate(() => ({
      shown: getComputedStyle(document.querySelector('.dotbar')).display,
      native: getComputedStyle(document.querySelector('.hb-chat')).scrollbarWidth,
      pad: getComputedStyle(document.querySelector('.hb-chat')).paddingRight,
    }));
    say(
      s.shown === 'none' && s.native !== 'none',
      'forced: the dots go and the native bar is back',
      JSON.stringify(s),
    );
    await context.close();
  }

  if (wants('zoom')) {
    // 200 % zoom is a window of half the width in CSS pixels, drawn at twice the scale
    const { context, page, errors } = await open({ width: 683, height: 384, scale: 2 });
    await page.mouse.move(300, 200);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(250);
    const s = await state(page);
    await page.screenshot({ path: join(out, 'bar-zoom200.png') });
    say(
      s.on && s.barTop > 0 && errors.length === 0,
      'zoom: at 200 % the bar shows over its box',
      JSON.stringify({ on: s.on, top: Math.round(s.barTop) }),
    );
    await context.close();
  }
} finally {
  await browser.close();
  child.kill();
}
process.exit(failed > 0 ? 1 : 0);
