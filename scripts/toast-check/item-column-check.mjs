// Where the item's page stands on a wide window, on the real page, measured by its boxes: from 1300
// px the column, the bar over it, the decision buttons and the line of what was seen share their two
// edges, the column is no wider than 1100 px and stands in the middle of the sheet, beside the list
// and in Ampliar; the title has the column's width. Under 1300 px and on the phone the page is as it
// was. A double click on the divider gives the list its default over a dragged width.
// One width: over reviews with every kind of evidence and text (folds closed, then open with every
// part viewed in place), from 1024 to 2560 beside the list and in Ampliar, every block and evidence
// frame spans the box that holds it, edge to edge within 1 px, and the title breaks only at the edge.
// One line per check, the boxes only when one fails.
//   node scripts/toast-check/item-column-check.mjs [a folder for captures]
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
const near = (a, b) => Math.abs(a - b) <= 2;

const open = async (width, stored, scene = 'item-v2-ready') => {
  const phone = width < 500;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 1000 },
    locale: 'es',
    reducedMotion: 'reduce',
    hasTouch: phone,
    isMobile: phone,
  });
  await context.addInitScript((listw) => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.language', 'es');
    if (listw) localStorage.setItem('otea.listWidth', listw);
  }, stored);
  const page = await context.newPage();
  // a review with files not opened yet and nothing that holds the approval back, so the decision
  // bar draws the line of what was seen
  await page.goto(`${url}?scene=${scene}&off=1${phone ? '&phone=1' : ''}`);
  await page.waitForSelector('.sheet .headline, .p-item, .p-ihead', { timeout: 20000 });
  await page.waitForTimeout(1200);
  return { page, context };
};

// Every edge as the reader sees it: a box without its padding.
const boxes = (page) =>
  page.evaluate(() => {
    const inner = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return {
        left: r.left + Number.parseFloat(s.paddingLeft),
        right: r.right - Number.parseFloat(s.paddingRight),
      };
    };
    const q = (s) => document.querySelector(s);
    const sheet = q('.sheet');
    const at = sheet.getBoundingClientRect();
    const column = inner(q('.d-grid.iv2'));
    const pair = q('.d-decide .iv2-bar-btns')?.getBoundingClientRect();
    const seen = q('.d-decide :is(.iv2-b-segs, .iv2-b-bar)')?.getBoundingClientRect();
    return {
      sheet: { left: at.left, right: at.left + sheet.clientWidth },
      column,
      bar: inner(q('.sheet-bar')),
      crumb: q('.sheet-bar > .crumb').getBoundingClientRect().left,
      close: q('.sheet-bar .closeb').getBoundingClientRect().right,
      decision: inner(q('.d-decide .iv2-bar-in')),
      seen: seen ? { left: seen.left, right: seen.right } : null,
      pair: pair ? { left: pair.left, right: pair.right } : null,
      title: q('.sheet .headline').getBoundingClientRect().width,
      list: Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--listw'),
      ),
    };
  });

