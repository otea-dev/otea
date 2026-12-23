// The phone's review of a hand-in, end to end, on a served desk with a paired phone page at 390: an
// agent hands in a second round (a capture, a recording, a GIF, a PDF); the person opens the task on
// the phone and the review, presses Aprobar with files unseen and is asked, sees each file, judges,
// leaves a note, writes one with no connection and comes back, and sends the round back; `otea show`
// prints both notes and says the same count of files not seen. A new round arrives while the review
// is open: it is said, nothing is approved until it is looked at, and a second press approves.
//
//   node scripts/toast-check/review-phone-e2e.mjs [--out <dir>]
//
// With --out it keeps pictures in Spanish: the phone at 390, light and dark, and the desk's recording,
// GIF and PDF at 1366. Everything runs in a throwaway folder with its own OTEA_HOME and a free port:
// never your own Otea or port 4400. The phone reaches it at a name the browser maps to this computer
// and takes for a secure origin, as over Tailscale (the offline queue needs one).
// Needs a built UI (npm run build:ui), Playwright's Chromium and ffmpeg.
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { watchFailedViews } from './failed-views.mjs';
import { toastOverReview } from './over-review.mjs';

const exec = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? resolve(args[outAt + 1]) : undefined;
if (out) mkdirSync(out, { recursive: true });

const run = mkdtempSync(join(tmpdir(), 'otea-review-phone-'));
const home = join(run, 'home');
const project = join(run, 'tienda');
const assets = join(run, 'assets');
for (const dir of [home, project, assets]) mkdirSync(dir, { recursive: true });

const env = {
  ...process.env,
  OTEA_HOME: home,
  LC_ALL: 'en_US.UTF-8',
  LANG: 'en_US.UTF-8',
  OTEA_SESSION_READ_MS: '60000',
};
delete env.LC_MESSAGES;
delete env.OTEA_AGENT;
const otea = async (argv, as) => {
  const full = [join(repo, 'bin', 'otea.mjs'), ...(as ? ['--as', as] : []), ...argv];
  try {
    return (await exec(process.execPath, full, { cwd: project, env, windowsHide: true })).stdout;
  } catch (error) {
    throw new Error(`otea ${argv.join(' ')} failed: ${error.stderr || error.message}`);
  }
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// A name of nobody's that the browser resolves to this computer and takes for a secure origin.
const LAN = 'phone.localhost';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const TITLE = 'Mostrar el envío gratis en el carrito';
const NAMES = ['carrito.png', 'transicion.mp4', 'cargando.gif', 'manual.pdf'];

const shop = (round) => `<!doctype html><meta charset="utf-8">
<body style="margin:0;font:16px system-ui;background:#fbf7f0;color:#221e1a">
<header style="padding:18px 20px;background:#22324a;color:#fff;font-size:22px">Tienda del faro</header>
${round > 1 ? `<div style="padding:18px 20px;background:#ffd66b;font-weight:600">Envío gratis desde ${round > 2 ? 30 : 40} €</div>` : ''}
<main style="padding:20px;display:grid;gap:14px">
${['Linterna de latón', 'Brújula de bolsillo', 'Cuaderno de bitácora']
  .map(
    (name, i) =>
      `<div style="display:flex;justify-content:space-between;padding:18px;background:#fff;border:1px solid #e6dccb;border-radius:12px"><b>${name}</b><span>${(i + 1) * 12},00 €</span></div>`,
  )
  .join('')}
<button style="padding:14px;border:0;border-radius:999px;background:${round > 1 ? '#a3461f' : '#22324a'};color:#fff;font-size:16px">Pagar</button>
</main></body>`;

const manual = (round) => {
  const pages = Array.from({ length: 6 }, (_, i) => ({
    title: `Capítulo ${i + 1}`,
    text: 'Las devoluciones son gratis durante treinta días desde la entrega del pedido.',
  }));
  if (round > 1) {
    pages[1].text = `Las devoluciones son gratis durante ${round > 2 ? 'noventa' : 'sesenta'} días desde la entrega, sin etiqueta.`;
    pages.splice(3, 0, { title: 'Envíos', text: 'El envío es gratis desde 40 euros.' });
  }
  return `<style>body{font:18px/1.6 Georgia,serif;margin:0}section{height:620px;padding:48px;break-after:page}h1{font:600 30px system-ui}</style>${pages
    .map((p) => `<section><h1>${p.title}</h1><p>${p.text}</p></section>`)
    .join('')}`;
};

const ffmpeg = (...a) => {
  const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...a], { windowsHide: true });
  assert.equal(made.status, 0, `ffmpeg failed: ${made.stderr}`);
};

