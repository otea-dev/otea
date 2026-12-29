// Measures the top bar. On the desk: the project pill and the agents pill are as wide as each other,
// each at the app's 16 px from its edge, the mark in the middle, a name whole while there is room,
// the notice never on a pill, the two widths gliding together (at once with less motion), and
// «Buscar» in the rail, open and folded, not in the bar. On the phone, how much of the project's name (Reparto) the project pill shows, and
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

const DESK = [1024, 1280, 1366, 1900, 2560];
const NAMES = {
  short: 'Hm',
  long: 'web-de-la-tienda-artesanal-y-sus-campañas',
  huge: 'web-de-la-tienda-artesanal-y-sus-campañas-de-temporada-con-envios-a-todo-el-pais',
};

async function desk(browser, url, say) {
  const open = async (width, scene, motion = 'reduce') => {
    const ctx = await browser.newContext({
      viewport: { width, height: 800 },
      locale: 'es',
      reducedMotion: motion,
    });
    await ctx.addInitScript(() => {
      localStorage.setItem('otea.languageNote', 'seen');
      localStorage.setItem('otea.language', 'es');
    });
    const page = await ctx.newPage();
    await page.goto(`${url}?scene=${scene}&off=1`);
    await page.waitForSelector('.pill .nm', { timeout: 20_000 });
    await page.waitForTimeout(800);
    return { ctx, page };
  };
  const boxes = (page) =>
    page.evaluate(() => {
      const r = (s) => {
        const e = document.querySelector(s);
        if (!e) return null;
        const b = e.getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom };
      };
      const nm = document.querySelector('.tb-start .pill .nm');
      return {
        vw: document.documentElement.clientWidth,
        project: r('.tb-start > .pill'),
        agents: r('.tb-end > .apill'),
        side: r('.tb-start'),
        mark: r('.topbar .brand'),
        nameCut: nm.scrollWidth > nm.clientWidth,
        inBar: !!document.querySelector('.topbar [data-search]'),
        inRail: !!document.querySelector('.rail [data-search]'),
      };
    });
  const wrong = (b) => {
    const out = [];
    if (!b.project || !b.agents) return ['a pill is missing'];
    if (Math.abs(b.project.w - b.agents.w) > 1) out.push(`pills ${b.project.w} / ${b.agents.w}`);
    if (Math.abs(b.project.x - 16) > 1 || Math.abs(b.vw - b.agents.r - 16) > 1)
      out.push(`edges ${b.project.x} / ${b.vw - b.agents.r}`);
    if (Math.abs(b.mark.x + b.mark.w / 2 - b.vw / 2) > 1)
      out.push(`mark ${b.mark.x + b.mark.w / 2} of ${b.vw}`);
    if (b.nameCut && b.project.w < b.side.w - 1) out.push('name cut with room left');
    if (b.inBar || !b.inRail) out.push(`search: bar ${b.inBar} rail ${b.inRail}`);
    return out;
  };

  for (const width of DESK)
    for (const scene of ['toca', 'hablar']) {
      const { ctx, page } = await open(width, scene);
      for (const [key, name] of Object.entries(NAMES))
        for (const working of [0, 3])
          for (const elsewhere of [0, 30]) {
            await page.evaluate((o) => window.setBar(o), { name, working, elsewhere });
            await page.waitForTimeout(120);
            const b = await boxes(page);
            say(
              `desk ${width} ${scene} ${key} name, ${working} working, ${elsewhere} elsewhere (${Math.round(b.project?.w)}px)`,
              wrong(b),
            );
          }
      for (const msg of ['Anotado', `${'No se pudo mover el ítem a la revisión. '.repeat(3)}`]) {
        await page.evaluate((m) => window.raiseToast({ msg: m }), msg);
        await page.waitForTimeout(900);
        const hit = await page.evaluate(() => {
          const c = document.querySelector('.toast .tcap')?.getBoundingClientRect();
          if (!c) return 'no notice';
          return [...document.querySelectorAll('.tb-start > *, .tb-end > *')].some((e) => {
            const p = e.getBoundingClientRect();
            return c.left < p.right && c.right > p.left && c.top < p.bottom && c.bottom > p.top;
          })
            ? 'on a pill'
            : '';
        });
        say(`desk ${width} ${scene} notice of ${msg.length} letters`, hit ? [hit] : []);
      }
      await ctx.close();
    }

  // The widths glide, both at once; with less motion they are there at once.
  for (const motion of ['no-preference', 'reduce']) {
    const { ctx, page } = await open(1900, 'toca', motion);
    const name = NAMES.short;
    await page.evaluate((n) => window.setBar({ name: n, working: 0, elsewhere: 0 }), name);
    await page.waitForTimeout(600);
    const seen = await page.evaluate(async (long) => {
      const w = () => [
        document.querySelector('.tb-start > .pill').getBoundingClientRect().width,
        document.querySelector('.tb-end > .apill').getBoundingClientRect().width,
      ];
      const out = [w()];
      window.setBar({ name: long, working: 3, elsewhere: 0 });
      const from = performance.now();
      while (performance.now() - from < 500) {
        await new Promise((ok) => requestAnimationFrame(ok));
        out.push(w());
      }
      return out;
    }, NAMES.long);
    const [first, last] = [seen[0][0], seen.at(-1)[0]];
    const between = seen.filter(([a]) => a > first + 2 && a < last - 2).length;
    const apart = Math.max(...seen.map(([a, b]) => Math.abs(a - b)));
    const out = [];
    if (last - first < 20) out.push(`no change: ${first} to ${last}`);
    if (apart > 2) out.push(`apart by ${apart} on the way`);
    if (motion === 'reduce' ? between > 0 : between < 3) out.push(`${between} frames between`);
    say(`desk glide, motion ${motion} (${Math.round(first)} to ${Math.round(last)})`, out);
    await ctx.close();
  }

  // «Buscar» from the rail: open and folded, by mouse and by Ctrl+K, the focus back after it.
  for (const width of [721, 1024, 1900]) {
    const { ctx, page } = await open(width, 'toca');
    const button = page.locator('.rail [data-search]');
    for (const folded of [false, true]) {
      if (folded) await page.locator('.rhead .ibtn').click();
      await page.waitForTimeout(700);
      const out = [];
      const box = await button.boundingBox();
      if (!box || box.width < 30 || (folded && box.x + box.width > 16 + 60 + 1))
        out.push(`row ${JSON.stringify(box)}`);
      await button.hover();
      await page.waitForTimeout(600);
      const tip = await page.evaluate(() => {
        const t = document.querySelector('.tip');
        return t && Number(getComputedStyle(t).opacity) > 0.5 ? t.textContent : '';
      });
      if (folded ? !/^Buscar/.test(tip) : tip) out.push(`tip «${tip}»`);
      await button.click();
      const dialog = page.getByRole('dialog', { name: 'Buscar' });
      if (!(await dialog.isVisible().catch(() => false))) out.push('no dialog by mouse');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      const back = await page.evaluate(() => document.activeElement?.hasAttribute('data-search'));
      if (!back) out.push('focus not back');
      await page.keyboard.press('Control+k');
      await page.waitForTimeout(300);
      if (!(await dialog.isVisible().catch(() => false))) out.push('no dialog by Ctrl+K');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      await page.mouse.move(width / 2, 700);
      say(`desk ${width} search in the ${folded ? 'folded ' : ''}rail`, out);
    }
    await ctx.close();
  }
}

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
const browser = await chromium.launch({ headless: true }).catch((e) => {
  child.kill();
  throw new Error(
    `no Chromium (npx playwright-core install chromium): ${e.message.split('\n')[0]}`,
  );
});
const rows = [];
let failed = false;
try {
  await desk(browser, url, (name, wrong) => {
    if (wrong.length) failed = true;
    console.log(`${name} ${wrong.length ? `FAIL ${wrong.join('; ')}` : 'ok'}`);
  });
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
