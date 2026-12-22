// The live diagram of a hand-in, end to end, on a served desk: an agent hands in a diagram; the
// person opens the review, moves a box, notes another, proposes to take one out, asks about one and
// sends back; `otea show` prints the note and the proposal; the agent answers and hands in a second
// round, and the canvas shows what changed, the box where it was left and the note of before.
//
//   node scripts/toast-check/diagram-e2e.mjs [--out <dir>]
//
// Everything runs in a throwaway folder with its own OTEA_HOME and a free port: never your own Otea
// or port 4400. Needs a built UI (npm run build:ui) and Playwright's Chromium.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';

const exec = promisify(execFile);
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? resolve(args[outAt + 1]) : undefined;
if (out) mkdirSync(out, { recursive: true });

const run = mkdtempSync(join(tmpdir(), 'otea-diagram-e2e-'));
const home = join(run, 'home');
const project = join(run, 'tienda');
for (const dir of [home, project]) mkdirSync(dir, { recursive: true });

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

const zones = [
  { id: 'cliente', label: 'Cliente' },
  { id: 'tienda', label: 'Tienda' },
  { id: 'datos', label: 'Datos' },
];
const box = (id, label, kind, zone, more = {}) => ({ id, label, kind, zone, ...more });
const ARROW = { sync: 'sync', async: 'async', secret: 'secret' };
const link = (id, from, to, label, style = ARROW.sync) => ({ id, from, to, label, style });

const first = {
  format: 1,
  title: 'Cobro de un pedido',
  zones,
  nodes: [
    box('app', 'App de la tienda', 'client', 'cliente'),
    box('api', 'API de pedidos', 'service', 'tienda', {
      description: 'Toma el pedido y pide el cobro.',
      files: ['src/api/pedidos.ts'],
    }),
    box('cobros', 'Cobros', 'service', 'tienda'),
    box('avisos', 'Avisos por correo', 'worker', 'tienda'),
    box('pedidos', 'Pedidos', 'store', 'datos'),
    box('pasarela', 'Pasarela de pago', 'external', undefined),
  ],
  edges: [
    link('e1', 'app', 'api', 'envía el pedido'),
    link('e2', 'api', 'pedidos', 'guarda'),
    link('e3', 'api', 'cobros', 'pide el cobro'),
    link('e4', 'cobros', 'pasarela', 'cobra', ARROW.secret),
    link('e5', 'api', 'avisos', 'pedido tomado', ARROW.async),
  ],
};

// Round 2: a queue between the API and the notices, and the database renamed.
const second = {
  ...first,
  nodes: [
    ...first.nodes.map((n) => (n.id === 'pedidos' ? { ...n, label: 'Base de pedidos' } : n)),
    box('cola', 'Cola de avisos', 'queue', 'tienda'),
  ],
  edges: [
    ...first.edges.filter((e) => e.id !== 'e5'),
    link('e6', 'api', 'cola', 'pedido tomado', ARROW.async),
    link('e7', 'cola', 'avisos', 'de a uno', ARROW.async),
  ],
};

const write = (name, doc) => {
  const path = join(project, name);
  writeFileSync(path, `${JSON.stringify(doc, null, 2)}\n`);
  return path;
};

// The phone reaches the desk by a name of its own, mapped to this computer, on a port chosen first.
const LAN = 'phone.localhost';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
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
    server.once('exit', () => fail(new Error(`the desk stopped before serving: ${log}`)));
    setTimeout(() => fail(new Error('the desk did not start')), 30000);
  });
  const id = JSON.parse(await otea(['projects', 'current', '--json'])).id;
  const origin = `http://127.0.0.1:${up.port}`;
  return {
    link: `${origin}/auth?token=${up.token}&next=${encodeURIComponent(`/p/${id}/`)}`,
    lan: `${origin}/p/${id}/#/lan`,
    // Ends the server this run started (it goes when its input does), and nothing else.
    stop: () => {
      server.stdin.end();
      server.kill();
    },
  };
}

async function pairPhone(browser, server, port) {
  const computer = await desk(browser, server.link, {});
  await computer.page.goto(server.lan);
  await computer.page.reload();
  await computer.page.locator('svg.qr').first().waitFor({ timeout: 20000 });
  const code = (await computer.page.locator('.lan-code').first().textContent()).match(
    /[A-Z0-9]{4}-[A-Z0-9]{4}/,
  )?.[0];
  assert.ok(code, 'no pairing code');
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: ANDROID,
    locale: 'es-AR',
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://${LAN}:${port}/pair#code=${code}`);
  await page.getByRole('button', { name: 'Emparejar este teléfono' }).tap();
  await page.getByRole('button', { name: 'Abrir Otea' }).tap();
  // The on-screen guide may tell a moment over the page at any time: put it away.
  const guide = page.locator('.gd-box');
  await page.addLocatorHandler(guide, async () => {
    await guide.getByRole('button', { name: 'Entendido' }).first().tap();
  });
  await page.locator('.app').waitFor();
  await sleep(1500);
  await computer.context.close();
  return { context, page };
}

