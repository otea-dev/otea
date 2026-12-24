// Fills src/home/generated/ (and the preview pictures in public/) from a picture kit, the folder of real
// captures with one tree per language and theme.
//
//   npm --prefix site run pictures -- <kit folder> [--fallback es]
//
// src/home/pictures.json is the one table: which piece each picture is, how it is cut and how wide its file is.
// Only those are taken, each as WebP at its full width and, when that is over 780 px, at 780 too. What the kit
// does not hand over as a file is taken here, headless: positions of words and rows inside the pieces, the empty
// message box, the picture of the «Diferencia» view, the fault's box from the width report, and the canvas and
// chrome of the diagrams playground (read from a dev server of this site).
// --fallback es: a language whose kit misses a piece shows the other language's pictures and quotes its words.
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { hostname, tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dev } from 'astro';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { privateIn } from './private-data.mjs';

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HOME = join(SITE, 'src/home');
const LANGS = ['es', 'en'];
const THEMES = ['light', 'dark'];
const SMALL = 780;
const PAGES = {
  es: { home: '/', play: '/diagramas/probar/' },
  en: { home: '/en/', play: '/en/diagrams/try/' },
};
// The item whose review the home follows, as each language's kit names it.
const ITEM = { es: 'CAM-1', en: 'CHA-1' };

const args = process.argv.slice(2);
const flag = args.indexOf('--fallback');
const fallback = flag >= 0 ? args.splice(flag, 2)[1] : undefined;
if (!args[0] || (flag >= 0 && !LANGS.includes(fallback))) {
  console.error('Usage: npm --prefix site run pictures -- <kit folder> [--fallback es]');
  process.exit(1);
}
const KIT = resolve(process.env.INIT_CWD ?? process.cwd(), args[0]);
if (!existsSync(join(KIT, 'es'))) {
  console.error(`No picture kit in ${KIT}`);
  process.exit(1);
}
const TABLE = JSON.parse(readFileSync(join(HOME, 'pictures.json'), 'utf8')).pictures;
const WORK = mkdtempSync(join(tmpdir(), 'otea-pictures-'));
const TAKEN = join(WORK, 'taken');
const OUT = join(WORK, 'generated');
mkdirSync(TAKEN);
mkdirSync(OUT);

// What the captures below read, besides the pieces the table names.
const MEASURE = {
  composer: [
    'desk/01-talk-typed--composer',
    { text: 'textarea', box: '.hb-composer' },
    { width: 791, height: 146 },
  ],
  composerM: [
    'phone/01-talk-typed--composer',
    { text: 'textarea', box: '.hb-composer' },
    { width: 406, height: 149 },
  ],
  requestM: [
    'phone/01-talk-thinking--window',
    { bubble: '.hb-mine', words: '.hb-mine .hb-plain' },
    { width: 390, height: 844 },
  ],
  request: ['desk/01-talk-answer--request', { bubble: '.hb-mine', words: '.hb-mine .hb-plain' }],
  turnDesk: [
    'desk/08-your-turn--window',
    { row: '.row[data-k="ITEM"] .band', node: '.row[data-k="ITEM"] svg.nd' },
  ],
  turnAfter: ['desk/08-approved--window', { node: '.row[data-k="ITEM"] svg.nd' }],
  turnPhone: [
    'phone/08-your-turn--window',
    { row: '.row[data-k="ITEM"]', node: '.row[data-k="ITEM"] svg.nd' },
    { width: 390, height: 844 },
  ],
  approvedPhone: [
    'phone/08-approved--window',
    { coming: '.p-fold', toast: '.tcap' },
    { width: 390, height: 844 },
  ],
};
const ALSO = [
  'desk/01-talk-answer--window',
  'phone/01-talk-answer--window',
  'desk/10-compare-difference--view',
  'desk/04-review-diagram--window',
];
const REPORT = 'desk/13-responsive--report';
// The heights of the page's capture that the home shows at each width.
const TALL = { 3840: 1320, 2560: 880, 1920: 660, 1366: 660, 1024: 660, 768: 730, 390: 844 };

