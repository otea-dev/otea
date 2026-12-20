// One right edge: on the real pages made of sections (Configuración, Preferencias, Guía, Studio's
// home, Rendimiento) the prose, the boxes and the hairlines of the column end at the column's edge, at every
// window size, with the assistant's side panel open and in both languages. A block that ends at an
// edge of its own (a max-width on the dek, the notes, a box) is reported. Fails (exit 1) on a page
// that has one. Text and boxes inside a card keep the card's width and a short control or a
// one-line text ends where it ends, so neither is judged.
//   node scripts/toast-check/edge-check.mjs [--sizes 1100,1366,1920,2560] [--langs es,en]
//        [--pages settings,prefs,guide,studio,studio-live] [--theme light|dark]
// One line per case (`settings 1920 es ok`), the offenders only when one fails. Starts its own Vite
// dev server on a free port and stops it by its process id.
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const rest = process.argv.slice(2);
const opt = (name, d) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1].split(',') : d;
};
const PAGES = {
  settings: 'settings',
  prefs: 'prefs',
  guide: 'guide-page',
  studio: 'studio',
  'studio-live': 'studio-live',
  perf: 'perf',
  agent: 'agent',
};
const pages = opt('pages', Object.keys(PAGES));
const sizes = opt('sizes', ['1100', '1366', '1920', '2560']);
const langs = opt('langs', ['es', 'en']);
const theme = opt('theme', ['light'])[0];
// the side panel open (the window it narrows is the page's own)
const cases = [...sizes.map((s) => ({ width: Number(s), panel: false }))];
if (opt('panel', ['1']).includes('1')) cases.push({ width: 1366, panel: true });

