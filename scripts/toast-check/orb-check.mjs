// What the assistant's floating button keeps, on the desk's real shell and CSS over the harness's fixture
// data: it gives way by itself, so nobody moves it.
//   rest     at rest (the page at the top, in the middle and at the foot, the person still), the whole button
//            covers no button, link, input or line of text of the pane under it: measured from the
//            elements' own boxes, not from the lattice the page's script samples
//   reading  while the person scrolls down it is its mark alone (36 px at least 32) and shows its state, and
//            it is whole again a moment after they stop, and at once with a step up
//   dock     where the decision stands at the sheet's foot, the button is above it with a clear margin
//   hold     with an answer of the assistant's waiting it never steps back
//   less     with reduced motion nothing travels: the button's position is never between two places
//   node scripts/toast-check/orb-check.mjs [--only toca,board] [--size 1366x768] [--out <dir>]
// Exit code 1 when a check fails. Starts its own Vite dev server and stops it by its process id.
import { mkdirSync, writeFileSync } from 'node:fs';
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
const sizesWanted = opt('size', '1100x720,1366x768,1920x1080').split(',');
const out = resolve(opt('out', join(tmpdir(), 'otea-orb-check')));
mkdirSync(out, { recursive: true });

// The places the button stands over: Te toca, a board's list, an item's page (long: the review's moves
// leave the window and the decision is kept at the sheet's foot), and Asistente, where the page is the
// conversation and the button is not drawn.
const SCENES = [
  { id: 'toca', scene: 'toca' },
  { id: 'board', scene: 'board' },
  { id: 'item', scene: 'item-long' },
  { id: 'asistente', scene: 'hablar' },
];

let failed = 0;
const say = (ok, what, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${extra ? ` ${extra}` : ''}`);
};

// In the page: what the whole button lies over, from the boxes of the page's own elements. A control,
// a field, a line of text counts when it is painted (not clipped away, not under something else's
// scroll) where the button's box is.
function overlaps() {
  const btn = document.querySelector('.ask-btn');
  if (!btn) return { none: true };
  const b = btn.getBoundingClientRect();
  const hits = [];
  const rowEnds = [];
  const name = (el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`;
  const meet = (r) => ({
    left: Math.max(r.left, b.left),
    top: Math.max(r.top, b.top),
    right: Math.min(r.right, b.right),
    bottom: Math.min(r.bottom, b.bottom),
  });
  const real = (m) => m.right - m.left > 1 && m.bottom - m.top > 1;
  const painted = (el, m) => {
    // the middle of what they share: is the element painted there?
    const stack = document.elementsFromPoint((m.left + m.right) / 2, (m.top + m.bottom) / 2);
    return stack.some((s) => s === el || el.contains(s));
  };
  const controls =
    'button, a[href], input, textarea, select, summary, [role="button"], [role="link"]';
  for (const el of document.querySelectorAll(controls)) {
    if (btn.contains(el) || btn.closest('.ask-btn') === el) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const m = meet(r);
    if (!real(m) || !painted(el, m)) continue;
    const what = `control ${name(el)} "${(el.textContent || '').trim().slice(0, 24)}"`;
    // A row that is one link and spreads over the page's width: where the page fills the width there is
    // no spot that is not over some row, so the button may lie over a row's empty end (it is said, not
    // failed); its text, a small button or a field of it never.
    if (r.width * r.height > 20000 && !el.matches('input, textarea, select')) rowEnds.push(what);
    else hits.push(what);
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.textContent || '').trim();
    const el = node.parentElement;
    if (!text || !el || btn.contains(el) || el.closest('script, style, [hidden], svg')) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none') continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.width === 0 || r.height === 0) continue;
      const m = meet(r);
      if (real(m) && painted(el, m)) {
        hits.push(`text ${name(el)} "${text.slice(0, 24)}"`);
        break;
      }
    }
  }
  return {
    box: {
      l: Math.round(b.left),
      t: Math.round(b.top),
      w: Math.round(b.width),
      h: Math.round(b.height),
    },
    hits: [...new Set(hits)],
    rowEnds: [...new Set(rowEnds)],
  };
}

