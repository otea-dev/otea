// The review of a hand-in, end to end, on a served desk (SPEC section 6, what M4 has of it): an
// agent hands in a mixed second round (captures, diff, prose, diagram, CSV, GIF, PDF); the person
// opens the task and the review, walks the changes with «n», marks one «Hay que cambiarlo» with a
// zone note and leaves a line note, presses Aprobar and is told what is unseen and flagged, then
// sends back; `otea show` prints both notes with their places, and says the same count of files not
// seen as the review did.
//
//   node scripts/toast-check/review-e2e.mjs [--out <dir>]
//
// With --out it also keeps pictures (1366 and 1920, light and dark, Spanish) and frames of the way in
// and out. Everything runs in a throwaway folder with its own OTEA_HOME and a free port: never your
// own Otea or port 4400. Needs a built UI (npm run build:ui), Playwright's Chromium and ffmpeg.
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { toastOverReview } from './over-review.mjs';

const exec = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? resolve(args[outAt + 1]) : undefined;
if (out) mkdirSync(out, { recursive: true });

const run = mkdtempSync(join(tmpdir(), 'otea-review-e2e-'));
const home = join(run, 'home');
const project = join(run, 'tienda');
const assets = join(run, 'assets');
for (const dir of [home, project, assets]) mkdirSync(dir, { recursive: true });