// A «-checked» take wins, and a piece with no dark take is shown in light. 09 without «-checked» is wrong in
// either theme, so dark takes the light one.
function piece(lang, theme, name, ext = 'png') {
  const at = (t, n) => join(KIT, lang, t, `${n}.${ext}`);
  const checked = at(theme, `${name}-checked`);
  if (existsSync(checked)) return { file: checked, theme };
  if (!(theme === 'dark' && name.split('/')[1].startsWith('09'))) {
    if (existsSync(at(theme, name))) return { file: at(theme, name), theme };
  }
  return theme === 'dark' ? piece(lang, 'light', name, ext) : undefined;
}

function missingIn(lang) {
  const wanted = new Map();
  for (const spec of Object.values(TABLE)) {
    if (spec.piece) wanted.set(`${spec.piece}.png`, [spec.piece, 'png']);
    if (spec.inner) wanted.set(`${spec.inner}.html`, [spec.inner, 'html']);
  }
  for (const [name] of Object.values(MEASURE)) wanted.set(`${name}.html`, [name, 'html']);
  for (const name of ALSO) wanted.set(`${name}.html`, [name, 'html']);
  wanted.set(`${REPORT}.json`, [REPORT, 'json']);
  return [...wanted]
    .filter(([, [name, ext]]) => !piece(lang, 'light', name, ext))
    .map(([key]) => key);
}

const need = (lang, theme, name, ext) => {
  const found = piece(lang, theme, name, ext);
  if (!found) throw new Error(`no such piece: ${lang}/${theme}/${name}.${ext}`);
  return found.file;
};

const sources = [];
const sourceOf = {};
for (const lang of LANGS) {
  const missing = missingIn(lang);
  if (!missing.length) sourceOf[lang] = lang;
  else if (fallback && fallback !== lang && !missingIn(fallback).length) {
    sourceOf[lang] = fallback;
    console.log(
      `${lang}: the kit misses ${missing.length} pieces, its page shows the ${fallback} ones`,
    );
  } else {
    console.error(`${lang}: the kit misses\n  ${missing.join('\n  ')}`);
    process.exit(1);
  }
  if (!sources.includes(sourceOf[lang])) sources.push(sourceOf[lang]);
}

// What a picture shows is asked of the page or report it was taken of: nothing of anybody's machine, nor
// the name of this account, this computer or whoever commits here (private-data.mjs).
function privateInKit() {
  const names = [
    ...Object.values(TABLE).flatMap((spec) => [spec.piece, spec.inner, spec.with]),
    ...Object.values(MEASURE).map(([name]) => name),
    ...ALSO,
    REPORT,
  ].filter(Boolean);
  const author = spawnSync('git', ['config', 'user.name'], { encoding: 'utf8', windowsHide: true });
  const theirs = [userInfo().username, hostname(), author.stdout?.trim()];
  const found = new Set();
  for (const lang of sources)
    for (const theme of THEMES)
      for (const name of names)
        for (const ext of ['html', 'json']) {
          const file = piece(lang, theme, name, ext)?.file;
          const said = file && privateIn(readFileSync(file, 'utf8'), theirs);
          if (said) found.add(`${file}: ${said}`);
        }
  return [...found];
}
const own = privateInKit();
if (own.length) {
  console.error(`The kit shows what is somebody's own:\n  ${own.join('\n  ')}`);
  process.exit(1);
}

// ── the playground's drawing, its styles written on each element so it stands alone ──────────────────
const PROPS = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variation-settings',
  'letter-spacing',
  'text-transform',
  'paint-order',
  'text-anchor',
  'dominant-baseline',
  'vector-effect',
];
const HTML_PROPS = [
  'position',
  'left',
  'top',
  'right',
  'bottom',
  'width',
  'height',
  'box-sizing',
  'display',
  'color',
  'background-color',
  'padding',
  'margin',
  'line-height',
  'white-space',
  'overflow',
  'text-overflow',
  'border-radius',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variation-settings',
  'letter-spacing',
  'text-transform',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'flex-direction',
  'align-items',
  'justify-content',
  'gap',
  // without these a box's drawn shape paints over its own words
  'z-index',
  'grid-template-columns',
  'grid-template-rows',
  'grid-column-start',
  'grid-column-end',
  'grid-row-start',
  'grid-row-end',
  'align-content',
  'justify-items',
  'align-self',
  'justify-self',
  'text-align',
];

