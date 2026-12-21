// The phone's head, measured on the real page (scenes.ts over the real CSS) at the phone sizes, in both
// themes and both languages. Exit code 1 when a check fails.
//   air      the title row, the strip and the lanes' names do not touch (the hairline under the bar, the
//            row of the mark and the title, the pills, «as» / «tú»)
//   topbar   the project pill and the agents pill are one width, the search button is at the middle of
//            the screen, and a long name is cut inside its pill, never the pill widened
//   chevron  opening «Te toca ahora» turns its chevron only, never the strip's own mark
//   mark     the assistant's living mark is drawn at the centre of its circle (the phone's button, the
//            title, the desk's floating button, the panel's) at the pixel ratios phones have
//   badge    the count on the project pill's corner (what waits in other projects, 5 and 120 too) is
//            whole inside the bar's box and is what a tap on it reaches: on Te toca and Asistente at
//            the phone sizes, and on the desk
//   layers   with the assistant offline and things waiting, the connection's steps and Te toca's list
//            never are open together, the steps lie in the page's flow (the conversation under them),
//            the list is the top layer (every row takes the tap it shows) and closing returns the page
//
//   node scripts/toast-check/phone-head.mjs [--out <dir>] [--shots <tag>] [--langs es] [--only air,topbar,chevron,mark,badge,layers]
//
// --shots <tag> also saves pictures <tag>-<width>-<theme>-<lang>.png in the out folder (badge and layers
// save their own: <tag>-badge-..., <tag>-layers-...).
// Starts its own Vite dev server (serve.mjs) and stops it by its process id.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const opt = (k) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const out = resolve(opt('out') ?? join(tmpdir(), 'otea-phone-head'));
const tag = opt('shots');
const only = (opt('only') ?? 'air,strip,topbar,chevron,mark,badge,layers').split(',');
// the languages the pictures and checks cover (es, en)
const langs = (opt('langs') ?? 'es,en').split(',');
mkdirSync(out, { recursive: true });

const SIZES = [360, 390, 430];
const fails = [];
const log = [];
const check = (ok, what) => {
  if (!ok) fails.push(what);
  const line = `${ok ? 'ok  ' : 'FAIL'} ${what}`;
  log.push(line);
  console.log(line);
};