const env = {
  ...process.env,
  OTEA_HOME: home,
  LC_ALL: 'en_US.UTF-8',
  LANG: 'en_US.UTF-8',
  // A busy machine lists its processes slowly: the session check is given time.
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

const file = (name) => join(assets, name);
const text = (name, body) => writeFileSync(file(name), body);

const shop = (round, width) => `<!doctype html><meta charset="utf-8">
<body style="margin:0;font:16px system-ui;background:#fbf7f0;color:#221e1a">
<header style="padding:18px 32px;background:#22324a;color:#fff;font-size:22px">Tienda del faro</header>
${round > 1 ? '<div style="padding:22px 32px;background:#ffd66b;font-weight:600">Envío gratis desde 40 €</div>' : ''}
<main style="padding:28px 32px;display:grid;gap:18px;grid-template-columns:${width > 600 ? '2fr 1fr' : '1fr'}">
<section style="display:grid;gap:14px">
${['Linterna de latón', 'Brújula de bolsillo', 'Cuaderno de bitácora']
  .map(
    (name, i) =>
      `<div style="display:flex;justify-content:space-between;padding:18px;background:#fff;border:1px solid #e6dccb;border-radius:12px"><b>${name}</b><span>${(i + 1) * 12},00 €</span></div>`,
  )
  .join('')}
</section>
<aside style="padding:18px;background:#fff;border:1px solid #e6dccb;border-radius:12px;align-self:start">
<p>Subtotal <b style="float:right">72,00 €</b></p>
${round > 1 ? '<p>IVA <b style="float:right">15,12 €</b></p>' : ''}
<button style="width:100%;padding:12px;border:0;border-radius:999px;background:${round > 1 ? '#a3461f' : '#22324a'};color:#fff;font-size:16px">Pagar</button>
</aside></main></body>`;

const diff = (round) => `diff --git a/src/carrito.js b/src/carrito.js
index 1111111..222222${round} 100644
--- a/src/carrito.js
+++ b/src/carrito.js
@@ -1,6 +1,7 @@
 export function total(items) {
-  return items.reduce((sum, i) => sum + i.price, 0);
+  const subtotal = items.reduce((sum, i) => sum + i.price * i.qty, 0);
+  return subtotal + iva(subtotal);
 }

 export function count(items) {
   return items.length;
 }
${
  round > 1
    ? `@@ -20,3 +21,6 @@ export function count(items) {
 export function empty() {
   return [];
 }
+
+export const iva = (base) => Math.round(base * ${round > 2 ? '21) / 100' : '0.21 * 100) / 100'};
+export const freeShipping = (base) => base >= 40;
`
    : ''
}`;

const guide = (round) => `# Guía del carrito

El carrito muestra cada producto con su precio${round > 1 ? ' y la cantidad elegida' : ''}.

## Envío

El envío es gratis desde ${round > 2 ? '35' : round > 1 ? '40' : '50'} euros.

- Entrega en dos a cuatro días
- Devoluciones durante treinta días
${round > 1 ? '- Recogida en la tienda sin coste\n' : ''}`;

const flow = (round) => `flowchart LR
  carrito[Carrito] --> direccion[Dirección]
  direccion --> pago[Pago]
  pago --> listo[Pedido listo]
${round > 1 ? '  direccion --> recogida[Recogida en tienda]\n  recogida --> pago\n' : ''}`;

const prices = (round) => `id,producto,precio
1,Linterna de latón,12
2,Brújula de bolsillo,${round > 2 ? '23' : round > 1 ? '22' : '24'}
3,Cuaderno de bitácora,36
${round > 1 ? '4,Farol de cubierta,48\n' : ''}`;

const settings = (round) =>
  `${JSON.stringify(
    {
      tienda: 'Tienda del faro',
      envio: { gratis_desde: round > 1 ? 40 : 50, dias: [2, 4], recogida: round > 1 },
      impuestos: { iva: 0.21, incluido: false },
      pagos: ['tarjeta', 'transferencia'],
    },
    null,
    2,
  )}\n`;

async function makeAssets(browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  for (const round of [1, 2, 3]) {
    for (const [name, width, height] of [
      ['carrito-1280', 1280, 900],
      ['carrito-390', 390, 844],
      ['detalle', 900, 620],
    ]) {
      await page.setViewportSize({ width, height });
      await page.setContent(shop(round, width));
      await page.screenshot({ path: file(`r${round}-${name}.png`) });
    }
    await page.setContent(
      [1, 2]
        .map(
          (n) =>
            `<section style="height:960px;font:18px serif;padding:40px;break-after:page"><h1>Manual, página ${n}</h1><p>El carrito guarda lo elegido${round > 1 && n === 2 ? ' y avisa del envío gratis' : ''}.</p></section>`,
        )
        .join(''),
    );
    await page.pdf({ path: file(`r${round}-manual.pdf`), format: 'A4' });
    const gif = spawnSync(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        `testsrc=size=240x160:rate=8:duration=1${round > 1 ? ',hue=s=0.4' : ''}`,
        file(`r${round}-cargando.gif`),
      ],
      { windowsHide: true },
    );
    assert.equal(gif.status, 0, 'ffmpeg made no GIF');
    const video = spawnSync(
      'ffmpeg',
      [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        `testsrc=size=640x360:rate=12:duration=2${round > 1 ? ',hue=s=0.4' : ''}`,
        '-pix_fmt',
        'yuv420p',
        file(`r${round}-transicion.webm`),
      ],
      { windowsHide: true },
    );
    assert.equal(video.status, 0, 'ffmpeg made no video');
    text(`r${round}-carrito.diff`, diff(round));
    text(`r${round}-guia.md`, guide(round));
    text(`r${round}-flujo.mmd`, flow(round));
    text(`r${round}-precios.csv`, prices(round));
    text(`r${round}-ajustes.json`, settings(round));
  }
  text('leeme.md', '# Léeme\n\nEsto no cambia entre rondas.\n');
  await context.close();
}

// Each round's files under the names an agent would give them.
const roundFiles = (round) => [
  [`r${round}-carrito-1280.png`, round > 1 ? 'carrito-1280-v2.png' : 'carrito-1280.png'],
  [`r${round}-carrito-390.png`, round > 1 ? 'carrito-390-v2.png' : 'carrito-390.png'],
  [`r${round}-detalle.png`, 'detalle.png'],
  [`r${round}-carrito.diff`, 'carrito.diff'],
  [`r${round}-guia.md`, 'guia.md'],
  [`r${round}-flujo.mmd`, 'flujo.mmd'],
  [`r${round}-precios.csv`, 'precios.csv'],
  [`r${round}-ajustes.json`, 'ajustes.json'],
  [`r${round}-cargando.gif`, 'cargando.gif'],
  [`r${round}-manual.pdf`, 'manual.pdf'],
  [`r${round}-transicion.webm`, 'transicion.webm'],
  ['leeme.md', 'leeme.md'],
];

async function attachRound(round) {
  const dir = join(assets, `round-${round}`);
  mkdirSync(dir, { recursive: true });
  for (const [from, to] of roundFiles(round)) {
    writeFileSync(join(dir, to), readFileSync(file(from)));
    await otea(['attach', item, join(dir, to)], 'quill');
  }
}

async function startDesk() {
  const server = spawn(
    process.execPath,
    [join(repo, 'site', 'scripts', 'throwaway-desk.mjs'), '0'],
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
    server.once('exit', () => fail(new Error('the desk stopped before serving')));
    setTimeout(() => fail(new Error('the desk did not start')), 30000);
  });
  const id = JSON.parse(await otea(['projects', 'current', '--json'])).id;
  const origin = `http://127.0.0.1:${up.port}`;
  return {
    id,
    link: `${origin}/auth?token=${up.token}&next=${encodeURIComponent(`/p/${id}/`)}`,
    // Ends the server this run started (it goes when its input does), and nothing else.
    stop: () => server.stdin.end(),
  };
}

const TITLE = 'Mostrar el IVA en el carrito';
let item;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function desk(browser, link, { width, height, scheme, before }) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: scheme,
    locale: 'es-AR',
  });
  const page = await context.newPage();
  // A request the page's service worker answers cannot be changed by the check: without one here.
  if (before) await page.addInitScript(() => delete Navigator.prototype.serviceWorker);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // What the page asked the desk, kept to tell a lost click from a slow or missing item view.
  const asked = [];
  const api = (url) => url.includes('/api/') && new URL(url).pathname;
  page.on('request', (r) => api(r.url()) && asked.push(`${Date.now()} > ${api(r.url())}`));
  page.on(
    'response',
    (r) => api(r.url()) && asked.push(`${Date.now()} < ${r.status()} ${api(r.url())}`),
  );
  await before?.(page);
  await page.goto(link);
  await page.getByText(TITLE).first().click();
  const open = page.getByRole('button', { name: /Leer uno a uno|Revisar la entrega/ }).first();
  try {
    await open.waitFor();
  } catch (error) {
    const body = await page.locator('body').innerText();
    console.log(
      `the review button did not show\nurl: ${page.url()}\n${body.slice(0, 2000)}\n${asked.slice(-40).join('\n')}`,
    );
    throw error;
  }
  return { context, page, open, errors };
}