// runs in the page
function freeze({ PROPS, HTML_PROPS }) {
  const world = document.querySelector('.dl-world');
  const copy = world.cloneNode(true);
  const from = [world, ...world.querySelectorAll('*')];
  const to = [copy, ...copy.querySelectorAll('*')];
  from.forEach((e, i) => {
    const s = getComputedStyle(e);
    const svg =
      e instanceof SVGElement &&
      !(e.tagName === 'svg' && e.parentElement.classList.contains('dl-box'));
    const own = e.style.transform;
    let css = (svg ? PROPS : HTML_PROPS).map((p) => `${p}:${s.getPropertyValue(p)}`).join(';');
    if (own && e !== world) css += `;transform:${own}`;
    if (e.classList.contains('dl-box')) css += ';left:0;top:0';
    to[i].setAttribute('style', css);
    for (const a of ['tabindex', 'role', 'aria-pressed', 'title']) to[i].removeAttribute(a);
  });
  for (const e of copy.querySelectorAll('.dl-hit, .dl-halo, title')) e.remove();
  copy.removeAttribute('style');
  const boxes = [...world.querySelectorAll('.dl-box')].map((b) => {
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(b.style.transform);
    return {
      id: b.dataset.id,
      x: +m[1],
      y: +m[2],
      w: b.offsetWidth,
      h: b.offsetHeight,
      label: b.getAttribute('aria-label'),
    };
  });
  const edges = [...world.querySelectorAll('.dl-under .dl-edge[data-id]')]
    .filter((g) => g.querySelector('.dl-line'))
    .map((g) => ({
      id: g.dataset.id,
      d: g.querySelector('.dl-line').getAttribute('d'),
      label: g.getAttribute('aria-label'),
    }));
  const labels = [...world.querySelectorAll('.dl-label')].map((t) => ({
    id: t.closest('.dl-edge').dataset.id,
    x: +t.getAttribute('x'),
    y: +t.getAttribute('y'),
    text: t.textContent,
  }));
  const zones = [...world.querySelectorAll('.dl-zone rect')].map((r) => ({
    id: r.parentElement.dataset.zone,
    x: +r.getAttribute('x'),
    y: +r.getAttribute('y'),
    w: +r.getAttribute('width'),
    h: +r.getAttribute('height'),
  }));
  return { html: copy.innerHTML, boxes, edges, labels, zones };
}

async function open(browser, file, { width = 1440, height = 900, scale = 1 } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  return page;
}

// ── positions inside the pieces, in each piece's own CSS pixels (its pad included, as in its PNG) ────
async function measure(browser, lang) {
  const geo = {};
  for (const [key, [name, wants, view]] of Object.entries(MEASURE)) {
    const page = await open(browser, need(lang, 'light', name, 'html'), view);
    const own = Object.fromEntries(
      Object.entries(wants).map(([k, v]) => [k, v.replace('ITEM', ITEM[lang])]),
    );
    geo[key] = await page.evaluate((wants) => {
      const out = {};
      for (const [k, selector] of Object.entries(wants)) {
        const found = document.querySelector(selector);
        if (!found) continue;
        const r = found.getBoundingClientRect();
        out[k] = [r.x, r.y, r.width, r.height].map((n) => +n.toFixed(1));
        const s = getComputedStyle(found);
        if (found.tagName === 'TEXTAREA') {
          const size = parseFloat(s.fontSize);
          out[`${k}Font`] = [
            size,
            parseFloat(s.lineHeight) || 1.35 * size,
            parseFloat(s.paddingLeft),
            parseFloat(s.paddingTop),
          ];
        }
        if (k === 'words')
          out.wordsFont = [parseFloat(s.fontSize), s.fontFamily.split(',')[0].replaceAll('"', '')];
      }
      return out;
    }, own);
    const missing = Object.keys(wants).filter((k) => !geo[key][k]);
    if (missing.length) throw new Error(`${lang} ${name}: not found ${missing}`);
    await page.close();
  }
  // the phone's message is cut out of its window, round the bubble: its words are not as long in every language
  const [x, y, w] = geo.requestM.bubble;
  geo.requestM.crop = [x - 6, y - 6.5, w + 12, 53].map((n) => +n.toFixed(1));
  // how much of each capture is shown, and the box the width report measured
  const report = JSON.parse(readFileSync(need(lang, 'light', REPORT, 'json'), 'utf8'));
  geo.widths = Object.entries(TALL).map(([w, h]) => {
    const width = Number(w);
    const seen = report.faults.flatMap((f) => f.sightings).find((s) => s.width === width)?.boxes[0];
    return {
      w: width,
      h,
      box: seen ? [seen.x, seen.y, Math.min(seen.w, width - seen.x), seen.h] : null,
      over: seen ? report.faults[0].over : 0,
    };
  });
  return geo;
}