// The boxes that do not span the one that holds them. A stack (a block, a column) holds boxes of its
// own width; a grid's row ends on both edges together; a row of buttons and words is as wide as its
// words. An answer in the notes may keep its indent at the left, never at the right.
const offenders = (page) =>
  page.evaluate(() => {
    const column = document.querySelector('.d-grid.iv2');
    const out = [];
    const name = (el) =>
      `${el.tagName.toLowerCase()}${[...el.classList].map((c) => `.${c}`).join('')}`;
    const edges = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const px = (p) => Number.parseFloat(s[p]) || 0;
      return {
        left: r.left + px('paddingLeft') + px('borderLeftWidth'),
        right: r.right - px('paddingRight') - px('borderRightWidth'),
      };
    };
    const shown = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && s.visibility !== 'hidden';
    };
    const inFlow = (s) => s.position !== 'absolute' && s.position !== 'fixed';
    // A box, as against a control, a word or a picture.
    const isBox = (el, s) =>
      /^(block|flow-root|grid|flex|table|list-item)$/.test(s.display) &&
      !/^(BUTTON|INPUT|SELECT|TEXTAREA|LABEL|IMG|VIDEO|AUDIO|svg|SUMMARY)$/.test(el.tagName) &&
      s.float === 'none';
    const kids = (el) =>
      [...el.children].flatMap((c) => {
        const s = getComputedStyle(c);
        if (s.display === 'contents') return kids(c);
        return shown(c) && inFlow(s) ? [[c, s]] : [];
      });
    // a grid of words (a label and its value, a line of history) is a one-line row
    const labelRow = (all) => all.every(([el]) => /^(SPAN|I|B|SMALL|DT|DD)$/.test(el.tagName));
    const check = (parent, path) => {
      // inside a picture's stage the picture is centred: the frame is what is held to the edges
      if (parent.matches('.ev-stage, .dl-room, button')) return;
      const ps = getComputedStyle(parent);
      // what scrolls sideways (a table, code) may be wider than its frame
      if (/auto|scroll/.test(ps.overflowX) && parent.scrollWidth > parent.clientWidth + 1) return;
      const at = edges(parent);
      const all = kids(parent);
      const columnFlex = ps.display.endsWith('flex') && ps.flexDirection === 'column';
      const stack = /^(block|flow-root|list-item)$/.test(ps.display) || columnFlex;
      const rows = new Map();
      const oneLine = labelRow(all) || parent.matches('.bstrip.note, .dlist, .rd');
      for (const [el, s] of all) {
        const r = el.getBoundingClientRect();
        const miss = (dl, dr) => {
          if (Math.abs(dl) > 1 || Math.abs(dr) > 1)
            out.push(`${path} > ${name(el)} ${Math.round(dl)}/${Math.round(dr)}`);
        };
        if (isBox(el, s)) {
          if (
            (ps.display.endsWith('grid') ||
              parent.matches('ul.evidence, .iv2-thumbs, .bi-rounds')) &&
            !oneLine
          ) {
            const key = Math.round(r.top);
            const row = rows.get(key) ?? { left: r.left, right: r.right, el };
            row.left = Math.min(row.left, r.left);
            row.right = Math.max(row.right, r.right);
            rows.set(key, row);
          } else if (stack && !(columnFlex && !/normal|stretch/.test(ps.alignItems))) {
            const indent = el.matches('.nt-msg, .nt-msg *, .bi-rounds, li, ul, ol, dd, blockquote');
            miss(indent ? 0 : r.left - at.left, r.right - at.right);
          }
        }
        check(el, name(el));
      }
      // every row of tiles ends on both edges together
      const list = [...rows.values()];
      list.forEach((row) => {
        const dl = row.left - at.left;
        const dr = row.right - at.right;
        if (Math.abs(dl) > 1 || Math.abs(dr) > 1)
          out.push(`${path} > row of ${name(row.el)} ${Math.round(dl)}/${Math.round(dr)}`);
      });
    };
    check(column, 'column');
    // the title breaks only at the edge: the first word of a next line did not fit on the one before
    const title = document.querySelector('.sheet .headline');
    const range = document.createRange();
    const words = [];
    const walk = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode())
      for (const m of node.data.matchAll(/\S+/g)) {
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        words.push(range.getBoundingClientRect());
      }
    const space = Number.parseFloat(getComputedStyle(title).fontSize) * 0.3;
    for (let i = 1; i < words.length; i++) {
      const [a, b] = [words[i - 1], words[i]];
      if (b.top > a.top + a.height / 2 && a.right + space + b.width < edges(column).right - 2)
        out.push(`title breaks early ${Math.round(edges(column).right - a.right)} px short`);
    }
    return [...new Set(out)];
  });

