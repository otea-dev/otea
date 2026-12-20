// The room a phone's page leaves for what it is for (L7): for each page height a browser or an installed
// app really has, how much the conversation's thread (and, in the other views, the list or the text)
// keeps once the bars, the head, the strip and the box are laid, with the keyboard open and at 130 %
// text. Over the harness's fixture project (scenes.ts, the `-room` scenes: two questions, six
// reviews, three steps and the assistant at work), headless, the product's own CSS.
//
//   node scripts/toast-check/room.mjs measure <out.json> [--views talk,topic,temas,toca,board,item,triage]
//        [--sizes 360x560,360x640,390x664,412x730,412x690,390x844,412x915] [--text 1,1.3] [--kb 0,1]
//   node scripts/toast-check/room.mjs shots <outDir> <tag> [same options] [--themes light,dark]
//        [--looks apart,together]
//
// The keyboard is a stand-in for the visual viewport (what Chrome on Android and Safari do: the page
// keeps its height and the part seen shrinks by about 290 px); 130 % text scales every font size and
// line height in px of the product's sheets by 1.3 (what a phone's text size does), nothing else.
// Starts its own Vite dev server on a free port and stops it by its process id.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const [mode = 'measure', outArg = '.', ...rest] = process.argv.slice(2);
const tag = mode === 'shots' ? (rest.shift() ?? 'v') : '';
const opt = (name, fallback) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : fallback;
};
const list = (name, fallback) => opt(name, fallback).split(',').filter(Boolean);
const KEYBOARD = 290;

const VIEWS = {
  talk: { scene: 'hablar-sides-room', wait: '.hb-turn' },
  topic: { scene: 'hablar-sides-topic-room', wait: '.hb-turn' },
  temas: { scene: 'hablar-sides-room', wait: '.hb-turn', tab: 'out' },
  toca: { scene: 'toca-room', wait: '.view' },
  board: { scene: 'board-room', wait: '.view' },
  item: { scene: 'item-room', wait: '.sheet' },
  triage: { scene: 'triage-room', wait: '.view' },
};
const views = list('views', 'talk,topic,temas,toca,board,item,triage');
const sizes = list('sizes', '360x560,360x640,390x664,412x730,412x690,390x844,412x915').map((s) => {
  const [w, h] = s.split('x').map(Number);
  return { w, h, name: s };
});
const texts = list('text', '1,1.3').map(Number);
const kbs = list('kb', '0,1').map(Number);
const themes = list('themes', 'light');
const looks = list('looks', 'apart');
// --motion full: the page with its motion (default: reduced, so a picture is of a settled page);
// --read: a long thread read downwards by a finger (the top has folded); --strip / --menu: the strip
// of what waits, or the menu behind the box's «+», opened; --file: a file attached (the box carries
// it); --tail: the first reply's folded tail, opened. A size wider than 720 px is a window on a
// computer, with a mouse (the desk).
const motion = opt('motion', 'reduce');
const read = rest.includes('--read');
// --jpeg --dpr 1: small pictures, for a page that holds many of them
const jpeg = rest.includes('--jpeg');
const state = {
  strip: rest.includes('--strip'),
  menu: rest.includes('--menu'),
  file: rest.includes('--file'),
  tail: rest.includes('--tail'),
};

// Every font size and line height in px of the product's sheets, times `k` (a phone's text size
// scales the text and nothing else: the boxes with a height of their own stay).
function scaleText(k) {
  const times = (css) =>
    css
      .replace(/(font-size:\s*)([\d.]+)px/g, (_, a, n) => `${a}${(n * k).toFixed(2)}px`)
      .replace(/(line-height:\s*)([\d.]+)px/g, (_, a, n) => `${a}${(n * k).toFixed(2)}px`)
      .replace(
        /(\bfont:\s*)([^;}{]*)/g,
        (_, a, v) => a + v.replace(/([\d.]+)px/g, (__, n) => `${(n * k).toFixed(2)}px`),
      )
      .replace(/(--[a-z-]*size:\s*)([\d.]+)px/g, (_, a, n) => `${a}${(n * k).toFixed(2)}px`);
  for (const style of document.querySelectorAll('style')) {
    const css = style.textContent ?? '';
    if (/font|size/.test(css)) style.textContent = times(css);
  }
}

// The fake visual viewport: the page keeps its height, what is seen shrinks (above-keyboard.ts).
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