// ── the real empty message box of the conversation, alone on a clear ground ──────────────────────────
async function emptyBoxes(browser, lang) {
  for (const theme of THEMES) {
    for (const [form, width, height] of [
      ['desk', 1440, 900],
      ['phone', 390, 844],
    ]) {
      const file = need(lang, theme, `${form}/01-talk-answer--window`, 'html');
      const page = await open(browser, file, { width, height, scale: 3 });
      const box = await page.evaluate(() => {
        const own = document.querySelector('.hb-composer');
        const { width: w, height: h } = own.getBoundingClientRect();
        const style = document.createElement('style');
        style.textContent =
          '*{transition:none!important;animation:none!important}html,body,body :not(.hb-composer,.hb-composer *){background:transparent!important;box-shadow:none!important;border-color:transparent!important}html::before,html::after,body::before,body::after,body :not(.hb-composer,.hb-composer *)::before,body :not(.hb-composer,.hb-composer *)::after{display:none!important}';
        document.head.append(style);
        for (let p = own; p !== document.documentElement; p = p.parentElement) {
          for (const s of p.parentElement.children) {
            if (s !== p && s.tagName !== 'STYLE' && s.tagName !== 'HEAD')
              s.style.visibility = 'hidden';
          }
        }
        // the same size it has in its window, moved where its shadow has room around it
        Object.assign(own.style, {
          position: 'fixed',
          left: '24px',
          top: '24px',
          right: 'auto',
          bottom: 'auto',
          width: `${w}px`,
          height: `${h}px`,
          margin: '0',
          boxSizing: 'border-box',
        });
        return { w, h };
      });
      await page.setViewportSize({ width: Math.max(width, Math.ceil(box.w) + 48), height });
      await page.waitForTimeout(150);
      await page.screenshot({
        path: join(TAKEN, `${lang}-composer-empty-${form}-${theme}.png`),
        omitBackground: true,
        clip: { x: 0, y: 0, width: Math.ceil(box.w) + 48, height: Math.ceil(box.h) + 48 },
      });
      await page.close();
    }
  }
}

// ── what the product's «Diferencia» view shows of the two captures: its picture and its boxes, sharp ──
async function difference(browser, lang) {
  for (const theme of THEMES) {
    const file = need(lang, theme, 'desk/10-compare-difference--view', 'html');
    const page = await open(browser, file, { width: 1140, height: 835, scale: 5 });
    const clip = await page.evaluate(() => {
      const b = document.querySelector('img.vw-img').getBoundingClientRect();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    });
    await page.screenshot({ path: join(TAKEN, `${lang}-diffview-${theme}.png`), clip });
    await page.close();
  }
}