const { child, url } = await startVite();
const browser = await chromium.launch({ headless: true });
let failed = 0;
try {
  for (const lang of langs) {
    for (const c of cases) {
      const context = await browser.newContext({
        viewport: { width: c.width, height: 1000 },
        colorScheme: theme,
        reducedMotion: 'reduce',
        locale: lang,
      });
      await context.addInitScript((l) => {
        localStorage.setItem('otea.languageNote', 'seen');
        localStorage.setItem('otea.language', l);
      }, lang);
      for (const name of pages) {
        const page = await context.newPage();
        await page.goto(`${url}?scene=${PAGES[name]}&off=1`);
        await page
          .waitForSelector('.pj-settings, .sh, .perf, .ag-grid', { timeout: 15000 })
          .catch(() => undefined);
        if (name === 'agent') await page.evaluate(() => window.openAgent('kitop-cambios'));
        if (c.panel) await page.evaluate(() => window.openPanel());
        await page.waitForTimeout(c.panel ? 1800 : 1300);
        const out = await page.evaluate(judge);
        const label = `${name} ${c.width}${c.panel ? '+panel' : ''} ${lang}`;
        if (out.none) {
          failed++;
          console.log(`${label} FAIL page not found`);
        } else if (out.bad.length || out.notes.length) {
          failed++;
          console.log(`${label} FAIL edge ${out.edge}`);
          for (const b of out.bad.slice(0, 12))
            console.log(`  ${b.kind} ${b.what} ends ${b.right} (${b.right - out.edge})`);
          for (const m of [...new Set(out.notes)]) console.log(`  ${m}`);
        } else console.log(`${label} ok (${out.n} blocks at ${out.edge})`);
        await page.close();
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  child.kill();
}
process.exit(failed ? 1 : 0);

// Runs in the page.
function judge() {
  const root = document.querySelector('.pj-settings, .sh, .perf, .ag-grid');
  if (!root) return { none: true };
  const rs = getComputedStyle(root);
  const edge = Math.round(root.getBoundingClientRect().right - Number.parseFloat(rs.paddingRight));
  const TOL = 2;
  const bad = [];
  let n = 0;
  const px = (v) => Number.parseFloat(v) || 0;
  const hasBorder = (cs, sides) =>
    sides.every((s) => px(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== 'none');
  const clear = (cs) =>
    cs.backgroundColor === 'rgba(0, 0, 0, 0)' || cs.backgroundColor === 'transparent';
  const isCard = (cs) =>
    hasBorder(cs, ['Top', 'Right', 'Bottom', 'Left']) || !clear(cs) || cs.boxShadow !== 'none';
  const name = (el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`;
  const inCard = (el) => {
    for (let p = el.parentElement; p && p !== root; p = p.parentElement)
      if (
        isCard(getComputedStyle(p)) &&
        p.getBoundingClientRect().width < root.getBoundingClientRect().width - 20
      )
        return true;
    return false;
  };
  const inLabel = (el) =>
    el.closest('.pj-sec-label, .margin-label, .gl, .kicker, nav, [role="tablist"]');
  // a box in a row of several (a grid of cards, a flex row) is judged by the last of them
  const lastOfRow = (el) => {
    const p = el.parentElement;
    if (!p) return true;
    const ps = getComputedStyle(p);
    const kids = [...p.children].filter((k) => getComputedStyle(k).display !== 'none');
    const tracks = ps.display === 'grid' ? ps.gridTemplateColumns.split(' ').length : 1;
    const row =
      ps.display.includes('flex') && ps.flexDirection.startsWith('row') && kids.length > 1;
    return tracks > 1 || row ? kids[kids.length - 1] === el : true;
  };
  const lines = (el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top / 4))).size;
  };
  const note = (kind, el, right) => {
    n++;
    if (right < edge - TOL) bad.push({ kind, what: name(el), right: Math.round(right) });
  };
  const walk = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || el.hidden) return;
    const r = el.getBoundingClientRect();
    // a cell of a table is part of the table, which is judged as one
    const inTable = !!el.closest('table') && el.tagName !== 'TABLE';
    if (r.width > 0 && r.height > 0 && !inLabel(el) && !inCard(el) && !inTable) {
      if (el.tagName === 'TABLE') note('table', el, r.right);
      const own = [...el.childNodes].some(
        (x) => x.nodeType === 3 && x.textContent.trim().length >= 40,
      );
      if (own && lines(el) >= 2 && cs.display !== 'inline') note('prose', el, r.right);
      const hair = (hasBorder(cs, ['Top']) || hasBorder(cs, ['Bottom'])) && !isCard(cs);
      const rule = r.height <= 2 && !clear(cs);
      if ((isCard(cs) || hair || rule) && r.width >= 300 && lastOfRow(el))
        note(isCard(cs) ? 'box' : 'hairline', el, r.right);
    }
    for (const c of el.children) walk(c);
  };
  walk(root);

  // Rendimiento's table: the meter and its figure are one cell under their heading, centred on the
  // row's line of text, the meter starts at one place in every row, and no column holds more room
  // than its heading or its figures need (the same space lies between them at every width).
  const notes = [];
  if (root.classList.contains('perf')) {
    const box = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect();
    };
    const body = root.querySelector('.perf-body');
    const lefts = [];
    const starts = [];
    let span = null;
    for (const row of root.querySelectorAll('.perf-row')) {
      const back = row.querySelector('.perf-back');
      if (!back) continue;
      const meter = back.querySelector('.perf-meter').getBoundingClientRect();
      const fig = box(back.querySelector('.perf-fig'));
      const line = box(row.querySelector('td.num'));
      const dy = meter.top + meter.height / 2 - (line.top + line.height / 2);
      // where the table has room (the body is 900 px or more) the bar is about 100 px
      if (body && body.getBoundingClientRect().width >= 900 && meter.width < 95)
        notes.push(`the bar is ${Math.round(meter.width)} px with room for 100`);
      if (Math.abs(dy) > 1.5)
        notes.push(`the bar is ${dy.toFixed(1)} px off the row's line of text`);
      if (fig.left - meter.right > 26)
        notes.push(`the bar ends ${Math.round(fig.left - meter.right)} px before its number`);
      lefts.push(meter.left);
      starts.push(fig.left);
      span ??= { left: meter.left, right: meter.right + 8 + 40 };
    }
    const spread = (a) => Math.max(...a) - Math.min(...a);
    if (lefts.length && spread(lefts) > 1) notes.push('the bars do not start at one x');
    if (starts.length && spread(starts) > 1) notes.push('the numbers do not start at one x');
    const head = root.querySelector('.perf-back-head');
    if (head && span) {
      const mid = (box(head).left + box(head).right) / 2;
      const off = mid - (span.left + span.right) / 2;
      if (Math.abs(off) > 8)
        notes.push(`the heading is ${Math.round(off)} px off its bar and number`);
    }
    // a model's name is a fact and is never cut, at any width; the headings are on one line from a
    // 1366 px window up and on at most two below it
    const wide = window.innerWidth >= 1366;
    for (const th of root.querySelectorAll('thead th')) {
      const range = document.createRange();
      range.selectNodeContents(th);
      const rows = new Set([...range.getClientRects()].map((r) => Math.round(r.top / 4))).size;
      if (rows > (wide ? 1 : 2))
        notes.push(`the heading «${th.textContent}» runs over ${rows} lines`);
    }
    for (const name of root.querySelectorAll('.perf-name'))
      if (
        name.scrollWidth > name.clientWidth + 1 ||
        name.getBoundingClientRect().right > name.closest('th').getBoundingClientRect().right + 1
      )
        notes.push(`the name «${name.textContent}» is cut`);
    const heads = [...root.querySelectorAll('thead th.num')];
    const rows = [...root.querySelectorAll('.perf-row')];
    heads.forEach((th, i) => {
      if (th.classList.contains('perf-back-head') || getComputedStyle(th).whiteSpace !== 'nowrap')
        return;
      const cells = rows.map((r) => r.children[i + 1]);
      const need = Math.max(box(th).width, ...cells.map((c) => box(c).width));
      const pad = px(getComputedStyle(th).paddingLeft) + px(getComputedStyle(th).paddingRight);
      const slack = th.getBoundingClientRect().width - pad - need;
      if (slack > 2)
        notes.push(`column ${i + 2} holds ${Math.round(slack)} px more room than it needs`);
    });
  }
  return { edge, n, bad, notes };
}
