// Measures the phone's top bar: how much of the project's name (Reparto) the project pill shows, and
// of the agents pill beside it, at the widths phones come in. D-d223f8: at 360 px the name read «re…»
// and the agents pill «Sin agente de traba…». Exit code 1 when the project's name is cut at a width
// of 360 or more.
//
//   node scripts/toast-check/topbar.mjs [--out <dir>]
//
// Starts its own Vite dev server (serve.mjs) on a free port and stops it by its process id.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const i = args.indexOf('--out');
const out = resolve(i >= 0 ? (args[i + 1] ?? '') : join(tmpdir(), 'otea-topbar-check'));
mkdirSync(out, { recursive: true });

const SIZES = [
  { w: 320, h: 640 },
  { w: 360, h: 640 },
  { w: 375, h: 667 },
  { w: 390, h: 844 },
  { w: 412, h: 915 },
];

function measure() {
  const name = document.querySelector('.pill .nm');
  const words = document.querySelector('.tb-end .apill');
  const box = (el) => (el ? Math.round(el.getBoundingClientRect().width) : null);
  const cut = (el) => (el ? el.scrollWidth > el.clientWidth + 1 : null);
  return {
    pill: box(document.querySelector('.pill')),
    name: { w: box(name), cut: cut(name), text: name?.textContent },
    agents: {
      w: box(words),
      cut: words ? [...words.children].some((c) => c.offsetParent && cut(c)) : null,
      text: (words?.textContent || '').trim(),
    },
    search: box(document.querySelector('.sbtn')),
  };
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
    const ctx = await browser.newContext({
      viewport: { width: size.w, height: size.h },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    });
    const page = await ctx.newPage();
    try {
      await page.goto(`${url}?scene=hablar&phone=1`);
      await page.waitForSelector('.pill .nm', { timeout: 15_000 });
      const gotIt = page.getByRole('button', { name: 'Entendido' });
      if (await gotIt.isVisible({ timeout: 1000 }).catch(() => false)) await gotIt.click();
      await page.waitForTimeout(1500);
      const row = { size: `${size.w}x${size.h}`, ...(await page.evaluate(measure)) };
      await page.screenshot({
        path: join(out, `topbar__${row.size}.png`),
        clip: { x: 0, y: 0, width: size.w, height: 64 },
      });
      rows.push(row);
      const bad = size.w >= 360 && row.name.cut;
      if (bad) failed = true;
      console.log(
        `${row.size}: project pill ${row.pill}px, name ${row.name.w}px «${row.name.text}» ${row.name.cut ? 'CUT' : 'whole'}; agents pill ${row.agents.w}px «${row.agents.text}» ${row.agents.cut ? 'cut' : 'whole'}${bad ? '  <- FAILS' : ''}`,
      );
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  child.kill();
}
writeFileSync(join(out, 'topbar-check.json'), JSON.stringify(rows, null, 2));
console.log(`\n${rows.length} widths, screenshots in ${out}`);
process.exit(failed ? 1 : 0);
