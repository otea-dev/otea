// Pictures of the recording, GIF and PDF views of a review and of the phone's review (review-media.tsx),
// over real small files made here with ffmpeg and the browser's own PDF printer:
//
//   node scripts/toast-check/review-media.mjs --out <dir>
//
// Needs ffmpeg on the PATH. The files are made in a folder under the system temp dir and served to the
// page by the browser's own request routing: no Otea server, no home of anyone.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startVite } from './serve.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const out = resolve(opt('out', '.'));
mkdirSync(out, { recursive: true });
const media = mkdtempSync(join(tmpdir(), 'otea-review-media-'));
const at = (name) => join(media, name);
const ffmpeg = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);

// Two rounds of a recording (VP9, which every Chromium plays) and of a GIF; round 2 moved its colours.
const clip = (name, filter) =>
  ffmpeg(
    ...['-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=25:duration=2', '-vf', filter],
    ...['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', at(name)],
  );
clip('2.mp4', 'hue=h=0');
clip('12.mp4', 'hue=h=100');
const loop = (name, filter) =>
  ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=200x150:rate=10:duration=1.2', '-vf', filter, at(name));
loop('3.gif', 'hue=h=0');
loop('13.gif', 'hue=h=140');
writeFileSync(at('15.log'), '42 passed\n');

const manual = (round) => {
  const pages = Array.from({ length: 8 }, (_, i) => ({
    title: `Capítulo ${i + 1}`,
    text: 'Las devoluciones son gratis durante treinta días desde la entrega del pedido.',
  }));
  if (round === 2) {
    pages[1].text =
      'Las devoluciones son gratis durante sesenta días desde la entrega del pedido, sin etiqueta.';
    pages.splice(4, 0, { title: 'Envíos', text: 'El envío es gratis desde 40 euros.' });
  }
  return `<style>body{font:18px/1.6 Georgia,serif;margin:0}section{height:620px;padding:48px;break-after:page}
h1{font:600 30px system-ui}</style>${pages
    .map((p) => `<section><h1>${p.title}</h1><p>${p.text}</p></section>`)
    .join('')}`;
};
const shop = (banner) =>
  `<body style="margin:0;font:16px system-ui;background:#f6f4ef">
<header style="padding:18px 28px;background:#1d3b36;color:#fff;font-size:22px">Tienda</header>
${banner ? '<div style="background:#f4b942;padding:14px 28px">Envío gratis esta semana</div>' : ''}
<main style="padding:28px;display:grid;grid-template-columns:repeat(3,1fr);gap:18px">
${[1, 2, 3, 4, 5, 6].map((n) => `<div style="background:#fff;border-radius:12px;height:150px;padding:16px">Producto ${n}</div>`).join('')}
</main></body>`;

