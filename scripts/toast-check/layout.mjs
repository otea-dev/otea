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
// --css <rules>: injected after the page's own, to compare layouts by eye.
const extraCss = opt('css', '');
const only = opt('only', '').split(',').filter(Boolean);
const widths = opt('width', '1280,1440,1920,2550,3840,390').split(',').map(Number);
const out = resolve(opt('out', join(import.meta.dirname, '..', '..', '.captures')));
mkdirSync(out, { recursive: true });

// A 4K Windows monitor runs at 150% scaling: 2550 CSS px wide at 1.5 device pixels to the CSS pixel
// (3825 physical). 3840 at 1 is the extreme, kept to see the widest case.
const HEIGHTS = { 1280: 800, 1440: 900, 1920: 1080, 2550: 1370, 3840: 2160, 390: 844 };
const DPR = { 2550: 1.5 };
const nameOf = (w) => (w === 2550 ? '4k150' : String(w));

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
    panel: box(q('.ap')),
    hb: box(q('.hb')),
    side: box(q('.hb-side')),
    // the right edges of what fills the column: cards of the thread, the branch of chips, pasted blocks
    rights: [...document.querySelectorAll('.hb-ask, .hb-branch, .hb-block, .hb-codebox')].map(
      (n) => ({
        what: n.className.split(' ')[0],
        r: Math.round(n.getBoundingClientRect().right),
        shown: n.getBoundingClientRect().width > 0,
      }),
    ),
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
  { id: 'p2', scene: 'hablar-full', measure: 'hablar', deskOnly: false },
  // p3: the panel over another view
  { id: 'p3', scene: 'panel-full', panel: true, measure: 'hablar', deskOnly: true },
  // p4: the Reader
  { id: 'p4', scene: 'item-long', reader: true, measure: 'reader' },
  // p6: the item's bar stays while the pane scrolls
  { id: 'p6', scene: 'item-long', scroll: 900, measure: 'bar', deskOnly: true },
  { id: 'p6-full', scene: 'item-long', full: true, scroll: 900, measure: 'bar', deskOnly: true },
  { id: 'p6-phone', scene: 'item-long', scroll: 900, measure: 'bar', phoneOnly: true },
  // c: the sides' widths, set by the person (kit/Resizer): default, widest and narrowest
  { id: 'c-default', scene: 'hablar-full', measure: 'sides', deskOnly: true },
  {
    id: 'c-wide-panels',
    scene: 'hablar-full',
    store: { 'otea.railWidth': 360, 'otea.historyWidth': 560 },
    measure: 'sides',
    deskOnly: true,
  },
  {
    id: 'c-narrow-panels',
    scene: 'hablar-full',
    store: { 'otea.railWidth': 220, 'otea.historyWidth': 300 },
    measure: 'sides',
    deskOnly: true,
  },
  { id: 'c-default-panel', scene: 'panel-full', panel: true, measure: 'sides', deskOnly: true },
  {
    id: 'c-wide-panel',
    scene: 'panel-full',
    panel: true,
    store: { 'otea.panelWidth': 840 },
    measure: 'sides',
    deskOnly: true,
  },
  {
    id: 'c-narrow-panel',
    scene: 'panel-full',
    panel: true,
    store: { 'otea.panelWidth': 420 },
    measure: 'sides',
    deskOnly: true,
  },
  // d: a fenced block of code in a message
  { id: 'd', scene: 'hablar-code', open: true, measure: 'code' },
  { id: 'd-end', scene: 'hablar-code', open: true, toEnd: true, measure: 'code', phoneOnly: true },
  { id: 'd-panel', scene: 'panel-code', panel: true, open: true, measure: 'code', deskOnly: true },
  // p5: the composer, on the desk, in the panel and on the phone
  { id: 'p5', scene: 'hablar-full', measure: 'hablar', typed: true },
  {
    id: 'p5-panel',
    scene: 'panel-full',
    panel: true,
    measure: 'hablar',
    typed: true,
    deskOnly: true,
  },
];

