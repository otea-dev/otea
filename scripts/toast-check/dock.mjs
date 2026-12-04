// Measures how much of the screen the phone item's dock (Devolver / Aprobar with the doubts of the
// assistant and the delivering agent beside them) takes, at the sizes a review is read at: a phone
// upright (390x844, 360x640), on its side (844x390), and a desk window at 200% zoom (683x384 and
// 640x450, which is 1366x768 and 1280x900 at 200%, where the phone's layout takes over). D-080650: at
// 200% the dock took more than half the screen and the item opened to its title alone.
//
// Per size it reports the dock's height and share of the window, the room left above it for the page
// (at the top of the page), whether Devolver and Aprobar are on screen and what the notices' strips
// hold (a strip scrolls inside itself; its height is what the dock pays). Exit code 1 when the dock
// takes more than DOCK_MAX of the window, or a button is off screen.
//
//   node scripts/toast-check/dock.mjs [--out <dir>] [--max 0.4]
//
// Starts its own Vite dev server (serve.mjs) on a free port and stops it by its process id.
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
const out = resolve(opt('out', join(tmpdir(), 'otea-dock-check')));
const DOCK_MAX = Number(opt('max', '0.4'));
// The diff lines the reader must show whole, at the least, between its head and its moves.
const READER_LINES = Number(opt('lines', '4'));
mkdirSync(out, { recursive: true });

const SIZES = [
  { name: '390x844', w: 390, h: 844, dpr: 3, touch: true },
  { name: '360x640', w: 360, h: 640, dpr: 2, touch: true },
  { name: '844x390', w: 844, h: 390, dpr: 3, touch: true },
  { name: '683x384', w: 683, h: 384, dpr: 2, note: '1366x768 at 200% zoom' },
  { name: '640x450', w: 640, h: 450, dpr: 2, note: '1280x900 at 200% zoom' },
];

function measure() {
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) };
  };
  const dock = rect(document.querySelector('.p-dock'));
  const onScreen = (name) => {
    const b = [...document.querySelectorAll('.p-dock button')].find((x) =>
      (x.textContent || '').trim().startsWith(name),
    );
    if (!b) return false;
    const r = b.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight && r.width > 0;
  };
  return {
    viewport: { w: innerWidth, h: innerHeight },
    dock,
    share: dock ? Math.round((dock.h / innerHeight) * 100) / 100 : null,
    // The page's room above the dock: what the first screen shows of the item.
    room: dock ? dock.top : null,
    title: rect(document.querySelector('.p-title')),
    // The notices together: the box they stand in (it scrolls when they run past its height) and
    // the strips the page asks for in it. Before the box held them, each strip had a height of its own.
    strips: [...document.querySelectorAll('.p-dock .bstrip')].map((el) => ({
      h: Math.round(el.getBoundingClientRect().height),
      more: el.scrollHeight > el.clientHeight + 2,
    })),
    notices: (() => {
      const box = document.querySelector('.p-dock .p-rvn-dock');
      return box
        ? {
            h: Math.round(box.getBoundingClientRect().height),
            scrolls: box.scrollHeight > box.clientHeight + 2,
          }
        : null;
    })(),
    devolver: onScreen('Devolver'),
    aprobar: onScreen('Aprobar'),
  };
}

// The reader (D-480828): opened on the branch's diff, how much of the window is left to the diff
// between what sticks at the sheet's head (its title, the file's name and arrows) and at its foot
// (Devolver, Aprobar), and how many of the diff's lines show whole in it.
function measureReader() {
  const sheet = document.querySelector('.nsheet.p-read');
  const bar = document.querySelector('.p-read .ev-reader-bar');
  const foot =
    document.querySelector('.p-read .ev-reader-foot') ||
    document.querySelector('.p-read .ev-reader-decide');
  if (!sheet || !bar || !foot) return { found: false };
  const top = bar.getBoundingClientRect().bottom;
  const bottom = foot.getBoundingClientRect().top;
  const lines = [...document.querySelectorAll('.p-read .ev-line')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.top >= top - 1 && r.bottom <= bottom + 1;
  });
  return {
    found: true,
    sheetTop: Math.round(sheet.getBoundingClientRect().top),
    barBottom: Math.round(top),
    footTop: Math.round(bottom),
    viewport: innerHeight,
    room: Math.round(bottom - top),
    roomShare: Math.round(((bottom - top) / innerHeight) * 100) / 100,
    lines: lines.length,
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
      deviceScaleFactor: size.dpr,
      hasTouch: !!size.touch,
      isMobile: !!size.touch,
    });
    const page = await ctx.newPage();
    try {
      await page.goto(`${url}?scene=item-advice&phone=1`);
      await page.waitForSelector('.p-dock', { timeout: 15_000 });
      const gotIt = page.getByRole('button', { name: 'Entendido' });
      if (await gotIt.isVisible({ timeout: 1000 }).catch(() => false)) await gotIt.click();
      await page.waitForTimeout(1200);
      const row = { size: size.name, note: size.note ?? '', ...(await page.evaluate(measure)) };
      await page.screenshot({ path: join(out, `dock__${size.name}.png`) });
      rows.push(row);
      const bad = (row.share ?? 1) > DOCK_MAX || !row.devolver || !row.aprobar;
      if (bad) failed = true;
      console.log(
        `${size.name}${size.note ? ` (${size.note})` : ''}: dock ${row.dock?.h}px = ${Math.round((row.share ?? 0) * 100)}% of ${row.viewport.h}px, room above ${row.room}px, notices ${row.notices ? `${row.notices.h}px${row.notices.scrolls ? ' (scrolls)' : ''}` : '-'} of ${row.strips.map((s) => s.h).join('+') || '-'}, Devolver ${row.devolver ? 'on' : 'OFF'} screen, Aprobar ${row.aprobar ? 'on' : 'OFF'} screen${bad ? '  <- FAILS' : ''}`,
      );
      // The reader on the diff.
      await page.locator('.p-file[data-ev-ids="3"]').first().click();
      await page.waitForSelector('.p-read .ev-line', { timeout: 10_000 }).catch(() => undefined);
      await page.waitForTimeout(800);
      row.reader = await page.evaluate(measureReader);
      await page.screenshot({ path: join(out, `reader__${size.name}.png`) });
      const rd = row.reader;
      if (!rd.found || rd.lines < READER_LINES) failed = true;
      console.log(
        `    reader: ${rd.found ? `${rd.room}px of ${rd.viewport}px (${Math.round(rd.roomShare * 100)}%) between its head and its moves, ${rd.lines} diff lines whole${rd.lines < READER_LINES ? '  <- FAILS' : ''}` : 'NOT OPEN'}`,
      );
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  child.kill();
}
writeFileSync(join(out, 'dock-check.json'), JSON.stringify(rows, null, 2));
console.log(`\n${rows.length} sizes, screenshots in ${out}`);
process.exit(failed ? 1 : 0);