// ── the canvas: the playground's drawing (laid out across), then the review's (laid out down) ─────────
async function canvas(browser, lang, base) {
  const drawn = {};
  const chrome = {};
  for (const theme of THEMES) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: theme,
    });
    await context.addInitScript((t) => localStorage.setItem('starlight-theme', t), theme);
    const page = await context.newPage();
    page.on('pageerror', (e) => console.error(`playground: ${e.message}`));
    // (the dev server's own live-reload socket is refused by the page's content policy)
    page.on(
      'console',
      (m) =>
        m.type() === 'error' &&
        !m.text().includes('ws://') &&
        console.error(`playground: ${m.text()}`),
    );
    await page.goto(base + PAGES[lang].play, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /^(Abrir|Open)$/ }).click();
    await page
      .locator('input[type=file]')
      .setInputFiles(join(HOME, 'fixtures', `${lang}.diagram.json`));
    await page.waitForTimeout(900);
    await page.mouse.click(700, 800);
    await page.waitForTimeout(3600);
    drawn[theme] = await page.evaluate(freeze, { PROPS, HTML_PROPS });
    // the page's own chrome, each part alone on a clear ground
    await page.addStyleTag({
      content:
        'html,body,.pg,.dl-root,.dl-view{background:transparent!important}.dl-view{visibility:hidden}.pg-toast{display:none}',
    });
    await page.waitForTimeout(400);
    const parts = await page.evaluate(() => {
      const kids = [...document.querySelector('header.pg-top').children]
        .map((c) => c.getBoundingClientRect())
        .filter((r) => r.width > 40);
      const zoom = document.querySelector('.dl-zoom').getBoundingClientRect();
      return {
        kids: kids.map((r) => [r.x, r.y, r.width, r.height]),
        zoom: [zoom.x, zoom.y, zoom.width, zoom.height],
      };
    });
    chrome[theme] = {
      left: parts.kids[0],
      right: parts.kids[parts.kids.length - 1],
      zoom: parts.zoom,
    };
    for (const [name, [x, y, w, h]] of Object.entries(chrome[theme])) {
      await page.screenshot({
        path: join(TAKEN, `${lang}-dg-${name}-${theme}.png`),
        omitBackground: true,
        clip: { x: x - 2, y: y - 2, width: w + 4, height: h + 4 },
      });
    }
    await context.close();

    const found = piece(lang, theme, 'desk/04-review-diagram--window', 'html');
    const down = await open(browser, found.file);
    drawn[`down_${theme}`] = await down.evaluate(freeze, { PROPS, HTML_PROPS });
    // drawn for the light page and shown in the dark one: it keeps its light ground there
    if (theme !== found.theme) drawn[`down_${theme}`].lit = true;
    await down.close();
  }
  writeFileSync(join(OUT, `canvas.${lang}.js`), `window.CANVAS=${JSON.stringify(drawn)};\n`);
  return chrome.dark;
}

// ── the pictures ─────────────────────────────────────────────────────────────────────────────────────
async function embedded(lang, name, index) {
  const html = readFileSync(need(lang, 'light', name, 'html'), 'utf8');
  const found = [];
  for (const [, data] of html.matchAll(/data:image\/(?:png|webp|jpeg);base64,([A-Za-z0-9+/=]+)/g)) {
    const image = Buffer.from(data, 'base64');
    if ((await sharp(image).metadata()).width >= 300) found.push(image);
  }
  if (!found[index]) throw new Error(`${name}: no embedded picture ${index}`);
  return found[index];
}

// Cut, sized and encoded: the full width, and a narrow one when the full one is wide.
async function encode(input, spec, scale) {
  const meta = await sharp(input).metadata();
  let cut = { left: 0, top: 0, width: meta.width, height: meta.height };
  if (spec.crop) {
    const [x, y, w, h] = spec.crop;
    const left = Math.round(x * scale);
    const top = Math.round(y * scale);
    cut = {
      left,
      top,
      width: Math.round(Math.min(meta.width, (x + w) * scale)) - left,
      height: Math.round(Math.min(meta.height, (y + h) * scale)) - top,
    };
  }
  const opaque = (await sharp(input).stats()).isOpaque;
  const at = async (width) => {
    let image = sharp(input)
      .extract(cut)
      .resize({ width, height: Math.round((cut.height * width) / cut.width), fit: 'fill' });
    if (opaque) image = image.removeAlpha();
    return image.webp({ quality: 84, effort: 6 }).toBuffer();
  };
  const px = Math.min(spec.px, cut.width);
  const small = px > SMALL ? SMALL : 0;
  return {
    w: +(cut.width / scale).toFixed(1),
    h: +(cut.height / scale).toFixed(1),
    px,
    small,
    full: await at(px),
    narrow: small ? await at(small) : undefined,
  };
}

// Mostly clear: what it shows stands on whatever is under it.
async function bare(buffer) {
  const image = sharp(buffer);
  if (!(await image.metadata()).hasAlpha) return false;
  const alpha = await image.extractChannel('alpha').raw().toBuffer();
  let clear = 0;
  for (const a of alpha) if (a < 40) clear += 1;
  return clear > 0.55 * alpha.length;
}

