// The looks of a diagram, end to end, on a served desk and a paired phone: the assistant makes work
// that draws and asks once how the person likes their diagrams; the person taps a drawn answer; the
// drawing agent is told it; the person dresses boxes on the canvas, reloads, and goes back to the
// original; Preferences shows and changes the answer. Takes pictures (light, dark, phone) and checks
// what the eye would: the name of a diamond in its middle, one line between the parts of a card, room
// inside the style's buttons, no words of an arrow over a box, outlines that read at 3:1.
//
//   node scripts/toast-check/diagram-styles-e2e.mjs [--out <dir>]
//
// Everything runs in a throwaway folder with its own OTEA_HOME and a free port: never your own Otea
// or port 4400. Needs a built UI (npm run build:ui) and Playwright's Chromium.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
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

const run = mkdtempSync(join(tmpdir(), 'otea-styles-e2e-'));
const home = join(run, 'home');
const project = join(run, 'tienda');
for (const dir of [home, project]) mkdirSync(dir, { recursive: true });
process.env.OTEA_HOME = home;
const env = { ...process.env, LC_ALL: 'es_AR.UTF-8', LANG: 'es_AR.UTF-8' };
delete env.LC_MESSAGES;
delete env.OTEA_AGENT;

const otea = async (argv, as) => {
  const full = [join(repo, 'bin', 'otea.mjs'), ...argv, ...(as ? ['--as', as] : [])];
  try {
    return (await exec(process.execPath, full, { cwd: project, env, windowsHide: true })).stdout;
  } catch (error) {
    throw new Error(`otea ${argv.join(' ')} failed: ${error.stderr || error.message}`);
  }
};

// ---- the board and the diagram ----

// A board of one step that hands in a diagram.
async function board() {
  const { createBoard, publishBoard, saveDraft } = await import('../../src/app/boards.ts');
  const { openProject } = await import('../../src/app/project.ts');
  const { creatures } = await import('../../src/core/board/testing.ts');
  const opened = openProject(project);
  try {
    const record = createBoard(opened, { name: 'Cambios', lang: 'es' });
    const definition = creatures();
    Object.assign(definition, { name: 'Cambios', item: 'Cambio' });
    definition.parts.emap = {
      id: 'emap',
      name: 'Diagrama',
      kind: 'diagram',
      hint: '',
      options: [],
    };
    const [first] = definition.steps;
    Object.assign(first, {
      name: 'Dibujar',
      hand: [{ ref: 'emap', req: 'always', fresh: true }],
      ways: [],
    });
    definition.steps = [first];
    saveDraft(opened, record.id, { definition, baseVersion: null });
    publishBoard(opened, record.id, { moves: {}, by: { kind: 'human', name: 'human' } });
  } finally {
    opened.db.close();
  }
}

const box = (id, label, kind, zone, more = {}) => ({ id, label, kind, zone, ...more });
const link = (id, from, to, label, style = 'sync') => ({ id, from, to, label, style });
const diagram = {
  format: 1,
  title: 'Cobro de un pedido',
  zones: [
    { id: 'cliente', label: 'Cliente' },
    { id: 'tienda', label: 'Tienda' },
    { id: 'datos', label: 'Datos' },
  ],
  nodes: [
    box('app', 'App de la tienda', 'client', 'cliente'),
    box('api', 'API de pedidos', 'service', 'tienda', {
      description: 'Toma el pedido y pide el cobro.',
      files: ['src/api/pedidos.ts'],
    }),
    box('cobros', 'Cobros', 'service', 'tienda'),
    box('aprobado', '¿Pago aprobado?', 'service', 'tienda', { shape: 'diamond' }),
    box('avisos', 'Avisos por correo', 'worker', 'tienda'),
    box('pedidos', 'Pedidos', 'store', 'datos'),
    box('pasarela', 'Pasarela de pago', 'external', undefined),
  ],
  edges: [
    link('e1', 'app', 'api', 'envía el pedido'),
    link('e2', 'api', 'pedidos', 'guarda'),
    link('e3', 'api', 'cobros', 'pide el cobro'),
    link('e4', 'cobros', 'pasarela', 'cobra', 'secret'),
    link('e8', 'cobros', 'aprobado', 'respuesta'),
    link('e5', 'aprobado', 'avisos', 'sí', 'async'),
  ],
};
const TITLE = 'Dibujar el cobro de un pedido';
const FILE = 'cobro.diagram.json';