const shot = async (page, name) => {
  if (out) await page.screenshot({ path: join(out, `${name}.png`) });
};
const frames = async (page, name, count) => {
  if (!out) return;
  for (let i = 0; i < count; i++) {
    await page.screenshot({ path: join(out, `${name}-${String(i).padStart(2, '0')}.png`) });
    await sleep(60);
  }
};

const rv = (page) => page.locator('.rv');
// The other ways of the views of text: prose as it reads and as its source, a table and a JSON with
// a value chosen, the code in two columns.
const dataPictures = async (page, name) => {
  await rv(page).getByRole('button', { name: 'Dividido' }).click();
  await sleep(500);
  await shot(page, `review-code-split-${name}`);
  await rv(page).getByRole('button', { name: 'Unificado' }).click();
  await row(page, 'guia.md');
  await shot(page, `review-prose-${name}`);
  await rv(page).getByRole('button', { name: 'Fuente' }).click();
  await sleep(300);
  await shot(page, `review-prose-source-${name}`);
  await row(page, 'precios.csv');
  await rv(page).locator('.rv-cell').nth(1).click();
  await sleep(300);
  await shot(page, `review-data-${name}`);
  await row(page, 'ajustes.json');
  await rv(page).locator('.rv-changes li button').first().click();
  await sleep(300);
  await shot(page, `review-json-${name}`);
};
// The media kinds: a GIF, a video, a PDF as pages and as text.
const mediaPictures = async (page, name) => {
  for (const [file, label] of [
    ['cargando.gif', 'gif'],
    ['transicion.webm', 'video'],
    ['manual.pdf', 'pdf'],
  ]) {
    await row(page, file);
    await sleep(1500);
    await shot(page, `review-${label}-${name}`);
  }
  await rv(page).getByRole('button', { name: 'Texto con cambios' }).click();
  await sleep(500);
  await shot(page, `review-pdf-text-${name}`);
};
const row = async (page, name) => {
  const found = rv(page).locator('.rv-row', { hasText: name }).first();
  await found.click();
  await sleep(900);
};
const pill = async (page) => (await rv(page).locator('.rv-pill').innerText()).trim();
const note = async (page, words) => {
  const box = rv(page).locator('.rv-composer textarea');
  await box.waitFor();
  await box.fill(words);
  await box.press('Control+Enter');
  await box.waitFor({ state: 'detached' });
};