// every fold open, then every part viewed in place
const unfold = async (page) => {
  await page.evaluate(() => {
    for (const d of document.querySelectorAll('.d-grid.iv2 details')) d.open = true;
  });
  await page.evaluate(() => {
    for (const b of document.querySelectorAll('.iv2-part-act button[aria-expanded="false"]'))
      b.click();
  });
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    for (const d of document.querySelectorAll('.d-grid.iv2 details')) d.open = true;
  });
  await page.waitForTimeout(700);
};

try {
  for (const scene of ['item-v2-wide', 'item-v2-mixed', 'item-v2-small', 'item-v2-pics'])
    for (const width of [1024, 1280, 1500, 1900, 2560]) {
      const { page, context } = await open(width, undefined, scene);
      for (const view of ['side', 'full']) {
        if (view === 'full') {
          await page.locator('.sheet .ampliar').click();
          await page.waitForTimeout(1200);
          await page.evaluate(() => {
            for (const d of document.querySelectorAll('.d-grid.iv2 details')) d.open = false;
          });
        }
        const found = new Set(await offenders(page));
        const what = `one width ${scene.slice(8)} ${width} ${view}`;
        if (shots) await page.screenshot({ path: join(shots, `${scene}-${width}-${view}.png`) });
        await unfold(page);
        for (const o of await offenders(page)) found.add(o);
        say(what, found.size === 0, [...found].slice(0, 14));
        if (shots)
          await page.screenshot({ path: join(shots, `${scene}-${width}-${view}-open.png`) });
      }
      await context.close();
    }

  for (const width of [1300, 1500, 1900, 2048, 2560]) {
    const { page, context } = await open(width);
    for (const view of ['side', 'full']) {
      if (view === 'full') {
        await page.locator('.sheet .ampliar').click();
        await page.waitForTimeout(1200);
      }
      const b = await boxes(page);
      const name = `item column ${width} ${view}`;
      const { column, sheet } = b;
      const wide = column.right - column.left;
      say(
        `${name} shares its edges`,
        [b.bar, b.decision, b.seen].every(
          (e) => e && near(e.left, column.left) && near(e.right, column.right),
        ) &&
          near(b.crumb, column.left) &&
          b.close <= column.right + 2 &&
          b.close >= column.right - 16 &&
          b.pair &&
          near(b.pair.left - column.left, column.right - b.pair.right),
        b,
      );
      say(`${name} no wider than 1100`, wide <= 1102, { wide });
      if (view === 'side') {
        const list = await page.evaluate(() => document.querySelector('.view.narrow').offsetWidth);
        say(`${name} a list over 520 leaves the page its 1100`, list <= 521 || wide >= 1098, {
          list,
          wide,
        });
      }
      say(`${name} is centred`, near(column.left - sheet.left, sheet.right - column.right), b);
      say(`${name} title has the column`, near(b.title, wide), { title: b.title, wide });
      if (shots) await page.screenshot({ path: join(shots, `column-${width}-${view}.png`) });
    }
    await context.close();
  }

  // Under 1300 the page is as it was: 40 px from the sheet's edge, the decision bar on the old column.
  {
    const { page, context } = await open(1266);
    await page.locator('.sheet .ampliar').click();
    await page.waitForTimeout(1200);
    const b = await boxes(page);
    say('item column 1266 as it was', near(b.column.left - b.sheet.left, 40), b);
    await context.close();
  }
  {
    const { page, context } = await open(390);
    const desk = await page.locator('.d-grid.iv2, .sheet-bar').count();
    say('item column phone has its own page', desk === 0, { desk });
    await context.close();
  }

  // A dragged width is kept; a double click on the divider gives the default.
  {
    const { page, context } = await open(2560, '345');
    const dragged = (await boxes(page)).list;
    await page.locator('.divider').dblclick({ position: { x: 4, y: 300 } });
    await page.waitForTimeout(800);
    const home = (await boxes(page)).list;
    say('item column dragged width kept', dragged === 345, { dragged });
    say('item column double click gives the default', home === 640, { home });
    await context.close();
  }
} finally {
  await browser.close();
  child.kill();
}
process.exit(failed ? 1 : 0);