// ---- the desk and the phone ----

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
  const base = `${origin}/p/${id}/`;
  return {
    link: `${origin}/auth?token=${up.token}&next=${encodeURIComponent(`/p/${id}/`)}`,
    base,
    // Ends the server this run started (it goes when its input does), and nothing else.
    stop: () => {
      server.stdin.end();
      server.kill();
    },
  };
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const errors = [];

// The on-screen guide may tell a moment over the page at any time: put it away.
async function quiet(page) {
  page.on('pageerror', (error) => errors.push(error.message));
  const guide = page.locator('.gd-box');
  await page.addLocatorHandler(guide, async () => {
    await guide.getByRole('button', { name: 'Entendido' }).first().click();
  });
}

async function desk(browser, server, scheme = 'light') {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 820 },
    colorScheme: scheme,
    locale: 'es-AR',
  });
  const page = await context.newPage();
  await quiet(page);
  await page.goto(server.link);
  return { context, page };
}

async function pairPhone(browser, server, port) {
  const computer = await desk(browser, server);
  await computer.page.goto(`${server.base}#/lan`);
  await computer.page.reload();
  await computer.page
    .locator('svg.qr')
    .first()
    .waitFor({ timeout: 20000 })
    .catch(async (error) => {
      await shot(computer.page, 'fallo-lan');
      throw new Error(`${error.message} at ${computer.page.url()} ${errors.join(' | ')}`);
    });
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
  await page.goto(`http://${LAN}:${port}/pair#code=${code}`);
  await page.getByRole('button', { name: 'Emparejar este teléfono' }).tap();
  await page.getByRole('button', { name: 'Abrir Otea' }).tap();
  await quiet(page);
  await page.locator('.app').waitFor();
  await sleep(1500);
  await computer.context.close();
  return { context, page, base: page.url().split('#')[0] };
}

const shot = async (page, name) => {
  if (out) await page.screenshot({ path: join(out, `${name}.png`) });
};
const dark = (page) => page.emulateMedia({ colorScheme: 'dark' });
const light = (page) => page.emulateMedia({ colorScheme: 'light' });

const boxOf = (page, id) => page.locator(`.dl-box[data-id="${id}"]`);
async function openCanvas(page) {
  await page.getByText(TITLE).first().click();
  const open = page.getByRole('button', { name: /^(Leer uno a uno|Revisar la entrega)/ }).first();
  await open.waitFor();
  await sleep(900);
  await open.click();
  await page.locator('.dl-root').waitFor();
  await page.waitForFunction(
    (n) => document.querySelectorAll('.dl-box').length >= n,
    diagram.nodes.length,
  );
  await sleep(1400);
}
const lookOf = (page, id) =>
  boxOf(page, id).evaluate((el) => ({
    shape: el.dataset.shape,
    hue: el.dataset.hue ?? 'none',
  }));

// ---- what the eye would check ----

// How far the middle of a box's name is from the middle of the box, in px of the box.
const offCentre = (page, id) =>
  boxOf(page, id).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el.querySelector('.dl-title'));
    const name = range.getBoundingClientRect();
    const sheet = el.querySelector('.dl-outline').getBoundingClientRect();
    return Math.round(((name.left + name.right) / 2 - (sheet.left + sheet.right) / 2) * 10) / 10;
  });

// Two rules with nothing to read between them, in the card of a box.
const doubledRules = (page) =>
  page.evaluate(() => {
    const card = document.querySelector('.dl-card');
    const rules = [];
    for (const el of card.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (r.width < 100) continue;
      if (Number.parseFloat(style.borderTopWidth) > 0 && style.borderLeftWidth === '0px')
        rules.push(r.top);
      if (Number.parseFloat(style.borderBottomWidth) > 0 && style.borderLeftWidth === '0px')
        rules.push(r.bottom);
    }
    rules.sort((a, b) => a - b);
    return rules.filter((y, i) => i > 0 && y - rules[i - 1] < 24).length;
  });

// The least room between the words of a style button and what is seen of its edges: the button's
// own, or its control's when the button runs past it.
const room = (page) =>
  page.evaluate(() =>
    Math.min(
      ...[...document.querySelectorAll('.dl-style-rows button')].map((button) => {
        const own = button.getBoundingClientRect();
        const control = button.parentElement.getBoundingClientRect();
        const outer = {
          left: Math.max(own.left, control.left + 3),
          right: Math.min(own.right, control.right - 3),
        };
        const inner = [...button.childNodes].map((node) => {
          const range = document.createRange();
          range.selectNode(node);
          return range.getBoundingClientRect();
        });
        const left = Math.min(...inner.filter((r) => r.width).map((r) => r.left));
        const right = Math.max(...inner.filter((r) => r.width).map((r) => r.right));
        return Math.round(Math.min(left - outer.left, outer.right - right));
      }),
    ),
  );

