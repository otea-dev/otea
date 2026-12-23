// The rail's icons stand on one vertical axis, the middle of the folded strip, whether the rail is
// folded or open, and the counts sit in one place beside their icon. Measured on the real page
// (the rail scene: Te toca with a count, boards with a count, a letter and none, the + that adds a
// board, the phone's door, the assistant's mark, Preferencias and the project's gear), in both
// states, at two window sizes. Fails (exit 1) when a centre is off the axis, when an icon moves
// sideways between folded and open, or when a count is not at the same place beside its icon.
//   node scripts/toast-check/rail-check.mjs [--sizes 1366,1920] [--theme light|dark] [--probe]
// `--probe` prints every centre. Starts its own Vite dev server and stops it by its process id.
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const rest = process.argv.slice(2);
const opt = (name, d) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1].split(',') : d;
};
const sizes = opt('sizes', ['1366', '1920']);
const theme = opt('theme', ['light'])[0];
const probe = rest.includes('--probe');
const TOL = 0.6;
const STRIP = 44;
const MAX_COVER = 0.6;

const { child, url } = await startVite();
const browser = await chromium.launch({ headless: true });
let failed = 0;
try {
  for (const width of sizes) {
    const readings = {};
    for (const folded of [true, false]) {
      const context = await browser.newContext({
        viewport: { width: Number(width), height: 900 },
        colorScheme: theme,
        reducedMotion: 'reduce',
        locale: 'es',
      });
      await context.addInitScript((f) => {
        localStorage.setItem('otea.languageNote', 'seen');
        localStorage.setItem('otea.language', 'es');
        localStorage.setItem('otea.sidebar', f ? 'folded' : 'open');
      }, folded);
      const page = await context.newPage();
      await page.goto(`${url}?scene=rail&off=1&door=1`);
      await page.waitForSelector('.rail .nrow', { timeout: 15000 });
      await page.waitForTimeout(1200);
      readings[folded ? 'folded' : 'open'] = await page.evaluate(measure);
      await context.close();
    }
    const f = readings.folded;
    const o = readings.open;
    const bad = [];
    // the strip's middle: half the width the rail keeps folded (its 60 px column less the gap)
    const axis = f.axis;
    for (const [name, x] of Object.entries(f.centres)) {
      if (Math.abs(x - axis) > TOL)
        bad.push(
          `folded: ${name} centre ${x.toFixed(1)} is ${(x - axis).toFixed(1)} off the axis ${axis.toFixed(1)}`,
        );
    }
    for (const [name, x] of Object.entries(o.centres)) {
      const there = f.centres[name];
      // the phone's door and the gear stand in a row when open and in a column when folded: by design
      if (name === 'phone' || name === 'gear') continue;
      if (there !== undefined && Math.abs(x - there) > TOL)
        bad.push(`${name} moves ${(x - there).toFixed(1)} px sideways between open and folded`);
    }
    // folded, the strip is the 44 px the rail keeps: every row, the selection pill and every count
    // is whole inside it (not cut by its edge), a count ends at one place beside its icon whatever
    // its digits, and covers a small part of the icon
    const offs = Object.entries(f.badges);
    for (const [name, v] of offs) {
      if (Math.abs(v - offs[0][1]) > TOL)
        bad.push(
          `folded: badge of ${name} ends ${v.toFixed(1)} from its icon, not ${offs[0][1].toFixed(1)}`,
        );
    }
    for (const [name, v] of Object.entries(f.covers)) {
      if (v > MAX_COVER)
        bad.push(`folded: the badge of ${name} covers ${Math.round(v * 100)} % of its icon`);
    }
    for (const sh of f.shapes) {
      if (sh.right > STRIP + TOL || sh.left < -TOL)
        bad.push(
          `folded: ${sh.what} runs from ${sh.left.toFixed(1)} to ${sh.right.toFixed(1)}, outside the ${STRIP} px strip`,
        );
    }
    // open: «+ Nuevo ítem» ends where the counts of the rows under it end, at the rail's own width
    // and at its narrowest and widest, in both languages
    for (const lang of ['es', 'en']) {
      for (const set of [null, '1', '9999']) {
        const context = await browser.newContext({
          viewport: { width: Number(width), height: 900 },
          colorScheme: theme,
          reducedMotion: 'reduce',
          locale: lang,
        });
        await context.addInitScript(
          ([l, w]) => {
            localStorage.setItem('otea.languageNote', 'seen');
            localStorage.setItem('otea.language', l);
            localStorage.setItem('otea.sidebar', 'open');
            if (w) localStorage.setItem('otea.railWidth', w);
          },
          [lang, set],
        );
        const page = await context.newPage();
        await page.goto(`${url}?scene=rail&off=1&door=1`);
        await page.waitForSelector('.rail .nrow', { timeout: 15000 });
        await page.waitForTimeout(1200);
        const head = await page.evaluate(measureHead);
        if (probe) console.log(lang, set, JSON.stringify(head));
        const at = `open ${lang}, rail ${Math.round(head.rail)} px`;
        if (head.counts.length === 0) bad.push(`${at}: no count to line up with`);
        for (const [name, right] of head.counts) {
          if (Math.abs(head.label - right) > TOL)
            bad.push(
              `${at}: «new item» ends at ${head.label.toFixed(1)}, the count of ${name} at ${right.toFixed(1)}`,
            );
        }
        if (head.cut) bad.push(`${at}: the label of «new item» is cut`);
        if (head.gap < 4) bad.push(`${at}: «new item» is ${head.gap.toFixed(1)} px from the fold`);
        await context.close();
      }
    }
    if (probe) console.log(JSON.stringify(readings, null, 1));
    if (bad.length) {
      failed++;
      console.log(`rail ${width} FAIL`);
      for (const b of bad) console.log(`  ${b}`);
    } else
      console.log(
        `rail ${width} ok (${Object.keys(f.centres).length} icons on x=${axis.toFixed(1)})`,
      );
  }
} finally {
  await browser.close();
  child.kill();
}
process.exit(failed ? 1 : 0);

