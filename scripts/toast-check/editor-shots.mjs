// The board editor's four small fixes, as pictures and a measure, on the harness page (scenes.ts):
//   head     the summary under the board's name (one paragraph a step) and the line of steps with its
//            heading and its hint
//   agent    «Lo que lee el agente»: its boxes and their titles with air between
//   bar      an item's bar beside its board (Editar tablero, Anterior, Siguiente, Ampliar, Cerrar): the
//            right edge, the top and the height of its buttons at each width of the pane, which must
//            not move (exit code 1 when they do)
// Light and dark, Spanish. Headless, one browser, its own Vite server stopped by process id.
//
//   node scripts/toast-check/editor-shots.mjs --out <folder> [--tag before|after] [--only head,agent,bar]
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const OUT = resolve(arg('out', 'D:/Federico/github/lartweib/otea/.local/backlog/V1/editor'));
const TAG = arg('tag', 'after');
const ONLY = new Set(arg('only', 'head,agent,bar').split(','));
const THEMES = ['light', 'dark'];
const SEEN = [
  'start',
  'talk',
  'agents',
  'board',
  'task',
  'toca',
  'review',
  'round2',
  'quiet',
  'waiting',
  'nofit',
  'tray',
  'editor',
  'lanes',
  'editor-steps',
  'editor-card',
  'editor-hand',
  'editor-reads',
  'editor-publish',
];
const fails = [];

async function open(browser, url, scene, theme, size, extra = '') {
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: 1,
    colorScheme: theme,
    locale: 'es',
  });
  await context.addInitScript(() => {
    localStorage.setItem('otea.languageNote', 'seen');
    localStorage.setItem('otea.lanes', 'apart');
    localStorage.setItem('otea.homeScreenHint', 'dismissed');
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => fails.push(`page error: ${e.message}`));
  await page.goto(`${url}?scene=${scene}&seen=${SEEN.join(',')}${extra}`);
  return { context, page };
}

const shot = async (page, name) => {
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, `${TAG}-${name}.png`) });
};

async function head(browser, url, theme) {
  const { context, page } = await open(browser, url, 'guide-editor', theme, {
    width: 1366,
    height: 900,
  });
  await page.waitForSelector('.se-head .se-dek', { timeout: 15000 });
  await page.waitForTimeout(900);
  await shot(page, `head-${theme}`);
  await context.close();
}

async function agent(browser, url, theme) {
  const { context, page } = await open(browser, url, 'guide-editor', theme, {
    width: 1366,
    height: 1500,
  });
  await page.waitForSelector('.bsp-head', { timeout: 15000 });
  await page.getByRole('radio', { name: 'Lo que lee el agente' }).click();
  await page.waitForSelector('.bsp-agentx', { timeout: 8000 });
  await page.waitForTimeout(700);
  await shot(page, `agent-${theme}`);
  // The air between a box and the title under it, and between a title and its box (px).
  const gaps = await page.evaluate(() => {
    const body = document.querySelector('.bsp-body');
    const kids = body ? [...body.querySelectorAll('.bsp-axl, pre')] : [];
    const out = { aboveTitle: Infinity, belowTitle: Infinity, betweenBoxes: Infinity };
    kids.forEach((el, i) => {
      const prev = kids[i - 1];
      if (!prev) return;
      const gap = el.getBoundingClientRect().top - prev.getBoundingClientRect().bottom;
      if (el.matches('.bsp-axl')) out.aboveTitle = Math.min(out.aboveTitle, gap);
      else if (prev.matches('.bsp-axl')) out.belowTitle = Math.min(out.belowTitle, gap);
      else out.betweenBoxes = Math.min(out.betweenBoxes, gap);
    });
    return out;
  });
  console.log(`agent ${theme} ${JSON.stringify(gaps)}`);
  if (gaps.aboveTitle < 20) fails.push(`agent ${theme}: a title has ${gaps.aboveTitle} px over it`);
  if (gaps.belowTitle < 8)
    fails.push(`agent ${theme}: a box has ${gaps.belowTitle} px under its title`);
  if (gaps.betweenBoxes < 8)
    fails.push(`agent ${theme}: two boxes have ${gaps.betweenBoxes} px between them`);
  await context.close();
}

// The bar's place at each width: the pane is narrowed with the window, and widened with Ampliar.
async function bar(browser, url, theme) {
  const rows = [];
  for (const width of [960, 1100, 1240, 1366, 1600, 1920]) {
    const { context, page } = await open(browser, url, 'guide-task', theme, {
      width,
      height: 860,
    });
    await page.waitForSelector('.sheet-bar .bar-r', { timeout: 15000 });
    // --old-bar: the bar as it was (it wrapped), to picture the fault again.
    if (process.argv.includes('--old-bar'))
      await page.addStyleTag({ content: '.sheet-bar{flex-wrap:wrap;row-gap:6px}' });
    await page.waitForTimeout(1200);
    const m = await page.evaluate(() => {
      const bar = document.querySelector('.sheet-bar');
      const right = document.querySelector('.sheet-bar .bar-r');
      const pane = bar?.closest('.sheet-in');
      const b = bar?.getBoundingClientRect();
      const r = right?.getBoundingClientRect();
      const p = pane?.getBoundingClientRect();
      const cut = [...document.querySelectorAll('.sheet-bar .crumb')].some(
        (e) => e.scrollWidth > e.clientWidth + 1,
      );
      return b && r && p
        ? {
            top: Math.round(r.top - b.top),
            fromEdge: Math.round(p.right - r.right),
            height: Math.round(r.height),
            rows: Math.round(b.height),
            cut,
          }
        : null;
    });
    rows.push({ width, ...m });
    if (width === 1600 || width === 1100) await shot(page, `bar-${width}-${theme}`);
    await context.close();
  }
  console.log(`bar ${theme}`);
  for (const r of rows) console.log(`  ${JSON.stringify(r)}`);
  const first = rows[0];
  for (const r of rows) {
    if (r.top !== first.top) fails.push(`bar ${theme}: its top moved at ${r.width} px (${r.top})`);
    if (r.rows !== first.rows)
      fails.push(`bar ${theme}: its height changed at ${r.width} px (${r.rows})`);
    if (r.fromEdge !== first.fromEdge)
      fails.push(`bar ${theme}: its right edge moved at ${r.width} px (${r.fromEdge})`);
  }
}

const { child, url } = await startVite();
const browser = await chromium.launch({ headless: true });
try {
  for (const theme of THEMES) {
    if (ONLY.has('head')) await head(browser, url, theme);
    if (ONLY.has('agent')) await agent(browser, url, theme);
    if (ONLY.has('bar')) await bar(browser, url, theme);
  }
} finally {
  await browser.close();
  child.kill();
}
if (fails.length > 0) {
  console.log(`\n${fails.length} failed:`);
  for (const f of fails) console.log(`  ${f}`);
  process.exit(1);
}
console.log('\neditor shots ok');