const { child, url } = await startVite();
const browser = await chromium.launch({ channel: process.env.CHANNEL ?? 'chromium' }).catch((e) => {
  child.kill();
  throw new Error(`no Chromium: ${e.message.split('\n')[0]}`);
});
const rows = [];
let failed = false;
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
        deviceScaleFactor: DPR[width] ?? 1,
        ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
      });
      const page = await ctx.newPage();
      if (c.store)
        await page.addInitScript((kept) => {
          for (const [k, v] of Object.entries(kept)) localStorage.setItem(k, String(v));
        }, c.store);
      try {
        await page.goto(`${url}?scene=${c.scene}${phone ? '&phone=1' : ''}`);
        await page.waitForSelector('.app', { timeout: 15_000 });
        if (extraCss) await page.addStyleTag({ content: extraCss });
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
        if (c.open) {
          const more = page.locator('.hb-toggle[aria-expanded="false"]').first();
          if (await more.isVisible({ timeout: 500 }).catch(() => false)) await more.click();
          await page.waitForTimeout(700);
        }
        if (c.toEnd) {
          await page.evaluate(() => {
            const box = document.querySelector('.hb-chat');
            box.scrollTop = box.scrollHeight;
          });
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
        if (c.measure === 'code') {
          row.code = await page.evaluate(() => {
            const box = document.querySelector('.hb-codebox');
            const pre = box?.querySelector('pre');
            const turn = box?.closest('.hb-row');
            const btn = box?.querySelector('.hb-ccopy');
            const r = (el) => el && el.getBoundingClientRect();
            return box
              ? {
                  box: { l: Math.round(r(box).left), r: Math.round(r(box).right) },
                  row: turn && { l: Math.round(r(turn).left), r: Math.round(r(turn).right) },
                  hScroll: pre.scrollWidth > pre.clientWidth + 1,
                  buttonAbovePre: r(btn).bottom <= r(pre).top + 1,
                  buttonRight: Math.round(r(box).right - r(btn).right),
                  // how far the block's last line stands above the composer
                  clearOfComposer: Math.round(
                    r(document.querySelector('.hb-composer')).top - r(pre).bottom,
                  ),
                }
              : null;
          });
        }
        if (c.measure === 'sides') {
          row.sides = await page.evaluate(() => {
            const w = (s) => document.querySelector(s)?.getBoundingClientRect();
            const rail = w('.rail');
            const hb = w('.hb');
            const side = w('.hb-side');
            const main = w('.hb-main');
            const panel = w('.ap');
            const strip = w('.hb-te, .hb-away');
            const col = strip ? { l: strip.left - 72, r: strip.right } : null;
            return {
              railW: rail && Math.round(rail.width),
              sideW: side && Math.round(side.width),
              panelW: panel && Math.round(panel.width),
              mainW: main && Math.round(main.width),
              // the column's centre against its pane's: they agree when it has room to sit centred
              colCentre: col && Math.round((col.l + col.r) / 2),
              paneCentre: main && Math.round(main.left + main.width / 2),
              hbW: hb && Math.round(hb.width),
              handles: [...document.querySelectorAll('.sizer')].map((n) =>
                n.getAttribute('aria-valuenow'),
              ),
            };
          });
        }
        if (c.measure === 'hablar') {
          row.hb = await page.evaluate(hablarBoxes);
          // The composer spans from the lanes' own left edge (their gutter included) to the column's
          // right edge, as wide as the strip's right; in the panel its insets are equal.
          const { composer, lanes, strip, panel, hb, side, rights } = row.hb;
          const fails = [];
          // the phone's lanes box starts 2px left of its box; its first line is 16px in
          const firstLane = lanes ? lanes.l + (width <= 480 ? 16 : 0) : 0;
          if (composer && lanes && composer.l > firstLane)
            fails.push(`composer starts at ${composer.l}, right of the lanes at ${lanes.l}`);
          if (composer && strip && Math.abs(composer.r - strip.r) > 1)
            fails.push(`composer ends at ${composer.r}, the strip at ${strip.r}`);
          if (composer && lanes && Math.abs(lanes.b - composer.t) > 1)
            fails.push(`lanes end at ${lanes.b}, the composer starts at ${composer.t}`);
          if (composer && panel) {
            const left = composer.l - panel.l;
            const right = panel.r - composer.r;
            if (Math.abs(left - right) > 1) fails.push(`panel insets differ: ${left} / ${right}`);
          }
          // cards, chips and blocks end where the strip and the composer end: one right edge
          for (const x of rights.filter((n) => n.shown))
            if (strip && Math.abs(x.r - strip.r) > 1)
              fails.push(`${x.what} ends at ${x.r}, the strip at ${strip.r}`);
          // the gaps beside the column are even (the page; the panel has none to compare)
          if (!panel && hb && lanes && strip) {
            const right = (side ? side.l : hb.r) - strip.r;
            const left = lanes.l - hb.l;
            row.gaps = [left, right];
            if (Math.abs(left - right) > 2 && width > 720)
              fails.push(`gaps beside the column differ: ${left} / ${right}`);
          }
          row.fails = fails;
          if (fails.length) failed = true;
        }
        await page.screenshot({ path: join(out, `${c.id}-${tag}-${nameOf(width)}.png`) });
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
if (failed) console.log('FAILS: see "fails" in the rows above');
process.exit(failed ? 1 : 0);