// Runs in the page: where «new item»'s words end, and where each row's count ends.
function measureHead() {
  const rail = document.querySelector('.rail').getBoundingClientRect();
  const button = document.querySelector('.rhead .rnew');
  const label = button.querySelector('.lbl');
  const counts = [];
  for (const row of document.querySelectorAll('.rail .nrow')) {
    const pair = row.querySelector('.pair');
    if (pair?.textContent.trim())
      counts.push([row.dataset.k, pair.getBoundingClientRect().right - rail.left]);
  }
  // the words themselves, not the box that holds them
  const words = document.createRange();
  words.selectNodeContents(label);
  return {
    rail: rail.width,
    label: words.getBoundingClientRect().right - rail.left,
    cut: label.scrollWidth > label.clientWidth + 1,
    gap:
      button.getBoundingClientRect().left -
      document.querySelector('.rhead .ibtn').getBoundingClientRect().right,
    counts,
  };
}

// Runs in the page.
function measure() {
  const rail = document.querySelector('.rail');
  const left = rail.getBoundingClientRect().left;
  const cx = (el) => {
    const r = el.getBoundingClientRect();
    return r.left + r.width / 2 - left;
  };
  const centres = {};
  const badges = {};
  const covers = {};
  const shapes = [];
  // the glyph itself: the svg, or the assistant's mark (not the box that holds it)
  const glyph = (el) =>
    el.querySelector('svg, canvas, .orb, [class*="orb"]') ?? el.firstElementChild ?? el;
  const head = rail.querySelector('.rhead button');
  if (head) centres.toggle = cx(glyph(head));
  for (const row of rail.querySelectorAll('.nrow')) {
    const k = row.dataset.k;
    const ic = row.querySelector('.ic');
    if (!ic) continue;
    centres[k] = cx(glyph(ic));
    const badge = row.querySelector('.badge');
    if (badge?.classList.contains('has')) {
      const b = badge.getBoundingClientRect();
      badges[k] = b.right - left - centres[k];
      const g = glyph(ic).getBoundingClientRect();
      const w = Math.max(0, Math.min(b.right, g.right) - Math.max(b.left, g.left));
      const h = Math.max(0, Math.min(b.bottom, g.bottom) - Math.max(b.top, g.top));
      covers[k] = (w * h) / (g.width * g.height);
      shapes.push({
        what: `badge ${badge.textContent} of ${k}`,
        left: b.left - left,
        right: b.right - left,
      });
    }
    const rr = row.getBoundingClientRect();
    shapes.push({ what: `row ${k}`, left: rr.left - left, right: rr.right - left });
  }
  const add = rail.querySelector('.nav .add .ic');
  if (add) centres.newBoard = cx(glyph(add));
  const prefs = rail.querySelector('.prefs-btn');
  if (prefs) centres.prefs = cx(glyph(prefs.querySelector('.ic, svg') ?? prefs));
  const door = rail.querySelector('.phone-door');
  if (door) centres.phone = cx(glyph(door));
  const gear = rail.querySelector('.rail-foot .gear-btn:not(.phone-door)');
  if (gear) centres.gear = cx(glyph(gear));
  // the strip's middle: what the rail keeps when folded (the app's column of 60 px, less its gap)
  // (the main pane starts after the rail's column; the rail keeps 16 px of it as a gap)
  const col = document.querySelector('.main').getBoundingClientRect().left - left;
  const axis = (document.querySelector('.app[data-folded]') ? col - 16 : 44) / 2;
  const sel = rail.querySelector('.rsel');
  if (sel && getComputedStyle(sel).opacity === '1') {
    const r = sel.getBoundingClientRect();
    shapes.push({ what: 'selection pill', left: r.left - left, right: r.right - left });
  }
  return { axis, col, centres, badges, covers, shapes };
}