// In the page: where the button stands and what it says.
function stand() {
  const btn = document.querySelector('.ask-btn');
  if (!btn) return null;
  const b = btn.getBoundingClientRect();
  const decide = document.querySelector('.d-decide .decide')?.getBoundingClientRect();
  return {
    l: b.left,
    t: b.top,
    w: b.width,
    h: b.height,
    small: btn.hasAttribute('data-small'),
    // the mark alone because the whole button has no free spot on this page, whether they read or not
    tucked: btn.hasAttribute('data-tucked'),
    light: btn.getAttribute('data-light'),
    connect: btn.hasAttribute('data-connect'),
    decideTop: decide ? decide.top : null,
    opacity: Number(getComputedStyle(btn).opacity),
  };
}

const pane = (page) =>
  page.evaluate(() => {
    const sheet = document.querySelector('.sheet');
    const view = [...document.querySelectorAll('.view')].find(
      (v) => v.scrollHeight > v.clientHeight,
    );
    const el = sheet && sheet.scrollHeight > sheet.clientHeight ? sheet : (view ?? sheet);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.left + r.width / 2),
      y: Math.round(r.top + r.height / 2),
      room: el.scrollHeight - el.clientHeight,
    };
  });

const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const browser = await chromium.launch({ headless: true });

async function open(scene, w, h, { reduce = false, query = '' } = {}) {
  const context = await browser.newContext({
    viewport: { width: w, height: h },
    colorScheme: 'light',
    locale: 'es',
    reducedMotion: reduce ? 'reduce' : 'no-preference',
  });
  await context.addInitScript(() => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.lanes', 'apart');
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${url}?scene=${scene}&off=1${query}`);
  await page.waitForSelector('.app', { timeout: 15000 });
  await page.waitForTimeout(1800);
  return { context, page, errors };
}

try {
  for (const size of sizesWanted) {
    const [w, h] = size.split('x').map(Number);
    for (const s of SCENES) {
      if (only.length && !only.includes(s.id)) continue;
      const tag = `${s.id}@${w}`;
      const { context, page, errors } = await open(s.scene, w, h);
      const there = await page.evaluate(() => document.querySelector('.ask-btn') !== null);
      if (s.id === 'asistente') {
        say(!there, `${tag} no button on the conversation's own page`);
        await context.close();
        continue;
      }
      say(there, `${tag} the button is drawn`);
      const box = await pane(page);
      // rest: at the top, in the middle and at the foot of the page, the person still
      const stops = [0, 0.5, 1];
      for (const at of stops) {
        if (box && box.room > 0 && at > 0) {
          await page.mouse.move(box.x, box.y);
          // the wheel in steps, as a hand does it, to the stop
          const total = Math.round(box.room * at);
          for (let sum = 0; sum < total; sum += 160)
            await page.mouse.wheel(0, Math.min(160, total - sum));
        }
        await page.waitForTimeout(2200);
        // the pointer out of the button's room, or it stays whole by itself (it is the same: whole)
        const r = await page.evaluate(overlaps);
        say(
          r.hits?.length === 0,
          `${tag} at ${Math.round(at * 100)}% covers nothing`,
          r.hits?.length
            ? `${JSON.stringify(r.box)} over ${r.hits.join(' | ')}`
            : r.rowEnds?.length
              ? `(over the empty end of ${r.rowEnds.length} row link(s) only)`
              : '',
        );
        if (at === 0.5 || at === 1)
          await page.screenshot({ path: join(out, `${tag}-${Math.round(at * 100)}.png`) });
      }
      // reading: down, up, still
      if (box && box.room > 400) {
        await page.mouse.move(box.x, box.y);
        await page.evaluate(() => {
          for (const el of document.querySelectorAll('.sheet, .view')) el.scrollTop = 0;
        });
        await page.waitForTimeout(1500);
        const whole = await page.evaluate(stand);
        for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120);
        await page.waitForTimeout(500);
        const down = await page.evaluate(stand);
        say(down?.small === true, `${tag} shrinks while scrolling down`);
        say(
          down && down.w >= 32 && down.h >= 32 && down.w <= 40,
          `${tag} small is a mark of at least 32 px`,
          down ? `${Math.round(down.w)}x${Math.round(down.h)}` : '',
        );
        say(
          down && down.l + down.w <= w - 16,
          `${tag} small stays inside the window and off the scrollbar`,
        );
        say(down && whole && down.w < whole.w + 1, `${tag} small is not wider than whole`);
        await page.waitForTimeout(1600);
        const still = await page.evaluate(stand);
        say(
          still?.small === false || still?.tucked === true,
          `${tag} whole again after stopping`,
          still?.tucked ? '(the mark: the whole button has no free spot here)' : '',
        );
        for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120);
        await page.waitForTimeout(500);
        say((await page.evaluate(stand))?.small === true, `${tag} small again going down`);
        await page.mouse.wheel(0, -60);
        await page.waitForTimeout(450);
        const up = await page.evaluate(stand);
        say(up?.small === false || up?.tucked === true, `${tag} whole at once with a step up`);
      }
      // dock: the decision kept at the foot
      if (s.id === 'item') {
        await page.evaluate(() => {
          for (const el of document.querySelectorAll('.sheet')) el.scrollTop = 0;
        });
        await page.waitForTimeout(800);
        if (box) {
          await page.mouse.move(box.x, box.y);
          for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 160);
        }
        await page.waitForTimeout(2400);
        const dock = await page.evaluate(stand);
        if (dock?.decideTop == null)
          say(false, `${tag} the decision is kept at the foot while reading`);
        else {
          say(
            dock.t + dock.h <= dock.decideTop - 10,
            `${tag} the button stands above the dock`,
            `button bottom ${Math.round(dock.t + dock.h)} dock top ${Math.round(dock.decideTop)}`,
          );
          await page.screenshot({ path: join(out, `${tag}-dock.png`) });
        }
      }
      say(errors.length === 0, `${tag} no page errors`, errors.join('; '));
      await context.close();
    }
  }

  // hold: an answer of the assistant's waits for the person, so the button never steps back
  if (!only.length || only.includes('toca')) {
    const { context, page } = await open('toca-asked', 1366, 768);
    const box = await pane(page);
    say(
      (await page.evaluate(stand))?.light === 'yours',
      'hold: the button says the assistant asks',
    );
    if (box) {
      await page.mouse.move(box.x, box.y);
      for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 160);
    }
    await page.waitForTimeout(500);
    say(
      (await page.evaluate(stand))?.small === false,
      'hold: never steps back with an answer waiting',
    );
    await context.close();
  }

  // less motion: the button is never seen between two places
  if (!only.length || only.includes('item')) {
    const { context, page } = await open('item-long', 1366, 768, { reduce: true });
    const box = await pane(page);
    const seen = [];
    await page.exposeFunction('seen', (v) => seen.push(v));
    await page.evaluate(() => {
      const btn = document.querySelector('.ask-btn');
      const tick = () => {
        const b = btn.getBoundingClientRect();
        window.seen(Math.round(b.top));
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    if (box) {
      await page.mouse.move(box.x, box.y);
      for (let i = 0; i < 14; i++) await page.mouse.wheel(0, 160);
    }
    await page.waitForTimeout(2600);
    const tops = [...new Set(seen)];
    say(
      tops.length <= 3,
      'less motion: no travel between two places',
      `tops seen ${tops.join(',')}`,
    );
    await context.close();
  }
} finally {
  await browser.close();
  child.kill();
  writeFileSync(join(out, 'orb-check.json'), JSON.stringify({ failed }, null, 2));
}
console.log(failed ? `${failed} failed` : 'orb check ok');
process.exit(failed ? 1 : 0);
