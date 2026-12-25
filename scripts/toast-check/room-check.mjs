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
//   node scripts/toast-check/room-check.mjs [--sizes 360x560,...] [--lang es|en]
// The language is the interface's (the fixture's own words stay as they are).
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
// --only base,menu,jump,keyboard,tail,screen: some of the sections (all by default)
const ONLY = new Set(arg('only', 'base,menu,jump,keyboard,tail,screen').split(','));
const KEYBOARD = 290;
const LANG = arg('lang', 'es');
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

// `desk`: a window on a computer, with a mouse (no touch screen, no `phone`).
async function open(
  browser,
  url,
  size,
  { reduced = false, n = 0, scene = 'hablar-sides-room', desk = false, theme = 'light' } = {},
) {
  const context = await browser.newContext({
    viewport: { width: size.w, height: size.h },
    deviceScaleFactor: 1,
    colorScheme: theme,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
    isMobile: !desk,
    hasTouch: !desk,
    locale: LANG,
  });
  await context.addInitScript(fakeViewport);
  await context.addInitScript(roomHelpers);
  await context.addInitScript(() => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.lanes', 'apart');
    localStorage.setItem('otea.homeScreenHint', 'dismissed');
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => fails.push(`page error: ${e.message}`));
  await page.goto(`${url}?scene=${scene}&n=${n}&lang=${LANG}${desk ? '' : '&phone=1'}`);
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

// Installed in every page: what a check asks of the real page, in the page's own coordinates.
function roomHelpers() {
  const seen = () => {
    const h = document.documentElement.style.getPropertyValue('--seen-h');
    const t = document.documentElement.style.getPropertyValue('--seen-top');
    return { top: t ? Number.parseFloat(t) : 0, height: h ? Number.parseFloat(h) : innerHeight };
  };
  window.__room = {
    seen,
    // Where the block over the thread ends: by how it lies on the page, folded or not.
    coverBottom() {
      const chat = document.querySelector('.hb-chat');
      const block = document.querySelector('.hb-top');
      const top = chat.getBoundingClientRect().top;
      if (!block || getComputedStyle(block).position !== 'absolute') return top;
      return top + (block.offsetTop + block.offsetHeight - chat.offsetTop);
    },
    // Whether a tap in the middle of `el` lands on it (or on something inside it).
    hits(el) {
      const r = el.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return at !== null && (el === at || el.contains(at));
    },
    // Whether a box lies wholly inside what is seen of the page (the keyboard covers the rest).
    inside(r) {
      const s = seen();
      return (
        r.top >= s.top - 0.5 &&
        r.bottom <= s.top + s.height + 0.5 &&
        r.left >= -0.5 &&
        r.right <= innerWidth + 0.5
      );
    },
  };
}

const MENU_SIZES = [
  { w: 360, h: 640, name: '360x640' },
  { w: 390, h: 844, name: '390x844' },
  { w: 412, h: 690, name: '412x690' },
];

async function keysUp(page) {
  await page.focus('.hb-composer textarea');
  await page.keyboard.type('hola');
  await page.evaluate((px) => window.__keys(px), KEYBOARD);
  await page.waitForTimeout(600);
}

// The box's one button, and the menu behind it (attach, pick up a topic, jot, the suggestions).
async function menuChecks(browser, url) {
  for (const size of MENU_SIZES) {
    for (const keys of [false, true]) {
      const tag = `${size.name}${keys ? ' keyboard' : ''}`;
      const { context, page } = await open(browser, url, size);
      if (keys) await keysUp(page);
      const rest = await page.evaluate(() => {
        const plus = document.querySelector('.hb-plus').getBoundingClientRect();
        const field = document.querySelector('.hb-composer textarea').getBoundingClientRect();
        return {
          plus: [plus.left, plus.top],
          field: field.width,
          clip: !!document.querySelector('.hb-attach'),
        };
      });
      if (!keys) told.push(`${tag} field ${Math.round(rest.field)} px wide`);
      check(!rest.clip, `${tag}: the clip is still in the box beside the «+»`);
      await page.tap('.hb-plus');
      await page.waitForTimeout(800);
      const menu = await page.evaluate(() => {
        const pop = document.querySelector('.pop.hb-menu');
        if (!pop) return null;
        const plus = document.querySelector('.hb-plus');
        const surf = pop.querySelector('.psurf');
        const rows = [...pop.querySelectorAll('[role="menuitem"]')].map((el) => {
          el.scrollIntoView({ block: 'nearest' });
          const r = el.getBoundingClientRect();
          return { text: el.textContent.trim(), h: r.height, hit: window.__room.hits(el) };
        });
        const box = pop.getBoundingClientRect();
        return {
          rows,
          inside: window.__room.inside(box),
          box: [box.top, box.bottom],
          scrolls: surf.scrollHeight > surf.clientHeight + 1,
          open: plus.getAttribute('aria-expanded'),
          plusAt: [plus.getBoundingClientRect().left, plus.getBoundingClientRect().top],
          keys: document.documentElement.dataset.talkKeys !== undefined,
          focusIn: document.activeElement?.tagName,
          focusInMenu: !!document.activeElement?.closest('.pop'),
          rule: !!pop.querySelector('.prule'),
        };
      });
      check(menu !== null, `${tag}: the «+» opened no menu`);
      if (menu) {
        check(menu.open === 'true', `${tag}: the «+» does not say it is open`);
        check(menu.inside, `${tag}: the menu is not wholly inside the screen (${menu.box})`);
        check(
          menu.rows.length >= 5 && menu.rule,
          `${tag}: the menu has ${menu.rows.length} rows (attach, topic, jot and three suggestions, a line between)`,
        );
        check(
          menu.rows.every((r) => r.h >= 43.5),
          `${tag}: a row is under 44 px (${menu.rows.map((r) => Math.round(r.h))})`,
        );
        check(
          menu.rows.every((r) => r.hit),
          `${tag}: a row does not receive the tap (${menu.rows.filter((r) => !r.hit).map((r) => r.text)})`,
        );
        if (menu.scrolls)
          told.push(`${tag} the menu scrolls (${Math.round(menu.box[1] - menu.box[0])} px)`);
        check(
          Math.abs(menu.plusAt[0] - rest.plus[0]) < 0.6 &&
            Math.abs(menu.plusAt[1] - rest.plus[1]) < 0.6,
          `${tag}: opening the menu moved the box under the finger (${rest.plus} -> ${menu.plusAt})`,
        );
        if (keys)
          check(
            menu.keys && menu.focusIn === 'TEXTAREA',
            `${tag}: opening the menu closed the keyboard or took the focus (${menu.keys}, ${menu.focusIn})`,
          );
        else check(menu.focusInMenu, `${tag}: the menu did not take the focus (${menu.focusIn})`);
      }
      // a suggestion is words put in the box, and the menu goes
      await page.evaluate(() => document.querySelector('.hb-mi-sugg')?.scrollIntoView());
      await page.tap('.hb-mi-sugg');
      await page.waitForTimeout(900);
      const sugg = await page.evaluate(() => ({
        value: document.querySelector('.hb-composer textarea').value,
        gone: !document.querySelector('.pop.hb-menu'),
        expanded: document.querySelector('.hb-plus').getAttribute('aria-expanded'),
      }));
      check(sugg.gone && sugg.expanded === 'false', `${tag}: a suggestion left the menu open`);
      check(sugg.value.length > (keys ? 4 : 0), `${tag}: a suggestion put no words in the box`);
      // attach: the picker opens in the tap itself
      await page.tap('.hb-plus');
      await page.waitForTimeout(800);
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 4000 }).catch(() => null),
        page.tap('.pop.hb-menu [role="menuitem"]'),
      ]);
      check(chooser !== null, `${tag}: the attach row did not open the file picker from the tap`);
      if (chooser) {
        await chooser.setFiles({
          name: 'nota.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('hola'),
        });
        await page.waitForTimeout(900);
        const attached = await page.evaluate(() => ({
          drafts: document.querySelectorAll('.hb-drafts li').length,
          gone: !document.querySelector('.pop.hb-menu'),
        }));
        check(attached.drafts === 1, `${tag}: the file picked is not in the box`);
        check(attached.gone, `${tag}: the menu stayed open after attaching`);
      }
      // Escape and a tap outside close it
      for (const how of ['Escape', 'outside']) {
        await page.tap('.hb-plus');
        await page.waitForTimeout(700);
        if (how === 'Escape') await page.keyboard.press('Escape');
        else {
          // beside the menu, under the block over the thread
          const y = await page.evaluate(() => window.__room.coverBottom() + 30);
          await page.touchscreen.tap(5, y);
        }
        await page.waitForTimeout(800);
        const closed = await page.evaluate(() => !document.querySelector('.pop.hb-menu'));
        check(closed, `${tag}: ${how} did not close the menu`);
      }
      await context.close();
    }
  }
}

