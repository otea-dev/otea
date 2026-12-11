// Captures and measures the assistant's layout on the desk's real shell and CSS over fixture data
// (scenes.ts), for the widths the desk runs at. For each width and scene it takes a screenshot and
// reports what the layout guarantees:
//   orb     the floating assistant button covers no scrollbar and no control or text it stands over
//   scroll  no scroller is nested in another that scrolls (one scroll owner per view)
//   column  Hablar's strip, conversation and composer share one left edge and width
//   lanes   the lanes end where the composer starts (no gap), in the page and in the panel
//   reader  the Reader's caption and notes keep the modal's padding
//   attach  the attach button sits after the text field, beside Enviar
//
//   node scripts/toast-check/layout.mjs --tag after            screenshots as <out>/<case>-<tag>-<w>.png
//   node scripts/toast-check/layout.mjs --only p2,p3 --width 1440,3840
//
// Starts its own Vite dev server (serve.mjs) and stops it by its process id.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const tag = opt('tag', 'after');
const only = opt('only', '').split(',').filter(Boolean);
const widths = opt('width', '1280,1440,1920,2560,3840,390').split(',').map(Number);
const out = resolve(opt('out', join(import.meta.dirname, '..', '..', '.captures')));
mkdirSync(out, { recursive: true });

const HEIGHTS = { 1280: 800, 1440: 900, 1920: 1080, 2560: 1440, 3840: 2160, 390: 844 };

