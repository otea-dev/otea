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
//   k  Hablar's tabs on the phone (Conversación, Historial), under the bar where the toast stands
//   h  the step chips of the board the phone lands on (the toast stands at the top there, B1)
//   t  the page's title on the phone (Triage's, the item's headline): it comes down to make the toast room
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
// The on-screen guide is off in the fixture: its box lies over what a case taps, and it has a check
// of its own (guide-check.mjs).
const GUIDE_OFF = '&off=1';
const only = opt('only', '').split(',').filter(Boolean);
const sizesWanted = opt('size', '').split(',').filter(Boolean);
const out = resolve(opt('out', join(tmpdir(), 'otea-toast-check')));
mkdirSync(out, { recursive: true });
// --break <what>: the check with one of the layout's guarantees taken away, to see it fail (a check
// that cannot fail checks nothing). Exit code 1 is then the expected one.
// Each guard has its own break, and `fails` says which case:target must light under it: a break that
// does not light them exits 3 («not shown to fail»), the guard checks nothing.
const BREAKS = {
  // The toast goes back to the foot of the page, its old place on the desk.
  foot: {
    css: '.toast { top: auto !important; bottom: 22px !important; }',
    fails: ['hablar-ask-first:c'],
  },
  // Over Hablar's composer: the toast stands above it no more.
  composer: {
    css: 'body:has(.hb-composer) .toast { top: auto !important; bottom: 22px !important; }',
    fails: ['hablar-ask-first:c'],
  },
  // Over Triage's Aprobar and Devolver, at the foot of the card (a card is tall enough for it at
  // 911x512: `--break triage --only triage-approve --size 911x512`).
  triage: {
    css: 'body:has(.tri) .toast { top: auto !important; bottom: 22px !important; }',
    fails: ['triage-approve:d'],
  },
  // Over the item sheet's own buttons (Anterior, Siguiente, Ampliar, Cerrar).
  sheet: {
    css: 'body:has(.sheet) .toast { top: 70px !important; left: 62% !important; width: 30vw !important; }',
    fails: ['item-approve-acts:e'],
  },
  // The phone's toast stands under the top bar but the page no longer makes room for it: it lies over
  // the page's head (Triage's way back and title, the item's headline).
  title: {
    css: ':root { --toast-room: 0px !important; }',
    fails: ['triage-approve:t', 'item-ask:t'],
  },
  // Over a pill of the top bar, in part.
  pills: {
    css: '.toast { left: 20px !important; top: 8px !important; }',
    fails: ['pills-short:p'],
  },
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
  // The app's own zoom goes to 300%: at 200% a 4K window's 1366x768 is the phone's layout.
  { name: '683x384', w: 683, h: 384, dpr: 2, phone: true, note: '1366x768 at 200% zoom' },
  { name: '390x844', w: 390, h: 844, dpr: 3, phone: true },
  { name: '360x640', w: 360, h: 640, dpr: 2, phone: true },
  // Two widths between the desk's and the phone's, where the pills and the mark have the least room;
  // only the cases that say `extra` run at them.
  { name: '1000x700', w: 1000, h: 700, dpr: 1, extra: true },
  { name: '900x700', w: 900, h: 700, dpr: 1, extra: true },
];

const THREAD = {
  a: { sel: '.hb-body', lastOf: '.hb-lanes .hb-turn' },
  b: { sel: '.hb-ask button, .hb-ask textarea' },
  c: { sel: '.hb-composer, .hb-composer button, .hb-composer textarea', must: true },
  // Hablar's two tabs stand under the phone's top bar, where its toast now stands (rc16 D-e448ca).
  k: { sel: '.hb-tabs button', phoneOnly: true, must: true },
};
// p  the two pills of the top bar, and the mark's neighbours: the toast never covers one, at any width.
const PILLS = { p: { sel: '.topbar .tb-start > *, .topbar .tb-end > *', must: true } };
const LONG_ERROR =
  'No se pudo mover «Revisar y reescribir por completo el flujo de entrega»: el servidor rechazó el cambio porque la rama de trabajo cambió después de la entrega y hay que revisarla otra vez antes de aprobar; vuelve a abrir la revisión, comprueba qué cambió y prueba de nuevo.';
const TRIAGE = { d: { sel: '.tc-acts button', must: true } };
// t  the page's title, on the phone (D-07274b, D-e3d582, D-4e8928: the toast lay over «Revisar uno por
// uno», and over the item's headline): measured where the page stands after the tap, scrolled to its
// foot, and scrolled back to its head, where the title is. Only the phone's toast has to keep clear
// of it: on the desk it stands in its own places.
const TRIAGE_TITLE = {
  t: { sel: '.thd .back, .ttitle h1, .ttitle .tpos', phoneOnly: true, must: true },
};
// `scrolls`: a line of text the person scrolls passes under the toast, as it does under the bar: it is
// held where the tap leaves the page and at its head, not scrolled to the foot. Triage's head holds a
// way back, so it is held everywhere.
const ITEM_TITLE = { t: { sel: '.p-title', phoneOnly: true, must: true, scrolls: true } };