async function main() {
  if (!existsSync(join(repo, 'ui', 'dist', 'index.html')))
    throw new Error('the UI is not built: run npm run build:ui first');
  const browser = await chromium.launch({ headless: true, channel: process.env.CHANNEL });
  let server;
  try {
    await makeAssets(browser);
    await otea(['init']);
    // A board that takes any kind of file, and has the person look at what was done.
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
        'What is needed=Una línea de IVA bajo el subtotal y el aviso de envío gratis',
      ],
      'lumen',
    );
    item = created.match(/[A-Z]+-\d+/)?.[0];
    assert.ok(item, `no item id in: ${created}`);
    await otea(['next', '--claim'], 'quill');
    await attachRound(1);
    await otea(['update', item, '--field', 'What I did=Sumé el subtotal del carrito.'], 'quill');
    await otea(['handoff', item, '--note', 'Primera vuelta: el IVA aún no sale.'], 'quill');
    server = await startDesk();

    // The person sends the first round back, from the signed-in desk.
    {
      const { context, page } = await desk(browser, server.link, {
        width: 1366,
        height: 820,
        scheme: 'light',
      });
      const status = await page.evaluate(
        async ([id, on]) => {
          const response = await fetch(`/p/${id}/api/items/${on}/send-back`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-otea-ui': '1' },
            body: JSON.stringify({
              round: 1,
              notes: [],
              reason: 'Falta el IVA y el aviso de envío.',
            }),
          });
          return response.status;
        },
        [server.id, item],
      );
      assert.equal(status, 200, 'the first round was not sent back');
      await context.close();
    }
    await otea(['next', '--claim'], 'quill');
    await attachRound(2);
    await otea(
      ['update', item, '--field', 'What I did=Añadí el IVA y el aviso de envío.'],
      'quill',
    );
    await otea(['handoff', item, '--note', 'Añadí el IVA y el aviso de envío.'], 'quill');

    const main = await desk(browser, server.link, {
      width: 1366,
      height: 820,
      scheme: 'light',
      // Without the service worker: a save is made to fail below.
      before: () => undefined,
    });
    const { page, errors } = main;
    await sleep(800);
    await shot(page, 'item-1366-light');
    await main.open.click();
    await frames(page, 'open-1366', 10);
    await rv(page).locator('.rv-rail .rv-row').first().waitFor();
    await sleep(1500);
    await shot(page, 'review-capture-1366-light');
    console.log(`review open: ${await pill(page)}`);

    // Walk every change.
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('n');
      await sleep(750);
    }
    console.log(`after walking with n: ${await pill(page)}`);

    // A zone note on a capture marked «needs a change».
    await row(page, 'detalle.png');
    await page.keyboard.press('x');
    await rv(page).locator('.rv-composer textarea').waitFor();
    await page.keyboard.press('Escape');
    await rv(page).locator('.rv-composer').waitFor({ state: 'detached' });
    await page.keyboard.press('c');
    const stage = await rv(page).locator('.vw-pane[data-pane="1"] img').last().boundingBox();
    assert.ok(stage, 'no capture to mark');
    await page.mouse.move(stage.x + stage.width * 0.08, stage.y + stage.height * 0.12);
    await page.mouse.down();
    await page.mouse.move(stage.x + stage.width * 0.55, stage.y + stage.height * 0.22, {
      steps: 8,
    });
    await page.mouse.up();
    await sleep(500);
    await shot(page, 'note-box-1366-light');
    // A note that does not save is said over the review, and reached by keyboard.
    const saving = '**/api/items/*/notes';
    await page.route(saving, (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 500, body: '{}' })
        : route.continue(),
    );
    const words = rv(page).locator('.rv-composer textarea');
    await words.fill('La franja amarilla tapa el título: bájala.');
    await words.press('Control+Enter');
    await toastOverReview(page, 'a note that did not save');
    await shot(page, 'note-not-saved-1366-light');
    await page.unroute(saving);
    await note(page, 'La franja amarilla tapa el título: bájala.');
    await sleep(500);
    await shot(page, 'zone-note-1366-light');

    // A line note on the diff.
    await row(page, 'carrito.diff');
    await shot(page, 'code-1366-light');
    await rv(page)
      .locator('.rv-ln', { hasText: 'export const iva' })
      .locator('.rv-num')
      .last()
      .click();
    await rv(page).locator('.rv-pinrow .btn.primary').click();
    await note(page, 'Redondea el IVA una sola vez.');
    await sleep(500);
    await shot(page, 'line-note-1366-light');

    // A note on a cell of the CSV, by two presses on it.
    await row(page, 'precios.csv');
    await shot(page, 'data-1366-light');
    await rv(page).locator('.rv-tr', { hasText: 'Brújula' }).locator('.rv-cell').nth(2).dblclick();
    await note(page, 'Ese precio no puede bajar tanto.');
    await sleep(500);
    await shot(page, 'cell-note-1366-light');

    // A note on a phrase of the Markdown.
    await row(page, 'guia.md');
    await shot(page, 'prose-1366-light');
    await rv(page).locator('.rv-doc li', { hasText: 'Devoluciones' }).click({ clickCount: 3 });
    await rv(page).locator('.rv-float').click();
    await note(page, 'Confirma el plazo de las devoluciones.');
    await sleep(500);
    await shot(page, 'phrase-note-1366-light');

    // «n» and «p» walk to what is left to see.
    const at = () => rv(page).locator('.rv-row[aria-current="true"] b').innerText();
    for (const key of ['n', 'p']) {
      const from = await at();
      await page.keyboard.press(key);
      await sleep(600);
      assert.notEqual(await at(), from, `«${key}» did not move`);
    }
    // «o»: a drawn file can be called good, and the mark is there.
    await row(page, 'flujo.mmd');
    await page.keyboard.press('o');
    await rv(page).locator('.rv-row', { hasText: 'flujo.mmd' }).locator('.rv-g.ok').waitFor();
    for (const name of ['carrito.diff', 'guia.md', 'precios.csv']) {
      await row(page, name);
      await page.keyboard.press('o');
      await rv(page).locator('.rv-row', { hasText: name }).locator('.rv-g.ok').waitFor();
      // Back where it was: what the pictures show is what the person has said, no more. After the
      // breath in which the review moves on to what is left.
      await sleep(800);
      await row(page, name);
      await page.keyboard.press('o');
      await rv(page).locator('.rv-row', { hasText: name }).locator('.rv-g.ok').waitFor({
        state: 'detached',
      });
    }

    // Aprobar says what is unseen, flagged and not sent, and nothing moves.
    const approve = rv(page).locator('.rv-approve');
    assert.equal(await approve.isDisabled(), false, 'Aprobar is disabled');
    await approve.click();
    const ask = rv(page).locator('.rv-ask').first();
    await ask.waitFor();
    const said = await ask.innerText();
    console.log(`Aprobar says: ${said}`);
    assert.match(said, /Marcaste 1 para cambiar y dejaste 4 notas/);
    await sleep(600);
    await shot(page, 'approve-asks-1366-light');

    // The count is the command line's.
    const before = await otea(['show', item]);
    const cli = before.match(/Review of round 2: (\d+) of (\d+) files? not seen yet/);
    const onScreen = (await pill(page)).match(/(\d+) de (\d+) sin ver/);
    console.log(`CLI: ${cli?.[0] ?? 'all seen'}; review: ${await pill(page)}`);
    if (cli) assert.deepEqual(onScreen?.slice(1, 3), cli.slice(1, 3));
    else assert.match(before, /all the changed files seen/);

    // The other sizes and themes.
    for (const [width, height, scheme] of [
      [1366, 820, 'dark'],
      [1920, 1080, 'light'],
      [1920, 1080, 'dark'],
    ]) {
      if (!out) break;
      const other = await desk(browser, server.link, { width, height, scheme });
      await other.open.click();
      await sleep(2000);
      const name = `${width}-${scheme}`;
      await row(other.page, 'detalle.png');
      await shot(other.page, `review-capture-${name}`);
      await rv(other.page).locator('button[data-m="diff"]').click();
      await sleep(1500);
      await shot(other.page, `review-diff-${name}`);
      await row(other.page, 'flujo.mmd');
      await shot(other.page, `review-diagram-${name}`);
      await row(other.page, 'carrito.diff');
      await shot(other.page, `review-code-${name}`);
      await dataPictures(other.page, name);
      await mediaPictures(other.page, name);
      await rv(other.page).locator('.rv-sendback').click();
      await sleep(600);
      await shot(other.page, `send-list-${name}`);
      errors.push(...other.errors);
      await other.context.close();
    }
    // Where the outlines of what changed stand, side by side and on the new one alone.
    for (const [width, height, scheme] of [
      [1366, 820, 'light'],
      [1366, 820, 'dark'],
      [1920, 1080, 'light'],
      [1920, 1080, 'dark'],
    ]) {
      if (!out) break;
      const look = await desk(browser, server.link, { width, height, scheme });
      await look.open.click();
      await sleep(2000);
      for (const [capture, slug] of [
        ['carrito', 'carrito'],
        ['detalle.png', 'detalle'],
      ]) {
        await row(look.page, capture);
        await sleep(1500);
        await shot(look.page, `outline-${slug}-side-${width}-${scheme}`);
        await rv(look.page).getByRole('button', { name: 'Una', exact: true }).click();
        await sleep(600);
        await shot(look.page, `outline-${slug}-one-${width}-${scheme}`);
        await rv(look.page).getByRole('button', { name: 'Lado a lado' }).click();
      }
      errors.push(...look.errors);
      await look.context.close();
    }
    if (out) {
      await row(page, 'detalle.png');
      await rv(page).locator('button[data-m="diff"]').click();
      await sleep(1500);
      await shot(page, 'review-diff-1366-light');
      await row(page, 'flujo.mmd');
      await shot(page, 'review-diagram-1366-light');
      await row(page, 'carrito.diff');
      await shot(page, 'review-code-1366-light');
      await dataPictures(page, '1366-light');
      await mediaPictures(page, '1366-light');
    }

    // Send it back with the notes as the reason.
    await rv(page).locator('.rv-sendback').click();
    await sleep(600);
    await shot(page, 'send-list-1366-light');
    await rv(page).locator('.rv-send').click();
    await frames(page, 'sendback-1366', 12);
    await rv(page).waitFor({ state: 'detached', timeout: 15000 });
    await sleep(500);
    await shot(page, 'sent-back-1366-light');

    const shown = await otea(['show', item]);
    const notes = shown
      .split('\n')
      .filter((line) => /^\s+\d · .* · "/.test(line) || /Needs a change/.test(line));
    console.log(`otea show:\n${notes.join('\n')}`);
    for (const place of [
      /detalle\.png[^\n]*zone x [^\n]*La franja amarilla/,
      /carrito\.diff[^\n]*src\/carrito\.js, line 25[^\n]*Redondea el IVA/,
      /precios\.csv[^\n]*cell row 2, column precio \("22"\)[^\n]*Ese precio/,
      /guia\.md[^\n]*block 5, the phrase "Devoluciones durante treinta días"[^\n]*Confirma el plazo/,
    ])
      assert.match(shown, place);

    // Round 3: the agent answers, changes some of what was noted and hands in again. The notes are
    // on their places, and those whose place changed say so.
    await otea(['next', '--claim'], 'quill');
    for (const n of [1, 2, 3, 4])
      await otea(['reply', item, 'Hecho.', '--note', String(n)], 'quill');
    await attachRound(3);
    await otea(['update', item, '--field', 'What I did=Redondeé el IVA una vez.'], 'quill');
    await otea(['handoff', item, '--note', 'Redondeé el IVA una vez.'], 'quill');
    const third = await desk(browser, server.link, { width: 1366, height: 820, scheme: 'light' });
    await third.open.click();
    await sleep(2000);
    const noted = async (name, words) => {
      await row(third.page, name);
      const found = rv(third.page).locator('.rv-body .rv-noterow', { hasText: words }).first();
      await found.waitFor();
      return (await found.innerText()).replace(/\s+/g, ' ');
    };
    for (const [name, words, moved, pictureName] of [
      ['carrito.diff', 'Redondea el IVA', true, 'code'],
      ['precios.csv', 'Ese precio', true, 'data'],
      ['guia.md', 'Confirma el plazo', false, 'prose'],
    ]) {
      const read = await noted(name, words);
      console.log(`round 3, ${name}: ${read}`);
      assert.match(read, /Nota de la ronda 2/);
      assert.equal(/Este lugar cambió/.test(read), moved, `${name}: ${read}`);
      await shot(third.page, `round3-${pictureName}-1366-light`);
    }
    // From round 3 on the code opens on what is new in it.
    await row(third.page, 'carrito.diff');
    assert.equal(
      await rv(third.page)
        .getByRole('button', { name: 'Solo lo nuevo de esta ronda' })
        .getAttribute('aria-pressed'),
      'true',
    );
    errors.push(...third.errors);
    await third.context.close();
    // The Undo of an approval just given stays in sight over a review opened after it.
    const extra = await otea(
      ['create', '--collection', 'Tasks', '--title', 'Otra tarea', '--field', 'What is needed=x'],
      'lumen',
    );
    const other = extra.match(/[A-Z]+-\d+/)?.[0];
    await otea(['next', '--claim'], 'quill');
    await otea(['attach', other, file('leeme.md')], 'quill');
    await otea(['update', other, '--field', 'What I did=x'], 'quill');
    await otea(['handoff', other, '--note', 'Lista.'], 'quill');
    const undone = await desk(browser, server.link, { width: 1366, height: 820, scheme: 'light' });
    await rv(undone.page).waitFor({ state: 'detached' });
    await undone.page.getByText('Otra tarea').first().click();
    const yes = undone.page.locator('[data-move="done"]:visible').first();
    await yes.click();
    // With a file not opened it asks, and a second press approves.
    await sleep(700);
    if (!(await undone.page.locator('.toast [data-undo]:visible').count())) await yes.click();
    await undone.page.locator('.toast [data-undo]:visible').waitFor();
    await undone.page
      .getByRole('button', { name: /Leer uno a uno|Revisar la entrega/ })
      .first()
      .click();
    await toastOverReview(undone.page, 'the Undo of an approval');
    await shot(undone.page, 'undo-over-review-1366-light');
    errors.push(...undone.errors);
    await undone.context.close();
    for (const [width, height, scheme] of [
      [1366, 820, 'dark'],
      [1920, 1080, 'light'],
      [1920, 1080, 'dark'],
    ]) {
      if (!out) break;
      const other = await desk(browser, server.link, { width, height, scheme });
      await other.open.click();
      await sleep(2000);
      for (const [name, pictureName] of [
        ['carrito.diff', 'code'],
        ['precios.csv', 'data'],
        ['guia.md', 'prose'],
      ]) {
        await row(other.page, name);
        await shot(other.page, `round3-${pictureName}-${width}-${scheme}`);
      }
      errors.push(...other.errors);
      await other.context.close();
    }

    // A file that cannot be read says so, and is never called good.
    const broken = await desk(browser, server.link, { width: 1366, height: 820, scheme: 'light' });
    const guides = await broken.page.evaluate(
      async ([id, on]) =>
        (await (await fetch(`/p/${id}/api/items/${on}`)).json()).evidence
          .filter((e) => e.filename === 'guia.md')
          .map((e) => e.id),
      [server.id, item],
    );
    assert.equal(guides.length, 3, 'a guide for each round');
    await broken.page.route(
      (url) => guides.some((id) => url.pathname.endsWith(`/evidence/${id}/file`)),
      (route) => route.fulfill({ status: 404, body: 'gone' }),
    );
    await broken.open.click();
    await sleep(1500);
    await row(broken.page, 'guia.md');
    await rv(broken.page).locator('.rv-body').getByText('No se pudo abrir').waitFor();
    assert.equal(await rv(broken.page).locator('.rv-body').getByText('Abriendo').count(), 0);
    await broken.page.keyboard.press('o');
    await sleep(900);
    assert.equal(
      await rv(broken.page).locator('.rv-row', { hasText: 'guia.md' }).locator('.rv-g.ok').count(),
      0,
      'a file that could not be read was called good',
    );
    await shot(broken.page, 'failed-1366-light');
    errors.push(...broken.errors);
    await broken.context.close();

    // A file freed to save disk space, said in the same way.
    if (out) {
      const freeIt = async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        for (const e of body.evidence)
          if (e.filename === 'ajustes.json') e.freedAt = new Date().toISOString();
        await route.fulfill({ response, json: body });
      };
      const freed = await desk(browser, server.link, {
        width: 1366,
        height: 820,
        scheme: 'light',
        // Set before the item is read, which is where the review takes its files from.
        before: (page) => page.route((url) => url.pathname.endsWith(`/api/items/${item}`), freeIt),
      });
      await freed.open.click();
      await sleep(1500);
      await row(freed.page, 'ajustes.json');
      assert.match(await rv(freed.page).locator('.rv-body').innerText(), /Archivo liberado/);
      await shot(freed.page, 'freed-1366-light');
      errors.push(...freed.errors);
      await freed.context.close();
    }

    // Leaving with the back arrow goes back to the card.
    const again = await desk(browser, server.link, { width: 1366, height: 820, scheme: 'light' });
    await again.open.click();
    await sleep(1500);
    await rv(again.page).locator('.rv-back').click();
    await frames(again.page, 'close-1366', 12);
    await rv(again.page).waitFor({ state: 'detached', timeout: 15000 });
    errors.push(...again.errors);
    await again.context.close();

    assert.deepEqual(errors, [], 'the page threw');
    await main.context.close();
    console.log('review e2e ok');
  } finally {
    await browser.close();
    server?.stop();
  }
}

await main();