// In the page: every element that scrolls, and the ones nested in another that scrolls too.
function scrollers() {
  const list = [];
  for (const el of document.querySelectorAll('*')) {
    const s = getComputedStyle(el);
    if (!/(auto|scroll)/.test(s.overflowY)) continue;
    if (el.scrollHeight <= el.clientHeight + 1) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    list.push(el);
  }
  const name = (el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`;
  return list.map((el) => ({
    el: name(el),
    gutter: el.offsetWidth - el.clientWidth,
    rect: (({ x, y, width, height }) => ({ x, y, w: width, h: height }))(
      el.getBoundingClientRect(),
    ),
    inside: list.filter((o) => o !== el && o.contains(el)).map(name),
  }));
}

// In the page: what the floating button covers, by what lies under its box.
function orbCover() {
  const btn = document.querySelector('.ask-btn');
  if (!btn) return { orb: null };
  const b = btn.getBoundingClientRect();
  const bars = [];
  for (const el of document.querySelectorAll('*')) {
    if (btn.contains(el)) continue;
    const s = getComputedStyle(el);
    if (!/(auto|scroll)/.test(s.overflowY) || el.offsetWidth - el.clientWidth < 2) continue;
    if (el.scrollHeight <= el.clientHeight + 1) continue;
    const r = el.getBoundingClientRect();
    const bar = {
      l: r.right - (el.offsetWidth - el.clientWidth),
      r: r.right,
      t: r.top,
      b: r.bottom,
    };
    if (b.right > bar.l && b.left < bar.r && b.bottom > bar.t && b.top < bar.b)
      bars.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`);
  }
  // Text and controls: what is under the button's centre and corners and is not the page's ground.
  const over = new Set();
  for (const [fx, fy] of [
    [0.1, 0.5],
    [0.5, 0.5],
    [0.9, 0.5],
    [0.5, 0.1],
    [0.5, 0.9],
  ]) {
    const stack = document.elementsFromPoint(b.left + b.width * fx, b.top + b.height * fy);
    for (const el of stack) {
      if (btn.contains(el) || el === btn) continue;
      if (
        el.matches('button, a[href], input, textarea, summary, .row, li, p, h1, h2, h3, td, th')
      ) {
        over.add(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`);
        break;
      }
    }
  }
  return { orb: { x: b.x, y: b.y, w: b.width, h: b.height }, bars, over: [...over] };
}

// In the page: Hablar's column, the composer and the lanes.
function hablarBoxes() {
  const q = (s) => document.querySelector(s);
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      l: Math.round(r.left),
      r: Math.round(r.right),
      t: Math.round(r.top),
      b: Math.round(r.bottom),
    };
  };
  const lanes = [...document.querySelectorAll('.hb-lanes')].at(-1);
  return {
    head: box(q('.hb-main > .head')),
    strip: box(q('.hb-te, .hb-away')),
    chat: box(q('.hb-chat')),
    lanes: box(lanes),
    lanehead: box(q('.hb-head')),
    composer: box(q('.hb-composer')),
    input: box(q('.hb-input')),
    attach: box(q('.hb-attach')),
    send: box(q('.hb-send')),
    field: box(q('.hb-input textarea')),
  };
}

const CASES = [
  // p1: the orb over a view with a scrolling page and a scroller nested in it
  { id: 'p1-board', scene: 'board', measure: 'orb' },
  { id: 'p1-item', scene: 'item-long', measure: 'orb' },
  { id: 'p1-item-full', scene: 'item-long', full: true, measure: 'orb' },
  { id: 'p1-toca', scene: 'toca', measure: 'orb' },
  { id: 'p1-triage', scene: 'triage', measure: 'orb' },
  // p2: the assistant's page
  { id: 'p2', scene: 'hablar', measure: 'hablar', deskOnly: false },
  // p3: the panel over another view
  { id: 'p3', scene: 'panel', panel: true, measure: 'hablar', deskOnly: true },
  // p4: the Reader
  { id: 'p4', scene: 'item-long', reader: true, measure: 'reader' },
  // p6: the item's bar stays while the pane scrolls
  { id: 'p6', scene: 'item-long', scroll: 900, measure: 'bar', deskOnly: true },
  { id: 'p6-full', scene: 'item-long', full: true, scroll: 900, measure: 'bar', deskOnly: true },
  { id: 'p6-phone', scene: 'item-long', scroll: 900, measure: 'bar', phoneOnly: true },
  // p5: the composer, on the desk, in the panel and on the phone
  { id: 'p5', scene: 'hablar', measure: 'hablar', typed: true },
  { id: 'p5-panel', scene: 'panel', panel: true, measure: 'hablar', typed: true, deskOnly: true },
];

const { child, url } = await startVite();
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'chromium' }).catch((e) => {
  child.kill();
  throw new Error(`no Chromium: ${e.message.split('\n')[0]}`);
});
const rows = [];
try {
  for (const width of widths) {
    const phone = width <= 480;
    for (const c of CASES) {
      if (only.length && !only.some((o) => c.id.startsWith(o))) continue;
      if (c.deskOnly && phone) continue;
      if (c.phoneOnly && !phone) continue;
      if (c.full && phone) continue;
      const ctx = await browser.newContext({
        viewport: { width, height: HEIGHTS[width] ?? 900 },
        deviceScaleFactor: 1,
        ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
      });
      const page = await ctx.newPage();
      try {
        await page.goto(`${url}?scene=${c.scene}${phone ? '&phone=1' : ''}`);
        await page.waitForSelector('.app', { timeout: 15_000 });
        const gotIt = page.getByRole('button', { name: 'Entendido' });
        if (await gotIt.isVisible({ timeout: 800 }).catch(() => false)) await gotIt.click();
        if (c.panel) {
          await page.evaluate(() => window.openPanel());
          await page.waitForSelector('.ap .hb-composer', { timeout: 10_000 });
        }
        if (c.reader) {
          await page.waitForTimeout(600);
          const opened = await page
            .getByRole('button', { name: /Leer .* en el lector|Leer uno a uno/ })
            .first()
            .click({ timeout: 4000 })
            .then(
              () => true,
              () => false,
            );
          // The file with the caption (walk.gif) is the one the reader shows.
          if (opened) {
            await page.waitForSelector('.rd-dialog', { timeout: 4000 }).catch(() => {});
            await page
              .locator('.rd-file', { hasText: 'walk.gif' })
              .click({ timeout: 2000 })
              .catch(() => {});
          }
          if (!opened) rows.push({ case: c.id, width, note: 'reader not opened' });
        }
        if (c.full) {
          await page.locator('.ampliar').click();
          await page.waitForTimeout(900);
        }
        if (c.scroll) {
          await page.evaluate((y) => {
            document.querySelector('.sheet').scrollTop = y;
          }, c.scroll);
          await page.waitForTimeout(400);
        }
        if (c.typed) {
          await page.locator('.hb-composer textarea').fill('Hola, ¿qué hay en este proyecto?');
        }
        await page.waitForTimeout(1400);
        const row = { case: c.id, width };
        row.scrollers = await page.evaluate(scrollers);
        if (c.measure === 'orb') Object.assign(row, await page.evaluate(orbCover));
        if (c.measure === 'bar')
          row.bar = await page.evaluate(() => {
            const bar = document.querySelector('.sheet-bar, .p-ihead');
            const sheet = document.querySelector('.sheet');
            if (!bar || !sheet) return null;
            const b = bar.getBoundingClientRect();
            const s = sheet.getBoundingClientRect();
            return {
              scrollTop: sheet.scrollTop,
              barTop: Math.round(b.top - s.top),
              barH: Math.round(b.height),
            };
          });
        if (c.measure === 'hablar') row.hb = await page.evaluate(hablarBoxes);
        await page.screenshot({ path: join(out, `${c.id}-${tag}-${width}.png`) });
        rows.push(row);
        console.log(JSON.stringify(row));
      } catch (e) {
        console.log(`${c.id} ${width}: ${e.message.split('\n')[0]}`);
      } finally {
        await ctx.close();
      }
    }
  }
} finally {
  await browser.close();
  child.kill();
}
writeFileSync(join(out, `layout-${tag}.json`), JSON.stringify(rows, null, 2));