// A jump to a turn, a link or a question ends with the target wholly under the block over the
// thread, with a little air (or as far as the thread goes, at its foot).
async function jumpChecks(browser, url) {
  for (const size of MENU_SIZES) {
    const tag = `${size.name} jump`;
    const { context, page } = await open(browser, url, size, { n: 40, reduced: true });
    const landed = (id) =>
      page.evaluate((target) => {
        const el = document.getElementById(target);
        const chat = document.querySelector('.hb-chat');
        if (!el) return null;
        return {
          top: el.getBoundingClientRect().top,
          cover: window.__room.coverBottom(),
          atEnd: chat.scrollTop >= chat.scrollHeight - chat.clientHeight - 1,
        };
      }, id);
    const verdict = (what, got) => {
      check(got !== null, `${tag}: ${what} is not on the page`);
      if (!got) return;
      check(
        got.top >= got.cover - 0.5,
        `${tag}: ${what} lands under the block (${got.top} < ${got.cover})`,
      );
      check(
        got.atEnd || Math.abs(got.top - got.cover - 16) < 3,
        `${tag}: ${what} lands ${Math.round(got.top - got.cover)} px under the block, not 16`,
      );
    };
    // from «Te toca ahora»: a question of the assistant's, in an older turn (goTo: the one jump an
    // item's backlink, a search hit and the topics' turns take too)
    const rowOf = (text) =>
      page.evaluate((what) => {
        const row = [...document.querySelectorAll('.hb-te-row')].find((r) =>
          r.textContent.includes(what),
        );
        row?.click();
        return !!row;
      }, text);
    await page.tap('.hb-te-head');
    await page.waitForTimeout(600);
    check(await rowOf('¿Sigo con'), `${tag}: the pill has no row for the older turn`);
    await page.waitForTimeout(2000);
    verdict('the turn of «Te toca ahora»', await landed('hb-turn-1003'));
    // the same jump after reading downwards (the block has folded away): the turn must still clear
    // it, since the first move up brings it back over the line
    await page.evaluate(() => {
      const chat = document.querySelector('.hb-chat');
      chat.dispatchEvent(new Event('touchmove'));
      for (let i = 0; i < 6; i++) chat.scrollTop += 40;
    });
    await page.waitForTimeout(500);
    await rowOf('¿Sigo con');
    await page.waitForTimeout(2000);
    verdict('the turn of «Te toca ahora», read with the top folded', await landed('hb-turn-1003'));
    await context.close();
  }
}

