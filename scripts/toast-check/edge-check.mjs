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
          .waitForSelector('.pj-settings, .sh, .perf', { timeout: 15000 })
          .catch(() => undefined);
        if (c.panel) await page.evaluate(() => window.openPanel());
        await page.waitForTimeout(c.panel ? 1800 : 1300);
        const out = await page.evaluate(judge);
        const label = `${name} ${c.width}${c.panel ? '+panel' : ''} ${lang}`;
        if (out.none) {
          failed++;
          console.log(`${label} FAIL page not found`);
        } else if (out.bad.length) {
          failed++;
          console.log(`${label} FAIL edge ${out.edge}`);
          for (const b of out.bad.slice(0, 12))
            console.log(`  ${b.kind} ${b.what} ends ${b.right} (${b.right - out.edge})`);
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
  const root = document.querySelector('.pj-settings, .sh, .perf');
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
    if (r.width > 0 && r.height > 0 && !inLabel(el) && !inCard(el)) {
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
  return { edge, n, bad };
}