// What each thing takes, in px, and what is left; one function, because it runs in the page.
function measure([talks, view]) {
  return talks ? measureTalk() : measureScroll(view);

  function take(sel) {
    const el = document.querySelector(sel);
    if (!el) return 0;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return 0;
    const r = el.getBoundingClientRect();
    return Math.round(r.height);
  }

  function measureTalk() {
    const root = document.documentElement;
    const H = window.innerHeight;
    const seen = root.style.getPropertyValue('--seen-h');
    const seenH = seen ? Number.parseFloat(seen) : H;
    const chat = document.querySelector('.hb-chat');
    const piece = {
      topbar: take('.app > .topbar'),
      title: take('.hb-top > .head'),
      tabs: take('.hb-tabs'),
      strip: take('.hb-te') + take('.hb-away'),
      lanes: take('.hb-top > .hb-head'),
      suggs: take('.hb-suggs'),
      topicChip: take('.tm-chips'),
      box: take('.hb-input'),
      composer: take('.hb-composer'),
      tabbar: take('.tabbar'),
    };
    // What of the thread is in sight: its box, less the room it leaves under a block that lies over it.
    const thread = chat
      ? Math.round(
          chat.getBoundingClientRect().height -
            Number.parseFloat(getComputedStyle(chat).paddingTop),
        )
      : 0;
    const first = chat?.querySelector('.hb-turn');
    const status = take('.hb-status');
    return {
      H,
      seenH: Math.round(seenH),
      ...piece,
      statusLine: status,
      thread,
      share: Number((thread / H).toFixed(3)),
      shareSeen: Number((thread / seenH).toFixed(3)),
      // What the thread could keep when only the box and one line of the state stand over the seen part.
      best: Math.round(seenH - piece.box - 16 - 28),
      noFirst: first === null,
    };
  }

  // A scrolling view: the bars that stay (top, bottom, anything pinned) and what the first screen keeps
  // under the head of the page, up to the first row of what the page is about.
  function measureScroll(view) {
    const H = window.innerHeight;
    const bars = { topbar: take('.app > .topbar'), tabbar: take('.tabbar') };
    const pinned = [];
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('.layer, .tabbar, .topbar, .dotbar')) continue;
      const style = getComputedStyle(el);
      if (style.position !== 'fixed' && style.position !== 'sticky') continue;
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.height < 8 || r.height > H * 0.8 || r.bottom < 0 || r.top > H) continue;
      pinned.push({ cls: String(el.className).slice(0, 40), h: Math.round(r.height), top: r.top });
    }
    const box = document.querySelector(view.box);
    const first = [...document.querySelectorAll(view.first)].find((el) => {
      const r = el.getBoundingClientRect();
      return r.height > 0 && r.width > 0;
    });
    const top = first ? Math.round(first.getBoundingClientRect().top) : null;
    const boxTop = box ? Math.round(box.getBoundingClientRect().top) : 0;
    const pin = pinned.reduce((sum, p) => sum + p.h, 0);
    const room = Math.round(H - bars.topbar - bars.tabbar - pin);
    const dock = pinned.filter((p) => p.top > H / 2).reduce((sum, p) => sum + p.h, 0);
    const left = top === null ? null : Math.max(0, Math.round(H - bars.tabbar - dock - top));
    return {
      H,
      ...bars,
      pinned,
      head: top === null ? null : top - boxTop,
      room,
      left,
      share: left === null ? null : Number((left / H).toFixed(3)),
      shareRoom: Number((room / H).toFixed(3)),
    };
  }
}

// `first`: where what the page is about begins (the first section or row, the route, the card).
const SCROLL = {
  toca: { box: '.view', first: '.view .band, .view .rl' },
  board: { box: '.view', first: '.view .band, .view .rl' },
  item: { box: '.sheet', first: '.sheet .route-wrap' },
  triage: { box: '.view', first: '.tcard' },
  temas: { box: '.hb-main', first: '.hb-side li' },
};