// With the keyboard up the strip's rows and an open topic's way out are in sight and take the tap.
async function keyboardChecks(browser, url) {
  for (const size of MENU_SIZES) {
    const tag = `${size.name} keyboard`;
    {
      const { context, page } = await open(browser, url, size);
      await keysUp(page);
      await page.tap('.hb-te-head');
      await page.waitForTimeout(700);
      const rows = await page.evaluate(() => {
        const list = document.querySelector('.hb-te-list');
        if (!list) return null;
        const box = list.getBoundingClientRect();
        const first = [...list.querySelectorAll('.hb-te-row')].slice(0, 3).map((el) => {
          el.scrollIntoView({ block: 'nearest' });
          return window.__room.hits(el);
        });
        return { inside: window.__room.inside(box), box: [box.top, box.bottom], first };
      });
      check(rows !== null, `${tag}: the strip's rows did not open`);
      if (rows) {
        check(rows.inside, `${tag}: the strip's rows are not inside the screen (${rows.box})`);
        check(
          rows.first.length > 0 && rows.first.every(Boolean),
          `${tag}: the strip's rows do not receive the tap (${rows.first})`,
        );
      }
      await context.close();
    }
    {
      // an open topic, read (the top has folded), and then the keyboard comes up
      const { context, page } = await open(browser, url, size, {
        scene: 'hablar-sides-topic-room',
      });
      await page.evaluate(() => {
        document.documentElement.dataset.reading = 'down';
      });
      await page.waitForTimeout(600);
      const folded = await page.evaluate(() => {
        const back = document.querySelector('.tm-barback');
        return back ? window.__room.inside(back.getBoundingClientRect()) : null;
      });
      check(folded === true, `${tag}: a topic folded by reading hides its way out (${folded})`);
      await keysUp(page);
      const out = await page.evaluate(() => {
        const back = document.querySelector('.tm-barback');
        if (!back) return null;
        const r = back.getBoundingClientRect();
        return {
          inside: window.__room.inside(r),
          hit: window.__room.hits(back),
          top: [r.top, r.bottom],
          transform: getComputedStyle(document.querySelector('.hb-top')).transform,
        };
      });
      check(out !== null, `${tag}: the topic has no way out`);
      if (out) {
        check(
          out.inside,
          `${tag}: with the keyboard up the way out of the topic is off the screen (${out.top}, ${out.transform})`,
        );
        check(out.hit, `${tag}: the way out of the topic does not receive the tap`);
      }
      await context.close();
    }
  }
}