async function pictures(lang, geo) {
  const out = {};
  const write = (folder, key, made) => {
    const dir = join(OUT, 'img', lang, folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${key}.webp`), made.full);
    if (made.narrow) writeFileSync(join(dir, `${key}-s.webp`), made.narrow);
  };
  const lightOnly = (name) => name && piece(lang, 'dark', name)?.theme === 'light';
  for (const [key, entry] of Object.entries(TABLE)) {
    // «around» is a crop measured on the page, for each language
    const spec = entry.around ? { ...entry, crop: geo[entry.around].crop } : entry;
    // A piece that will have a dark take and does not yet (the pages' own pictures never will). One that
    // stands in the same view as another («with») waits for that one too: no view mixes the two.
    const waiting =
      spec.themed !== false && (lightOnly(spec.piece ?? spec.inner) || lightOnly(spec.with));
    const takes = {};
    if (spec.inner) {
      const image = await embedded(lang, spec.inner, spec.index);
      takes.any = await encode(image, spec, (await sharp(image).metadata()).width / 390);
    } else if (spec.taken) {
      for (const theme of THEMES) {
        takes[theme] = await encode(
          join(TAKEN, `${lang}-${spec.taken.replace('{theme}', theme)}.png`),
          spec,
          spec.scale,
        );
      }
    } else if (spec.themed === false || waiting) {
      takes.any = await encode(need(lang, 'light', spec.piece, 'png'), spec, spec.scale ?? 3);
    } else {
      for (const theme of THEMES)
        takes[theme] = await encode(need(lang, theme, spec.piece, 'png'), spec, spec.scale ?? 3);
    }
    if (takes.dark?.full.equals(takes.light.full)) {
      takes.any = takes.light;
      delete takes.light;
      delete takes.dark;
    }
    for (const [folder, made] of Object.entries(takes)) write(folder, key, made);
    const { w, h, px, small } = takes.any ?? takes.light;
    out[key] = { themed: !takes.any, w, h, px, small };
    // words on a clear ground, taken on the light page: the dark page gives them that ground back
    if (waiting && takes.any && (await bare(takes.any.full))) out[key].lit = true;
  }
  return out;
}

// ── the preview picture a shared link shows: the home's first screen ──────────────────────────────────
async function previews(browser, base) {
  for (const lang of LANGS) {
    const context = await browser.newContext({
      viewport: { width: 1200, height: 630 },
      colorScheme: 'light',
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto(base + PAGES[lang].home, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1200);
    await page.screenshot({
      path: join(SITE, 'public', `preview-${lang}.jpg`),
      type: 'jpeg',
      quality: 85,
    });
    await context.close();
  }
}

process.env.ASTRO_TELEMETRY_DISABLED = '1';
let server;
let browser;
try {
  server = await dev({ root: SITE, logLevel: 'error', server: { host: '127.0.0.1', port: 4571 } });
  const base = `http://127.0.0.1:${server.address.port}`;
  browser = await chromium.launch({ headless: true });
  const geometry = {};
  const made = {};
  for (const lang of sources) {
    geometry[lang] = await measure(browser, lang);
    await emptyBoxes(browser, lang);
    await difference(browser, lang);
    geometry[lang].dg = await canvas(browser, lang, base);
    made[lang] = await pictures(lang, geometry[lang]);
  }
  const table = Object.fromEntries(
    LANGS.map((l) => [l, { source: sourceOf[l], pictures: made[sourceOf[l]] }]),
  );
  writeFileSync(join(OUT, 'pictures.json'), `${JSON.stringify(table)}\n`);
  writeFileSync(join(OUT, 'geometry.json'), `${JSON.stringify(geometry)}\n`);
  rmSync(join(HOME, 'generated'), { recursive: true, force: true });
  cpSync(OUT, join(HOME, 'generated'), { recursive: true });
  await previews(browser, base);
  console.log(
    `src/home/generated: ${Object.keys(TABLE).length} pictures, from ${sources.join(' and ')}`,
  );
} finally {
  await browser?.close();
  await server?.stop();
  rmSync(WORK, { recursive: true, force: true });
}