let browser;
let vite;
const errors = [];
try {
  vite = await startVite();
  browser = await chromium.launch();

  const maker = await browser.newPage({ viewport: { width: 900, height: 620 } });
  for (const [round, id] of [
    [1, 4],
    [2, 14],
  ]) {
    await maker.setContent(manual(round));
    await maker.pdf({ path: at(`${id}.pdf`), width: '600px', height: '720px' });
  }
  for (const [banner, id] of [
    [false, 1],
    [true, 11],
  ]) {
    await maker.setContent(shop(banner));
    await maker.screenshot({ path: at(`${id}.png`) });
  }
  await maker.close();

  const TYPES = {
    1: 'png',
    2: 'mp4',
    3: 'gif',
    4: 'pdf',
    11: 'png',
    12: 'mp4',
    13: 'gif',
    14: 'pdf',
    15: 'log',
  };
  const MIME = {
    png: 'image/png',
    mp4: 'video/mp4',
    gif: 'image/gif',
    pdf: 'application/pdf',
    log: 'text/plain',
  };
  const facts = (id) => {
    const type = TYPES[id];
    if (type === 'mp4') return { fps: 25, frames: 50, duration: 2, width: 480, height: 270 };
    if (type === 'gif') return { frames: 12, duration: 1.2, width: 200, height: 150 };
    return {};
  };

  const serve = async (context) => {
    await context.route('**/api/evidence/*/file', (route) => {
      const id = Number(/evidence\/(\d+)/.exec(route.request().url())?.[1]);
      const body = readFileSync(at(`${id}.${TYPES[id]}`));
      const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '');
      const headers = { 'accept-ranges': 'bytes', 'content-type': MIME[TYPES[id]] };
      if (!range) return route.fulfill({ status: 200, headers, body });
      const from = Number(range[1]);
      const to = range[2] ? Number(range[2]) : body.length - 1;
      return route.fulfill({
        status: 206,
        headers: { ...headers, 'content-range': `bytes ${from}-${to}/${body.length}` },
        body: body.subarray(from, to + 1),
      });
    });
    await context.route('**/api/items/*/hand-in*', (route) => {
      const round = Number(new URL(route.request().url()).searchParams.get('round'));
      const ids = Object.keys(TYPES)
        .map(Number)
        .filter((id) => (id < 10 ? 1 : 2) === round);
      return route.fulfill({
        json: {
          items: ids.map((evidence) => ({
            evidence,
            sha256: `sha${evidence}`,
            changed: round > 1,
            mark: { seen: false, seenAt: null, verdict: null },
            facts: { state: 'ready', ...facts(evidence) },
          })),
        },
      });
    });
    await context.route('**/api/items/*/review-marks', (route) => route.fulfill({ json: {} }));
    await context.route('**/api/items/*/notes', (route) => route.fulfill({ json: {} }));
  };

  const FORMS = {
    desk: { viewport: { width: 1366, height: 800 } },
    phone: {
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    },
  };

  for (const theme of ['light', 'dark']) {
    for (const [form, options] of Object.entries(FORMS)) {
      const context = await browser.newContext({ ...options, colorScheme: theme, locale: 'es-ES' });
      await serve(context);
      const page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      const open = async (query) => {
        await page.goto(`${vite.url}review-media.html?theme=${theme}&${query}`);
      };
      const shot = async (name) => {
        await page.waitForTimeout(600);
        await page.screenshot({ path: join(out, `${name}-${form}-${theme}.png`) });
      };
      const press = (name) => page.getByRole('button', { name, exact: true }).first().click();
      const has = async (selector) => {
        await page.locator(selector).first().waitFor({ state: 'visible', timeout: 30_000 });
      };

      if (form === 'desk') {
        await open('view=video');
        await has('.rv-time i');
        for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowRight');
        // A box on the frame of round 2, then on to see it drawn.
        const frame = await page.locator('.rv-vpane[data-which="after"] .rv-frame').boundingBox();
        await page.mouse.move(frame.x + frame.width * 0.2, frame.y + frame.height * 0.2);
        await page.mouse.down();
        await page.mouse.move(frame.x + frame.width * 0.55, frame.y + frame.height * 0.6, {
          steps: 5,
        });
        await page.mouse.up();
        // The box drawn is shown on its frame, with its tick on the scrubber.
        await has('.rv-box');
        await has('.rv-tick');
        await shot('video');
        await press('Capas');
        await shot('video-overlay');

        await open('view=gif');
        await has('.rv-time i');
        for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
        await shot('gif');

        await open('view=pdf');
        await has('.rv-pages h4');
        await has('.rv-pdf .vw-img');
        await shot('pdf');
        await press('Texto con cambios');
        await shot('pdf-texto');
      } else {
        await open('view=phone');
        await has('.rvp .vw-img');
        await shot('tarjeta-captura');
        await press('Siguiente');
        await has('.rv-time i');
        await shot('tarjeta-video');
        await press('Siguiente');
        await has('.rv-time i');
        await press('Siguiente');
        await has('.rv-pages button');
        await has('.rv-pdf .vw-img');
        await shot('tarjeta-pdf');
        await press('Aprobar');
        await shot('aprobar');
        await page.locator('.rvp-pill').click();
        await shot('lista');

        await open('view=phone&offline=1');
        await has('.rvp .vw-img');
        await press('Hay que cambiarlo');
        await page.locator('.rvp-note textarea').fill('El banner empuja los productos.');
        await shot('nota-sin-conexion');
      }
      await context.close();
    }
  }
} finally {
  await browser?.close();
  vite?.child.kill();
  rmSync(media, { recursive: true, force: true });
}
console.log(errors.length ? `page errors:\n${[...new Set(errors)].join('\n')}` : 'no page errors');
console.log(`pictures in ${out}`);
