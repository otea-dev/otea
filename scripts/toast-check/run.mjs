// Checks that the Undo toast never lies over what the person needs next. For every place a tap
// raises «Respondiste… Deshacer» (an agent's question in Hablar, the assistant's, a note's, the item,
// Triage, the assistant's panel) and every screen size (desk 1366x768, 1280x900, the same two at 150%
// zoom, phone 390x844 and 360x640) it makes the tap on the desk's real shell and CSS over fixture data
// (this folder's page: scenes.ts, main.tsx), then measures the toast's box against:
//   a  the last message of the thread
//   b  the open question cards and their option buttons
//   c  the composer and Enviar
//   d  Triage's Aprobar and Devolver
//   e  the item sheet's controls on the desk (its action row: Agregar una nota, Devolver a …)
//   o  any other control the toast covers (what is under the box, hit-tested, not just its rectangle)
// It measures where the page stands after the tap and again scrolled to its foot, and takes a
// screenshot of each. Two more cases check the dwell ends (the toast goes by itself after a click and
// after a keyboard tap). Exit code 1 when a, b, c or d is covered.
//
//   npm run check:toast                      every case, every size
//   npm run check:toast -- --only triage     cases whose name starts with it (comma-separated)
//   npm run check:toast -- --size 390x844    one size (comma-separated)
//   npm run check:toast -- --out <dir>       where the screenshots and toast-check.json go
//
// It starts its own Vite dev server on a free port and stops it by its process id. It never touches
// your Otea home or a running desk. Needs Playwright's Chromium (npx playwright-core install chromium).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const only = opt('only', '').split(',').filter(Boolean);
const sizesWanted = opt('size', '').split(',').filter(Boolean);
const out = resolve(opt('out', join(tmpdir(), 'otea-toast-check')));
mkdirSync(out, { recursive: true });
// --break <what>: the check with one of the layout's guarantees taken away, to see it fail (a check
// that cannot fail checks nothing). Exit code 1 is then the expected one.
const BREAKS = {
  // Hablar's thread no longer makes room at its foot for the toast.
  room: '.hb-flow { padding-bottom: 0 !important; }',
  // The toast no longer rises above Hablar's composer.
  composer: 'body:has(.hb-composer) .toast:not(.at-top) { bottom: 22px !important; }',
  // Triage's toast goes back to the foot of the page, over the card's buttons.
  triage: 'body:has(.tri) .toast { top: auto !important; bottom: 22px !important; }',
  // The item sheet's toast goes back to the foot of the page, over the sheet's action row.
  sheet: 'body:has(.sheet) .toast { top: auto !important; bottom: 22px !important; }',
};
const broken = opt('break', '');
if (broken && !BREAKS[broken])
  throw new Error(`--break takes one of ${Object.keys(BREAKS).join(', ')}`);

// 150% zoom of a window is a window 2/3 as big with 1.5 device pixels to the CSS pixel.
const SIZES = [
  { name: '1366x768', w: 1366, h: 768, dpr: 1 },
  { name: '1280x900', w: 1280, h: 900, dpr: 1 },
  { name: '911x512', w: 911, h: 512, dpr: 1.5, note: '1366x768 at 150% zoom' },
  { name: '853x600', w: 853, h: 600, dpr: 1.5, note: '1280x900 at 150% zoom' },
  { name: '390x844', w: 390, h: 844, dpr: 3, phone: true },
  { name: '360x640', w: 360, h: 640, dpr: 2, phone: true },
];

const THREAD = {
  a: { sel: '.hb-body', lastOf: '.hb-lanes .hb-turn' },
  b: { sel: '.hb-ask button, .hb-ask textarea' },
  c: { sel: '.hb-composer, .hb-composer button, .hb-composer textarea' },
};
const TRIAGE = { d: { sel: '.tc-acts button' } };
// t  the page's title, on the phone (D-07274b, D-e3d582, D-4e8928: the toast lay over «Revisar uno por
// uno», and over the item's headline): measured where the page stands after the tap, scrolled to its
// foot, and scrolled back to its head, where the title is. Only the phone's toast has to keep clear
// of it: on the desk it stands in its own places.
const TRIAGE_TITLE = { t: { sel: '.thd .back, .ttitle h1, .ttitle .tpos', phoneOnly: true } };
const ITEM_TITLE = { t: { sel: '.p-title', phoneOnly: true } };