async function makeAssets(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  for (const round of [1, 2, 3, 4]) {
    const dir = join(assets, `round-${round}`);
    mkdirSync(dir, { recursive: true });
    await page.setViewportSize({ width: 390, height: 640 });
    await page.setContent(shop(round));
    await page.screenshot({ path: join(dir, 'carrito.png') });
    await page.setContent(manual(round));
    await page.pdf({ path: join(dir, 'manual.pdf'), width: '600px', height: '720px' });
    ffmpeg(
      ...['-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=25:duration=2'],
      ...['-vf', `hue=h=${round * 60}`, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p'],
      join(dir, 'transicion.mp4'),
    );
    ffmpeg(
      ...['-f', 'lavfi', '-i', 'testsrc=size=240x160:rate=8:duration=1'],
      ...['-vf', `hue=h=${round * 80}`],
      join(dir, 'cargando.gif'),
    );
  }
  await context.close();
}

let item;
async function handIn(round, note, replies = 0) {
  await otea(['next', '--claim'], 'quill');
  for (const name of NAMES) {
    await otea(['attach', item, join(assets, `round-${round}`, name)], 'quill');
  }
  await otea(['update', item, '--field', `What I did=Vuelta ${round} del envío gratis.`], 'quill');
  // The person's notes are answered, or the step is not handed in.
  const answers = Array.from({ length: replies }, (_, i) => ['--reply', `${i + 1}=Hecho.`]);
  await otea(['handoff', item, '--note', note, ...answers.flat()], 'quill');
}

// A free port, asked once: the browser is told beforehand to take the phone's origin for secure.
const freePort = () =>
  new Promise((ok) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => ok(port));
    });
  });

async function startDesk(port) {
  const server = spawn(
    process.execPath,
    [join(repo, 'site', 'scripts', 'throwaway-desk.mjs'), String(port), LAN],
    { cwd: project, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  let log = '';
  const up = await new Promise((ok, fail) => {
    const feed = (data) => {
      log += data;
      const found = log.match(/\{.*\}/);
      if (found) ok(JSON.parse(found[0]));
    };
    server.stdout.on('data', feed);
    server.stderr.on('data', feed);
    server.once('exit', () => fail(new Error(`the desk stopped: ${log}`)));
    setTimeout(() => fail(new Error(`the desk did not start: ${log}`)), 30000);
  });
  const id = JSON.parse(await otea(['projects', 'current', '--json'])).id;
  const origin = `http://127.0.0.1:${up.port}`;
  return {
    id,
    link: `${origin}/auth?token=${up.token}&next=${encodeURIComponent(`/p/${id}/`)}`,
    page: (hash) => `${origin}/p/${id}/${hash}`,
    // Ends the server this run started (it goes when its input does), and nothing else.
    stop: () => server.stdin.end(),
  };
}

// What a page threw, and every view it showed as failed, at any step.
const errors = [];
const watch = (page) => watchFailedViews(page, errors);
const dismiss = async (page) => {
  for (const name of ['Entendido', 'Ahora no']) {
    const button = page.getByRole('button', { name, exact: true }).first();
    if (await button.isVisible().catch(() => false)) await button.click();
  }
};

async function deskPage(browser, server, scheme) {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 820 },
    colorScheme: scheme,
    locale: 'es-AR',
  });
  const page = await context.newPage();
  await watch(page);
  await page.goto(server.link);
  await page.locator('.app').waitFor();
  return { context, page };
}

