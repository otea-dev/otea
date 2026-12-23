// The review's code, prose and data views in a real browser (review-code.tsx), built for production:
// how long to the first paint, how long a frame of a scroll takes, how much memory and how many nodes
// the page holds, and pictures at 1366 and 390, light and dark.
//   node scripts/toast-check/review-code-check.mjs [--out <folder>] [--no-pictures] [--no-measures]
//        [--slow 4]
// Serves its own build from a temporary folder on a free port. Needs Playwright's Chromium.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';
import { hoverOnly } from '../../ui/src/styles/hover-only.ts';
import { phoneByHeight } from '../../ui/src/styles/phone-media.ts';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const at = args.indexOf('--out');
const out = resolve(at >= 0 ? args[at + 1] : join(tmpdir(), 'otea-review-code'));
mkdirSync(out, { recursive: true });

const built = mkdtempSync(join(tmpdir(), 'otea-review-build-'));
const config = {
  root: here,
  configFile: false,
  logLevel: 'error',
  plugins: [react()],
  css: { postcss: { plugins: [hoverOnly(), phoneByHeight()] } },
  build: {
    outDir: built,
    emptyOutDir: true,
    rollupOptions: { input: join(here, 'review-code.html') },
  },
  preview: { port: 4981, host: '127.0.0.1' },
};
await build(config);
const server = await preview(config);
const base = `${server.resolvedUrls.local[0]}review-code.html`;
const browser = await chromium.launch({ headless: true });
const errors = [];

const SCROLLER = { code: '.rv-code', prose: '.rv-prose', data: '.rv-tablewrap', json: '.rv-json' };
// What each view is measured with: everything it has, not only what changed.
const ALL = { code: 'Todo el cambio', data: 'Todas las filas' };

async function open(view, { phone = false, theme = 'light', query = '' } = {}) {
  const context = await browser.newContext(
    phone
      ? {
          viewport: { width: 390, height: 844 },
          deviceScaleFactor: 2,
          hasTouch: true,
          isMobile: true,
        }
      : { viewport: { width: 1366, height: 768 } },
  );
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`${view}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${view}: ${m.text()}`));
  if (slow > 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
  }
  await page.goto(`${base}?view=${view}&theme=${theme}${phone ? '&phone=1' : ''}${query}`);
  await page.waitForFunction(() => window.painted !== undefined, undefined, { timeout: 60_000 });
  return { context, page };
}

async function memory(cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  const { usedSize } = await cdp.send('Runtime.getHeapUsage');
  const { nodes } = await cdp.send('Memory.getDOMCounters');
  return { mb: Math.round(usedSize / 1024 / 1024), nodes };
}

// Whether something of the content is drawn in what is in sight of the scroller.
const DRAWN = `(el) => {
  const content = '.rv-ln, .rv-gap, .rv-file > header, .rv-block, tr.rv-tr, .rv-jl, .rv-changes li';
  const box = el.getBoundingClientRect();
  return [0.3, 0.4, 0.5, 0.6, 0.7].some((y) =>
    document.elementFromPoint(box.left + Math.min(420, box.width / 2), box.top + box.height * y)?.closest(content),
  );
}`;

// Scrolls 260 px each frame and times every frame; then over the same way again, not timed (looking
// at what is drawn costs a layout), counts the frames that show nothing.
const scroll = (page, selector, frames) =>
  page.evaluate(
    async ([selector, frames, drawn]) => {
      const el = document.querySelector(selector);
      const shown = new Function(`return ${drawn}`)();
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const times = [];
      let was = await frame();
      for (let i = 0; i < frames; i++) {
        el.scrollTop += 260;
        const now = await frame();
        times.push(now - was);
        was = now;
      }
      let blank = 0;
      el.scrollTop = 0;
      await frame();
      await frame();
      for (let i = 0; i < frames; i++) {
        el.scrollTop += 260;
        await frame();
        if (!shown(el)) blank++;
      }
      times.sort((a, b) => a - b);
      const q = (p) => Math.round(times[Math.floor((times.length - 1) * p)] * 10) / 10;
      return {
        median: q(0.5),
        p95: q(0.95),
        max: q(1),
        over33: times.filter((t) => t > 33.4).length,
        blank,
        scrolled: Math.round(el.scrollTop),
        height: el.scrollHeight,
      };
    },
    [selector, frames, DRAWN],
  );

// A long jump, as a dragged scroll bar makes: the time until the content is there.
const jump = (page, selector) =>
  page.evaluate(
    async ([selector, drawn]) => {
      const el = document.querySelector(selector);
      const shown = new Function(`return ${drawn}`)();
      const start = performance.now();
      el.scrollTop = el.scrollHeight / 2;
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        if (shown(el)) return Math.round(performance.now() - start);
      }
      return -1;
    },
    [selector, DRAWN],
  );

// `--slow 4` measures with the processor four times slower, as a modest laptop or phone.
const slow = args.indexOf('--slow') >= 0 ? Number(args[args.indexOf('--slow') + 1]) : 1;

if (!args.includes('--no-measures')) {
  if (slow > 1) console.log(`processor slowed ${slow} times`);
  for (const view of ['code', 'data', 'prose', 'json']) {
    const paints = [];
    for (let i = 0; i < 3; i++) {
      const { context, page } = await open(view);
      paints.push(Math.round(await page.evaluate(() => window.painted)));
      await context.close();
    }
    const { context, page } = await open(view);
    const cdp = await context.newCDPSession(page);
    if (ALL[view]) await page.getByRole('button', { name: ALL[view] }).click();
    await page.waitForTimeout(800);
    const before = await memory(cdp);
    const run = await scroll(page, SCROLLER[view], 240);
    const after = await memory(cdp);
    const leap = await jump(page, SCROLLER[view]);
    console.log(
      `${view}: first paint ${paints.toSorted((a, b) => a - b)[1]} ms (median of 3: ${paints.join(', ')}); ` +
        `frames median ${run.median} p95 ${run.p95} max ${run.max} ms, ${run.over33}/240 over 33 ms, ${run.blank} blank; ` +
        `jump ${leap} ms; heap ${before.mb} -> ${after.mb} MB; nodes ${before.nodes} -> ${after.nodes}; scroll height ${run.height}`,
    );
    await context.close();
  }
}

if (!args.includes('--no-pictures')) {
  for (const view of ['code', 'prose', 'data', 'json'])
    for (const theme of ['light', 'dark'])
      for (const phone of [false, true]) {
        const { context, page } = await open(view, { phone, theme });
        await page.waitForTimeout(900);
        await page.screenshot({ path: join(out, `${view}-${phone ? 390 : 1366}-${theme}.png`) });
        await context.close();
      }
  for (const theme of ['light', 'dark']) {
    const { context, page } = await open('code', { theme });
    await page.getByRole('button', { name: 'Dividido' }).click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(out, `code-split-1366-${theme}.png`) });
    await context.close();
  }
  console.log(`pictures in ${out}`);
}

await browser.close();
server.httpServer.close();
rmSync(built, { recursive: true, force: true });
console.log(
  errors.length ? `errors:\n${[...new Set(errors)].slice(0, 10).join('\n')}` : 'no page errors',
);
process.exit(errors.length ? 1 : 0);