// A case: the scene, the tap, and the parts of the page that matter after it; `deskOnly`: not on the
// phone; `panel`: with the assistant's panel open. `optionOf(card, n)` taps the n-th option (from 0)
// of the n-th question card in the thread.
const optionOf = (card, option) => `.hb-ask >> nth=${card} >> .hb-opt >> nth=${option}`;
const CASES = [
  { id: 'hablar-ask-first', scene: 'hablar', tap: optionOf(0, 1), targets: THREAD },
  { id: 'hablar-ask-last', scene: 'hablar', tap: optionOf(2, 1), targets: THREAD },
  { id: 'hablar-assistant-first', scene: 'hablar-assist', tap: optionOf(0, 0), targets: THREAD },
  { id: 'hablar-assistant-last', scene: 'hablar-assist', tap: optionOf(1, 0), targets: THREAD },
  { id: 'hablar-note-last', scene: 'hablar-note', tap: optionOf(3, 1), targets: THREAD },
  { id: 'hablar-long-last', scene: 'hablar-long', tap: optionOf(2, 1), targets: THREAD },
  {
    id: 'triage-approve',
    scene: 'triage',
    tap: '.tri >> role=button[name="Aprobar"]',
    targets: { ...TRIAGE, ...TRIAGE_TITLE },
  },
  {
    id: 'item-approve',
    scene: 'item',
    tap: 'role=button[name="Aprobar"]',
    // The page goes with the approval, but the place of its headline is the next page's too.
    targets: {
      d: { before: '.p-dock button' },
      t: { before: '.p-title', phoneOnly: true },
    },
  },
  // On the desk the item's sheet keeps its action row (Agregar una nota, Devolver a …) after an
  // Aprobar, at the foot of its column: the toast must not stand over it (rc13, n6: «Aprobaste…
  // Deshacer» lay over the sheet's buttons).
  {
    id: 'item-approve-acts',
    scene: 'item-land',
    tap: 'role=button[name="Aprobar"]',
    targets: { e: { sel: '.sheet button, .sheet a[href], .sheet summary, .sheet textarea' } },
    deskOnly: true,
  },
  { id: 'item-ask', scene: 'item-ask', tap: 'button.opt >> nth=1', targets: { ...ITEM_TITLE } },
  {
    id: 'panel-ask',
    scene: 'panel',
    panel: true,
    tap: `.ap >> ${optionOf(0, 1)}`,
    targets: THREAD,
    deskOnly: true,
  },
];

function portFree(port) {
  return new Promise((ok) => {
    const probe = net.connect(port, '127.0.0.1');
    probe.once('connect', () => {
      probe.destroy();
      ok(false);
    });
    probe.once('error', () => ok(true));
  });
}