// A reply's folded tail opens, on the desk and on a phone, visible and as wide as the reply.
async function tailChecks(browser, url) {
  const sizes = [
    { w: 1366, h: 768, name: '1366x768 desk', desk: true },
    { w: 390, h: 844, name: '390x844' },
    { w: 360, h: 640, name: '360x640' },
  ];
  for (const size of sizes) {
    const { context, page } = await open(browser, url, size, { desk: size.desk === true });
    const toggle = page.locator('.hb-toggle').first();
    await toggle.scrollIntoViewIfNeeded();
    if (size.desk) await toggle.click();
    else await toggle.tap();
    await page.waitForTimeout(900);
    const tail = await page.evaluate(() => {
      const more = document.querySelector('.hb-fold .hb-more');
      if (!more) return null;
      more.scrollIntoView({ block: 'center' });
      const fold = more.closest('.hb-fold').getBoundingClientRect();
      const r = more.getBoundingClientRect();
      return {
        display: getComputedStyle(more).display,
        height: r.height,
        width: r.width,
        fold: fold.width,
        plus: document.querySelectorAll('.hb-plus').length,
        clip: !!document.querySelector('.hb-attach'),
      };
    });
    await page.waitForTimeout(400);
    const seen = await page.evaluate(() => {
      const more = document.querySelector('.hb-fold .hb-more');
      return more ? window.__room.hits(more.querySelector('p, li, .hb-plain, div') ?? more) : false;
    });
    check(tail !== null, `${size.name}: the reply has no tail`);
    if (tail) {
      check(tail.display !== 'none', `${size.name}: a reply's tail is display:${tail.display}`);
      check(
        tail.height > 30,
        `${size.name}: a reply's tail opened ${Math.round(tail.height)} px tall`,
      );
      check(
        Math.abs(tail.width - tail.fold) < 1.5,
        `${size.name}: a reply's tail is ${Math.round(tail.width)} px in a fold of ${Math.round(tail.fold)}`,
      );
      check(seen, `${size.name}: the opened tail is not what is on the page at its place`);
      if (size.desk)
        check(
          tail.plus === 0 && tail.clip,
          `${size.name}: the desk's box changed (${tail.plus} «+», clip ${tail.clip})`,
        );
    }
    await context.close();
  }
}

// What decides the phone's layout is the screen, never the height: a tall phone's page keeps one
// layout as the browser's bar comes and goes, and a window on a computer keeps the desk's.
async function screenChecks(browser, url) {
  const layout = (page) =>
    page.evaluate(() => ({
      plus: document.querySelectorAll('.hb-plus').length,
      clip: !!document.querySelector('.hb-attach'),
      top: getComputedStyle(document.querySelector('.hb-top')).position,
      topbar: Math.round(
        document.querySelector('.app > .topbar')?.getBoundingClientRect().height ?? 0,
      ),
    }));
  const seen = [];
  for (const h of [915, 940, 980, 1040]) {
    const { context, page } = await open(browser, url, { w: 412, h, name: `412x${h}` });
    seen.push(JSON.stringify(await layout(page)));
    await context.close();
  }
  check(
    new Set(seen).size === 1 && JSON.parse(seen[0]).plus === 1,
    `the phone's layout changes with the page's height (${seen.join(' | ')})`,
  );
  const { context, page } = await open(
    browser,
    url,
    { w: 600, h: 800, name: '600x800 mouse' },
    { desk: true },
  );
  const mouse = await layout(page);
  check(
    mouse.plus === 0 && mouse.clip && mouse.top !== 'absolute',
    `a small window with a mouse changed (${JSON.stringify(mouse)})`,
  );
  await context.close();
}

const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const browser = await chromium.launch({ headless: true });
try {
  for (const size of ONLY.has('base') ? SIZES : []) {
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
      for (const sel of ['.hb-plus', '.hb-send', '.hb-tabs button', '.hb-te-head', '.sd-switch']) {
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
  if (ONLY.has('base')) {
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
  if (ONLY.has('menu')) await menuChecks(browser, url);
  if (ONLY.has('jump')) await jumpChecks(browser, url);
  if (ONLY.has('keyboard')) await keyboardChecks(browser, url);
  if (ONLY.has('tail')) await tailChecks(browser, url);
  if (ONLY.has('screen')) await screenChecks(browser, url);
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
