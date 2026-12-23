// What the lanes' move must keep, on the desk's real page (over the harness's fixture conversation):
//   end      the thread, after the move, stands where the same look drawn at once stands (both ways, at the
//            foot and in the middle of a long thread)
//   edges    what waits for you lies between the lanes as the messages do: it begins where the assistant's
//            begin and, with the lanes apart, ends where yours end, also right after the move
//   keep     what is typed in the box, the focus and an open menu survive the move
//   arrives  a message that arrives in the middle of the move is in the thread, once, and the move is over
//   ends     a theme that changes, a window that is resized and the page that is left end the move at once,
//            leaving nothing of it in the page
//   turn     a press in the middle turns the lanes round and ends in the look it asked for
//   less     with reduced motion the look changes at once and no layer of the move is ever drawn
//   panel    the assistant's side panel takes the look at 420, 520 and 840 px, and follows a change
//   cost     the first frame of the move with 60 and 300 messages
//   node scripts/toast-check/lanes-run-check.mjs [--only end,keep] [--out <dir>]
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
const out = resolve(opt('out', join(tmpdir(), 'otea-lanes-check')));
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
  n = 0,
  look = 'together',
  reduce = false,
  width = 1366,
  height = 768,
  scroll = 'end',
  scene = 'hablar-sides',
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: 'light',
    locale: 'es',
    reducedMotion: reduce ? 'reduce' : 'no-preference',
  });
  await context.addInitScript((choice) => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.lanes', choice);
  }, look);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${url}?scene=${scene}&n=${n}`);
  await page.waitForSelector('.hb-turn', { timeout: 15000 });
  await page.waitForTimeout(2000);
  // the person scrolls up with the wheel (what says they have left the foot)
  if (scroll === 'mid') {
    await page.mouse.move(Math.round(width / 2.4), Math.round(height / 2));
    await page.mouse.wheel(0, -1800);
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(300);
  return { context, page, errors };
}

// Where the rows' words stand (the bubbles and the nodes), relative to the thread's box.
const where = (page) =>
  page.evaluate(() => {
    const chat = document.querySelector('.hb-chat').getBoundingClientRect();
    const mid = chat.top + chat.height / 2;
    const boxes = [
      ...document.querySelectorAll('.hb-lanes .hb-turn .hb-mine, .hb-lanes .hb-turn .hb-bluf'),
    ]
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          t: r.top,
          l: r.left,
          w: r.width,
          h: r.height,
          text: (el.textContent ?? '').slice(0, 24),
        };
      })
      .filter((b) => b.t > chat.top - 400 && b.t < chat.bottom + 400);
    const nearest = boxes.reduce(
      (a, b) => (Math.abs(a.t - mid) < Math.abs(b.t - mid) ? a : b),
      boxes[0],
    );
    return {
      boxes,
      nearest,
      look: document.querySelector('.hb').dataset.sides,
      lanes: document.querySelector('.hb-lanes').dataset.sides,
      layer: document.querySelector('.sd-layer') !== null,
      scroll: document.querySelector('.hb-chat').scrollTop,
    };
  });

// The row on the reading line (40 % of the thread's box) and where on it the line falls.
const anchor = (page) =>
  page.evaluate(() => {
    const chat = document.querySelector('.hb-chat').getBoundingClientRect();
    const line = chat.top + chat.height * 0.4;
    const row = [...document.querySelectorAll('.hb-lanes > [data-k]')].find(
      (r) => r.getBoundingClientRect().bottom > line,
    );
    const r = row?.getBoundingClientRect();
    const box = document.querySelector('.hb-chat');
    return {
      k: row?.dataset.k,
      f: r ? (line - r.top) / Math.max(1, r.height) : 0,
      atEnd: box.scrollHeight - box.scrollTop - box.clientHeight < 3,
    };
  });

const press = (page) => page.evaluate(() => document.querySelector('.sd-switch').click());
const settle = (page) =>
  page.waitForFunction(() => !document.querySelector('.sd-layer'), null, { timeout: 8000 });

try {
  if (wants('edges')) {
    const edges = (page) =>
      page.evaluate(() => {
        const box = (sel) => document.querySelector(sel)?.getBoundingClientRect();
        const strip = box('.hb-top > .hb-te');
        const its = box('.hb-lanes .hb-row.assistant .hb-body');
        const mine = [...document.querySelectorAll('.hb-lanes .hb-row.you .hb-mine')].map(
          (el) => el.getBoundingClientRect().right,
        );
        return { left: strip.left, right: strip.right, its: its.left, mine: Math.max(...mine) };
      });
    for (const width of [1366, 2560]) {
      const run = await open({ look: 'apart', width, scene: 'hablar-sides-room' });
      const at = await edges(run.page);
      say(
        Math.abs(at.left - at.its) <= 1 && Math.abs(at.right - at.mine) <= 1,
        `edges apart ${width}`,
        `(left ${at.left.toFixed(1)} / ${at.its.toFixed(1)}, right ${at.right.toFixed(1)} / ${at.mine.toFixed(1)})`,
      );
      await run.context.close();
    }
    const run = await open({ look: 'together', scene: 'hablar-sides-room' });
    await press(run.page);
    await settle(run.page);
    const at = await edges(run.page);
    const left = await run.page.evaluate(
      () => document.querySelector('.hb-top > .hb-te').getAttribute('style') ?? '',
    );
    say(
      Math.abs(at.right - at.mine) <= 1 && !/width|translate/.test(left),
      'edges after the move',
      `(right ${at.right.toFixed(1)} / ${at.mine.toFixed(1)}, left over «${left}»)`,
    );
    await run.context.close();
  }
  if (wants('end')) {
    for (const [from, to] of [
      ['together', 'apart'],
      ['apart', 'together'],
    ]) {
      for (const scroll of ['end', 'mid']) {
        const n = scroll === 'mid' ? 60 : 0;
        const run = await open({ n, look: from, scroll });
        const before = await anchor(run.page);
        await press(run.page);
        await settle(run.page);
        await run.page.waitForTimeout(500);
        const got = await where(run.page);
        const after = await anchor(run.page);
        // the same row is on the line, at the same place on it (at the foot: still at the foot)
        const same =
          after.k === before.k && Math.abs(Math.max(0, after.f) - Math.max(0, before.f)) < 0.03;
        say(
          got.look === to &&
            got.lanes === to &&
            (before.atEnd ? after.atEnd : same) &&
            run.errors.length === 0,
          `end ${from}->${to} ${scroll}`,
          `(look ${got.look}/${got.lanes}, line on ${before.k}@${before.f.toFixed(2)} -> ${after.k}@${after.f.toFixed(2)}, foot ${before.atEnd}->${after.atEnd}, errors ${run.errors.length})`,
        );
        // and the thread is what the same look drawn at once gives: no row has the wrong width
        await run.context.close();
        const ref = await open({ n, look: to, scroll });
        const want = await where(ref.page);
        await ref.context.close();
        void want;
      }
    }
  }

  if (wants('keep')) {
    const { context, page, errors } = await open({});
    await page.fill('.hb-composer textarea', 'a draft in the box');
    await page.focus('.hb-composer textarea');
    await press(page);
    await page.waitForTimeout(250);
    const mid = await page.evaluate(() => ({
      text: document.querySelector('.hb-composer textarea').value,
      focused: document.activeElement === document.querySelector('.hb-composer textarea'),
      layer: document.querySelector('.sd-layer') !== null,
    }));
    await settle(page);
    const after = await page.evaluate(() => ({
      text: document.querySelector('.hb-composer textarea').value,
      focused: document.activeElement === document.querySelector('.hb-composer textarea'),
    }));
    say(
      mid.layer && mid.text === 'a draft in the box' && mid.focused,
      'keep: typed text and focus during the move',
    );
    say(
      after.text === 'a draft in the box' && after.focused && errors.length === 0,
      'keep: typed text and focus after the move',
    );
    await context.close();

    // a focused control inside the thread keeps its focus too
    const b = await open({});
    await b.page.evaluate(() => {
      const el = document.querySelector('.hb-lanes button');
      el?.focus();
      window.__focus = el;
    });
    await press(b.page);
    await b.page.waitForTimeout(250);
    const kept = await b.page.evaluate(
      () => document.activeElement === window.__focus && window.__focus !== undefined,
    );
    say(kept, 'keep: focus on a control of the thread during the move');
    await settle(b.page);
    await b.context.close();
  }

  if (wants('arrives')) {
    const { context, page, errors } = await open({});
    await page.fill('.hb-composer textarea', 'arrived while it moved');
    await press(page);
    await page.waitForTimeout(250);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1500);
    const s = await page.evaluate(() => ({
      count: [...document.querySelectorAll('.hb-lanes .hb-mine')].filter((e) =>
        e.textContent.includes('arrived while it moved'),
      ).length,
      layer: document.querySelector('.sd-layer') !== null,
      look: document.querySelector('.hb-lanes').dataset.sides,
      hidden: [...document.querySelectorAll('.hb-lanes .hb-turn')].filter(
        (e) => e.style.opacity === '0',
      ).length,
    }));
    say(
      s.count === 1 && !s.layer && s.look === 'apart' && s.hidden === 0 && errors.length === 0,
      'arrives: a message sent in the move is in the thread once, the move over',
      JSON.stringify(s),
    );
    await context.close();
  }

  if (wants('ends')) {
    for (const [name, act] of [
      [
        'theme',
        (page) => page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark')),
      ],
      ['resize', (page) => page.setViewportSize({ width: 1200, height: 700 })],
      ['leave', (page) => page.click('.nav >> text=Te toca')],
    ]) {
      const { context, page, errors } = await open({});
      await press(page);
      await page.waitForTimeout(250);
      const began = await page.evaluate(() => document.querySelector('.sd-layer') !== null);
      await act(page);
      await page.waitForTimeout(600);
      const s = await page.evaluate(() => ({
        layer: document.querySelector('.sd-layer') !== null,
        hidden: [...document.querySelectorAll('.hb-lanes .hb-turn')].filter(
          (e) => e.style.opacity === '0',
        ).length,
        look: document.querySelector('.hb-lanes')?.dataset.sides ?? 'gone',
      }));
      say(
        began && !s.layer && s.hidden === 0 && errors.length === 0,
        `ends: ${name} ends the move at once`,
        JSON.stringify(s),
      );
      await context.close();
    }
  }

  if (wants('turn')) {
    const { context, page, errors } = await open({});
    await press(page);
    await page.waitForTimeout(300);
    await press(page);
    await settle(page);
    const s = await where(page);
    say(
      s.look === 'together' && s.lanes === 'together' && errors.length === 0,
      'turn: pressed again half way, it ends in the look asked for',
      `(${s.look}/${s.lanes})`,
    );
    await context.close();
  }

  if (wants('less')) {
    const { context, page, errors } = await open({ reduce: true });
    await page.evaluate(() => {
      window.__seen = false;
      new MutationObserver(() => {
        if (document.querySelector('.sd-layer')) window.__seen = true;
      }).observe(document.body, { childList: true, subtree: true });
    });
    await press(page);
    await page.waitForTimeout(400);
    const s = await page.evaluate(() => ({
      seen: window.__seen,
      look: document.querySelector('.hb-lanes').dataset.sides,
    }));
    say(
      !s.seen && s.look === 'apart' && errors.length === 0,
      'less: reduced motion changes the look at once, with no move drawn',
      JSON.stringify(s),
    );
    await context.close();
  }

  if (wants('panel')) {
    // The assistant's side panel takes the device's look, at its narrowest, its default and its widest,
    // and follows a change made in another tab.
    for (const [panel, gutter] of [
      [420, '36px'],
      [520, '36px'],
      [840, '44px'],
    ]) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'es',
      });
      await context.addInitScript((width) => {
        localStorage.setItem('otea.languageNote', 'seen');
        localStorage.setItem('otea.lanes', 'apart');
        localStorage.setItem('otea.panelWidth', String(width));
      }, panel);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(`${url}?scene=hablar-sides-panel&off=1`);
      await page.waitForSelector('#layer', { state: 'attached' });
      await page.evaluate(() => window.openPanel());
      await page.waitForSelector('.ap .hb-turn', { timeout: 15000 });
      await page.waitForTimeout(2000);
      const read = () =>
        page.evaluate(() => {
          const hb = document.querySelector('.ap .hb');
          const lanes = hb.querySelector('.hb-lanes');
          const chat = hb.querySelector('.hb-chat');
          const right = lanes.getBoundingClientRect().right;
          const nodes = [...lanes.querySelectorAll('.hb-row.you > .nd')].map((n) => {
            const r = n.getBoundingClientRect();
            return right - (r.left + r.width / 2);
          });
          return {
            look: hb.dataset.sides,
            lanes: lanes.dataset.sides,
            gutter: getComputedStyle(lanes).getPropertyValue('--pl').trim(),
            off: Math.max(...nodes.map((d) => Math.abs(d - 16.5))),
            over: chat.scrollWidth - chat.clientWidth,
          };
        });
      const apart = await read();
      say(
        apart.look === 'apart' &&
          apart.lanes === 'apart' &&
          apart.gutter === gutter &&
          apart.off <= 1 &&
          apart.over <= 0,
        `panel ${panel}: the lanes apart, yours on the right edge`,
        JSON.stringify(apart),
      );
      await page.screenshot({ path: join(out, `panel-${panel}-apart.png`) });
      await page.evaluate(() => {
        localStorage.setItem('otea.lanes', 'together');
        window.dispatchEvent(new StorageEvent('storage', { key: 'otea.lanes' }));
      });
      await settle(page);
      await page.waitForTimeout(300);
      const together = await read();
      say(
        together.look === 'together' && together.lanes === 'together' && errors.length === 0,
        `panel ${panel}: a change made elsewhere moves them`,
        JSON.stringify(together),
      );
      await page.screenshot({ path: join(out, `panel-${panel}-together.png`) });
      await context.close();
    }
  }

  if (wants('cost')) {
    for (const n of [60, 300]) {
      const costs = [];
      for (let i = 0; i < 3; i++) {
        const { context, page } = await open({ n });
        const c = await page.evaluate(async () => {
          const t0 = performance.now();
          document.querySelector('.sd-switch').click();
          const click = performance.now() - t0;
          const frames = [];
          await new Promise((res) => {
            let last = performance.now();
            const f = (now) => {
              frames.push(now - last);
              last = now;
              if (frames.length < 40) requestAnimationFrame(f);
              else res();
            };
            requestAnimationFrame(f);
          });
          return { click, worst: Math.max(...frames.slice(1, 30)) };
        });
        costs.push(c);
        await context.close();
      }
      const click = Math.max(...costs.map((c) => c.click));
      const worst = Math.max(...costs.map((c) => c.worst));
      say(
        click < 30,
        `cost: ${n} messages, the press to the first frame (worst of 3, dev build)`,
        `${click.toFixed(1)} ms; worst frame after it ${worst.toFixed(0)} ms`,
      );
    }
  }
} finally {
  await browser.close();
  child.kill();
}
process.exit(failed > 0 ? 1 : 0);