async function open(
  browser,
  url,
  { w, h = 844, theme, lang, dpr = 2, scene = 'hablar', extra = '', phone = true },
) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: dpr,
    colorScheme: theme,
    reducedMotion: 'reduce',
    isMobile: phone,
    hasTouch: phone,
    locale: lang,
  });
  await ctx.addInitScript(() => {
    localStorage.setItem('otea.languageNote', 'seen');
    // the lanes apart, as the owner's phone shows them (a device that never chose starts so)
    localStorage.setItem('otea.lanes', 'apart');
  });
  const page = await ctx.newPage();
  await page.goto(`${url}?scene=${scene}&phone=${phone ? 1 : 0}${extra}`);
  // the bar's badge is read on Te toca as well, where the page has no conversation
  const ready = scene === 'toca' ? '.topbar .pill' : '.hb-tabs';
  await page.waitForSelector(ready, { timeout: 15000 });
  if (scene !== 'toca')
    await page.waitForSelector('.hb-top > .hb-head', { state: 'attached', timeout: 15000 });
  // the guide's first box lies over the page: «Entendido» puts it away, for the pictures
  const gotIt = page.getByRole('button', { name: /^(Entendido|Got it)$/ });
  const shown = await gotIt
    .waitFor({ state: 'visible', timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  if (shown) {
    await gotIt.click();
    await page.waitForTimeout(1200);
  }
  await page.waitForSelector(ready, { timeout: 15000 });
  await page.waitForTimeout(1500);
  return { ctx, page };
}

const pillsMode = args.includes('--pills');
const OLD = ['air', 'strip', 'topbar', 'chevron', 'mark'];
const { child, url } = await startVite();
console.log('vite pid', child.pid, url);
const browser = await chromium.launch({ headless: true });
try {
  if (pillsMode) await pills(browser, url);
  else {
    if (only.includes('badge')) await badges(browser, url);
    if (only.includes('layers')) await layers(browser, url);
  }
  if (!pillsMode && OLD.some((k) => only.includes(k))) {
    for (const lang of langs) {
      for (const theme of ['light', 'dark']) {
        for (const w of SIZES) {
          const label = `${w}-${theme}-${lang}`;
          const { ctx, page } = await open(browser, url, { w, theme, lang });
          if (tag) await page.screenshot({ path: join(out, `${tag}-${label}.png`) });
          if (only.includes('air')) {
            const m = await page.evaluate(measureAir);
            check(
              m.barToTitle >= 8,
              `${label}: title row ${m.barToTitle}px under the bar's hairline (>= 8)`,
            );
            check(
              m.titleToTabs >= 4,
              `${label}: strip ${m.titleToTabs}px under the title row (>= 4)`,
            );
            check(
              m.tabsToLanes >= 8,
              `${label}: lane names ${m.tabsToLanes}px under the strip (>= 8)`,
            );
          }
          if (only.includes('strip')) {
            // the strip stays one row, its pill against the right edge, with 5, 15 and 120 waiting
            for (const n of [5, 15, 120]) {
              const m = await page.evaluate((count) => {
                document.querySelector('.hb-te-n').textContent = String(count);
                const t = document.querySelector('.hb-tabs').getBoundingClientRect();
                const p = document.querySelector('.hb-te').getBoundingClientRect();
                return { sameRow: Math.abs(t.top - p.top) < 1, right: window.innerWidth - p.right };
              }, n);
              check(
                m.sameRow && Math.abs(m.right - 16) <= 0.5,
                `${label}: ${n} waiting, the pill on the tabs' row (${m.sameRow}), ${m.right}px from the right edge (16)`,
              );
            }
          }
          if (only.includes('topbar')) {
            const m = await page.evaluate(measureBar);
            check(
              Math.abs(m.pill - m.apill) <= 0.5,
              `${label}: project pill ${m.pill}px, agents pill ${m.apill}px (equal)`,
            );
            check(Math.abs(m.mid - w / 2) <= 0.5, `${label}: search centre ${m.mid} of ${w / 2}`);
            check(!m.apillCut, `${label}: agents pill words whole («${m.apillText}»)`);
            // a long name: cut inside the pill, the three boxes unmoved
            const long = await page.evaluate(() => {
              const nm = document.querySelector('.pill .nm');
              if (nm) nm.textContent = 'a-project-with-a-very-long-name-indeed';
              const r = (s) => document.querySelector(s)?.getBoundingClientRect();
              const p = r('.pill');
              const a = r('.tb-end .apill');
              const s = r('.sbtn');
              return {
                pill: p.width,
                apill: a.width,
                mid: s.left + s.width / 2,
                cut: nm ? nm.scrollWidth > nm.clientWidth + 1 : false,
              };
            });
            check(
              Math.abs(long.pill - long.apill) <= 0.5 &&
                Math.abs(long.mid - w / 2) <= 0.5 &&
                long.cut,
              `${label}: a long name is cut (${long.cut}) inside pills of ${long.pill}px / ${long.apill}px`,
            );
          }
          if (only.includes('chevron')) {
            // a DOM click: Playwright's pointer click did not toggle the pill in this harness
            let closed = await page.evaluate(turns);
            if (closed.open) {
              await page.evaluate(() => document.querySelector('.hb-te-head').click());
              await page.waitForTimeout(600);
              closed = await page.evaluate(turns);
            }
            await page.evaluate(() => document.querySelector('.hb-te-head').click());
            await page.waitForTimeout(600);
            const open = await page.evaluate(turns);
            check(
              open.open && open.mark === 'none' && open.chevron !== 'none',
              `${label}: open (${open.open}), Te toca mark turn ${open.mark}, chevron turn ${open.chevron} (closed: ${JSON.stringify(closed)})`,
            );
          }
          await ctx.close();
        }
      }
    }
    if (only.includes('mark')) {
      for (const dpr of [2, 2.625, 3]) {
        for (const scene of ['hablar', 'hablar-sides', 'hablar-assist']) {
          const { ctx, page } = await open(browser, url, {
            w: 390,
            theme: 'dark',
            lang: 'es',
            dpr,
            scene,
          });
          const marks = await page.evaluate(measureMarks);
          for (const m of marks) {
            check(
              Math.abs(m.dx) <= 0.5 && Math.abs(m.dy) <= 0.5,
              `dpr ${dpr} ${scene} ${m.where}: mark centre off its circle by ${m.dx}, ${m.dy} px`,
            );
          }
          await ctx.close();
        }
      }
    }
  }
} finally {
  await browser.close();
  child.kill();
}
writeFileSync(join(out, 'phone-head.log'), log.join('\n'));
console.log(fails.length ? `\n${fails.length} failed` : '\nall ok');
process.exit(fails.length ? 1 : 0);

function measureAir() {
  const r = (sel) => document.querySelector(sel)?.getBoundingClientRect();
  const bar = r('.topbar');
  const title = r('.hb-top > .head');
  const tabs = r('.hb-tabs');
  const lanes = r('.hb-top > .hb-head');
  const lane = document.querySelector('.hb-top > .hb-head .ag')?.getBoundingClientRect();
  const round = (n) => Math.round(n * 10) / 10;
  // the orb is what shows of the title row's top; the lane names' words are what show of theirs
  const mark = r('.hb-top .hb-orb');
  return {
    barToTitle: round((mark?.top ?? title.top) - (bar.bottom - 1)),
    titleToTabs: round(tabs.top - title.bottom),
    tabsToLanes: round((lane?.top ?? lanes.top) - tabs.bottom),
  };
}

function measureBar() {
  const r = (sel) => document.querySelector(sel)?.getBoundingClientRect();
  const a = document.querySelector('.tb-end .apill');
  const s = r('.sbtn');
  const round = (n) => Math.round(n * 10) / 10;
  return {
    pill: round(r('.pill').width),
    apill: round(a.getBoundingClientRect().width),
    mid: round(s.left + s.width / 2),
    apillCut: [...a.children].some(
      (c) => c.offsetParent && c.offsetWidth > 2 && c.scrollWidth > c.clientWidth + 1,
    ),
    apillText: (a.textContent || '').trim(),
  };
}

function turns() {
  const m = document.querySelector('.hb-te-ic .ic');
  const c = document.querySelector('.hb-te-head > .ic');
  const t = (e) => (e ? getComputedStyle(e).transform : 'missing');
  return {
    open: document.querySelector('.hb-te-head')?.getAttribute('aria-expanded') === 'true',
    mark: m ? t(m) : 'none',
    // the strip's mark is drawn only where the words have no room; its own turn is what matters
    chevron: t(c),
  };
}

// Where each mark is drawn, against the circle it stands in (the nearest round ancestor).
function measureMarks() {
  const out = [];
  for (const orb of document.querySelectorAll('.orb')) {
    const canvas = orb.querySelector('canvas');
    if (!canvas || !orb.offsetParent) continue;
    let p = orb.parentElement;
    let circle = null;
    while (p && p !== document.body) {
      const cs = getComputedStyle(p);
      if (/50%|9999|999/.test(cs.borderRadius) && p.getBoundingClientRect().width < 80) {
        circle = p;
        break;
      }
      p = p.parentElement;
    }
    if (!circle) continue;
    const c = canvas.getBoundingClientRect();
    const k = circle.getBoundingClientRect();
    const where = circle.className || circle.tagName;
    out.push({
      where: String(where).split(' ')[0],
      dx: Math.round((c.left + c.width / 2 - (k.left + k.width / 2)) * 10) / 10,
      dy: Math.round((c.top + c.height / 2 - (k.top + k.height / 2)) * 10) / 10,
    });
  }
  return out;
}

// The two ways to hold the strip (--pills): (b) the pill as wide as its content, against the right edge, and
// (a) the tabs and the pill in three equal widths. One sheet for each language and theme: the strip at 360,
// 390 and 430 px, with 5, 15 and 120 waiting.
async function pills(browser, url) {
  const options = {
    b: '',
    a: `.hb:not([data-none]) .hb-tabs{flex:2 1 0;display:grid;grid-template-columns:1fr 1fr;min-width:0}
      .hb:not([data-none]) .hb-tabs button{padding:0 4px;text-align:center}
      .hb:not([data-none]) .hb-te{flex:1 1 0;min-width:0;margin:0}
      .hb:not([data-none]) .hb-te-head{justify-content:center}`,
  };
  for (const lang of ['es', 'en']) {
    for (const theme of ['light', 'dark']) {
      const cells = [];
      for (const [name, css] of Object.entries(options)) {
        for (const w of SIZES) {
          for (const n of [5, 15, 120]) {
            const { ctx, page } = await open(browser, url, { w, theme, lang });
            if (css) await page.addStyleTag({ content: css });
            await page.evaluate((count) => {
              const e = document.querySelector('.hb-te-n');
              if (e) e.textContent = String(count);
            }, n);
            await page.waitForTimeout(200);
            const png = await page.screenshot({ clip: { x: 0, y: 44, width: w, height: 110 } });
            cells.push({ name, w, n, src: `data:image/png;base64,${png.toString('base64')}` });
            await ctx.close();
          }
        }
      }
      const sheet = await browser.newPage({
        viewport: { width: 1500, height: 900 },
        deviceScaleFactor: 1,
      });
      const col = (name) =>
        cells
          .filter((c) => c.name === name)
          .map(
            (c) =>
              `<figure><img src="${c.src}" width="${c.w}"><figcaption>${c.w}px · ${c.n}</figcaption></figure>`,
          )
          .join('');
      await sheet.setContent(
        `<body style="margin:0;padding:16px;font:12px sans-serif;background:#888;display:grid;grid-template-columns:repeat(2,auto);gap:16px;justify-content:start">
        <div><b>(a) three equal widths</b>${col('a')}</div><div><b>(b) the pill as wide as its content</b>${col('b')}</div>
        <style>figure{margin:6px 0}img{display:block}</style></body>`,
      );
      await sheet.waitForTimeout(300);
      const file = join(out, `pills-${theme}-${lang}.png`);
      await sheet.screenshot({ path: file, fullPage: true });
      console.log(file);
      await sheet.close();
    }
  }
}

// The count on the project pill's corner, whole: inside the bar's box (and in what every clipping
// ancestor shows) and what a tap on its top edge reaches. Te toca (the bar is a grid row there) and
// Asistente (the bar is laid over the page), at the phone sizes, and the desk.
async function badges(browser, url) {
  const cases = [
    ...langs.flatMap((lang) =>
      ['light', 'dark'].flatMap((theme) =>
        SIZES.flatMap((w) =>
          ['toca', 'hablar'].map((scene) => ({ lang, theme, w, scene, phone: true })),
        ),
      ),
    ),
    ...['light', 'dark'].map((theme) => ({
      lang: langs[0],
      theme,
      w: 1280,
      h: 800,
      scene: 'toca',
      phone: false,
    })),
  ];
  for (const c of cases) {
    const label = `badge ${c.scene} ${c.w}-${c.theme}-${c.lang}${c.phone ? '' : ' desk'}`;
    const { ctx, page } = await open(browser, url, { ...c, extra: '&elsewhere=30' });
    if (tag)
      await page.screenshot({
        path: join(out, `${tag}-badge-${c.scene}-${c.w}-${c.theme}-${c.lang}.png`),
      });
    for (const count of [30, 120]) {
      const m = await page.evaluate(measureBadge, count);
      check(
        m?.insideBar && m.clipped <= 0.5 && m.reached,
        `${label}, ${count}: badge top ${m?.fromBar}px from the bar's top (>= 0), ${m?.clipped}px cut by a clip, tap reaches it (${m?.reached})`,
      );
    }
    await ctx.close();
  }
}

function measureBadge(count) {
  const b = document.querySelector('.topbar .pelse');
  if (!b) return null;
  b.textContent = String(count);
  // measured at the page's own top: a page that was left scrolled by a pixel moves the bar with it
  window.scrollTo(0, 0);
  const r = b.getBoundingClientRect();
  const bar = document.querySelector('.topbar').getBoundingClientRect();
  const round = (n) => Math.round(n * 10) / 10;
  // what each clipping ancestor leaves of the badge's top, and of its sides
  let clipped = 0;
  for (let p = b.parentElement; p && p !== document.documentElement; p = p.parentElement) {
    const cs = getComputedStyle(p);
    const clips =
      cs.overflow !== 'visible' || cs.clipPath !== 'none' || cs.contain.includes('paint');
    if (!clips) continue;
    const pr = p.getBoundingClientRect();
    clipped = Math.max(
      clipped,
      pr.top - r.top,
      r.bottom - pr.bottom,
      pr.left - r.left,
      r.right - pr.right,
    );
  }
  clipped = Math.max(clipped, -r.top, r.right - window.innerWidth);
  // the pixels at the badge's four corners (inset 2.5 px, a corner is round) and its top middle
  const pts = [
    [r.left + r.width / 2, r.top + 2],
    [r.left + 4, r.top + r.height / 2],
    [r.right - 4, r.top + r.height / 2],
    [r.left + r.width / 2, r.bottom - 2],
  ];
  const reached = pts.every(([x, y]) => {
    const e = document.elementFromPoint(x, y);
    return (
      e &&
      (e === b ||
        b.contains(e) ||
        (e.contains(b) === false && e.closest('.pill') === b.closest('.pill')))
    );
  });
  return {
    fromBar: round(r.top - bar.top),
    insideBar: r.top >= bar.top - 0.5 && r.bottom <= bar.bottom + 0.5,
    clipped: round(Math.max(0, clipped)),
    reached,
  };
}

// The connection's steps and Te toca's list: two ways of opening more than the line they stand on.
async function layers(browser, url) {
  // the phone's sizes in both themes, then the desk's Asistente view and the side panel beside another view
  const desk = { lang: langs[0], w: 1100, h: 800, phone: false };
  const variants = [
    ...langs.flatMap((lang) =>
      ['light', 'dark'].flatMap((theme) => SIZES.map((w) => ({ lang, theme, w, name: String(w) }))),
    ),
    ...['light', 'dark'].map((theme) => ({ ...desk, theme, name: 'desk' })),
    { ...desk, theme: 'dark', scene: 'toca', panel: true, name: 'desk-panel' },
  ];
  for (const v of variants) {
    const { lang, theme } = v;
    const label = `layers ${v.name}-${theme}-${lang}`;
    const { ctx, page } = await open(browser, url, { ...v, extra: '&away=1&elsewhere=30' });
    if (v.panel) {
      await page.evaluate(() => window.openPanel());
      await page.waitForSelector('.hb-away-toggle', { timeout: 15000 });
      await page.waitForTimeout(1500);
    }
    const shot = async (what) => {
      if (tag)
        await page.screenshot({
          path: join(out, `${tag}-layers-${what}-${v.name}-${theme}-${lang}.png`),
        });
    };
    // DOM clicks: Playwright's pointer click did not toggle these in this harness
    const click = async (sel) => {
      await page.evaluate((s) => document.querySelector(s)?.click(), sel);
      await page.waitForTimeout(700);
    };
    // start from both closed
    for (const [sel, att] of [
      ['.hb-away-toggle', '.hb-away-body'],
      ['.hb-te-head', '.hb-te-list'],
    ])
      if (await page.evaluate((s) => !!document.querySelector(s), att)) await click(sel);
    const closed = await page.evaluate(measureLayers);
    await shot('closed');
    // 1. the steps open: in the page's flow, the conversation under them, Te toca shut
    await click('.hb-away-toggle');
    const steps = await page.evaluate(measureLayers);
    await shot('steps');
    check(
      steps.awayOpen && !steps.teOpen && steps.stepsInFlow && steps.tabsBelowSteps,
      `${label}: steps open (${steps.awayOpen}), Te toca shut (${!steps.teOpen}), steps in the flow (${steps.stepsInFlow}: ${steps.stepsPosition}), conversation below them (${steps.tabsBelowSteps}), steps in sight (${steps.stepsInSight})`,
    );
    // 2. Te toca opens: the steps close, the list is on top and every row takes its own tap
    await click('.hb-te-head');
    const te = await page.evaluate(measureLayers);
    await shot('te');
    check(
      te.teOpen && !te.awayOpen && !te.stepsBodyThere,
      `${label}: Te toca open (${te.teOpen}) closes the steps (${!te.awayOpen}, body gone ${!te.stepsBodyThere})`,
    );
    check(
      te.rows > 0 && te.rowsHit === te.rows && te.listCoverage === 1,
      `${label}: ${te.rowsHit} of ${te.rows} rows take the tap they show, ${Math.round(te.listCoverage * 100)}% of the list's points are the list's own`,
    );
    // 3. the steps again: Te toca closes
    await click('.hb-away-toggle');
    const again = await page.evaluate(measureLayers);
    check(
      again.awayOpen && !again.teOpen && !again.teListThere,
      `${label}: steps again (${again.awayOpen}) close Te toca (${!again.teOpen})`,
    );
    // 4. closing returns the page as it was
    await click('.hb-away-toggle');
    const back = await page.evaluate(measureLayers);
    check(
      !back.awayOpen && !back.teOpen && Math.abs(back.tabsTop - closed.tabsTop) <= 0.5,
      `${label}: closed again, conversation's strip at ${back.tabsTop}px (was ${closed.tabsTop})`,
    );
    await ctx.close();
  }
}

function measureLayers() {
  const q = (s) => document.querySelector(s);
  const r = (s) => q(s)?.getBoundingClientRect();
  const round = (n) => Math.round(n * 10) / 10;
  const body = q('.hb-away-body');
  const list = q('.hb-te-list');
  const br = body?.getBoundingClientRect();
  // what stands under the steps: the tabs, and in the side panel (which has none) the strip of what waits
  const tabs = ['.hb-tabs', '.hb-te'].map(r).find((b) => b && b.height > 0) ?? { top: 0 };
  const out = {
    awayOpen: q('.hb-away-toggle')?.getAttribute('aria-expanded') === 'true',
    teOpen: q('.hb-te-head')?.getAttribute('aria-expanded') === 'true',
    stepsBodyThere: !!body,
    teListThere: !!list,
    tabsTop: round(tabs?.top ?? 0),
    stepsPosition: body ? getComputedStyle(body).position : 'none',
    rows: 0,
    rowsHit: 0,
    listCoverage: 1,
  };
  out.stepsInFlow = !body || !['absolute', 'fixed', 'sticky'].includes(out.stepsPosition);
  out.tabsBelowSteps = !br || tabs.top >= br.bottom - 0.5;
  out.stepsInSight =
    !br || (br.top >= 0 && br.top + Math.min(br.height, 120) <= window.innerHeight);
  if (list) {
    const rows = [...list.querySelectorAll('.hb-te-row')];
    out.rows = rows.length;
    out.rowsHit = rows.filter((row) => {
      const b = row.getBoundingClientRect();
      if (b.height === 0) return false;
      const e = document.elementFromPoint(b.left + b.width / 2, b.top + Math.min(b.height / 2, 20));
      return !!e && (row.contains(e) || e.closest('.hb-te-row') === row);
    }).length;
    const lr = list.getBoundingClientRect();
    let own = 0;
    let n = 0;
    for (const fx of [0.1, 0.5, 0.9])
      for (const fy of [0.05, 0.3, 0.6, 0.95]) {
        const x = lr.left + lr.width * fx;
        const y = lr.top + lr.height * fy;
        if (y < 0 || y > window.innerHeight) continue;
        n++;
        const e = document.elementFromPoint(x, y);
        if (e && list.contains(e)) own++;
      }
    out.listCoverage = n ? own / n : 1;
  }
  return out;
}