// Words of an arrow that lie over a box.
const wordsOverBoxes = (page) =>
  page.evaluate(() => {
    const rects = (selector) =>
      [...document.querySelectorAll(selector)]
        .map((el) => ({ name: el.dataset.id ?? el.textContent, r: el.getBoundingClientRect() }))
        .filter((x) => x.r.width > 0);
    return rects('.dl-view .dl-label').flatMap(({ name, r }) =>
      rects('.dl-view .dl-box')
        .filter(
          (b) =>
            r.left < b.r.right - 1 &&
            b.r.left < r.right - 1 &&
            r.top < b.r.bottom - 1 &&
            b.r.top < r.bottom - 1,
        )
        .map((b) => `${name} over ${b.name}`),
    );
  });

// The least contrast of a coloured box's outline against the ground, as painted.
const outlineContrast = (page) =>
  page.evaluate(() => {
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext(
      '2d',
      { willReadFrequently: true },
    );
    const paint = (...layers) => {
      ctx.clearRect(0, 0, 1, 1);
      for (const colour of ['#fff', ...layers]) {
        ctx.fillStyle = colour;
        ctx.fillRect(0, 0, 1, 1);
      }
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = (rgb) => {
      const [r, g, b] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ground = getComputedStyle(document.querySelector('.dl-view')).backgroundColor;
    const under = lum(paint(ground));
    const ratios = [...document.querySelectorAll('.dl-view .dl-box[data-hue]')].map((el) => {
      const on = lum(paint(ground, getComputedStyle(el.querySelector('.dl-outline')).stroke));
      const [hi, lo] = [under, on].sort((a, b) => b - a);
      return (hi + 0.05) / (lo + 0.05);
    });
    return ratios.length ? Math.round(Math.min(...ratios) * 100) / 100 : undefined;
  });

// The zones whose name a drawn arrow runs through.
const arrowsOverNames = (page) =>
  page.evaluate(() => {
    const names = [...document.querySelectorAll('.dl-view .dl-zone-name')].map((el) => ({
      name: el.firstChild.textContent,
      r: el.getBoundingClientRect(),
    }));
    return [...document.querySelectorAll('.dl-view path.dl-line')].flatMap((line) => {
      const onScreen = line.getScreenCTM();
      const struck = new Set();
      for (let s = 0; s <= line.getTotalLength(); s += 2) {
        const p = line.getPointAtLength(s).matrixTransform(onScreen);
        for (const { name, r } of names)
          if (p.x > r.left && p.x < r.right && p.y > r.top && p.y < r.bottom) struck.add(name);
      }
      return [...struck].map((name) => `an arrow through ${name}`);
    });
  });

// A box with something marked on it is painted the same whatever colour was chosen for it: the
// marks that are not, of the sheet and of its lid.
const hueUnderMarks = (page, id) =>
  page.evaluate((id) => {
    const box = document.querySelector(`.dl-box[data-id="${id}"]`);
    const still = document.createElement('style');
    still.textContent = '* { transition: none !important }';
    document.head.append(still);
    const hue = box.getAttribute('data-hue');
    const painted = () =>
      ['.dl-outline', '.dl-face']
        .map((part) => getComputedStyle(box.querySelector(part)))
        .map((style) => `${style.fill} ${style.stroke}`)
        .join(' | ');
    const marks = [
      ...['added', 'changed', 'removed'].map((value) => ['data-mark', value]),
      ...['renamed', 'new', 'removed'].map((value) => ['data-mine', value]),
    ];
    const showing = marks.filter(([name, value]) => {
      box.setAttribute(name, value);
      box.setAttribute('data-hue', hue);
      const dressed = painted();
      box.removeAttribute('data-hue');
      const bare = painted();
      box.removeAttribute(name);
      return dressed !== bare;
    });
    box.setAttribute('data-hue', hue);
    still.remove();
    return showing.map(([name, value]) => `${name}=${value}`);
  }, id);

const results = [];
function check(name, ok, said = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${said === '' ? '' : `: ${said}`}`);
}

// ---- the story ----

const port = await freePort();
let server;
let browser;
try {
  await otea(['init', '--template', 'none']);
  await otea(['projects', 'lang', 'es']);
  await board();
  for (const name of ['sol', 'quill'])
    await otea(
      ['profile', '--model', 'claude-opus-5-5', '--effort', 'high', '--harness', 'claude-code'],
      name,
    );
  await otea(['profile', '--role', 'assistant'], 'sol');
  server = await startDesk(port);
  browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${LAN} 127.0.0.1`] });
  const phone = await pairPhone(browser, server, port);

  // The assistant makes work that draws: it is told to ask, and asks.
  const made = await otea(
    ['create', '--collection', 'Cambios', '--title', TITLE, '--field', 'Descripción=Cómo se cobra'],
    'sol',
  );
  check('create tells the assistant to ask', made.includes('--diagram-style'));
  const item = made.match(/[A-Z]+-\d+/)?.[0];
  await otea(['say', '¿Cómo te gustan los diagramas?', '--diagram-style'], 'sol');

  const main_ = await desk(browser, server);
  const { page } = main_;
  await page.goto(`${server.base}#/hablar`);
  await page.locator('.hb-opts[data-pictures] .dl-mini-diagram').first().waitFor();
  await sleep(1500);
  check(
    'the question draws four pictures on the desk',
    (await page.locator('.hb-opts[data-pictures] .dl-mini-diagram').count()) === 4,
  );
  // The notices of a first visit put away, and the answers brought into sight.
  const known = page.getByRole('button', { name: 'Entendido' });
  for (let tries = 0; tries < 4 && (await known.count()); tries++) {
    await known.first().click();
    await sleep(700);
  }
  // A window tall enough for the whole message: the thread fades what scrolls out at its top.
  await page.setViewportSize({ width: 1366, height: 1000 });
  await page.locator('.hb-chat').evaluate((el) => el.scrollTo({ top: 0 }));
  await sleep(700);
  await shot(page, '1-pregunta-claro');
  await dark(page);
  await sleep(500);
  await shot(page, '1-pregunta-oscuro');
  await light(page);
  await page.setViewportSize({ width: 1366, height: 820 });

  await phone.page.goto(`${phone.base}#/hablar`);
  await phone.page.locator('.hb-opts[data-pictures] .dl-mini-diagram').first().waitFor();
  await sleep(1500);
  await shot(phone.page, '1-pregunta-telefono');

  // No answer holds nothing back: the agent draws with the default, and is told so.
  const told = await otea(['next', '--claim'], 'quill');
  check(
    'next tells the preference and the names',
    told.includes('con color') && told.includes('icon: box'),
  );
  writeFileSync(join(project, FILE), JSON.stringify(diagram, null, 2));
  await otea(['attach', item, FILE], 'quill');
  await otea(['handoff', item, '--note', 'Así se cobra hoy.'], 'quill');

  // The person taps «Con color» on the phone.
  await phone.page.locator('.hb-opts[data-pictures] .hb-opt').first().tap();
  await phone.page.locator('.hb-said').first().waitFor();
  await sleep(1200);
  await shot(phone.page, '2-contestada-telefono');

  // Preferences shows the answer.
  await page.goto(`${server.base}#/preferences`);
  await page.locator('.dl-preference').waitFor();
  await page.locator('.dl-preference').scrollIntoViewIfNeeded();
  await sleep(1000);
  const colourOn = await page
    .locator('.dl-preference .dl-style-rows')
    .getByRole('radio', { name: 'Con color' })
    .getAttribute('aria-checked');
  check('Preferences shows the answer given on the phone', colourOn === 'true', String(colourOn));
  await shot(page, '3-preferencias-claro');
  await dark(page);
  await sleep(500);
  await shot(page, '3-preferencias-oscuro');
  await light(page);

  // The canvas, in the review.
  await page.goto(`${server.base}#/toca`);
  await openCanvas(page);
  await shot(page, '4-lienzo-claro');
  await dark(page);
  await sleep(600);
  await shot(page, '4-lienzo-oscuro');
  const edgeDark = await outlineContrast(page);
  check('coloured outlines read at 3:1 in dark', edgeDark >= 3, `${edgeDark}:1`);
  await light(page);
  await sleep(600);
  const centre = await offCentre(page, 'aprobado');
  check('the name of the diamond is in its middle', Math.abs(centre) <= 1.5, `${centre}px`);
  const edge = await outlineContrast(page);
  check('coloured outlines read at 3:1 in light', edge >= 3, `${edge}:1`);
  const over = await wordsOverBoxes(page);
  check('no words of an arrow over a box (desk)', over.length === 0, over.join('; '));
  const struck = await arrowsOverNames(page);
  check('no arrow through the name of a zone (desk)', struck.length === 0, struck.join('; '));
  const under = await hueUnderMarks(page, 'pedidos');
  check('a mark wins over the chosen colour', under.length === 0, under.join('; '));

  // The card of a box: one with words and files, and one with nothing between its look and its
  // connections.
  for (const [id, name] of [
    ['api', '5-tarjeta'],
    ['cobros', '5-tarjeta-sin-texto'],
  ]) {
    await boxOf(page, id).focus();
    await page.keyboard.press('Enter');
    await page.locator('.dl-card').waitFor();
    await sleep(700);
    await shot(page, name);
    const doubled = await doubledRules(page);
    check(`one rule between the parts of the card (${id})`, doubled === 0, `${doubled} doubled`);
    await page.keyboard.press('Escape');
    await page.locator('.dl-card').waitFor({ state: 'detached' });
  }

  // «Estilo».
  await page.getByRole('button', { name: 'Estilo' }).click();
  await page.locator('.dl-style').waitFor();
  await sleep(700);
  await shot(page, '6-estilo');
  const spare = await room(page);
  check('room inside the style’s buttons', spare >= 6, `${spare}px`);
  await page.keyboard.press('Escape');

  // The person dresses a box; it holds after a reload.
  await boxOf(page, 'cobros').click();
  await page.locator('.dl-look').first().waitFor();
  await page.locator('.dl-look').first().locator('[data-value="pill"]').click();
  await page.locator('.dl-look').first().locator('[data-value="violet"]').click();
  await sleep(1200);
  await page.reload();
  await openCanvasAgain(page);
  const kept = await lookOf(page, 'cobros');
  check(
    'the look holds after a reload',
    kept.shape === 'pill' && kept.hue === 'violet',
    JSON.stringify(kept),
  );
  await shot(page, '7-guardado-tras-recargar');

  // «Volver al original» after that reload, and it holds too; Undo brings the choice back.
  await boxOf(page, 'cobros').click();
  await page.getByRole('button', { name: 'Volver al original' }).first().click();
  await sleep(1000);
  const original = await lookOf(page, 'cobros');
  check('back to the original after a reload', original.hue !== 'violet', JSON.stringify(original));
  await page.keyboard.press('Control+z');
  await sleep(1000);
  const undone = await lookOf(page, 'cobros');
  check('Undo brings the choice back', undone.hue === 'violet', JSON.stringify(undone));
  await page.reload();
  await openCanvasAgain(page);
  const again = await lookOf(page, 'cobros');
  check('and that is what the server keeps', again.hue === 'violet', JSON.stringify(again));

  // The phone's canvas.
  await phone.page.goto(`${phone.base}#/toca`);
  // A tap on a row still arriving is lost: once the list has settled.
  await phone.page.getByText(TITLE).first().waitFor();
  await sleep(1500);
  await phone.page.getByText(TITLE).first().tap();
  await sleep(1500);
  await phone.page.locator('.p-files').getByText(FILE).first().tap();
  const card = phone.page.locator('.rvp-card', { hasText: FILE });
  await card.locator('img').first().waitFor();
  await sleep(1200);
  await shot(phone.page, '8-entrega-telefono');
  await card
    .getByRole('button', { name: /^Abrir/ })
    .last()
    .tap();
  await phone.page.locator('.dl-root').waitFor();
  await sleep(1800);
  await shot(phone.page, '8-lienzo-telefono');
  const overPhone = await wordsOverBoxes(phone.page);
  check('no words of an arrow over a box (phone)', overPhone.length === 0, overPhone.join('; '));
  const struckPhone = await arrowsOverNames(phone.page);
  check(
    'no arrow through the name of a zone (phone)',
    struckPhone.length === 0,
    struckPhone.join('; '),
  );
  const phoneLook = await lookOf(phone.page, 'cobros');
  check('the phone sees the desk’s choice', phoneLook.hue === 'violet', JSON.stringify(phoneLook));
  await dark(phone.page);
  await sleep(600);
  await shot(phone.page, '8-lienzo-telefono-oscuro');
  await light(phone.page);
  await phone.page.locator('.dl-style-open').tap();
  await phone.page.locator('.dl-style').waitFor();
  await sleep(900);
  await shot(phone.page, '9-estilo-telefono');
  const phoneRoom = await room(phone.page);
  check('room inside the style’s buttons (phone)', phoneRoom >= 6, `${phoneRoom}px`);

  check('no error on any page', errors.length === 0, errors.join(' | '));
} finally {
  await browser?.close();
  server?.stop();
}
const failed = results.filter((r) => !r.ok);
console.log(failed.length ? `diagram styles: ${failed.length} failed` : 'diagram styles: ok');
process.exit(failed.length ? 1 : 0);

// Loads the desk anew and goes back into the canvas from Your turn, as a person would.
async function openCanvasAgain(page) {
  const base = page.url().split('#')[0];
  await page.goto(`${base}#/toca`);
  await page.reload();
  await openCanvas(page);
}