const TITLE = 'Dibujar el cobro de un pedido';
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const errors = [];

async function desk(browser, link_, { width = 1366, height = 820, scheme = 'light' }) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: scheme,
    locale: 'es-AR',
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  const scripts = [];
  page.on('request', (r) => r.resourceType() === 'script' && scripts.push(r.url()));
  await page.goto(link_);
  await page.getByText(TITLE).first().click();
  const open = page
    .getByRole('button', { name: /Leer uno a uno|Revisar la entrega|Revisar/ })
    .first();
  await open.waitFor();
  return { context, page, open, scripts };
}

const shot = async (page, name) => {
  if (out) await page.screenshot({ path: join(out, `${name}.png`) });
};

const canvas = (page) => page.locator('.dl-root');
const boxOf = (page, id) => page.locator(`.dl-box[data-id="${id}"]`);
const at = (locator) =>
  locator.evaluate((el) => {
    const found = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(el.style.transform);
    return { x: Number(found?.[1]), y: Number(found?.[2]) };
  });

async function openCanvas(session) {
  // The item's sheet arrives first: a click on a button still in flight is lost.
  await sleep(900);
  await session.open.click();
  try {
    await canvas(session.page).waitFor();
  } catch (error) {
    await shot(session.page, 'failed');
    throw new Error(
      `no canvas\n${errors.join('\n')}\n${(await session.page.locator('body').innerText()).slice(0, 1500)}\n${error.message}`,
    );
  }
  await session.page.locator('.dl-box').first().waitFor();
  await sleep(1400);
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
        'What is needed=Un diagrama de cómo se cobra un pedido',
      ],
      'lumen',
    );
    const item = created.match(/[A-Z]+-\d+/)?.[0];
    assert.ok(item, `no item id in: ${created}`);
    await otea(['next', '--claim'], 'quill');
    await otea(['attach', item, write('cobro.diagram.json', first)], 'quill');
    await otea(['update', item, '--field', 'What I did=Dibujé el cobro.'], 'quill');
    await otea(['handoff', item, '--note', 'Así se cobra hoy.'], 'quill');
    server = await startDesk(port);

    // ---- round 1: the person looks, moves, notes, proposes and sends back ----
    const main_ = await desk(browser, server.link, {});
    const { page } = main_;
    await sleep(800);
    const early = main_.scripts.filter((url) => /DiagramLive/.test(url));
    assert.equal(early.length, 0, 'the canvas was in the first load');
    await openCanvas(main_);
    assert.ok(
      main_.scripts.some((url) => /DiagramLive/.test(url)),
      'the canvas did not come as its own chunk',
    );
    await shot(page, '1-desk-round1');
    console.log(`canvas open, ${await page.locator('.dl-box').count()} boxes`);

    // Move a box by dragging it.
    const before = await at(boxOf(page, 'pasarela'));
    const spot = await boxOf(page, 'pasarela').boundingBox();
    await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
    await page.mouse.down();
    // To the empty ground below, out of every zone: moving inside them is only layout.
    await page.mouse.move(560, 690, { steps: 8 });
    await page.mouse.up();
    await sleep(900);
    const moved = await at(boxOf(page, 'pasarela'));
    assert.ok(moved.y > before.y + 20, `the box did not move: ${JSON.stringify([before, moved])}`);
    assert.equal(await page.locator('.dl-ask').count(), 0, 'the drop asked for a zone');

    // A note on a box, through the review's own composer.
    await boxOf(page, 'api').click();
    await page.locator('.dl-card').waitFor();
    await sleep(500);
    await shot(page, '2-desk-card');
    await page.locator('.dl-card').getByRole('button', { name: 'Anotar' }).click();
    await page.locator('.rv-composer textarea').fill('Si la pasarela tarda, ¿qué ve la persona?');
    await page.getByRole('button', { name: 'Guardar nota' }).click();
    await page.locator('.rv-composer').waitFor({ state: 'detached' });

    // A proposal: take the notices out.
    await boxOf(page, 'avisos').click();
    await page.keyboard.press('Delete');
    await page.locator('.dl-box[data-id="avisos"][data-mine~="removed"]').waitFor();
    await sleep(900);
    await shot(page, '3-desk-proposed');

    // A question on an arrow, without a pointer.
    await page.locator('.dl-edge[role="button"][data-id="e4"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('.dl-card').getByRole('button', { name: 'Preguntar sobre esto' }).click();
    await page.locator('.dl-composer textarea').fill('¿Quién guarda la clave de la pasarela?');
    await shot(page, '4-desk-ask');
    await page.locator('.dl-composer').getByRole('button', { name: 'Enviar pregunta' }).click();
    await page.locator('.dl-composer').waitFor({ state: 'detached' });
    console.log('question sent');

    // The focus stays in the canvas after sending, so Escape there closes the card, not the review.
    await sleep(400);
    assert.ok(
      await page.evaluate(() => !!document.activeElement?.closest('.dl-root')),
      'the focus left the canvas after asking',
    );
    await page.keyboard.press('Escape');
    await sleep(400);
    await page.locator('.rv-sendback').click({ timeout: 5000 });
    await sleep(700);
    await shot(page, '5-desk-send');
    await page.locator('.rv-send').click();
    await sleep(2500);
    await main_.context.close();

    const shown = await otea(['show', item]);
    assert.match(shown, /qué ve la persona/, 'the note did not reach the agent');
    assert.match(shown, /remove[^\n]*avisos|avisos[^\n]*remove/i, 'no proposal reached the agent');
    console.log('--- what the agent reads ---');
    console.log(
      shown
        .split('\n')
        .filter((line) => /#\d+|propos|clave|persona|avisos/i.test(line))
        .join('\n'),
    );

    // With no agent at work on it, the question went to the assistant, saying what it is about.
    await otea(['profile', '--role', 'assistant'], 'sol');
    const talk = await otea(['conversation'], 'sol');
    assert.match(talk, /clave de la pasarela/, 'the question was not sent');
    assert.match(talk, /about «cobro\.diagram\.json[^»]*\[e4\]/, 'the question lost its arrow');

    // ---- round 2 ----
    await otea(['next', '--claim'], 'quill');
    await otea(['attach', item, write('cobro.diagram.json', second)], 'quill');
    for (const note of ['1', '2']) await otea(['reply', item, 'Hecho.', '--note', note], 'quill');
    await otea(['update', item, '--field', 'What I did=Puse una cola.'], 'quill');
    await otea(['handoff', item, '--note', 'Los avisos salen de una cola.'], 'quill');

    for (const scheme of ['light', 'dark']) {
      const again = await desk(browser, server.link, { scheme });
      await openCanvas(again);
      assert.equal(await boxOf(again.page, 'cola').getAttribute('data-mark'), 'added');
      assert.equal(await boxOf(again.page, 'pedidos').getAttribute('data-mark'), 'changed');
      assert.deepEqual(await at(boxOf(again.page, 'pasarela')), moved, 'the box lost its place');
      const panel = again.page.locator('.dl-panel');
      await panel.getByText('qué ve la persona').waitFor();
      await panel.getByText('ronda 1', { exact: false }).first().waitFor();
      await shot(again.page, `6-desk-round2-${scheme}`);
      if (scheme === 'light') {
        await boxOf(again.page, 'pedidos').click();
        await sleep(900);
        await shot(again.page, '7-desk-round2-card');
      }
      await again.context.close();
    }

    const phone = await pairPhone(browser, server, port);
    await phone.page.getByText(TITLE).first().tap();
    await sleep(1500);
    await shot(phone.page, '8-phone-item');
    // Its row under what was handed in opens the phone's full screen.
    phone.open = phone.page.locator('.p-files').getByText('cobro.diagram.json').first();
    await openCanvas(phone);
    await shot(phone.page, '8-phone-round2');
    // A wide arrangement opens readable, at what changed; «Fit» shows all of it.
    await phone.page.locator('.dl-fit').tap();
    await sleep(900);
    await boxOf(phone.page, 'cola').tap();
    await phone.page.locator('.dl-card').waitFor();
    await sleep(900);
    await shot(phone.page, '9-phone-card');
    assert.equal(await phone.page.getByRole('button', { name: 'Quitar' }).count(), 0);
    await phone.context.close();

    assert.deepEqual(errors, [], 'the page threw');
    console.log('diagram end to end: ok');
    if (out) console.log(`pictures in ${out}`);
  } finally {
    server?.stop();
    await browser.close();
  }
}

await main();