async function open(browser, url, view, size, k, kb, theme, look) {
  const desk = size.w > 720;
  const context = await browser.newContext({
    viewport: { width: size.w, height: size.h },
    deviceScaleFactor: mode === 'shots' ? Number(opt('dpr', '2')) : 1,
    colorScheme: theme,
    reducedMotion: motion === 'full' ? 'no-preference' : 'reduce',
    isMobile: !desk,
    hasTouch: !desk,
    locale: 'es',
  });
  await context.addInitScript(fakeViewport);
  await context.addInitScript((choice) => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.lanes', choice);
    localStorage.setItem('otea.homeScreenHint', 'dismissed');
  }, look);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  const spec = VIEWS[view];
  await page.goto(`${url}?scene=${spec.scene}&n=${read ? 40 : 0}${desk ? '' : '&phone=1'}`);
  await page.waitForSelector(spec.wait, { timeout: 15000 }).catch(() => undefined);
  if (k !== 1) await page.evaluate(scaleText, k);
  if (spec.tab === 'out') await page.click('#hb-tab-out').catch(() => undefined);
  await page.waitForTimeout(1800);
  if (read) {
    // The thread read downwards by a finger: put a little up (the page's own move), then down by the
    // person's (a touch, then the scroll).
    await page.evaluate(async () => {
      const chat = document.querySelector('.hb-chat');
      chat.scrollTop = chat.scrollHeight / 2;
      await new Promise((r) => setTimeout(r, 300));
      chat.dispatchEvent(new Event('touchmove'));
      for (let i = 0; i < 6; i++) {
        chat.scrollTop += 24;
        await new Promise((r) => setTimeout(r, 30));
      }
    });
    await page.waitForTimeout(900);
  }
  if (state.strip) await page.click('.hb-te-head').catch(() => undefined);
  if (state.tail) {
    await page.click('.hb-toggle').catch(() => undefined);
    await page.waitForTimeout(700);
    await page
      .evaluate(() => document.querySelector('.hb-fold')?.scrollIntoView({ block: 'center' }))
      .catch(() => undefined);
  }
  if (state.strip || state.tail) await page.waitForTimeout(500);
  if (kb) {
    await page.focus('.hb-composer textarea').catch(() => undefined);
    await page.evaluate((px) => window.__keys(px), KEYBOARD);
    await page.waitForTimeout(500);
  }
  // A file the box carries (picked through the «+» and its first row, as a person does).
  if (state.file) {
    const plus = await page.$('.hb-plus');
    if (plus) {
      await page.click('.hb-plus');
      await page.waitForTimeout(700);
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.click('.pop.hb-menu [role="menuitem"]'),
      ]);
      await chooser.setFiles({
        name: 'captura-del-botón.png',
        mimeType: 'image/png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64',
        ),
      });
    } else {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.click('.hb-attach'),
      ]);
      await chooser.setFiles({
        name: 'captura-del-botón.png',
        mimeType: 'image/png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64',
        ),
      });
    }
    await page.waitForTimeout(900);
  }
  // The menu behind the «+», open (with the keyboard up, when there is one).
  if (state.menu) {
    await page.click('.hb-plus').catch(() => undefined);
    await page.waitForTimeout(800);
  }
  return { context, page };
}

const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const browser = await chromium.launch({ headless: true });
const rows = [];
try {
  for (const view of views) {
    for (const size of sizes) {
      for (const k of texts) {
        for (const kb of kbs) {
          const talking = ['talk', 'topic', 'temas'].includes(view);
          if (kb && !talking) continue;
          if (kb && view === 'temas') continue;
          for (const theme of themes) {
            for (const look of looks) {
              if (look !== looks[0] && !talking) continue;
              const { context, page } = await open(browser, url, view, size, k, kb, theme, look);
              if (mode === 'measure') {
                const got = await page.evaluate(measure, [
                  talking && view !== 'temas',
                  SCROLL[view],
                ]);
                rows.push({ view, size: size.name, text: k, kb, ...got });
              } else {
                const file = join(
                  resolve(outArg),
                  `${tag}-${view}-${size.name}${k !== 1 ? '-t130' : ''}${kb ? '-kb' : ''}${read ? '-read' : ''}${state.strip ? '-strip' : ''}${state.tail ? '-tail' : ''}${state.file ? '-file' : ''}${state.menu ? '-menu' : ''}-${theme}${talking ? `-${look}` : ''}.${jpeg ? 'jpg' : 'png'}`,
                );
                mkdirSync(dirname(file), { recursive: true });
                await page.screenshot(
                  jpeg ? { path: file, type: 'jpeg', quality: 74 } : { path: file },
                );
                console.log(file);
              }
              await context.close();
            }
          }
        }
      }
    }
  }
} finally {
  await browser.close();
  child.kill();
}
if (mode === 'measure') {
  mkdirSync(dirname(resolve(outArg)), { recursive: true });
  writeFileSync(resolve(outArg), JSON.stringify(rows, null, 1));
  console.log(`wrote ${rows.length} rows to ${resolve(outArg)}`);
}