async function pairPhone(browser, server, port, desk, scheme) {
  await desk.goto(server.page('#/lan'));
  await desk.reload();
  await desk.locator('svg.qr').first().waitFor({ timeout: 20000 });
  const code = (await desk.locator('.lan-code').first().textContent()).match(
    /[A-Z0-9]{4}-[A-Z0-9]{4}/,
  )?.[0];
  assert.ok(code, 'no pairing code');
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: ANDROID,
    colorScheme: scheme,
    locale: 'es-AR',
  });
  const page = await context.newPage();
  await watch(page);
  await page.goto(`http://${LAN}:${port}/pair#code=${code}`);
  await page.getByRole('button', { name: 'Emparejar este teléfono' }).tap();
  await page.getByRole('button', { name: 'Abrir Otea' }).tap();
  await page.locator('.app').waitFor();
  await sleep(1500);
  await dismiss(page);
  return { context, page };
}

const shot = async (page, name) => {
  if (!out) return;
  await sleep(500);
  await page.screenshot({ path: join(out, `${name}.png`) });
};

const rvp = (page) => page.locator('.rvp');
const pill = async (page) => (await rvp(page).locator('.rvp-pill').innerText()).trim();
const says = async (page) =>
  (await rvp(page).locator('.rvp-says').count())
    ? (await rvp(page).locator('.rvp-says').innerText()).trim()
    : '';
const button = (page, name) => rvp(page).getByRole('button', { name, exact: true });
// The card of a file in the column.
const card = (page, name) =>
  rvp(page)
    .locator('.rvp-card', { has: page.locator('h2', { hasText: name }) })
    .first();
const onFile = async (page, name) => {
  await rvp(page).locator('.rvp-pill').tap();
  await rvp(page).locator('.rvp-entry', { hasText: name }).first().tap();
  await sleep(900);
};
const DRAWN = {
  'carrito.png': '.rv-card-img img',
  'transicion.mp4': '.rv-vpane:not([data-hidden]) video',
  'cargando.gif': '.rv-vpane:not([data-hidden]) .rv-canvas',
  'manual.pdf': '.rv-pdfcard img',
};
// The same on the desk's own views.
const DESK = {
  'transicion.mp4': '.rv-time i',
  'cargando.gif': '.rv-time i',
  'manual.pdf': '.rv-pdf .vw-img',
};
const drawn = async (page, name) => {
  await card(page, name).locator(DRAWN[name]).first().waitFor({ timeout: 30000 });
  // Seen: it stays there for a moment.
  await sleep(1400);
};
// The whole of a card passes the screen: a tall one is seen no other way. It goes on until the
// card's end stands over the column's foot padding: the stuck actions rest that far up, and until
// then they cover the last lines of the content, which are not counted as seen.
const through = async (page, name) => {
  for (let step = 0; step < 40; step++) {
    const more = await card(page, name).evaluate((el) => {
      const feed = el.closest('.rvp-feed');
      const foot =
        feed.getBoundingClientRect().bottom -
        Number.parseFloat(getComputedStyle(feed).paddingBottom);
      const left = el.getBoundingClientRect().bottom - foot;
      if (left <= 1) return false;
      feed.scrollTop += Math.min(left, feed.clientHeight / 3);
      return true;
    });
    await sleep(800);
    if (!more) return;
  }
};
// The part of the screen's height the content holds: in a card, what is between the column's top or
// the card's head and the card's actions; over the whole screen, between its head and the tools.
const share = (page, name) =>
  card(page, name).evaluate((el) => {
    const feed = el.closest('.rvp-feed').getBoundingClientRect();
    const body = el.querySelector('[data-body]').getBoundingClientRect();
    const foot = el.querySelector(':scope > footer')?.getBoundingClientRect();
    const bottom = Math.min(body.bottom, feed.bottom, foot ? foot.top : Infinity);
    return Math.round(((bottom - Math.max(body.top, feed.top)) / innerHeight) * 100);
  });
const fullShare = (page) =>
  rvp(page)
    .locator('.rvp-full-body')
    .evaluate((el) => {
      const body = el.getBoundingClientRect();
      const tools = el.querySelector('.rvp-tools, .rv-vbar, .rv-bar');
      const bottom = tools ? Math.min(body.bottom, tools.getBoundingClientRect().top) : body.bottom;
      return Math.round(((bottom - body.top) / innerHeight) * 100);
    });