async function startVite() {
  let port = 4977;
  while (!(await portFree(port))) port++;
  const child = spawn(
    process.execPath,
    [
      // Found the way node finds any package, so a worktree that shares its parent's modules works.
      join(dirname(createRequire(import.meta.url).resolve('vite/package.json')), 'bin', 'vite.js'),
      '--config',
      join(here, 'vite.config.ts'),
      '--port',
      String(port),
      '--host',
      '127.0.0.1',
      '--strictPort',
    ],
    { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  child.stdout.on('data', (d) => {
    log += d;
  });
  child.stderr.on('data', (d) => {
    log += d;
  });
  const url = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (child.exitCode !== null) throw new Error(`vite exited:\n${log}`);
    if (
      await fetch(url).then(
        (r) => r.ok,
        () => false,
      )
    )
      return { child, url };
  }
  child.kill();
  throw new Error(`vite did not start:\n${log}`);
}

// In the page: what the toast's box covers, by the parts that matter. A control is covered when its
// box meets the toast's and the control is what a click would reach there, were the toast not.
function measureInPage({ targets }) {
  const surf = document.querySelector('.toast .psurf');
  if (!surf) return { toast: null };
  const t = surf.getBoundingClientRect();
  const seen = (el) => {
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return (
      r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && Number(style.opacity) > 0.02
    );
  };
  const meets = (el) => {
    if (!seen(el) || el.closest('.toast')) return null;
    const r = el.getBoundingClientRect();
    const x0 = Math.max(t.left, r.left);
    const x1 = Math.min(t.right, r.right);
    const y0 = Math.max(t.top, r.top);
    const y1 = Math.min(t.bottom, r.bottom);
    if (x1 - x0 < 1 || y1 - y0 < 1) return null;
    const stack = document.elementsFromPoint((x0 + x1) / 2, (y0 + y1) / 2);
    if (!stack.some((e) => e === el || el.contains(e))) return null;
    return Math.round((x1 - x0) * (y1 - y0));
  };
  const label = (el) =>
    `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.split(' ')[0]}` : ''} «${(el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40)}»`;
  const result = {
    toast: {
      x: Math.round(t.x),
      y: Math.round(t.y),
      w: Math.round(t.width),
      h: Math.round(t.height),
    },
    viewport: { w: innerWidth, h: innerHeight },
  };
  const claimed = new Set();
  for (const [key, spec] of Object.entries(targets)) {
    if (spec.rects) {
      // Where a control stood before the tap (a dock the page leaves with the item): the next page
      // draws its own there, so the toast must not stand over the place.
      result[key] = spec.rects
        .filter(
          (r) =>
            Math.min(t.right, r.right) - Math.max(t.left, r.left) >= 1 &&
            Math.min(t.bottom, r.bottom) - Math.max(t.top, r.top) >= 1,
        )
        .map((r) => `${r.label} (where it stood)`);
      continue;
    }
    let scope = document;
    if (spec.lastOf) {
      const all = [...document.querySelectorAll(spec.lastOf)];
      scope = all.at(-1);
    }
    const hits = [];
    for (const el of scope ? scope.querySelectorAll(spec.sel) : []) {
      claimed.add(el);
      const area = meets(el);
      if (area) hits.push(`${label(el)} ${area}px²`);
    }
    result[key] = hits;
  }
  const others = [];
  for (const el of document.querySelectorAll(
    'button, a[href], input, textarea, select, summary, [role=button]',
  )) {
    if (claimed.has(el)) continue;
    const area = meets(el);
    if (area) others.push(`${label(el)} ${area}px²`);
  }
  result.o = others;
  return result;
}

const scrollToFoot = () => {
  for (const el of document.querySelectorAll('*')) {
    const s = getComputedStyle(el);
    if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight)
      el.scrollTop = el.scrollHeight;
  }
  window.scrollTo(0, document.documentElement.scrollHeight);
};

const scrollToHead = () => {
  for (const el of document.querySelectorAll('*')) {
    const s = getComputedStyle(el);
    if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight)
      el.scrollTop = 0;
  }
  window.scrollTo(0, 0);
};

async function runCase(browser, base, c, size) {
  const ctx = await browser.newContext({
    viewport: { width: size.w, height: size.h },
    deviceScaleFactor: size.dpr,
    hasTouch: !!size.phone,
    isMobile: !!size.phone,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
  try {
    await page.goto(`${base}?scene=${c.scene}&phone=${size.phone ? 1 : 0}`);
    await page.waitForSelector('#layer', { state: 'attached' });
    // The first-run note about the language stands over the rail's foot: put it away, as a person does.
    const gotIt = page.getByRole('button', { name: 'Entendido' });
    if (await gotIt.isVisible({ timeout: 1500 }).catch(() => false)) await gotIt.click();
    if (c.panel) await page.evaluate(() => window.openPanel());
    if (broken) await page.addStyleTag({ content: BREAKS[broken] });
    await page.waitForTimeout(1200);
    const target = page.locator(c.tap).first();
    await target.waitFor({ state: 'visible', timeout: 8000 });
    await target.scrollIntoViewIfNeeded();
    // The places the person's next controls stand, before the tap takes the page away.
    const targets = {};
    for (const [key, spec] of Object.entries(c.targets)) {
      if (spec.phoneOnly && !size.phone) continue;
      if (!spec.before) {
        targets[key] = spec;
        continue;
      }
      const rects = await page.evaluate(
        (sel) =>
          [...document.querySelectorAll(sel)].map((el) => {
            const r = el.getBoundingClientRect();
            return {
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
              label: `${(el.textContent || '').trim().slice(0, 30)}`,
            };
          }),
        spec.before,
      );
      // A selector that finds nothing would pass for ever: on the phone the dock must be there.
      if (rects.length === 0 && size.phone)
        throw new Error(`nothing matches ${spec.before} before the tap`);
      targets[key] = { rects };
    }
    if (size.phone) await target.tap();
    else await target.click();
    await page.mouse.move(2, Math.round(size.h / 2));
    await page.waitForSelector('.toast .tmsg', { timeout: 8000 });
    await page.waitForTimeout(1400);
    const base_name = `${c.id}__${size.name}`;
    const rest = await page.evaluate(measureInPage, { targets });
    await page.screenshot({ path: join(out, `${base_name}.png`) });
    await page.evaluate(scrollToFoot);
    await page.waitForTimeout(600);
    const foot = await page.evaluate(measureInPage, { targets });
    await page.screenshot({ path: join(out, `${base_name}__foot.png`) });
    // And back at its head, where the page's title stands.
    await page.evaluate(scrollToHead);
    await page.waitForTimeout(600);
    const head = await page.evaluate(measureInPage, { targets });
    await page.screenshot({ path: join(out, `${base_name}__head.png`) });
    return { id: c.id, size: size.name, shot: `${base_name}.png`, rest, foot, head, errors };
  } finally {
    await ctx.close();
  }
}

// The dwell: with the pointer away, the toast goes by itself (15 s, plus its leaving); a tap made
// with the keyboard does not hold it either.
// `stay`: the tap of the last card, the pointer left where it landed; that is where the toast may rise
// (a pointer resting on a toast holds it, by design), so it is reported with where the pointer is.
async function dwellCase(browser, base, how, size = { w: 1366, h: 768 }) {
  const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
  const page = await ctx.newPage();
  try {
    await page.goto(`${base}?scene=hablar&phone=0`);
    await page.waitForSelector('#layer', { state: 'attached' });
    const gotIt = page.getByRole('button', { name: 'Entendido' });
    if (await gotIt.isVisible({ timeout: 1500 }).catch(() => false)) await gotIt.click();
    await page.waitForTimeout(1200);
    const option = page.locator(optionOf(how === 'stay' ? 2 : 0, 1)).first();
    await option.waitFor({ state: 'visible' });
    await option.scrollIntoViewIfNeeded();
    const pointer = await option.boundingBox();
    if (how === 'keyboard') {
      await option.focus();
      await page.keyboard.press('Enter');
    } else {
      await option.click();
      if (how === 'click') await page.mouse.move(2, 384);
    }
    await page.waitForSelector('.toast .tmsg', { timeout: 8000 });
    await page.waitForTimeout(1000);
    const box = await page.locator('.toast .psurf').boundingBox();
    const under =
      how === 'stay' && pointer && box
        ? pointer.x + pointer.width / 2 >= box.x &&
          pointer.x + pointer.width / 2 <= box.x + box.width &&
          pointer.y + pointer.height / 2 >= box.y &&
          pointer.y + pointer.height / 2 <= box.y + box.height
        : false;
    const t0 = Date.now();
    await page.waitForSelector('.toast', { state: 'detached', timeout: 25_000 }).catch(() => {});
    const gone = (await page.locator('.toast').count()) === 0;
    return {
      id: `dwell-${how}@${size.w}x${size.h}`,
      gone,
      pointerUnderToast: under,
      seconds: Math.round((Date.now() - t0) / 100) / 10 + 1,
    };
  } finally {
    await ctx.close();
  }
}

const { child, url } = await startVite();
const browser = await chromium.launch({ channel: 'chromium' }).catch((e) => {
  child.kill();
  throw new Error(
    `no Chromium (npx playwright-core install chromium): ${e.message.split('\n')[0]}`,
  );
});
const rows = [];
let failed = false;
try {
  for (const size of SIZES) {
    if (sizesWanted.length > 0 && !sizesWanted.includes(size.name)) continue;
    for (const c of CASES) {
      if (only.length > 0 && !only.some((o) => c.id.startsWith(o))) continue;
      if (c.deskOnly && size.phone) continue;
      if (c.phoneOnly && !size.phone) continue;
      let row;
      try {
        row = await runCase(browser, url, c, size);
      } catch (e) {
        row = { id: c.id, size: size.name, error: e.message.split('\n')[0] };
        failed = true;
      }
      rows.push(row);
      const flag = (r, k) => (r?.[k]?.length ? `${k}:YES` : `${k}:no`);
      if (row.error) console.log(`${c.id} @ ${size.name}: ERROR ${row.error}`);
      else {
        const keys = Object.keys(c.targets);
        const line = (r) => [...keys, 'o'].map((k) => flag(r, k)).join(' ');
        console.log(
          `${c.id} @ ${size.name}: rest ${line(row.rest)} | foot ${line(row.foot)} | head ${line(row.head)}`,
        );
        for (const [pass, r] of [
          ['rest', row.rest],
          ['foot', row.foot],
          ['head', row.head],
        ])
          for (const k of [...keys, 'o'])
            for (const hit of r[k] ?? []) console.log(`    ${pass} ${k}: ${hit}`);
        for (const r of [row.rest, row.foot])
          for (const k of keys) if (r[k]?.length) failed = true;
        // The page scrolled back to its head is where the title stands: only the title (t) is held
        // to it there; the thread's and the card's parts were always measured where the tap left them.
        if (row.head?.t?.length) failed = true;
      }
    }
  }
  if (only.length === 0 || only.some((o) => 'dwell'.startsWith(o) || o.startsWith('dwell')))
    for (const [how, size] of [['click'], ['keyboard'], ['stay'], ['stay', { w: 911, h: 512 }]]) {
      const r = await dwellCase(browser, url, how, size);
      rows.push(r);
      console.log(
        `${r.id}: ${r.gone ? 'goes' : 'STAYS'} after ${r.seconds}s${r.pointerUnderToast ? ' (the pointer rests under it)' : ''}`,
      );
      // A pointer resting on the toast holds it by design; any other way it stays is a failure.
      if (!r.gone && !r.pointerUnderToast) failed = true;
    }
} finally {
  await browser.close();
  child.kill();
}
writeFileSync(join(out, 'toast-check.json'), JSON.stringify(rows, null, 2));
console.log(`\n${rows.length} results and screenshots in ${out}`);
process.exit(failed ? 1 : 0);