// The panel's own controls: its header, whatever stands over its thread, and its box.
const PANEL = {
  c: THREAD.c,
  q: { sel: '.ap-head button, .ap .hb-top button', must: true },
};

// A case: the scene, the tap, and the parts of the page that matter after it; `deskOnly`: not on the
// phone; `panel`: with the assistant's panel open; `inPanel`: the notice must stand within it.
// `optionOf(card, n)` taps the n-th option (from 0) of the n-th question card in the thread.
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
    // The page goes with the approval; the toast stands at the top now (not over the dock's place),
    // and the next page's step chips, which stand there, must stay clear of it (B1: it stood over
    // the place of the item's headline, which is text and no longer a rule).
    targets: {
      d: { before: '.p-dock button' },
      h: { sel: '.stepchips button', phoneOnly: true, must: true },
    },
  },
  // On the desk the item's sheet keeps its action row (Agregar una nota, Devolver a …) after an
  // Aprobar, at the foot of its column: the toast must not stand over it (rc13, n6: «Aprobaste…
  // Deshacer» lay over the sheet's buttons).
  {
    id: 'item-approve-acts',
    scene: 'item-land',
    tap: 'role=button[name="Aprobar"]',
    targets: {
      e: {
        sel: '.sheet button, .sheet a[href], .sheet summary, .sheet textarea',
        must: true,
        underOk: true,
      },
    },
    deskOnly: true,
  },
  { id: 'item-ask', scene: 'item-ask', tap: 'button.opt >> nth=1', targets: { ...ITEM_TITLE } },
  // With the assistant's panel open the notice stands inside it, under its header (`inPanel`): it
  // covers none of the panel's own controls. The thread is read under it, as under the phone's.
  {
    id: 'panel-ask',
    scene: 'panel',
    panel: true,
    inPanel: true,
    tap: `.ap >> ${optionOf(0, 1)}`,
    targets: PANEL,
    deskOnly: true,
  },
  // B1 fix: the pills of the top bar (project, agents) are never covered, in part or whole, by a
  // notice of one line, of three, or opened whole, at the widths where they and the mark have the
  // least room (the desk's two zooms, and 1000 and 900 px).
  {
    id: 'pills-short',
    scene: 'hablar',
    raise: { id: 'CAM-2', msg: 'aprobado · pasa a Hecho', undo: true },
    targets: PILLS,
    deskOnly: true,
    extra: true,
  },
  {
    id: 'pills-long',
    scene: 'hablar',
    raise: { msg: LONG_ERROR, fail: 'long' },
    targets: PILLS,
    deskOnly: true,
    extra: true,
  },
  {
    id: 'pills-open',
    scene: 'hablar',
    raise: { msg: LONG_ERROR, fail: 'long' },
    open: true,
    targets: PILLS,
    deskOnly: true,
    extra: true,
  },
  // With the assistant's panel open the notice leaves the bar (and its pills) for the panel.
  {
    id: 'pills-panel',
    scene: 'panel',
    panel: true,
    inPanel: true,
    raise: { id: 'CAM-2', msg: 'aprobado · pasa a Hecho', undo: true },
    targets: { ...PILLS, ...PANEL },
    deskOnly: true,
    extra: true,
  },
];