const openFull = async (page, name) => {
  await card(page, name).locator('.rv-card-open').tap();
  await rvp(page).locator('.rvp-full').waitFor();
};
const closeFull = async (page) => {
  await rvp(page).locator('.rvp-full .rvp-x').tap();
  await rvp(page).locator('.rvp-full').waitFor({ state: 'detached' });
};

// Every button of the review is at least 44 px where a thumb lands.
const tall = async (page) => {
  const small = await rvp(page)
    .locator('button:visible, select:visible')
    .evaluateAll((all) =>
      all
        .map((b) => {
          const box = b.getBoundingClientRect();
          const name = (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().slice(0, 30);
          const of = `${b.parentElement?.className ?? ''} > ${b.className}`;
          return { name, of, w: Math.round(box.width), h: Math.round(box.height) };
        })
        .filter((b) => b.h < 44 || b.w < 44),
    );
  if (small.length) console.log(`small targets: ${JSON.stringify(small)}`);
};

// The words of the two verdicts keep off the borders of their buttons.
const roomy = async (page, name) => {
  const room = await card(page, name)
    .locator('.rvp-row .btn[aria-pressed]')
    .evaluateAll((all) =>
      all.map((b) => {
        const words = document.createRange();
        words.selectNodeContents(b);
        const inside = words.getBoundingClientRect();
        const box = b.getBoundingClientRect();
        return {
          name: (b.textContent ?? '').trim(),
          left: Math.round(inside.left - box.left),
          right: Math.round(box.right - inside.right),
        };
      }),
    );
  console.log(`verdict buttons: ${JSON.stringify(room)}`);
  assert.equal(room.length, 2, 'the two verdicts are not there');
  for (const b of room) assert.ok(Math.min(b.left, b.right) >= 6, `«${b.name}» touches its border`);
};

async function openItem(page) {
  await page.getByText(TITLE).first().tap();
  await page.locator('.p-shot').first().waitFor();
  await sleep(600);
}
async function openReview(page) {
  await page.locator('.p-shot').first().tap();
  await rvp(page).waitFor();
}

async function walk(page, prefix) {
  await onFile(page, 'carrito.png');
  await drawn(page, 'carrito.png');
  await shot(page, `${prefix}-captura`);
  await through(page, 'carrito.png');
  for (const [name, label] of [
    ['transicion.mp4', 'video'],
    ['cargando.gif', 'gif'],
    ['manual.pdf', 'pdf'],
  ]) {
    await onFile(page, name);
    await drawn(page, name);
    await tall(page);
    await shot(page, `${prefix}-${label}`);
    await through(page, name);
  }
}

// The text of a PDF's changed pages, in the whole view.
async function pdfText(page, name) {
  await onFile(page, 'manual.pdf');
  await openFull(page, 'manual.pdf');
  await rvp(page).locator('.rvp-full .vw-img').first().waitFor({ timeout: 30000 });
  const full = rvp(page).locator('.rvp-full');
  await full.getByRole('button', { name: /^\d+ páginas$/ }).tap();
  await full.getByRole('button', { name: 'Texto con cambios' }).tap();
  await shot(page, name);
  await closeFull(page);
}

async function main() {
  if (!existsSync(join(repo, 'ui', 'dist', 'index.html')))
    throw new Error('the UI is not built: run npm run build:ui first');
  const port = await freePort();
  const browser = await chromium.launch({
    headless: true,
    args: [`--host-resolver-rules=MAP ${LAN} 127.0.0.1`],
  });
  let server;
  try {
    await makeAssets(browser);
    await otea(['init']);
    await otea(['board', 'add', 'Tasks', '--template', 'todos']);
    await otea(
      ['profile', '--model', 'claude-opus-5-5', '--effort', 'high', '--harness', 'claude-code'],
      'quill',
    );
    const created = await otea(
      [
        'create',
        '--collection',
        'Tasks',
        '--title',
        TITLE,
        '--field',
        'What is needed=El aviso de envío gratis en el carrito',
      ],
      'lumen',
    );
    item = created.match(/[A-Z]+-\d+/)?.[0];
    assert.ok(item, `no item id in: ${created}`);
    await handIn(1, 'Primera vuelta: el aviso aún no sale.');
    server = await startDesk(port);

    const desk = await deskPage(browser, server, 'light');
    // The on-screen guide is off: its boxes stand over the page the script presses.
    const off = await desk.page.evaluate(async (id) => {
      const response = await fetch(`/p/${id}/api/guide/on`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-otea-ui': '1' },
        body: JSON.stringify({ on: false }),
      });
      return response.status;
    }, server.id);
    assert.equal(off, 200, 'the guide was not switched off');
    const sendBackFromDesk = async (round) => {
      const status = await desk.page.evaluate(
        async ([id, on, n]) => {
          const response = await fetch(`/p/${id}/api/items/${on}/send-back`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-otea-ui': '1' },
            body: JSON.stringify({ round: n, notes: [], reason: 'Falta el aviso de envío.' }),
          });
          return response.status;
        },
        [server.id, item, round],
      );
      assert.equal(status, 200, `round ${round} was not sent back`);
    };
    await sendBackFromDesk(1);
    await handIn(2, 'Añadí el aviso de envío gratis.');

    const phone = await pairPhone(browser, server, port, desk.page, 'light');
    const { page } = phone;
    await openItem(page);
    await shot(page, 'telefono-item-light');
    await openReview(page);
    await drawn(page, 'carrito.png');
    console.log(`phone review open: ${await pill(page)}`);
    await roomy(page, 'carrito.png');
    const held = { card: await share(page, 'carrito.png') };
    await openFull(page, 'carrito.png');
    await rvp(page).locator('.rvp-full .vw-img').first().waitFor();
    await sleep(600);
    held.full = await fullShare(page);
    await shot(page, 'telefono-comparar-light');
    await closeFull(page);
    console.log(`content holds ${held.card} % in a card, ${held.full} % over the whole screen`);
    assert.ok(held.card >= 55, `the card's content holds ${held.card} % of the screen`);
    assert.ok(held.full >= 70, `the whole view's content holds ${held.full} % of the screen`);

    // Aprobar with files unseen asks, and nothing moves.
    await button(page, 'Aprobar').tap();
    await rvp(page).locator('.rvp-says li[data-warn="true"]').first().waitFor();
    const asked = await says(page);
    console.log(`Aprobar says: ${asked.replace(/\n/g, ' | ')}`);
    assert.match(asked, /No revisaste 3 de 4 archivos\. Pulsa Aprobar otra vez/);
    await shot(page, 'telefono-aprobar-pregunta-light');
    assert.match(await otea(['show', item]), /Review of round 2: 3 of 4 files? not seen/);

    // See each file, the recording frame by frame, the PDF's words.
    await walk(page, 'telefono-light');
    // Walking the column is enough: the whole view, opened next, is not what counts a file.
    assert.match(await pill(page), /todo visto/);
    await pdfText(page, 'telefono-light-pdf-texto');
    console.log(`after walking: ${await pill(page)}`);
    assert.match(await pill(page), /todo visto/);
    assert.match(await otea(['show', item]), /all the changed files seen/);

    // Judge: one is good, one needs a change, with its note.
    await onFile(page, 'carrito.png');
    await drawn(page, 'carrito.png');
    await card(page, 'carrito.png').getByRole('button', { name: 'Está bien', exact: true }).tap();
    await sleep(900);
    await onFile(page, 'transicion.mp4');
    await drawn(page, 'transicion.mp4');
    await card(page, 'transicion.mp4')
      .getByRole('button', { name: 'Hay que cambiarlo', exact: true })
      .tap();
    const box = rvp(page).locator('.rvp-note textarea');
    await box.waitFor();
    await box.fill('El color del segundo fotograma no es el de la marca.');
    await shot(page, 'telefono-nota-light');
    await button(page, 'Guardar nota').tap();
    await box.waitFor({ state: 'detached' });

    // A note with no connection waits in the phone's queue, and says so.
    await phone.context.setOffline(true);
    await onFile(page, 'cargando.gif');
    await rvp(page).locator('.rvp-notes').tap();
    if (!(await rvp(page).locator('.rvp-sheet').getByText('Anotar el archivo').count())) {
      console.log(
        await page.evaluate(() => `secure ${isSecureContext} sw ${'serviceWorker' in navigator}`),
      );
      console.log(await rvp(page).innerText());
    }
    await rvp(page).locator('.rvp-sheet').getByRole('button', { name: 'Anotar el archivo' }).tap();
    await box.waitFor();
    await box.fill('El GIF va demasiado rápido.');
    await button(page, 'Guardar nota').tap();
    await box.waitFor({ state: 'detached', timeout: 20000 });
    await rvp(page).locator('.rvp-offline').waitFor({ timeout: 30000 });
    const queued = await says(page);
    console.log(`offline: ${queued.replace(/\n/g, ' | ')}`);
    assert.match(queued, /1 nota en cola/);
    // As the item page does: offline, neither way can be taken. The dock keeps their places.
    for (const way of ['Aprobar', 'Devolver']) {
      assert.ok(await button(page, way).isDisabled(), `${way} can be pressed with no computer`);
    }
    await shot(page, 'telefono-sin-conexion-light');
    await rvp(page).locator('.rvp-notes').tap();
    await shot(page, 'telefono-notas-en-cola-light');
    await rvp(page).getByRole('button', { name: 'Cerrar' }).tap();
    assert.doesNotMatch(await otea(['show', item]), /demasiado rápido/);

    // Back online, it goes on its own.
    await phone.context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await rvp(page).locator('.rvp-offline').waitFor({ state: 'detached', timeout: 30000 });
    for (let i = 0; i < 30 && !/demasiado rápido/.test(await otea(['show', item])); i++) {
      await sleep(1000);
    }
    assert.match(await otea(['show', item]), /demasiado rápido/);
    await sleep(1500);

    // Send it back with the notes, one act.
    await rvp(page).locator('.rvp-notes').tap();
    await shot(page, 'telefono-notas-light');
    await rvp(page).getByRole('button', { name: 'Cerrar' }).tap();
    const back = rvp(page).getByRole('button', { name: /^Devolver/ });
    console.log(`the way back says: ${(await back.innerText()).trim()}`);
    await back.tap();
    await rvp(page).waitFor({ state: 'detached', timeout: 20000 });
    await sleep(800);
    await shot(page, 'telefono-devuelto-light');
    const shown = await otea(['show', item]);
    assert.match(shown, /transicion\.mp4.*El color del segundo fotograma/s);
    assert.match(shown, /cargando\.gif.*demasiado rápido/s);
    console.log(
      `otea show:\n${shown
        .split('\n')
        .filter((line) => /fotograma|demasiado|Needs a change/.test(line))
        .join('\n')}`,
    );

    // A new round arrives while the review is open.
    await handIn(3, 'Arreglé el color y la velocidad.', 2);
    await page.reload();
    await page.locator('.app').waitFor();
    await sleep(1500);
    await dismiss(page);
    if (!(await page.locator('.p-shot').count())) await openItem(page);
    await openReview(page);
    await drawn(page, 'carrito.png');
    await sendBackFromDesk(3);
    await handIn(4, 'Bajé el envío gratis a 30 €.');
    await rvp(page).locator('.rvp-new').waitFor({ timeout: 30000 });
    console.log(
      `new round: ${(await rvp(page).locator('.rvp-new').innerText()).replace(/\n/g, ' ')}`,
    );
    await shot(page, 'telefono-ronda-nueva-light');
    await button(page, 'Aprobar').tap();
    assert.match(await says(page), /mírala antes de aprobar/);
    assert.match(await otea(['show', item]), /Review of round 4/);
    await rvp(page).locator('.rvp-new button').tap();
    await rvp(page).locator('.rvp-new').waitFor({ state: 'detached' });
    // It opens on the first change of the new round: the capture came back as it was.
    await drawn(page, 'transicion.mp4');

    // Aprobar with something unseen: asked, then approved by a second, separate press.
    await button(page, 'Aprobar').tap();
    const again = await says(page);
    console.log(`Aprobar says: ${again.replace(/\n/g, ' | ')}`);
    assert.match(again, /No revisaste \d de 4 archivos/);
    await sleep(700);
    // Asked, the button says so.
    await button(page, '¿Aprobar igual?').tap();
    await rvp(page).waitFor({ state: 'detached', timeout: 20000 });
    // The toast that says so has come in.
    await page.getByText('Deshacer').first().waitFor();
    await sleep(2000);
    await shot(page, 'telefono-aprobado-light');
    // The Undo stays in sight over a review opened while it stands.
    await page.goBack();
    await openReview(page);
    await toastOverReview(page, 'the Undo of an approval, on the phone');
    await shot(page, 'telefono-deshacer-sobre-revision-light');
    await rvp(page).locator('.rvp-x').tap();
    await rvp(page).waitFor({ state: 'detached' });
    const done = await otea(['show', item]);
    assert.match(done, /approved|Done|done/i);
    console.log(`after approving: ${done.split('\n').find((l) => /approved|Done/i.test(l))}`);
    await phone.context.close();

    if (out) {
      // The same in dark, and the desk's recording, GIF and PDF, on a fresh round.
      await otea(
        [
          'create',
          '--collection',
          'Tasks',
          '--title',
          `${TITLE} (oscuro)`,
          '--field',
          'What is needed=x',
        ],
        'lumen',
      ).then((said) => {
        item = said.match(/[A-Z]+-\d+/)?.[0];
      });
      await handIn(1, 'Primera vuelta.');
      await sendBackFromDesk(1);
      await handIn(2, 'Añadí el aviso de envío gratis.');
      const dark = await pairPhone(browser, server, port, desk.page, 'dark');
      await dark.page.getByText(`${TITLE} (oscuro)`).first().tap();
      await dark.page.locator('.p-shot').first().waitFor();
      await shot(dark.page, 'telefono-item-dark');
      await openReview(dark.page);
      await drawn(dark.page, 'carrito.png');
      await button(dark.page, 'Aprobar').tap();
      await shot(dark.page, 'telefono-aprobar-pregunta-dark');
      await walk(dark.page, 'telefono-dark');
      await pdfText(dark.page, 'telefono-dark-pdf-texto');
      await onFile(dark.page, 'transicion.mp4');
      await card(dark.page, 'transicion.mp4')
        .getByRole('button', { name: 'Hay que cambiarlo', exact: true })
        .tap();
      await rvp(dark.page).locator('.rvp-note textarea').fill('El color no es el de la marca.');
      await shot(dark.page, 'telefono-nota-dark');
      await button(dark.page, 'Guardar nota').tap();
      await rvp(dark.page).locator('.rvp-notes').tap();
      await shot(dark.page, 'telefono-notas-dark');
      await rvp(dark.page).getByRole('button', { name: 'Cerrar' }).tap();
      await rvp(dark.page).locator('.rvp-pill').tap();
      await shot(dark.page, 'telefono-lista-dark');
      await dark.context.close();

      for (const scheme of ['light', 'dark']) {
        const other = await deskPage(browser, server, scheme);
        await other.page.getByText(`${TITLE} (oscuro)`).first().click();
        await other.page
          .getByRole('button', { name: /Leer uno a uno|Revisar la entrega/ })
          .first()
          .click();
        for (const [name, label] of [
          ['transicion.mp4', 'video'],
          ['cargando.gif', 'gif'],
          ['manual.pdf', 'pdf'],
        ]) {
          await other.page.locator('.rv .rv-row', { hasText: name }).first().click();
          await other.page.locator(`.rv ${DESK[name]}`).first().waitFor({ timeout: 30000 });
          await sleep(1200);
          await shot(other.page, `escritorio-1366-${scheme}-${label}`);
        }
        await other.context.close();
      }
    }

    assert.deepEqual(errors, [], 'a page threw or showed a failed view');
    await desk.context.close();
    console.log('phone review e2e ok');
  } catch (error) {
    // A view that failed is why a later step finds nothing: said with the step that failed.
    if (errors.length) console.error(`a page failed: ${errors.join(' | ')}`);
    throw error;
  } finally {
    await browser.close();
    server?.stop();
  }
}

await main();