// In the page: what the toast's box covers, by the parts that matter. A control is covered when its
// box meets the toast's and the control is what a click would reach there, were the toast not.
function measureInPage({ targets }) {
  const surf = document.querySelector('.toast .tcap');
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
    // What the person sees under the notice is what it covers: a control that stands under an opaque
    // block of the page (the top of the conversation lies over its thread on a short phone page) is
    // under that block first, and the notice is not over it.
    const topmost = stack.find((e) => !e.closest('.toast'));
    if (topmost && !(topmost === el || el.contains(topmost) || topmost.contains(el))) return null;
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
  const under = document.querySelector('.toast')?.dataset.place === 'under';
  for (const [key, spec] of Object.entries(targets)) {
    // A window too narrow for the bar (under 320 px between the mark and the pills) puts the toast
    // just under it, over the top of the page, as on the phone: what stands there is then listed as
    // `o` (for the eye), not held, the one place the desk cannot keep clear (B1, `underOk`).
    if (spec.underOk && under) {
      result[key] = [];
      result.found = { ...result.found, [key]: 1 };
      continue;
    }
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
    let found = 0;
    for (const el of scope ? scope.querySelectorAll(spec.sel) : []) {
      found++;
      claimed.add(el);
      const area = meets(el);
      if (area) hits.push(`${label(el)} ${area}px²`);
    }
    result[key] = hits;
    // How many the selector found: a selector that finds nothing would pass for ever.
    result.found = { ...result.found, [key]: found };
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
    // The cases name the page's buttons in Spanish.
    locale: 'es-ES',
    hasTouch: !!size.phone,
    isMobile: !!size.phone,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
  try {
    await page.goto(`${base}?scene=${c.scene}&phone=${size.phone ? 1 : 0}${GUIDE_OFF}`);
    await page.waitForSelector('#layer', { state: 'attached' });
    // The first-run note about the language stands over the rail's foot: put it away, as a person does.
    const gotIt = page.getByRole('button', { name: 'Entendido' });
    if (await gotIt.isVisible({ timeout: 1500 }).catch(() => false)) await gotIt.click();
    if (c.panel) await page.evaluate(() => window.openPanel());
    if (broken) await page.addStyleTag({ content: BREAKS[broken].css });
    await page.waitForTimeout(1200);
    const target = c.tap ? page.locator(c.tap).first() : null;
    if (target) {
      await target.waitFor({ state: 'visible', timeout: 8000 });
      await target.scrollIntoViewIfNeeded();
    }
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
    if (c.raise) {
      // A notice raised as the product raises its own (the check's page hands `toast` over).
      await page.evaluate(
        (o) => window.raiseToast({ ...o, undo: o.undo ? () => undefined : undefined }),
        c.raise,
      );
    } else if (size.phone) await target.tap();
    else await target.click();
    await page.mouse.move(2, Math.round(size.h / 2));
    await page.waitForSelector('.toast .tmsg', { timeout: 8000 });
    // «ver más», opened: the text whole, in place.
    if (c.open) {
      await page.locator('.toast .tmore').click();
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(2000);
    const base_name = `${c.id}__${size.name}`;
    const rest = await page.evaluate(measureInPage, { targets });
    if (c.inPanel) {
      const panel = await page.locator('.ap').boundingBox();
      const t = rest.toast;
      if (!t || !panel || t.x < panel.x || t.x + t.w > panel.x + panel.width)
        throw new Error(
          `the notice is not inside the panel: ${JSON.stringify({ toast: t, panel })}`,
        );
    }
    // A target that found nothing is no check: the selector went, or the page is not the one meant.
    for (const [key, spec] of Object.entries(targets))
      if (spec.must && rest.found?.[key] === 0)
        throw new Error(`nothing matches ${spec.sel} after the tap (${key})`);
    // Opened, the text has a height limit and scrolls inside (it never grows past 40% of the window).
    if (c.open && rest.toast && rest.toast.h > size.h * 0.4 + 140)
      throw new Error(`the opened text is ${rest.toast.h}px tall in a window of ${size.h}px`);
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

// A failure stays: raised as the product raises one, it is still there past the longest time a notice
// stands (calm doubling included), and Escape closes it.
async function staysCase(browser, base, size) {
  const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
  const page = await ctx.newPage();
  try {
    await page.goto(`${base}?scene=hablar&phone=0${GUIDE_OFF}`);
    await page.waitForSelector('#layer', { state: 'attached' });
    const gotIt = page.getByRole('button', { name: 'Entendido' });
    if (await gotIt.isVisible({ timeout: 1500 }).catch(() => false)) await gotIt.click();
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.raiseToast({ msg: 'No se envió la nota', fail: 'stays' }));
    await page.waitForSelector('.toast .tmsg', { timeout: 8000 });
    await page.mouse.move(2, 384);
    await page.waitForTimeout(22_000);
    const stayed = (await page.locator('.toast').count()) === 1;
    await page.keyboard.press('Escape');
    await page.waitForSelector('.toast', { state: 'detached', timeout: 4000 }).catch(() => {});
    const escaped = (await page.locator('.toast').count()) === 0;
    return { id: `error-stays@${size.w}x${size.h}`, stayed, escaped, seconds: 22 };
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
    await page.goto(`${base}?scene=hablar&phone=0${GUIDE_OFF}`);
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
    await page.waitForTimeout(1800);
    const box = await page.locator('.toast .tcap').boundingBox();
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

// The capsule is as wide as its content (one line when it fits), centred on the mark, never wider
// than the room the toast measures, and the mark is back as it was after it closes. Measured on the
// desk's real shell with a short message, a longer one that replaces it, and a close.
async function capsuleCase(browser, base, size = { w: 1366, h: 768 }) {
  const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h } });
  const page = await ctx.newPage();
  try {
    await page.goto(`${base}?scene=hablar&phone=0${GUIDE_OFF}`);
    await page.waitForSelector('#layer', { state: 'attached' });
    const gotIt = page.getByRole('button', { name: 'Entendido' });
    if (await gotIt.isVisible({ timeout: 1500 }).catch(() => false)) await gotIt.click();
    await page.waitForTimeout(1200);
    await page.mouse.move(2, 384);
    const measure = () =>
      page.evaluate(() => {
        const cap = document.querySelector('.toast .tcap')?.getBoundingClientRect();
        const room = document.querySelector('.toast')?.getBoundingClientRect();
        const mark = document.querySelector('.topbar .brand .brand-o')?.getBoundingClientRect();
        return cap && room
          ? {
              w: Math.round(cap.width),
              h: Math.round(cap.height),
              room: Math.round(room.width),
              dx: mark ? Math.round(cap.left + cap.width / 2 - (room.left + room.width / 2)) : 0,
              place: document.querySelector('.toast')?.dataset.place,
            }
          : null;
      });
    await page.evaluate(() => window.raiseToast({ msg: 'Anotado', id: 'TAR-2' }));
    await page.waitForSelector('.toast .tmsg', { timeout: 8000 });
    await page.waitForTimeout(2000);
    const short = await measure();
    await page.evaluate(() =>
      window.raiseToast({
        msg: 'Tu nota sigue guardada: ábrela y vuelve a intentarlo cuando quieras, aquí está.',
      }),
    );
    await page.waitForTimeout(1500);
    const long = await measure();
    await page.keyboard.press('Escape');
    await page.waitForSelector('.toast', { state: 'detached', timeout: 6000 }).catch(() => {});
    const back = await page.evaluate(() => {
      const b = document.querySelector('.topbar .brand');
      return (
        !!b && !b.hasAttribute('data-away') && !b.querySelector('.brand-tea')?.getAttribute('style')
      );
    });
    const follows =
      !!short && !!long && short.w < long.w && short.h <= 48 && long.w <= long.room + 2;
    return { id: `capsule@${size.w}x${size.h}`, short, long, follows, back };
  } finally {
    await ctx.close();
  }
}

const { child, url } = await startVite();
const browser = await chromium.launch({ headless: true }).catch((e) => {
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
      // The in-between widths are for the cases that say so.
      if (size.extra && !c.extra) continue;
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
        for (const k of keys)
          if (row.rest[k]?.length || (row.foot[k]?.length && !c.targets[k].scrolls)) failed = true;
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
  if (only.length === 0 || only.some((o) => 'capsule'.startsWith(o) || o.startsWith('capsule')))
    for (const size of [{ w: 1366, h: 768 }]) {
      const r = await capsuleCase(browser, url, size);
      rows.push(r);
      console.log(
        `${r.id}: short ${r.short?.w}x${r.short?.h}, long ${r.long?.w}x${r.long?.h} of ${r.long?.room}, off-centre ${r.long?.dx}px: ${r.follows ? 'follows its content' : 'DOES NOT FOLLOW ITS CONTENT'}, ${r.back ? 'mark back' : 'MARK NOT BACK'}`,
      );
      if (!r.follows || !r.back) failed = true;
    }
  // A failure stays until it is closed: past the longest time a notice stands, and Escape sends it.
  if (only.length === 0 || only.some((o) => 'error-stays'.startsWith(o) || o.startsWith('error')))
    for (const size of [{ w: 1366, h: 768 }]) {
      const r = await staysCase(browser, url, size);
      rows.push(r);
      console.log(
        `${r.id}: ${r.stayed ? 'stays' : 'WENT BY ITSELF'} past ${r.seconds}s, ${r.escaped ? 'Escape closes it' : 'ESCAPE LEFT IT'}`,
      );
      if (!r.stayed || !r.escaped) failed = true;
    }
} finally {
  await browser.close();
  child.kill();
}
writeFileSync(join(out, 'toast-check.json'), JSON.stringify(rows, null, 2));
// A break must fail what it names (a guard that cannot fail checks nothing).
if (broken) {
  const lit = (id, key) =>
    rows.some((r) => r.id === id && ['rest', 'foot', 'head'].some((p) => r[p]?.[key]?.length));
  const ran = (id) => rows.some((r) => r.id === id);
  const missed = BREAKS[broken].fails.filter((s) => {
    const [id, key] = s.split(':');
    return ran(id) && !lit(id, key);
  });
  if (missed.length > 0) {
    console.log(`\n--break ${broken}: NOT SHOWN TO FAIL: ${missed.join(', ')}`);
    process.exit(3);
  }
  console.log(`\n--break ${broken}: fails what it names (${BREAKS[broken].fails.join(', ')})`);
}
console.log(`\n${rows.length} results and screenshots in ${out}`);
process.exit(failed ? 1 : 0);
